/**
 * The device rows of a store: which device each store is on
 * (`store_devices`), what each device is called (`devices`), and the
 * device each session ran on, which is read through the two.
 *
 * {@link writeDevice} records the device this store is on now, with the
 * name in effect there. It is handed all three values and reads neither
 * the device record nor a setting. The readers answer ids and names as
 * they are stored; how a report draws them is the report's.
 *
 * ## The rows
 *
 * | Table | Column | Field | Holds |
 * | --- | --- | --- | --- |
 * | `store_devices` | `store_id` | `storeId` | a store's id, the `origin_store` its rows carry |
 * | `store_devices` | `device_id` | `deviceId` | the device that store was on |
 * | `devices` | `device_id` | `deviceId` | a device |
 * | `devices` | `name` | `name` | a name it had |
 * | both | `first_seen_at` | `firstSeenAt` | when a recording first wrote the row |
 * | both | `origin_store`, `origin_seq` | none | the store that wrote the row, and the row's own `seq` (`origins.ts`) |
 *
 * `seq` comes first, the append order, as in every table of the store.
 *
 * ## What one write adds
 *
 * Both tables are written in one transaction, under the write lock from
 * its start, so two recordings at one moment add each row once:
 *
 *   - A `store_devices` row for the store's id and for each id it
 *     carried before (`store-replaced.ts`), where this device is not
 *     linked to that id yet. Every id kept there was this file's on this
 *     machine, so the sessions written under one ran here as well.
 *   - A `devices` row, where this store has not recorded that name for
 *     this device yet. A row written under an id the store carried
 *     before counts as this store's. A row merged in from another store
 *     does not: two clones on one machine each record the name.
 *
 * So writing the same again adds nothing, and neither does a name taken
 * up again after another. No row is ever edited. A device with no name
 * is handed as null, and its links are written alone.
 *
 * A store with no id gets no row in either table: there is no id to link,
 * and nothing would say whose recording the name was.
 *
 * ## What is refused
 *
 * A blank device id, a name `cleanDeviceName` (`../../device/name.ts`)
 * would change, and a time that is no date are faults of the caller. Each
 * throws a `TypeError` naming the field, before the store is opened. The
 * name is not repeated, since it may hold what the cleaning removes.
 *
 * ## Reading
 *
 *   - **A store's device** is that of its newest row, by `first_seen_at`,
 *     then the origin pair, then `seq`. That is how a store moves to a
 *     new device id, after the record of a copied `~/.rafa/` was deleted
 *     and minted again. A store linked to a new id and then back to an
 *     old one keeps reading as the new one, since the old link is there
 *     already and adds no row.
 *   - **A device's names** are read newest first. Two stores record one
 *     name at two times, and the earliest of them is the name's. Two
 *     names first seen at one instant come in the order of their text. A
 *     name taken up again keeps its first place, so it does not come
 *     first.
 *   - **A session's device** is that of the store its `origin_store`
 *     names. A NULL there is a row the holding store wrote before it had
 *     an origin, so it reads as the holding store's device. Null is the
 *     answer when no row links that store to a device.
 *
 * Names come back as stored, and one from another machine is cleaned
 * again where it is drawn.
 *
 * A read opens the store file on a read-only connection of its own. A
 * path with no file, and a store an older runtime left without the
 * tables, answer nothing: no file is created, no migration applied and
 * no origin minted. A file that cannot be read as a store throws
 * SQLite's own error, and a test process is refused a store outside the
 * temporary directory, as at every other open (`location.ts`).
 *
 * ## Where the tables live, and in a merge
 *
 * In the SQLite store's file, created by the migration `devices` of
 * `SQLITE_MIGRATIONS`, whichever backend the `store` setting selects.
 * Neither is a kind of the port. Both are `merged` in `MERGE_RULES`,
 * append-only, and matched by the two columns above with `origin_store`.
 */
import { existsSync } from 'node:fs';

import { Database } from 'bun:sqlite';

import { cleanDeviceName } from '../../device/name.js';

import { nameProblem } from './calibrations.js';
import { guardTestProcess } from './location.js';
import { STAMPED_COLUMNS, stampedValues } from './origins.js';
import { activeStoreSettings } from './settings.js';
import { sqliteStorePath, writeSqliteStore } from './sqlite.js';
import { readStoreMeta } from './store-meta.js';
import { readReplacedStoreIds } from './store-replaced.js';

/** The device a store is on, as {@link readStoreDevices} answers it. */
export interface StoreDeviceRow {
  /** The store's id, the `origin_store` of the rows it writes. */
  readonly storeId: string;
  /** The device that store is on. */
  readonly deviceId: string;
  /** When a recording first wrote the link, as an ISO string. */
  readonly firstSeenAt: string;
}

/** One name of one device, as {@link readDeviceNames} answers it. */
export interface DeviceRow {
  readonly deviceId: string;
  /** The name as it is stored. Clean it before it is drawn. */
  readonly name: string;
  /** When any store first recorded the name for the device, as an ISO string. */
  readonly firstSeenAt: string;
}

/** What {@link writeDevice} records. */
export interface DeviceWrite {
  /** This machine's device id. */
  readonly deviceId: string;
  /** The name in effect, as `cleanDeviceName` answers it, or null for none. */
  readonly name: string | null;
  /** When the store is written, the `first_seen_at` of each row added. */
  readonly seenAt: Date;
}

/** What one write added. */
export interface DeviceWriteResult {
  /** The store's file. */
  readonly path: string;
  /** How many `store_devices` rows were added. */
  readonly storeDevices: number;
  /** How many `devices` rows were added: 1 for a name new to this store, else 0. */
  readonly devices: number;
}

/** Every write counts as having a row, so it opens the store as a write with rows does. */
const ROWS_PER_WRITE = 1;

/** A table a reader here needs the store to hold. */
type NeededTable = 'sessions' | 'store_meta' | 'devices' | 'store_devices';

/** Links the store `?1` to the device `?2`, unless a row links them, whichever store wrote it. */
const INSERT_LINK = `
  INSERT INTO store_devices (store_id, device_id, first_seen_at, ${STAMPED_COLUMNS})
  SELECT ?1, ?2, ?3, ${stampedValues('store_devices')}
  WHERE NOT EXISTS (SELECT 1 FROM store_devices WHERE store_id = ?1 AND device_id = ?2)
`;

/** Names the device `?1` `?2`, unless this store recorded that, under its id or one it carried before. */
const INSERT_NAME = `
  INSERT INTO devices (device_id, name, first_seen_at, ${STAMPED_COLUMNS})
  SELECT ?1, ?2, ?3, ${stampedValues('devices')}
  WHERE NOT EXISTS (
    SELECT 1 FROM devices
    WHERE device_id = ?1 AND name = ?2 AND origin_store IN (
      SELECT store_id FROM store_meta WHERE id = 1
      UNION ALL
      SELECT store_id FROM store_replaced
    )
  )
`;

/**
 * The newest link first. The time leads, and what follows gives two links
 * at one time the same order on every store that holds both.
 */
const NEWEST_LINK_FIRST = 'first_seen_at DESC, origin_store DESC, origin_seq DESC, seq DESC';

/** The newest link of each store. */
const SELECT_STORE_DEVICES = `
  SELECT store_id AS storeId, device_id AS deviceId, first_seen_at AS firstSeenAt
  FROM store_devices AS link
  WHERE seq = (
    SELECT seq FROM store_devices WHERE store_id = link.store_id ORDER BY ${NEWEST_LINK_FIRST} LIMIT 1
  )
  ORDER BY store_id
`;

/** Each name of each device at the earliest time a store recorded it, a device's newest name first. */
const SELECT_NAMES = `
  SELECT device_id AS deviceId, name, MIN(first_seen_at) AS firstSeenAt
  FROM devices
  GROUP BY device_id, name
  ORDER BY device_id, MIN(first_seen_at) DESC, name
`;

/** Each session with the device of the store that wrote its row, in append order. */
const SELECT_SESSION_DEVICES = `
  SELECT session_id AS sessionId, (
    SELECT device_id FROM store_devices
    WHERE store_id = COALESCE(sessions.origin_store, (SELECT store_id FROM store_meta WHERE id = 1))
    ORDER BY ${NEWEST_LINK_FIRST} LIMIT 1
  ) AS deviceId
  FROM sessions
  ORDER BY seq
`;

/** Throws unless the tables can hold `write`, naming the field. */
function checkWrite({ deviceId, name, seenAt }: DeviceWrite): void {
  const refuse = (field: keyof DeviceWrite, problem: string): never => {
    throw new TypeError(`effort store: device.${field} ${problem}; nothing written`);
  };
  const idProblem = nameProblem(deviceId);
  if (idProblem !== null) refuse('deviceId', idProblem);
  if (name !== null && cleanDeviceName(name) !== name) refuse('name', 'is not a name as cleanDeviceName answers one');
  if (Number.isNaN(seenAt.getTime())) refuse('seenAt', 'is not a valid date');
}

/** Adds the rows `write` calls for to the store `db` holds, in the caller's transaction. */
function insertDevice(db: Database, { deviceId, name, seenAt }: DeviceWrite): Omit<DeviceWriteResult, 'path'> {
  const storeId = readStoreMeta(db)?.storeId;
  if (storeId === undefined) return { storeDevices: 0, devices: 0 };

  const at = seenAt.toISOString();
  const link = db.query<unknown, [string, string, string]>(INSERT_LINK);
  const heldIds = [storeId, ...readReplacedStoreIds(db).map((replaced) => replaced.storeId)];
  const storeDevices = heldIds.reduce((added, id) => added + link.run(id, deviceId, at).changes, 0);
  const devices = name === null
    ? 0
    : db.query<unknown, [string, string, string]>(INSERT_NAME).run(deviceId, name, at).changes;
  return { storeDevices, devices };
}

/**
 * Records that this store is on the device `write.deviceId`, called
 * `write.name`, adding only the rows it lacks; see the module note for
 * which those are. Creates the store when it does not exist, as every
 * writer outside the port does.
 *
 * Throws a `TypeError` naming the field, having opened nothing, for a
 * value the tables cannot hold, and the store's own refusal of a schema
 * past this rafa's version.
 *
 * @example
 * writeDevice(repoRoot, { deviceId, name: 'laptop', seenAt: new Date() });
 */
export function writeDevice(repoRoot: string, write: DeviceWrite): DeviceWriteResult {
  checkWrite(write);
  const path = sqliteStorePath(repoRoot);
  const added = writeSqliteStore(
    path,
    ROWS_PER_WRITE,
    { storeDevices: 0, devices: 0 },
    (db) => db.transaction(() => insertDevice(db, write)).immediate(),
  );
  return { path, ...added };
}

/** Whether `db` holds every one of `tables`. */
function holdsTables(db: Database, tables: readonly NeededTable[]): boolean {
  const held = db.query<{ name: string }, []>('SELECT name FROM sqlite_master WHERE type = \'table\'')
    .all()
    .map(({ name }) => name);
  return tables.every((table) => held.includes(table));
}

/**
 * What `sql` answers over the store under `repoRoot`, or no row when it
 * has no file or lacks one of `tables`. Writes nothing.
 */
function readRows<Row>(repoRoot: string, tables: readonly NeededTable[], sql: string): readonly Row[] {
  const path = sqliteStorePath(repoRoot);
  if (!existsSync(path)) return [];
  guardTestProcess(path);

  const db = new Database(path, { readonly: true });
  try {
    db.run(`PRAGMA busy_timeout = ${String(activeStoreSettings().busyTimeoutMs)}`);
    return holdsTables(db, tables)
      ? db.query<Row, []>(sql).all()
      : [];
  } finally {
    db.close();
  }
}

/**
 * The device each store is on, by store id. A store no row names has no
 * entry. See the module note for which row wins, and for what a missing
 * store answers.
 */
export function readStoreDevices(repoRoot: string): ReadonlyMap<string, StoreDeviceRow> {
  const rows = readRows<StoreDeviceRow>(repoRoot, ['store_devices'], SELECT_STORE_DEVICES);
  return new Map(rows.map((row) => [row.storeId, row]));
}

/**
 * The names each device had, by device id, its newest first. A device no
 * row names has no entry, so every list holds a name.
 */
export function readDeviceNames(repoRoot: string): ReadonlyMap<string, readonly DeviceRow[]> {
  const rows = readRows<DeviceRow>(repoRoot, ['devices'], SELECT_NAMES);
  const deviceIds = [...new Set(rows.map(({ deviceId }) => deviceId))];
  return new Map(deviceIds.map((id) => [id, rows.filter(({ deviceId }) => deviceId === id)]));
}

/**
 * The device each stored session ran on, by session id, in the order the
 * sessions were appended: null for one whose store no row links to a
 * device. Empty when the store has no file or lacks the tables, where no
 * session's device is known.
 */
export function readSessionDevices(repoRoot: string): ReadonlyMap<string, string | null> {
  const rows = readRows<{ sessionId: string; deviceId: string | null }>(
    repoRoot,
    ['sessions', 'store_meta', 'store_devices'],
    SELECT_SESSION_DEVICES,
  );
  return new Map(rows.map(({ sessionId, deviceId }) => [sessionId, deviceId]));
}
