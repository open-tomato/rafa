/**
 * The Output a command writes through while the renderer draws: each thing
 * it says, as a call to the renderer.
 *
 * | What is said | Renderer call |
 * | --- | --- |
 * | a plain message | `print`, one call per line |
 * | a message with `live` | `live` |
 * | a message with `live` and `settled` | `settle`; `print` when that id is not up |
 * | `info` | `print` |
 * | `warn`, `error` | `print`, with the text output's prefix marked as a status |
 * | `debug`, `emit`, `result` | `print` of what the text output writes for them |
 *
 * `print` lands above every live line, so a warning said while one is up
 * leaves it whole.
 *
 * ## The words are the text output's
 *
 * With its marks dropped, a printed row reads as the `text` output
 * (`packages/rafa/src/core/output/text.ts`) writes it. `debug`, `emit`,
 * `result` and `info` are that output itself, over a stream that prints
 * each line it is handed, so their words and the verbosity `debug` needs
 * are stated there alone.
 *
 * ## One row per line
 *
 * A string may hold line breaks and colour codes. It is cut at each `\n`
 * and no other character is touched, a `\r` before the break included. It
 * does not go through core's `line`, which folds a break to a space. A
 * message's own lines do: each is one row in the text output too.
 *
 * ## A live message of several lines
 *
 * A live line is one row, so `live` shows the first line a message draws.
 * `settle` keeps the first in its place, and the others are printed after
 * it. A live message that draws no line changes nothing. A settled one that
 * draws none keeps its summary, because the renderer ends a live line only
 * by leaving a row.
 */
import type { Renderer } from '../../../packages/terminal/src/types.js';
import type { Line, LinePart, Message, Output } from '@open-tomato/rafa/ports';

import { createTextOutput, line, messageLines, statusMark } from '@open-tomato/rafa/core/output';

/** The verbosity at and above which a message marked `detail` is drawn, as in the text output. */
const DETAIL_VERBOSITY = 1;

/** The rows of `text`, cut at each newline, with `prefix` in front of the first. */
function rowsOf(text: string, ...prefix: readonly LinePart[]): readonly Line[] {
  return text.split('\n').map((row, index) => ({
    parts: index === 0
      ? [...prefix, { text: row }]
      : [{ text: row }],
  }));
}

/**
 * Makes the Output that draws with `renderer`.
 *
 * It never closes the renderer: whoever made that one does.
 *
 * @param renderer - What draws each line.
 * @param verbosity - How much is drawn: a `detail` message from 1, `debug` lines from 2, every other line at any verbosity.
 * @returns The output, frozen as the text output is.
 */
export function createTerminalOutput(renderer: Renderer, verbosity: 0 | 1 | 2 | 3): Output {
  /** The live lines that are up. */
  const shown = new Set<string>();

  const printAll = (lines: readonly Line[]): void => {
    for (const row of lines) renderer.print(row);
  };

  const { info, debug, emit, result } = createTextOutput({
    verbosity,
    // Each chunk is one whole write, ended by the newline `print` adds itself.
    stream: { write: (chunk) => printAll(rowsOf(chunk.replace(/\n$/, ''))) },
  });

  const warn = (message: string): void => {
    printAll(rowsOf(message, statusMark('warn', 'warn: ')));
  };

  const error = (message: string): void => {
    printAll(rowsOf(message, statusMark('error', 'error: ')));
  };

  const show = (id: string, first: Line | undefined): void => {
    if (first === undefined) return;
    shown.add(id);
    renderer.live(id, { line: first });
  };

  const settle = (id: string, first: Line, rest: readonly Line[]): void => {
    shown.delete(id);
    renderer.settle(id, first);
    printAll(rest);
  };

  const say = (message: Message): void => {
    if (message.detail === true && verbosity < DETAIL_VERBOSITY) return;
    const { live: id, settled, summary } = message;
    const lines = messageLines(message).map(({ parts }) => line(parts));
    const [first, ...rest] = lines;
    if (id !== undefined && settled !== true) show(id, first);
    else if (id !== undefined && shown.has(id)) settle(id, first ?? line(summary), rest);
    else printAll(lines);
  };

  return Object.freeze({ info, warn, error, debug, emit, result, say });
}
