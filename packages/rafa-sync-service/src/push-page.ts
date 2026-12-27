/**
 * One push's page: the rows it sends, the cursor it writes, and the
 * changes it makes to the list of held rows.
 *
 * {@link pushPage} takes what core's `selectPushRows` answered for a
 * store and a push cursor, and works out the page. It reads and writes
 * nothing: the push (`sync.ts`) sends the page, and makes its changes
 * once the hub has taken it.
 *
 * ## The rows
 *
 * Tables come in the selection's order. Within a table the released rows
 * come first, then the public rows past the cursor, so each table is in
 * `seq` order. A `limit` keeps the first rows of that whole order, the
 * released ones counted, as the hub cuts a pull page.
 *
 * ## The cursor
 *
 * | The table | Its cursor |
 * | --- | --- |
 * | sent every public row it had, or had none | the selection's, past its held rows too |
 * | was cut, with a row past the cursor kept | that of the last such row |
 * | was cut before any row past the cursor | the push cursor's |
 *
 * A released row is at or below the push cursor and never moves it, so
 * no cursor goes back.
 *
 * ## The list
 *
 *   - `hold` names each held row the page's cursor passes. One it does
 *     not reach is read again by the next push, and one already below the
 *     push cursor is on the list from the push that passed it.
 *   - `release` names each listed row the page carries, whether or not it
 *     was past the cursor, and each listed row its table no longer holds.
 *     A listed row the cut left behind stays on the list.
 *
 * A conflicted row is left out of the payload after the page is cut
 * (`conflicted.ts`), so a listed one still leaves the list: like one past
 * the cursor, it is never resent.
 *
 * ## The problem
 *
 * `problem` is git's failure, for the push to answer, and null when the
 * selection holds no row: a git that failed then kept nothing back.
 */
import type { HeldRow, PushSelection, RowAddress, WireCursor, WirePayload, WireRow } from '@open-tomato/rafa/store';

import { WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';

/** What one push sends, and what it changes once the hub has taken it; see the module note. */
export interface PushPage {
  /** The rows to send, with the cursor to write once they were taken. */
  readonly payload: WirePayload;
  /** The held rows that cursor passes, to list. */
  readonly hold: readonly HeldRow[];
  /** The listed rows to take off the list. */
  readonly release: readonly RowAddress[];
  /** Why git could not say what is on `origin`, with rows held; null otherwise. */
  readonly problem: string | null;
}

/** One table's part of a page. */
interface TablePage {
  readonly table: string;
  readonly rows: readonly WireRow[];
  readonly cursor: number;
}

/** The rows `payload` carries, across its tables. */
export function rowsIn(payload: WirePayload): number {
  return Object.values(payload.tables).reduce((total, rows) => total + rows.length, 0);
}

/** The first `room` public rows of `table`, with the cursor past them; see the module note. */
function pageOf(selection: PushSelection, table: string, since: number, room: number): TablePage {
  const waiting = [...selection.releasedRows[table] ?? [], ...selection.publicRows[table] ?? []];
  if (waiting.length <= room) return { table, rows: Object.freeze(waiting), cursor: selection.cursor[table] ?? since };
  const rows = Object.freeze(waiting.slice(0, room));
  return { table, rows, cursor: Math.max(since, Number(rows.at(-1)?.seq ?? 0)) };
}

/** The page of `selection`, read past `since`, that holds its first `limit` public rows, every one when left out. */
export function pushPage(selection: PushSelection, since: WireCursor, limit: number = Number.POSITIVE_INFINITY): PushPage {
  let room = limit;
  const pages = Object.keys(selection.publicRows).map((table) => {
    const page = pageOf(selection, table, since[table] ?? 0, room);
    room -= page.rows.length;
    return page;
  });
  const cursor: WireCursor = Object.freeze({
    ...selection.cursor,
    ...Object.fromEntries(pages.map((page) => [page.table, page.cursor])),
  });
  const sent = pages.flatMap(({ table, rows }) => rows.map((row): RowAddress => ({ table, seq: Number(row.seq) })));

  return Object.freeze({
    payload: Object.freeze({
      format: WIRE_FORMAT,
      version: WIRE_VERSION,
      migrations: selection.migrations,
      tables: Object.freeze(Object.fromEntries(pages.map(({ table, rows }) => [table, rows]))),
      cursor,
    }),
    hold: Object.freeze(selection.held.filter(({ table, seq }) => seq > (since[table] ?? 0) && seq <= (cursor[table] ?? 0))),
    release: Object.freeze([
      ...sent.filter(({ table, seq }) => selection.listed.get(table)?.has(seq) === true),
      ...selection.gone,
    ]),
    problem: selection.held.length === 0
      ? null
      : selection.problem,
  });
}
