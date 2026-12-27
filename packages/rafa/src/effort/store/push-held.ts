/**
 * The rows a push left out: reading the table `push_held`, and changing
 * which rows it lists.
 *
 * ## What the table holds
 *
 * Migration `push-scope` creates `push_held`, one row per row held back:
 *
 * | Column | Field | Holds |
 * | --- | --- | --- |
 * | `table_name` | `table` | the merged table the row is in |
 * | `local_seq` | `seq` | the row's `seq` in this store |
 * | `origin_store`, `origin_seq` | `origin` | the row's origin pair, null for a row that has none |
 * | `ref` | `ref` | the ref that holds the row, null when none was found |
 * | `held_since` | `heldSince` | when the row was first listed, ISO 8601 |
 *
 * A row is named by its table and `seq` alone, since a row an older
 * runtime wrote has no origin pair. The table is SQLite-only, outside
 * the port's row map, and `local` in `MERGE_RULES`, so it never leaves
 * the machine.
 *
 * ## One writer
 *
 * {@link updatePushHeld} is the only writer: one call lists rows and
 * removes rows in a single transaction, so the list never shows half of
 * what a push did. Inside a caller's transaction it is a savepoint of
 * it, and commits or rolls back with it.
 *
 *   - A row already listed keeps its `held_since` and takes the write's
 *     `ref` and origin pair, since another ref may hold it by now.
 *   - A row to remove that is not listed is passed over.
 *   - A row named both to list and to remove stays listed: a row held
 *     too long is a delay, and one dropped from the list is never looked
 *     at again.
 *
 * A row the table's own constraints refuse, such as one with a blank
 * table name or a `seq` that is no whole number, throws SQLite's error,
 * and nothing of the write is stored.
 *
 * ## A store without the table
 *
 * A store an older runtime left has no `push_held`.
 * {@link readPushHeld} answers none for it and creates nothing.
 * {@link updatePushHeld} over a handle throws there, with SQLite's own `no
 * such table: push_held`, once it has a row to list or to remove.
 *
 * ## The handle
 *
 * Both functions take an open handle, the one `withSqliteStore`
 * (`sqlite.ts`) gave the caller. {@link updatePushHeld} also takes the
 * path of a store file, for a package that holds no SQL and no handle. It
 * then opens the store through `withSqliteStore` as any write does, so a
 * store an older runtime left is brought forward first and gains the
 * table. A write naming no row opens nothing, and a path with no file is
 * refused, never made.
 */
import type { RowAddress } from './row-scope-resolve.js';
import type { Database } from 'bun:sqlite';

import { withSqliteStore } from './sqlite.js';

/** The pair a row carries from the store that first wrote it. */
export interface PushHeldOrigin {
  /** The id of that store. */
  readonly store: string;
  /** The row's `seq` there. */
  readonly seq: number;
}

/** One row to hold back. */
export interface HeldRow extends RowAddress {
  /** The row's origin pair, null when it has none. */
  readonly origin: PushHeldOrigin | null;
  /** The ref that holds the row, null when none was found. */
  readonly ref: string | null;
}

/** One row `push_held` lists. */
export interface PushHeldRow extends HeldRow {
  /** When the row was first listed, ISO 8601. */
  readonly heldSince: string;
}

/** One change of the list. */
export interface PushHeldWrite {
  /** The rows to list. */
  readonly hold: readonly HeldRow[];
  /** The rows to remove. */
  readonly release: readonly RowAddress[];
  /** When the rows of `hold` were held; a row already listed keeps its own time. */
  readonly heldAt: Date;
}

/** A row of the table as the reader's query answers it. */
interface StoredHeldRow {
  readonly table_name: string;
  readonly local_seq: number;
  readonly origin_store: string | null;
  readonly origin_seq: number | null;
  readonly ref: string | null;
  readonly held_since: string;
}

/** The insert; a row the table lists is absorbed, for {@link RELIST_ROW} to bring up to date. */
const LIST_ROW = `
  INSERT INTO push_held (table_name, local_seq, origin_store, origin_seq, ref, held_since)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (table_name, local_seq) DO NOTHING
`;

/**
 * The edit of a row already listed, all but its `held_since`. A statement
 * of its own and no upsert, since `merge-rules.sweep.test.ts` reads every
 * edit from source and cannot read an upsert's table.
 */
const RELIST_ROW = `
  UPDATE push_held SET origin_store = ?, origin_seq = ?, ref = ?
  WHERE table_name = ? AND local_seq = ?
`;

const REMOVE_ROW = 'DELETE FROM push_held WHERE table_name = ? AND local_seq = ?';

const LISTED_ROWS = `
  SELECT table_name, local_seq, origin_store, origin_seq, ref, held_since
  FROM push_held ORDER BY table_name, local_seq
`;

/** One text per row address, for a set of them. */
function addressKey({ table, seq }: RowAddress): string {
  return JSON.stringify([table, seq]);
}

/** Runs a checked write over `db`, in one transaction. */
function writeRows(db: Database, { hold, release, heldAt }: PushHeldWrite): void {
  const heldSince = heldAt.toISOString();
  const staying = new Set(hold.map(addressKey));
  const list = db.query<unknown, [string, number, string | null, number | null, string | null, string]>(LIST_ROW);
  const relist = db.query<unknown, [string | null, number | null, string | null, string, number]>(RELIST_ROW);
  const remove = db.query<unknown, [string, number]>(REMOVE_ROW);
  db.transaction(() => {
    for (const row of release) {
      if (!staying.has(addressKey(row))) remove.run(row.table, row.seq);
    }
    for (const { table, seq, origin, ref } of hold) {
      const store = origin?.store ?? null;
      const originSeq = origin?.seq ?? null;
      const added = list.run(table, seq, store, originSeq, ref, heldSince).changes;
      if (added === 0) relist.run(store, originSeq, ref, table, seq);
    }
  }).immediate();
}

/**
 * Lists the rows of `hold` in `store`, an open handle or the path of a
 * store file, and removes those of `release`, all of it or none. A row
 * already listed keeps the time it was first held.
 *
 * Throws, changing nothing, for a `heldAt` that is no valid date, for a
 * row the table refuses, for a handle on a store without the table, and
 * for a path no store can be opened at; a write naming no row does
 * nothing. See the module note.
 */
export function updatePushHeld(store: Database | string, write: PushHeldWrite): void {
  if (Number.isNaN(write.heldAt.getTime())) {
    throw new Error('effort store: push held write\'s heldAt is not a valid date; nothing written');
  }
  if (write.hold.length === 0 && write.release.length === 0) return;

  if (typeof store !== 'string') {
    writeRows(store, write);
    return;
  }
  withSqliteStore(store, 'write', false, (db) => {
    writeRows(db, write);
  });
}

/** Whether `db` holds the table `push_held`. */
function hasPushHeldTable(db: Database): boolean {
  return db.query<{ n: number }, []>(
    'SELECT count(*) AS n FROM sqlite_master WHERE type = \'table\' AND name = \'push_held\'',
  ).get()?.n === 1;
}

/** The origin pair of a stored row, null when it has none. */
function originOf({ origin_store: store, origin_seq: seq }: StoredHeldRow): PushHeldOrigin | null {
  return store === null || seq === null
    ? null
    : { store, seq };
}

/**
 * Every row the store `db` holds as left out of the push, by table name
 * and then by `seq`. Answers none for a store without the table and for
 * one with it empty, and writes nothing either way.
 */
export function readPushHeld(db: Database): readonly PushHeldRow[] {
  if (!hasPushHeldTable(db)) return [];
  return db.query<StoredHeldRow, []>(LISTED_ROWS)
    .all()
    .map((row) => ({
      table: row.table_name,
      seq: row.local_seq,
      origin: originOf(row),
      ref: row.ref,
      heldSince: row.held_since,
    }));
}
