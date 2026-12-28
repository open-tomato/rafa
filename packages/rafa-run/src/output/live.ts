/**
 * The loop's live lines: the row a terminal redraws in place while a task,
 * a check or CI runs, and leaves as one settled line when that ends. A
 * module of the loop opens and settles each of them through this file.
 *
 * ## Drawn, or not
 *
 * A live line is drawn when rafa draws the terminal (`terminalHost()` is
 * set) and the output can `say` a message. Anywhere else, a pipe and
 * `--output=json` among them, {@link sayLive} hands the message on as it
 * is, and the other three functions do nothing: what they show is for a
 * terminal alone.
 *
 * ## A message that opens with a blank row
 *
 * The terminal output shows one row of a live message, its first. A loop
 * message may draw a blank row first, to stand apart from what came
 * before, and that row would be the whole live line. So {@link sayLive}
 * prints the blank rows above, each time such a message is said, and the
 * rows after them are the live line.
 *
 * ## Which ids are up
 *
 * The ids are held per terminal host, so two runs that overlap in one
 * process each settle their own and a closed terminal takes its ids with
 * it. Each id keeps the row it shows, and {@link settleAllLive} leaves that
 * row in place. A live message said past this file is not known here.
 *
 * No live line of the loop is a `detail` message: whether one is drawn is
 * the output's to know, so an id could be held here that no row shows.
 */
import type { TerminalHost } from '@open-tomato/rafa/core/output';
import type { Line, Message, Output } from '@open-tomato/rafa/ports';

import { messageLines, plainLine, sayTo, terminalHost } from '@open-tomato/rafa/core/output';

/** The row each id that is up shows, in the order the ids came up. */
type LiveRows = ReadonlyMap<string, Line>;

/** The live lines up on each terminal. */
const rowsByHost = new WeakMap<TerminalHost, LiveRows>();

/** The terminal `output` draws live lines on, or `null` when it draws none. */
function drawnOn(output: Output): TerminalHost | null {
  return output.say === undefined
    ? null
    : terminalHost();
}

/** The live lines up on `host`. */
function rowsOn(host: TerminalHost): LiveRows {
  return rowsByHost.get(host) ?? new Map();
}

/** Holds `row` as what `id` shows on `host`. */
function hold(host: TerminalHost, id: string, row: Line): void {
  rowsByHost.set(host, new Map(rowsOn(host)).set(id, row));
}

/** Takes `id` off the lines up on `host`. */
function release(host: TerminalHost, id: string): void {
  rowsByHost.set(host, new Map([...rowsOn(host)].filter(([other]) => other !== id)));
}

/** The message a terminal-only line is said as. Its id is its name, and no program reads it. */
function terminalOnly(id: string, row: Line): Message {
  return { name: id, data: {}, summary: plainLine(row), live: id, text: () => row };
}

/** `rows` cut in two: the blank ones it opens with, and the rest. */
function cutBlankRows(rows: readonly Line[]): readonly [above: readonly Line[], rest: readonly Line[]] {
  const first = rows.findIndex((row) => plainLine(row).trim() !== '');
  return first === -1
    ? [rows, []]
    : [rows.slice(0, first), rows.slice(first)];
}

/**
 * Says `message`, which may be live. On a terminal the blank rows a live
 * one opens with are printed above it, and its id is up until it is
 * settled. A message with no `live` id is handed on as it is everywhere.
 *
 * @param output - Where the loop writes.
 * @param message - The message: one with `live` opens or redraws that line, and one with `settled` as well ends it.
 */
export function sayLive(output: Output, message: Message): void {
  const host = drawnOn(output);
  const { name, data, live: id, settled } = message;
  if (host === null || id === undefined) {
    sayTo(output, message);
    return;
  }
  const [above, rest] = cutBlankRows(messageLines(message));
  if (above.length > 0) sayTo(output, { name, data, summary: '', text: () => above });
  if (settled === true) release(host, id);
  else if (rest[0] !== undefined) hold(host, id, rest[0]);
  sayTo(output, { ...message, text: () => rest });
}

/**
 * Shows `row` as the live line `id`, on a terminal alone. An id that is up
 * already is redrawn.
 *
 * @param output - Where the loop writes.
 * @param id - The live line, such as `loop.check`.
 * @param row - What it shows.
 */
export function openLive(output: Output, id: string, row: Line): void {
  const host = drawnOn(output);
  if (host === null) return;
  hold(host, id, row);
  sayTo(output, terminalOnly(id, row));
}

/**
 * Ends the live line `id` with `last`, which stays in its place, on a
 * terminal alone. It says nothing for an id that is not up, so an ending
 * may settle a line that another one already did.
 *
 * @param output - Where the loop writes.
 * @param id - The live line, opened by {@link openLive} or by a message.
 * @param last - The row that stays.
 */
export function settleLive(output: Output, id: string, last: Line): void {
  const host = drawnOn(output);
  if (host === null || !rowsOn(host).has(id)) return;
  release(host, id);
  sayTo(output, { ...terminalOnly(id, last), settled: true });
}

/**
 * Ends every live line that is still up, each with the row it shows, in
 * the order they came up. It says nothing when none is.
 *
 * @param output - Where the loop writes.
 */
export function settleAllLive(output: Output): void {
  const host = drawnOn(output);
  if (host === null) return;
  for (const [id, row] of rowsOn(host)) settleLive(output, id, row);
}
