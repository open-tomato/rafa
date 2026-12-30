/**
 * The surface on a real terminal, which passes a quest's output through.
 *
 * A quest is shown on the alternate screen. The scroll region starts at row
 * 2 with origin mode on, so the quest's row 1 is the window's row 2, and
 * {@link createQuestFilter} keeps the quest from undoing that. No picture of
 * the screen is kept, so a quest that comes back has to paint it again.
 */
import type { QuestFilter } from './quest-filter.js';
import type { Surface, WindowSize } from './surface.js';

import { createQuestFilter } from './quest-filter.js';
import { cutToWidth, toPlainLine } from './width.js';

const ENTER_ALTERNATE_SCREEN = '\x1b[?1049h';
const LEAVE_ALTERNATE_SCREEN = '\x1b[?1049l';
const ORIGIN_MODE_ON = '\x1b[?6h';
const ORIGIN_MODE_OFF = '\x1b[?6l';
const WHOLE_SCROLL_REGION = '\x1b[r';
const CURSOR_HOME = '\x1b[H';
const SAVE_CURSOR = '\x1b7';
const RESTORE_CURSOR = '\x1b8';
const PLAIN_STYLE = '\x1b[0m';
const FIRST_ROW = '\x1b[1;1H';
const CLEAR_TO_LINE_END = '\x1b[K';

/**
 * Undoes what a quest may have left switched on, which both screens share:
 * cursor keys in application mode, mouse, focus and paste reports, no line
 * wrap, a hidden cursor, the application keypad, another character set, a
 * style.
 */
const QUEST_MODES_OFF = `\x1b[?1;1000;1002;1003;1004;1006;2004l\x1b[?7;25h\x1b>\x1b(B${PLAIN_STYLE}`;

/** The size taken for a terminal that does not tell its own. */
const UNKNOWN_SIZE: WindowSize = { cols: 80, rows: 24 };

/** The signals that end a process without its `exit` event. */
const ENDING_SIGNALS = ['SIGHUP', 'SIGTERM'] as const;

/** The two streams of a terminal, as far as the surface uses them. */
export interface TerminalStreams {
  /** Where the keys come from. */
  readonly input: {
    setRawMode?(on: boolean): unknown;
    on(event: 'data', listener: (bytes: Uint8Array) => void): unknown;
    off(event: 'data', listener: (bytes: Uint8Array) => void): unknown;
    /** Starts the reading again after {@link TerminalStreams.input.pause}. */
    resume?(): unknown;
    /** Stops the reading, which would keep the process alive. */
    pause?(): unknown;
    readonly isTTY?: boolean;
  };
  /** Where everything is drawn. */
  readonly output: {
    write(text: string | Uint8Array): unknown;
    readonly isTTY?: boolean;
    readonly columns?: number;
    readonly rows?: number;
    on(event: 'resize', listener: () => void): unknown;
  };
}

/** The quest on the screen now. */
interface ShownQuest {
  readonly filter: QuestFilter;
  /** Holds back a character cut in two, so that the strip is never drawn inside one. */
  readonly characters: TextDecoder;
}

type Keyboard = Pick<Surface, 'holdKeyboard' | 'releaseKeyboard'>;
type Screen = Omit<Surface, keyof Keyboard>;

/** What draws the strip on row 1 and leaves the quest's cursor and style as they were. */
function stripSequence(text: string, cols: number): string {
  const cut = cutToWidth(toPlainLine(text), cols);
  // After a full row the cursor still stands on the last column, so clearing to the end takes that character.
  const again = Bun.stringWidth(cut) === cols
    ? FIRST_ROW + cut
    : '';
  return SAVE_CURSOR + ORIGIN_MODE_OFF + PLAIN_STYLE
    + FIRST_ROW + cut + CLEAR_TO_LINE_END + again
    + ORIGIN_MODE_ON + RESTORE_CURSOR;
}

function createKeyboard(input: TerminalStreams['input']): Keyboard {
  let listener: ((bytes: Uint8Array) => void) | undefined;
  const onData = (bytes: Uint8Array): void => listener?.(bytes);

  return {
    holdKeyboard(next: (bytes: Uint8Array) => void): void {
      const isHeld = listener !== undefined;
      listener = next;
      if (isHeld) return;
      input.setRawMode?.(true);
      input.on('data', onData);
      input.resume?.();
    },
    releaseKeyboard(): void {
      if (listener === undefined) return;
      listener = undefined;
      input.off('data', onData);
      input.pause?.();
      input.setRawMode?.(false);
    },
  };
}

function createScreen(output: TerminalStreams['output']): Screen {
  let quest: ShownQuest | undefined;
  let strip = '';
  let heldLines: readonly string[] = [];
  /** Whether the cursor stands behind a line of {@link Surface.drawInput}. */
  let isTyping = false;
  let listeners: readonly ((size: WindowSize) => void)[] = [];

  // A size of zero is one the terminal does not know.
  const size = (): WindowSize => ({
    cols: output.columns || UNKNOWN_SIZE.cols,
    rows: output.rows || UNKNOWN_SIZE.rows,
  });
  const questRegion = (): string => `\x1b[2;${size().rows}r`;
  const redrawStrip = (): void => {
    if (quest !== undefined && strip !== '') output.write(stripSequence(strip, size().cols));
  };
  /** Goes below a line that was typed, so that nothing is written behind it. */
  const endInput = (): void => {
    if (isTyping) output.write('\r\n');
    isTyping = false;
  };
  const print = (lines: readonly string[]): void => {
    // On the alternate screen the lines would be drawn over the quest, and be gone with it.
    if (quest !== undefined) {
      heldLines = [...heldLines, ...lines];
    } else if (lines.length > 0) {
      endInput();
      output.write(lines.map((line) => `${line}\r\n`).join(''));
    }
  };
  const leaveQuest = (): void => {
    if (quest === undefined) return;
    quest = undefined;
    strip = '';
    output.write(QUEST_MODES_OFF + ORIGIN_MODE_OFF + WHOLE_SCROLL_REGION + LEAVE_ALTERNATE_SCREEN);
    const lines = heldLines;
    heldLines = [];
    print(lines);
  };

  output.on('resize', () => {
    const now = size();
    if (quest !== undefined) {
      quest.filter.resize(now.rows);
      // Setting a region moves the cursor.
      output.write(SAVE_CURSOR + questRegion() + RESTORE_CURSOR);
      redrawStrip();
    }
    listeners.forEach((listener) => listener(now));
  });

  return {
    isTerminal: true,
    size,
    onResize(listener: (size: WindowSize) => void): () => void {
      listeners = [...listeners, listener];
      return () => { listeners = listeners.filter((kept) => kept !== listener); };
    },
    enterQuest(): void {
      if (quest !== undefined) return;
      quest = {
        filter: createQuestFilter(size().rows),
        characters: new TextDecoder('utf-8', { ignoreBOM: true }),
      };
      output.write(ENTER_ALTERNATE_SCREEN + questRegion() + ORIGIN_MODE_ON + CURSOR_HOME);
    },
    leaveQuest,
    drawStrip(text: string): void {
      // On the normal screen row 1 is the host's.
      if (quest === undefined) return;
      strip = text;
      redrawStrip();
    },
    writeQuest(bytes: Uint8Array): void {
      if (quest === undefined) return;
      const { out, stripDirty } = quest.filter.push(bytes);
      const text = quest.characters.decode(out, { stream: true });
      if (text !== '') output.write(text);
      if (stripDirty) redrawStrip();
    },
    print,
    drawInput(text: string): void {
      if (quest !== undefined) return;
      isTyping = true;
      // One column stays free: a terminal goes to the next row after a full one, and the line could not be replaced.
      output.write(`\r${cutToWidth(toPlainLine(text), size().cols - 1)}${CLEAR_TO_LINE_END}`);
    },
    restore(): void {
      leaveQuest();
      endInput();
    },
  };
}

/** The surface of an output that is a file or a pipe: printed lines, and nothing else. */
function createPlainSurface(output: TerminalStreams['output']): Surface {
  const nothing = (): void => undefined;
  return {
    isTerminal: false,
    size: () => UNKNOWN_SIZE,
    onResize: () => nothing,
    holdKeyboard: nothing,
    releaseKeyboard: nothing,
    enterQuest: nothing,
    leaveQuest: nothing,
    drawStrip: nothing,
    writeQuest: nothing,
    print: (lines) => { if (lines.length > 0) output.write(`${lines.join('\n')}\n`); },
    drawInput: nothing,
    restore: nothing,
  };
}

/**
 * Puts the terminal back however the process ends. A signal ends it without
 * an `exit` event, so each one is caught, and raised again once the terminal
 * is back: the process still ends by it, or by what the host does with it.
 */
function restoreAtExit(restore: () => void): void {
  process.on('exit', restore);
  ENDING_SIGNALS.forEach((signal) => {
    const onSignal = (): void => {
      try {
        restore();
      } finally {
        process.off(signal, onSignal);
        process.kill(process.pid, signal);
      }
    };
    process.on(signal, onSignal);
  });
}

/**
 * Makes the surface of a terminal. An output that is none gives a surface
 * that prints lines and does nothing else.
 *
 * On the process's own streams it also puts the terminal back when the
 * process exits, throws, or is ended by SIGHUP or SIGTERM. A host with its
 * own handler for one of those two signals has it called twice.
 *
 * @param streams - The terminal's streams; the process's own when left out.
 * @returns The surface. Nothing is written before its first call.
 */
export function createTerminalSurface(streams?: TerminalStreams): Surface {
  const { input, output }: TerminalStreams = streams ?? { input: process.stdin, output: process.stdout };
  if (output.isTTY !== true) return createPlainSurface(output);
  const screen = createScreen(output);
  const keyboard = createKeyboard(input);
  const restore = (): void => {
    try {
      screen.restore();
    } finally {
      keyboard.releaseKeyboard();
    }
  };
  if (streams === undefined) restoreAtExit(restore);
  return { ...screen, ...keyboard, restore };
}
