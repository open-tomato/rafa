/**
 * The hubs a store was joined to: reading the record for one hub from
 * the table `hub_adoption`, and writing it.
 *
 * ## What the table holds
 *
 * Migration `hub-adoption` creates `hub_adoption`, one row per hub:
 *
 * | Column | Field | Holds |
 * | --- | --- | --- |
 * | `hub_id` | `hubId` | the id the hub answers for itself, the primary key |
 * | `project` | `project` | the project the store syncs as there |
 * | `key_name` | `keyName` | the name of the key it was joined with, null when none is known |
 * | `adopted_at` | `adoptedAt` | when it was joined, an ISO string |
 *
 * The table never holds a hub's address or a key's value. Like
 * `store_replaced` it is SQLite-only, outside the port's row map, and
 * `local` in `MERGE_RULES`, so it never leaves the machine. A copy of
 * the store file carries the rows inside it until its first write, whose
 * mint empties the table for another host or path and keeps it for the
 * same store moved or restored (`store-meta.ts`).
 *
 * ## Reading
 *
 * {@link readHubAdoption} takes the path of a store file and opens a
 * read-only connection of its own, so it creates no file, applies no
 * migration and mints no origin. Null is its answer for a path with no
 * file, for a store an older runtime left without the table, and for one
 * joined to other hubs only: none of the three was joined to this hub.
 * A file that exists and cannot be read throws SQLite's own error, since
 * it is no evidence either way.
 *
 * ## Writing
 *
 * {@link recordHubAdoption} opens the store through `writeSqliteStore`
 * (`sqlite.ts`) as any write does, so a path with no file gains a store,
 * and a store an older runtime left is brought forward and gains the
 * table. A second record for one hub replaces the first whole, its key
 * name and time included, and leaves the other hubs' rows alone. It is
 * an `INSERT OR REPLACE` and no upsert, since
 * `merge-rules.sweep.test.ts` reads every edit from source and cannot
 * read an upsert's table.
 */
import { existsSync } from 'node:fs';

import { Database } from 'bun:sqlite';

import { activeStoreSettings } from './settings.js';
import { writeSqliteStore } from './sqlite.js';

/** One hub a store was joined to. */
export interface HubAdoption {
  /** The id the hub answers for itself. */
  readonly hubId: string;
  /** The project the store syncs as on that hub. */
  readonly project: string;
  /** The name of the key the store was joined with, never its value; null when none is known. */
  readonly keyName: string | null;
  /** When the store was joined, as an ISO string. */
  readonly adoptedAt: string;
}

/** One adoption to record. */
export interface HubAdoptionWrite extends Omit<HubAdoption, 'adoptedAt'> {
  /** When the store was joined. */
  readonly adoptedAt: Date;
}

/** A row as SQLite answers it. */
interface HubAdoptionColumns {
  readonly hub_id: string;
  readonly project: string;
  readonly key_name: string | null;
  readonly adopted_at: string;
}

const RECORD_ROW = `
  INSERT OR REPLACE INTO hub_adoption (hub_id, project, key_name, adopted_at)
  VALUES (?, ?, ?, ?)
`;

/** Whether `db` holds the table `hub_adoption`. */
function hasHubAdoptionTable(db: Database): boolean {
  return db.query<{ n: number }, []>(
    'SELECT count(*) AS n FROM sqlite_master WHERE type = \'table\' AND name = \'hub_adoption\'',
  ).get()?.n === 1;
}

/**
 * The record of the store file at `path` having been joined to the hub
 * `hubId`, or null when the path has no file, the store has no
 * `hub_adoption` table, or it holds no row for that hub. Writes nothing.
 * Throws SQLite's own error when a file there cannot be read as a store.
 */
export function readHubAdoption(path: string, hubId: string): HubAdoption | null {
  if (!existsSync(path)) return null;

  const db = new Database(path, { readonly: true });
  try {
    db.run(`PRAGMA busy_timeout = ${String(activeStoreSettings().busyTimeoutMs)}`);
    if (!hasHubAdoptionTable(db)) return null;
    const row = db.query<HubAdoptionColumns, [string]>(
      'SELECT hub_id, project, key_name, adopted_at FROM hub_adoption WHERE hub_id = ?',
    ).get(hubId);
    if (row === null) return null;
    return { hubId: row.hub_id, project: row.project, keyName: row.key_name, adoptedAt: row.adopted_at };
  } finally {
    db.close();
  }
}

/** Throws when the table would refuse `adoption`, naming the field and never its value. */
function assertRecordable({ hubId, project, keyName, adoptedAt }: HubAdoptionWrite): void {
  const blank = Object.entries({ hubId, project, keyName }).find(([, value]) => value === '');
  if (blank !== undefined) {
    throw new Error(`effort store: hub adoption's ${blank[0]} is empty; nothing written`);
  }
  if (Number.isNaN(adoptedAt.getTime())) {
    throw new Error('effort store: hub adoption\'s adoptedAt is not a valid date; nothing written');
  }
}

/**
 * Records in the store file at `path` that it was joined to
 * `adoption.hubId`, replacing the row an earlier adoption by that hub
 * left. Makes the store when the path has no file. Throws, opening
 * nothing, for an empty hub id, project or key name and for a time that
 * is no valid date.
 */
export function recordHubAdoption(path: string, adoption: HubAdoptionWrite): void {
  assertRecordable(adoption);
  const { hubId, project, keyName, adoptedAt } = adoption;
  writeSqliteStore(path, 1, undefined, (db) => {
    db.query<unknown, [string, string, string | null, string]>(RECORD_ROW)
      .run(hubId, project, keyName, adoptedAt.toISOString());
  });
}
