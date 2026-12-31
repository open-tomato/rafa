/**
 * A terminal's screen, as far as a test of the first row needs one: the
 * cursor, the scroll region, origin mode, the two screens and the erases.
 *
 * It reads the sequences the terminal surface and `screen-breaking-quest.sh`
 * write, and throws on any other, since a sequence it skipped could have
 * moved the cursor. That includes the modes-off sequences `leaveQuest` writes
 * (the `?1;1000…l` list, `ESC >` and `ESC ( B`). Text is one column a
 * character.
 */

const ESC = '\x1b';

/** The characters between `ESC [` and the letter that ends a control sequence. */
const PARAMETER_CHARACTERS = '0123456789;?';

/** Where the cursor stands, and how rows are counted for it. */
interface Cursor {
  readonly row: number;
  readonly col: number;
  readonly originMode: boolean;
}

/** The screen after some writes. */
export interface Screen extends Cursor {
  /** The text of each row, the window's first one first. */
  readonly lines: readonly string[];
  readonly cols: number;
  /** The first row of the scroll region. */
  readonly top: number;
  /** The last row of the scroll region. */
  readonly bottom: number;
  /** Whether the alternate screen is shown. */
  readonly alternate: boolean;
  /** What `ESC 7` kept. */
  readonly saved: Cursor;
}

/** What a text did that a quest must not do. An erase is neither. */
export interface Reach {
  /** It printed on the first row, or scrolled it. */
  readonly firstRow: boolean;
  /** It printed on the normal screen, which is the host's. */
  readonly hostScreen: boolean;
}

/** A screen after a text, and what the text reached. */
export interface Applied {
  readonly screen: Screen;
  readonly reach: Reach;
}

const NOTHING: Reach = { firstRow: false, hostScreen: false };

function reachOfBoth(one: Reach, other: Reach): Reach {
  return {
    firstRow: one.firstRow || other.firstRow,
    hostScreen: one.hostScreen || other.hostScreen,
  };
}

function quietly(screen: Screen): Applied {
  return { screen, reach: NOTHING };
}

/** A screen of blank rows, on the normal screen, as a terminal starts. */
export function createScreen(cols: number, rows: number): Screen {
  return {
    lines: Array.from({ length: rows }, () => ' '.repeat(cols)),
    cols,
    row: 1,
    col: 1,
    originMode: false,
    top: 1,
    bottom: rows,
    alternate: false,
    saved: { row: 1, col: 1, originMode: false },
  };
}

function home(screen: Screen): Screen {
  return { ...screen, col: 1, row: screen.originMode
    ? screen.top
    : 1 };
}

function moveTo(screen: Screen, row: number, col: number): Screen {
  const target = screen.originMode
    ? Math.min(screen.top + row - 1, screen.bottom)
    : Math.min(row, screen.lines.length);
  return { ...screen, row: target, col: Math.min(col, screen.cols) };
}

function lineFeed(screen: Screen): Applied {
  const { lines, row, top, bottom, cols } = screen;
  if (row !== bottom) return quietly({ ...screen, row: Math.min(row + 1, lines.length) });
  const scrolled = [...lines.slice(0, top - 1), ...lines.slice(top, bottom), ' '.repeat(cols), ...lines.slice(bottom)];
  return { screen: { ...screen, lines: scrolled }, reach: { firstRow: top === 1, hostScreen: false } };
}

/** Replaces the columns from `from` up to `to` of one row with blanks or with a text. */
function overwrite(screen: Screen, row: number, from: number, text: string): Screen {
  const lines = screen.lines.map((line, index) => index === row - 1
    ? line.slice(0, from - 1) + text + line.slice(from - 1 + text.length)
    : line);
  return { ...screen, lines };
}

function print(screen: Screen, character: string): Applied {
  // A full row leaves the cursor past the last column until the next character.
  const wrapped = screen.col > screen.cols
    ? lineFeed({ ...screen, col: 1 })
    : quietly(screen);
  const { row, col, alternate } = wrapped.screen;
  const written = overwrite(wrapped.screen, row, col, character);
  return {
    screen: { ...written, col: col + 1 },
    reach: reachOfBoth(wrapped.reach, { firstRow: row === 1, hostScreen: !alternate }),
  };
}

/** `ESC [ <mode> J`. Mode 3 erases the scrollback, which no row here is. */
function eraseDisplay(screen: Screen, mode: string): Screen {
  if (mode === '3') return screen;
  if (mode !== '1' && mode !== '2') throw new Error(`The screen model reads no erase of mode ${JSON.stringify(mode)}`);
  const blank = ' '.repeat(screen.cols);
  const lines = screen.lines.map((line, index) => {
    if (mode === '2' || index < screen.row - 1) return blank;
    return index === screen.row - 1
      ? ' '.repeat(Math.min(screen.col, screen.cols)) + line.slice(screen.col)
      : line;
  });
  return { ...screen, lines };
}

/** `ESC [ K`: blanks the cursor's row from the cursor on. */
function eraseToLineEnd(screen: Screen): Screen {
  const from = Math.min(screen.col, screen.cols);
  return overwrite(screen, screen.row, from, ' '.repeat(screen.cols - from + 1));
}

function setRegion(screen: Screen, parameters: string): Screen {
  const [top, bottom] = parameters.split(';').map(Number);
  return home({ ...screen, top: top || 1, bottom: bottom || screen.lines.length });
}

function setMode(screen: Screen, sequence: string): Screen {
  switch (sequence) {
    case '?6h':
      return home({ ...screen, originMode: true });
    case '?6l':
      return home({ ...screen, originMode: false });
    case '?1049h':
      return { ...screen, lines: createScreen(screen.cols, screen.lines.length).lines, alternate: true };
    case '?1049l':
      return { ...screen, alternate: false };
    default:
      throw new Error(`The screen model reads no mode ${JSON.stringify(sequence)}`);
  }
}

/** Applies `ESC [ <parameters> <final>`. */
function control(screen: Screen, parameters: string, final: string): Screen {
  const [row, col] = parameters.split(';').map(Number);
  switch (final) {
    case 'H':
      return moveTo(screen, row || 1, col || 1);
    case 'J':
      return eraseDisplay(screen, parameters);
    case 'K':
      return eraseToLineEnd(screen);
    case 'r':
      return setRegion(screen, parameters);
    case 'h':
    case 'l':
      return setMode(screen, parameters + final);
    case 'm':
      return screen;
    default:
      throw new Error(`The screen model reads no sequence ending in ${JSON.stringify(final)}`);
  }
}

/** Applies the two-byte sequence `ESC <final>`. */
function escape(screen: Screen, final: string): Screen {
  const { row, col, originMode } = screen;
  switch (final) {
    case '7':
      return { ...screen, saved: { row, col, originMode } };
    case '8':
      return { ...screen, ...screen.saved };
    case 'c':
      // A full reset goes back to the normal screen too.
      return createScreen(screen.cols, screen.lines.length);
    default:
      throw new Error(`The screen model reads no escape ${JSON.stringify(final)}`);
  }
}

/** Reads the one sequence or character at `at`, and says where the next begins. */
function step(screen: Screen, text: string, at: number): Applied & { readonly next: number } {
  const character = text.charAt(at);
  if (character === '\r') return { ...quietly({ ...screen, col: 1 }), next: at + 1 };
  if (character === '\n') return { ...lineFeed(screen), next: at + 1 };
  if (character !== ESC) {
    if (character < ' ') throw new Error(`The screen model reads no control ${JSON.stringify(character)}`);
    return { ...print(screen, character), next: at + 1 };
  }
  if (text.charAt(at + 1) !== '[') return { ...quietly(escape(screen, text.charAt(at + 1))), next: at + 2 };
  let end = at + 2;
  while (end < text.length && PARAMETER_CHARACTERS.includes(text.charAt(end))) end += 1;
  return { ...quietly(control(screen, text.slice(at + 2, end), text.charAt(end))), next: end + 1 };
}

/**
 * Writes a text to the screen.
 *
 * @param screen - The screen before it.
 * @param text - Whole sequences and characters.
 * @returns The screen after it, and what the text reached.
 */
export function applyText(screen: Screen, text: string): Applied {
  let applied: Applied = quietly(screen);
  let at = 0;
  while (at < text.length) {
    const { screen: next, reach, next: after } = step(applied.screen, text, at);
    applied = { screen: next, reach: reachOfBoth(applied.reach, reach) };
    at = after;
  }
  return applied;
}

/** The text of the window's first row, without the blanks at its end. */
export function firstRowText(screen: Screen): string {
  return (screen.lines[0] ?? '').trimEnd();
}
