/**
 * Keeps one copy of what Ink draws in a window that gets narrower.
 *
 * Most terminals then wrap a row that no longer fits, so what Ink drew on
 * one row takes two or more. Ink goes up as many rows as it drew, and would
 * leave the rest behind as a stray copy. Counting the rows gained is no way
 * out: tmux lets up to 250 ms pass before it tells of a new size.
 *
 * So the cursor waits on the first character of the frame, and not below it
 * where Ink leaves it. A terminal that wraps its text again takes the cursor
 * along with the character it is on. From there all below is erased, however
 * many rows it has become. A frame made for a wider window than there is by
 * now is cut at the edge, since a row wrapped while it is written would put
 * the cursor on the wrong one.
 */

/** Erases the row the cursor is on. Ink begins each erasing of its frame with it. */
const ERASE_ROW = '\u001b[2K';

const ROW_UP = '\u001b[1A';

/** Erases all from the cursor on. */
const ERASE_BELOW = '\u001b[J';

/** What Ink ends each frame with, and all it writes to go with one. */
const FRAME_END = '\u001b[?2026l';

/** What Ink writes when it is done with the terminal. */
const SHOW_CURSOR = '\u001b[?25h';

/** The code that takes the cursor `rows` up (`A`) or down (`B`). For no rows it is none, since a terminal reads 0 as 1. */
function moved(rows: number, direction: 'A' | 'B'): string {
  return rows > 0
    ? `\u001b[${rows}${direction}`
    : '';
}

/** Has the terminal cut a row at its edge, and wrap it there again. */
const NO_WRAP = '\u001b[?7l';
const WRAP = '\u001b[?7h';

/**
 * Erases all from the start of the cursor's row on, and goes `rows` down.
 *
 * The first row is erased by itself. Told in the first place of the window
 * to erase all, tmux would keep a copy of the window in its history.
 */
function erasedBelow(rows: number): string {
  return rows > 0
    ? `\r${ERASE_ROW}\n${ERASE_BELOW}${'\n'.repeat(rows - 1)}`
    : `\r${ERASE_ROW}`;
}

function countOf(text: string, part: string): number {
  return text.split(part).length - 1;
}

/**
 * Makes the stream Ink draws on.
 *
 * Ink writes its frame last before {@link FRAME_END}. Lines that stay come
 * in a write of their own before it, and those the terminal is to wrap. So
 * text is held back until the next write tells which of the two it was,
 * which Ink makes in the same call.
 *
 * Whoever ends the program without a word to Ink writes the code that shows
 * the cursor to this stream, which also takes it back below the frame.
 *
 * @param stdout - The terminal.
 * @returns The stream. It is `stdout` in all but its `write`.
 */
export function followReflow(stdout: NodeJS.WriteStream): NodeJS.WriteStream {
  /** The text held back. */
  let held = '';
  /** How many rows down from its first row the frame ends while the cursor waits there, or `null` while it does not. */
  let height: number | null = null;

  /** What brings a cursor that waits to where Ink takes it to be before it writes `text`. */
  const before = (text: string): string => {
    if (height === null) return '';
    if (!text.includes(ERASE_ROW)) return moved(height, 'B');
    // Lines that stay may have been written along with the frame, above it.
    const own = countOf(text, ROW_UP);
    return `${moved(height - own, 'B')}${erasedBelow(own)}`;
  };

  /** What to write for `text`, the end of a frame. */
  const ended = (text: string): string => {
    if (held === '') return text;
    const frame = held;
    held = '';
    height = countOf(frame, '\n');
    return `${NO_WRAP}${frame}${WRAP}\r${moved(height, 'A')}${text}`;
  };

  /** What to write for `text`, which is anything else. */
  const other = (text: string): string => {
    const hasWords = Bun.stripANSI(text) !== '';
    const settled = held;
    held = '';
    // Any other code leaves the cursor where it is.
    if (!hasWords && !text.includes(ERASE_ROW) && !text.includes(SHOW_CURSOR)) return settled + text;
    const lead = before(text);
    height = null;
    if (!hasWords) return settled + lead + text;
    held = text;
    return settled + lead;
  };

  const write = (...given: Parameters<NodeJS.WriteStream['write']>): boolean => {
    const [text, ...rest] = given;
    if (typeof text !== 'string') return stdout.write(...given);
    return stdout.write(text === FRAME_END
      ? ended(text)
      : other(text), ...rest);
  };

  return new Proxy(stdout, {
    get: (target, name) => name === 'write'
      ? write
      : Reflect.get(target, name) as unknown,
  });
}
