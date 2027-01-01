/** What the terminal's window is like at this moment, whoever wrote to it last. */

/** Puts the terminal's own colours back. */
const RESET = '\u001b[0m';

/** Goes to the start of the row and erases it. */
const CLEAR_ROW = '\r\u001b[K';

/** What a terminal's stream asks the system for its size with, in bun and in node. It is in neither one's documentation. */
interface SizedStream {
  readonly _refreshSize?: (this: Pick<NodeJS.WriteStream, 'columns' | 'rows' | 'emit'> & { readonly fd: number }) => void;
}

/** The size of a window that says none, which is a terminal's usual one. */
const FALLBACK_SIZE = { columns: 80, rows: 24 } as const;

/** How big a window is, in characters. */
export interface WindowSize {
  readonly columns: number;
  readonly rows: number;
}

/**
 * How big the window is, as its stream last heard.
 *
 * @param stdout - The terminal.
 * @returns The size, never 0: for a side the stream does not know it is a usual terminal's.
 */
export function windowSize({ columns, rows }: NodeJS.WriteStream): WindowSize {
  return { columns: columns || FALLBACK_SIZE.columns, rows: rows || FALLBACK_SIZE.rows };
}

/**
 * How wide the window is at this moment. `stdout.columns` only follows once
 * the program has handled the signal of a resize, and asking `stdout` itself
 * to look would have it tell its listeners in the middle of a write.
 *
 * @param stdout - The terminal.
 * @returns The width. For a stream that cannot be asked it is `stdout.columns`.
 */
export function columnsNow(stdout: NodeJS.WriteStream): number {
  const { columns, rows, fd } = stdout as NodeJS.WriteStream & { readonly fd: number };
  const reading = { fd, columns, rows, emit: () => true };
  (stdout as SizedStream)._refreshSize?.call(reading);
  return reading.columns;
}

/**
 * Makes the text that brings the cursor to the start of an empty row,
 * wherever a child left it. Nobody but the terminal knows where that is.
 *
 * It is a row of blanks. Written from the start of a row they fill that one,
 * and from the middle of one they run on into the next. Where the cursor is
 * then is the row to go on from. A shell keeps its prompt off the end of a
 * program's last line in the same way.
 *
 * @param columns - How wide the window is at this moment.
 * @returns The text. For a window of no known width it is a newline, which may leave an empty row.
 */
export function toOwnRow(columns: number): string {
  return columns > 0
    ? `${RESET}${' '.repeat(columns)}${CLEAR_ROW}`
    : `${RESET}\n`;
}
