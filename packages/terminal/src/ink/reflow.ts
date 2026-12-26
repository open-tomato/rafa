/**
 * Keeps Ink's count of its own rows true in a window that gets narrower.
 *
 * Most terminals then wrap a row that no longer fits, so what Ink drew on
 * one row takes two or more. Ink erases as many as it drew, and would leave
 * the rest behind as a stray copy. The rows gained are erased here, right
 * before whatever Ink writes next. That is not when the program hears of the
 * resize: making a frame takes some milliseconds, and the window may change
 * in the middle of one.
 */
import type { Line } from '../types.js';

/** Erases the row the cursor is on and goes up one. */
const ERASE_AND_UP = '\u001b[2K\u001b[1A';

/** What {@link followReflow} hands to the tree. */
export interface Reflow {
  /** Where Ink writes. It is `stdout` in all but its `write`. */
  readonly stream: NodeJS.WriteStream;
  /** Says which rows Ink has just drawn, one below the other with the cursor under them. */
  readonly drew: (rows: readonly Line[]) => void;
}

/** What a terminal's stream asks the system for its size with, in bun and in node. It is in neither one's documentation. */
interface SizedStream {
  readonly _refreshSize?: (this: Pick<NodeJS.WriteStream, 'columns' | 'rows' | 'emit'> & { readonly fd: number }) => void;
}

/**
 * How wide the window is at this moment. `stdout.columns` only follows once
 * the program has handled the signal of a resize, and asking `stdout` itself
 * to look would have it tell its listeners in the middle of a write.
 */
function columnsNow(stdout: NodeJS.WriteStream): number {
  const { columns, rows, fd } = stdout as NodeJS.WriteStream & { readonly fd: number };
  const reading = { fd, columns, rows, emit: () => true };
  (stdout as SizedStream)._refreshSize?.call(reading);
  return reading.columns;
}

/** How many rows more than one each of `widths` takes in a window of `columns`, together. */
function rowsGained(widths: readonly number[], columns: number): number {
  return widths.reduce((sum, width) => sum + Math.max(Math.ceil(width / columns), 1) - 1, 0);
}

/**
 * Makes the stream Ink draws on.
 *
 * @param stdout - The terminal.
 * @returns The stream, and what is to be told of each frame.
 */
export function followReflow(stdout: NodeJS.WriteStream): Reflow {
  /** How wide the rows on the screen are, each of them counted as one by Ink. */
  let widths: readonly number[] = [];

  const write = (...given: Parameters<NodeJS.WriteStream['write']>): boolean => {
    const columns = columnsNow(stdout);
    if (columns > 0) {
      const gained = rowsGained(widths, columns);
      if (gained > 0) stdout.write(ERASE_AND_UP.repeat(gained));
      widths = widths.map((width) => Math.min(width, columns));
    }
    return stdout.write(...given);
  };

  return {
    stream: new Proxy(stdout, {
      get: (target, name) => name === 'write'
        ? write
        : Reflect.get(target, name) as unknown,
    }),
    drew: (rows) => {
      widths = rows.map(({ parts }) => Math.min(Bun.stringWidth(parts.map(({ text }) => text).join('')), stdout.columns));
    },
  };
}
