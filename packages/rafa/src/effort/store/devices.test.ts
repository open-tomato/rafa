/**
 * Tests for the device rows' writer and readers.
 *
 * Every store sits under a fresh temporary repo root, and the disk is
 * real; none opens `.rafa/effort/` of this checkout, and none reads a
 * device record. A store that has to have an id is minted first through
 * `withSqliteStore`, with the project and the store id injected. What a
 * write left is read through `bun:sqlite` directly, with the columns
 * named here, and a row another store wrote is planted the same way. The
 * tables' own CHECKs and indexes are read in `devices-migration.test.ts`,
 * and the origin pair of every writer in `origins.test.ts`.
 */
import type { DeviceWrite } from './devices.js';

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { bringForward } from './bring-forward.js';
import { readDeviceNames, readSessionDevices, readStoreDevices, writeDevice } from './devices.js';
import { SQLITE_MIGRATIONS } from './migrations.js';
import { sqliteStorePath, withSqliteStore } from './sqlite.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-devices-')));
let planted = 0;

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const LAPTOP = '1a2b3c4d-0000-4000-8000-000000000001';
const STUDIO = '5e6f7a8b-0000-4000-8000-000000000002';

/** Three times, each later than the one before. */
const FIRST = '2026-12-30T10:00:00.000Z';
const SECOND = '2026-12-30T11:00:00.000Z';
const THIRD = '2026-12-30T12:00:00.000Z';

/** A repo root of its own, not yet on disk, so no case sees another's. */
function freshRoot(): string {
  planted += 1;
  return join(tempBase, `root-${String(planted)}`);
}

/** Opens the store under `root` for a write, minting `storeId` when a mint is due. */
function openAs(root: string, storeId: string, create: boolean): void {
  withSqliteStore(sqliteStorePath(root), 'write', create, () => undefined, {
    readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
    newStoreId: () => storeId,
  });
}

/** A fresh root whose store is minted as `storeId`. */
function mintedRoot(storeId = 'store-a'): string {
  const root = freshRoot();
  openAs(root, storeId, true);
  return root;
}

/** Puts a backup of the store under `root` back over it, which has its next write mint `storeId`. */
function restoreAs(root: string, storeId: string): void {
  const path = sqliteStorePath(root);
  copyFileSync(path, `${path}.bak`);
  renameSync(`${path}.bak`, path);
  openAs(root, storeId, false);
}

/** What `sql` answers on the store under `root`, on a connection of its own. */
function rowsOf(root: string, sql: string): Record<string, unknown>[] {
  const db = new Database(sqliteStorePath(root), { readonly: true });
  try {
    return db.query<Record<string, unknown>, []>(sql).all();
  } finally {
    db.close();
  }
}

/** Every link the store holds, as store, device, time and recording store. */
function linksOf(root: string): unknown[][] {
  return rowsOf(root, 'SELECT store_id, device_id, first_seen_at, origin_store FROM store_devices ORDER BY seq')
    .map((row) => Object.values(row));
}

/** Every name the store holds, as device, name, time and recording store. */
function namesOf(root: string): unknown[][] {
  return rowsOf(root, 'SELECT device_id, name, first_seen_at, origin_store FROM devices ORDER BY seq')
    .map((row) => Object.values(row));
}

/** The names `readDeviceNames` answers for one device, in its order. */
function namesRead(root: string, deviceId: string): string[] {
  return (readDeviceNames(root).get(deviceId) ?? []).map(({ name }) => name);
}

/** Runs one statement on the store under `root`, the module uninvolved. */
function plant(root: string, sql: string, values: readonly (string | number | null)[] = []): void {
  const db = new Database(sqliteStorePath(root));
  try {
    db.query(sql).run(...values);
  } finally {
    db.close();
  }
}

/** Plants a link as a merge brings one in, recorded by the store `origin`. */
function plantLink(root: string, storeId: string, deviceId: string, at: string, origin: string | null, originSeq: number | null): void {
  plant(
    root,
    'INSERT INTO store_devices (store_id, device_id, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
    [storeId, deviceId, at, origin, originSeq],
  );
}

/** Plants a name as a merge brings one in, recorded by the store `origin`. */
function plantName(root: string, deviceId: string, name: string, at: string, origin: string, originSeq: number): void {
  plant(
    root,
    'INSERT INTO devices (device_id, name, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
    [deviceId, name, at, origin, originSeq],
  );
}

/** Plants a session row written by the store `origin`, or before origins for null. */
function plantSession(root: string, sessionId: string, origin: string | null, originSeq: number | null): void {
  plant(
    root,
    'INSERT INTO sessions (session_id, row_json, origin_store, origin_seq) VALUES (?, ?, ?, ?)',
    [sessionId, JSON.stringify({ sessionId }), origin, originSeq],
  );
}

/** A recording of the laptop, with `overrides` laid over it. */
function recording(overrides: Partial<DeviceWrite> = {}): DeviceWrite {
  return { deviceId: LAPTOP, name: 'laptop', seenAt: new Date(FIRST), ...overrides };
}

describe('writeDevice, refusing', () => {
  it.each([
    ['a blank device id', { deviceId: ' ' }, '.deviceId is blank'],
    ['no device id', { deviceId: null as unknown as string }, '.deviceId is missing'],
    ['a blank name', { name: '' }, '.name is not a name'],
    ['a name over two lines', { name: 'my\nlaptop' }, '.name is not a name'],
    ['a name holding an escape code', { name: '\u001b[31mlaptop' }, '.name is not a name'],
    ['a name past the limit', { name: 'a'.repeat(65) }, '.name is not a name'],
    ['a time that is no date', { seenAt: new Date('never') }, '.seenAt is not a valid date'],
  ] as const)('refuses %s, opening nothing', (_name, overrides, words) => {
    const root = freshRoot();
    const write = (): unknown => writeDevice(root, recording(overrides));

    expect(write).toThrow(TypeError);
    expect(write).toThrow(`effort store: device${words}`);
    expect(write).toThrow('; nothing written');
    expect(existsSync(root)).toBe(false);
  });

  it('does not repeat a name it refuses', () => {
    let message = '';
    try {
      writeDevice(freshRoot(), recording({ name: 'lap\u202Etop' }));
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain('device.name');
    expect(message).not.toContain('top');
  });

  it('takes a name at the limit (control)', () => {
    expect(writeDevice(mintedRoot(), recording({ name: 'a'.repeat(64) })).devices).toBe(1);
  });

  it('writes neither table when one of the two inserts fails', () => {
    const root = mintedRoot();
    plant(root, 'CREATE TRIGGER no_names BEFORE INSERT ON devices BEGIN SELECT RAISE(ABORT, \'planted\'); END');

    expect(() => writeDevice(root, recording())).toThrow('planted');
    expect(linksOf(root)).toEqual([]);

    // The link alone lands, so the insert before the failing one was real.
    expect(writeDevice(root, recording({ name: null })).storeDevices).toBe(1);
  });
});

describe('writeDevice', () => {
  it('links the store to the device and records the name, every column of both rows', () => {
    const root = mintedRoot();

    expect(writeDevice(root, recording())).toEqual({ path: sqliteStorePath(root), storeDevices: 1, devices: 1 });

    expect(rowsOf(root, 'SELECT * FROM store_devices')).toEqual([
      { seq: 1, store_id: 'store-a', device_id: LAPTOP, first_seen_at: FIRST, origin_store: 'store-a', origin_seq: 1 },
    ]);
    expect(rowsOf(root, 'SELECT * FROM devices')).toEqual([
      { seq: 1, device_id: LAPTOP, name: 'laptop', first_seen_at: FIRST, origin_store: 'store-a', origin_seq: 1 },
    ]);
  });

  it('adds no row for a replay, and keeps the first time', () => {
    const root = mintedRoot();
    writeDevice(root, recording());

    expect(writeDevice(root, recording({ seenAt: new Date(SECOND) }))).toEqual({ path: sqliteStorePath(root), storeDevices: 0, devices: 0 });
    expect(linksOf(root)).toEqual([['store-a', LAPTOP, FIRST, 'store-a']]);
    expect(namesOf(root)).toEqual([[LAPTOP, 'laptop', FIRST, 'store-a']]);
  });

  it('links a device with no name, and records the name once it has one', () => {
    const root = mintedRoot();

    expect(writeDevice(root, recording({ name: null }))).toMatchObject({ storeDevices: 1, devices: 0 });
    expect(namesOf(root)).toEqual([]);
    expect(writeDevice(root, recording())).toMatchObject({ storeDevices: 0, devices: 1 });
  });

  it('adds one row for a new name, and none for a name taken up again', () => {
    const root = mintedRoot();
    writeDevice(root, recording());

    expect(writeDevice(root, recording({ name: 'studio', seenAt: new Date(SECOND) }))).toMatchObject({ storeDevices: 0, devices: 1 });
    expect(writeDevice(root, recording({ seenAt: new Date(THIRD) }))).toMatchObject({ storeDevices: 0, devices: 0 });

    expect(namesOf(root)).toEqual([[LAPTOP, 'laptop', FIRST, 'store-a'], [LAPTOP, 'studio', SECOND, 'store-a']]);
    // The limit the module note states: the name taken up again does not come first.
    expect(namesRead(root, LAPTOP)).toEqual(['studio', 'laptop']);
  });

  it('gives the store to a new device id, whose newer link is the one read', () => {
    const root = mintedRoot();
    writeDevice(root, recording());
    expect(readStoreDevices(root).get('store-a')?.deviceId).toBe(LAPTOP);

    expect(writeDevice(root, recording({ deviceId: STUDIO, seenAt: new Date(SECOND) }))).toMatchObject({ storeDevices: 1, devices: 1 });

    expect(linksOf(root)).toEqual([['store-a', LAPTOP, FIRST, 'store-a'], ['store-a', STUDIO, SECOND, 'store-a']]);
    expect([...readStoreDevices(root).values()]).toEqual([{ storeId: 'store-a', deviceId: STUDIO, firstSeenAt: SECOND }]);
  });

  it('links each id the store carried before the first write', () => {
    const root = mintedRoot('store-a');
    restoreAs(root, 'store-b');
    restoreAs(root, 'store-c');

    expect(writeDevice(root, recording())).toMatchObject({ storeDevices: 3, devices: 1 });

    // The store's own id first, then the replaced ones, the earliest first.
    expect(linksOf(root)).toEqual([
      ['store-c', LAPTOP, FIRST, 'store-c'],
      ['store-a', LAPTOP, FIRST, 'store-c'],
      ['store-b', LAPTOP, FIRST, 'store-c'],
    ]);
  });

  it('adds the new id alone when the id is replaced after the first write', () => {
    const root = mintedRoot('store-a');
    writeDevice(root, recording());
    restoreAs(root, 'store-b');

    expect(writeDevice(root, recording({ seenAt: new Date(SECOND) }))).toMatchObject({ storeDevices: 1, devices: 0 });

    expect(linksOf(root)).toEqual([['store-a', LAPTOP, FIRST, 'store-a'], ['store-b', LAPTOP, SECOND, 'store-b']]);
    expect(namesOf(root)).toEqual([[LAPTOP, 'laptop', FIRST, 'store-a']]);
    expect(writeDevice(root, recording({ seenAt: new Date(THIRD) }))).toMatchObject({ storeDevices: 0, devices: 0 });
  });

  it('gives a new device id the replaced ids too', () => {
    const root = mintedRoot('store-a');
    writeDevice(root, recording());
    restoreAs(root, 'store-b');
    writeDevice(root, recording({ seenAt: new Date(SECOND) }));

    expect(writeDevice(root, recording({ deviceId: STUDIO, seenAt: new Date(THIRD) }))).toMatchObject({ storeDevices: 2 });

    expect([...readStoreDevices(root)].map(([storeId, { deviceId }]) => [storeId, deviceId])).toEqual([['store-a', STUDIO], ['store-b', STUDIO]]);
  });

  it('records a name another store recorded for the same device, since that row is not its own', () => {
    const root = mintedRoot();
    plantName(root, LAPTOP, 'laptop', SECOND, 'store-z', 1);

    expect(writeDevice(root, recording())).toMatchObject({ devices: 1 });

    expect(namesOf(root).map(([, , at, origin]) => [at, origin])).toEqual([[SECOND, 'store-z'], [FIRST, 'store-a']]);
  });

  it('writes neither table for a store with no id', () => {
    const root = freshRoot();

    expect(writeDevice(root, recording())).toEqual({ path: sqliteStorePath(root), storeDevices: 0, devices: 0 });

    expect(rowsOf(root, 'SELECT store_id FROM store_meta')).toEqual([]);
    expect(linksOf(root)).toEqual([]);
    expect(namesOf(root)).toEqual([]);
  });
});

describe('readStoreDevices', () => {
  it('answers each store its newest link, however the rows were appended', () => {
    const root = mintedRoot();
    plantLink(root, 'store-b', STUDIO, THIRD, 'store-b', 2);
    plantLink(root, 'store-b', LAPTOP, SECOND, 'store-b', 1);
    writeDevice(root, recording());

    expect([...readStoreDevices(root)]).toEqual([
      ['store-a', { storeId: 'store-a', deviceId: LAPTOP, firstSeenAt: FIRST }],
      ['store-b', { storeId: 'store-b', deviceId: STUDIO, firstSeenAt: THIRD }],
    ]);
  });

  it.each([
    ['in one order', [[LAPTOP, 1], [STUDIO, 2]]],
    ['in the other', [[STUDIO, 2], [LAPTOP, 1]]],
  ] as const)('settles two links at one time by the origin pair, appended %s', (_name, links) => {
    const root = mintedRoot();
    for (const [deviceId, originSeq] of links) plantLink(root, 'store-b', deviceId, FIRST, 'store-b', originSeq);

    expect(readStoreDevices(root).get('store-b')?.deviceId).toBe(STUDIO);
  });
});

describe('readDeviceNames', () => {
  it('answers a device\'s names newest first, each at the earliest time a store recorded it', () => {
    const root = mintedRoot();
    plantName(root, LAPTOP, 'laptop', THIRD, 'store-b', 1);
    plantName(root, LAPTOP, 'studio', SECOND, 'store-b', 2);
    plantName(root, STUDIO, 'laptop', SECOND, 'store-c', 1);
    writeDevice(root, recording());

    // By its later row `laptop` would come first.
    expect([...readDeviceNames(root)]).toEqual([
      [LAPTOP, [
        { deviceId: LAPTOP, name: 'studio', firstSeenAt: SECOND },
        { deviceId: LAPTOP, name: 'laptop', firstSeenAt: FIRST },
      ]],
      [STUDIO, [{ deviceId: STUDIO, name: 'laptop', firstSeenAt: SECOND }]],
    ]);
  });

  it('orders two names first seen at one instant by their text', () => {
    const root = mintedRoot();
    plantName(root, LAPTOP, 'studio', FIRST, 'store-b', 1);
    plantName(root, LAPTOP, 'laptop', FIRST, 'store-b', 2);

    expect(namesRead(root, LAPTOP)).toEqual(['laptop', 'studio']);
  });

  it('answers a name from another machine as it is stored', () => {
    const root = mintedRoot();
    plantName(root, STUDIO, 'my\nstudio', FIRST, 'store-b', 1);

    expect(namesRead(root, STUDIO)).toEqual(['my\nstudio']);
  });
});

describe('readSessionDevices', () => {
  it('reads a NULL origin as the holding store\'s device, and an origin with no link as null', () => {
    const root = mintedRoot();
    plantSession(root, 's-before', null, null);
    plantSession(root, 's-own', 'store-a', 2);
    plantSession(root, 's-other', 'store-b', 1);
    plantSession(root, 's-unknown', 'store-z', 1);
    plantLink(root, 'store-b', STUDIO, FIRST, 'store-b', 1);
    writeDevice(root, recording());

    expect([...readSessionDevices(root)]).toEqual([
      ['s-before', LAPTOP],
      ['s-own', LAPTOP],
      ['s-other', STUDIO],
      ['s-unknown', null],
    ]);
  });

  it('reads the sessions written under a replaced id as this device\'s', () => {
    const root = mintedRoot('store-a');
    plantSession(root, 's-1', 'store-a', 1);
    restoreAs(root, 'store-b');
    writeDevice(root, recording());

    expect([...readSessionDevices(root)]).toEqual([['s-1', LAPTOP]]);
  });

  it('follows a store to the device that took it over', () => {
    const root = mintedRoot();
    plantSession(root, 's-1', 'store-a', 1);
    plantSession(root, 's-before', null, null);
    writeDevice(root, recording());
    writeDevice(root, recording({ deviceId: STUDIO, seenAt: new Date(SECOND) }));

    expect([...readSessionDevices(root).values()]).toEqual([STUDIO, STUDIO]);
  });

  it('answers null for every session of a store no device was recorded in, and of one with no id', () => {
    const minted = mintedRoot();
    const unminted = freshRoot();
    writeDevice(unminted, recording());
    for (const root of [minted, unminted]) plantSession(root, 's-before', null, null);

    expect([...readSessionDevices(minted)]).toEqual([['s-before', null]]);
    expect([...readSessionDevices(unminted)]).toEqual([['s-before', null]]);
  });
});

/** Every reader, by name, answering how many entries it read. */
const READERS = [
  ['readStoreDevices', (root: string) => readStoreDevices(root).size],
  ['readDeviceNames', (root: string) => readDeviceNames(root).size],
  ['readSessionDevices', (root: string) => readSessionDevices(root).size],
] as const;

describe.each(READERS)('%s, over a store that is not there or is older', (_name, sizeOf) => {
  it('answers nothing with no store file, and creates none', () => {
    const root = freshRoot();

    expect(sizeOf(root)).toBe(0);
    expect(existsSync(root)).toBe(false);
  });

  it('answers nothing for a store without the tables, and leaves its bytes', () => {
    const root = freshRoot();
    const path = sqliteStorePath(root);
    mkdirSync(dirname(path), { recursive: true });
    const db = new Database(path, { readwrite: true, create: true });
    const before = SQLITE_MIGRATIONS.slice(0, SQLITE_MIGRATIONS.findIndex(({ id }) => id === 'devices'));
    try {
      bringForward(db, path, 'write', 'open', { migrations: before });
    } finally {
      db.close();
    }
    plantSession(root, 's-1', null, null);
    const bytes = readFileSync(path);

    expect(sizeOf(root)).toBe(0);
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(dirname(path))).toEqual(['effort.sqlite']);

    // The next write brings the tables, and the same reader then answers.
    openAs(root, 'store-a', false);
    writeDevice(root, recording());
    expect(sizeOf(root)).toBe(1);
  });

  it('writes nothing over a store that holds rows', () => {
    const root = mintedRoot();
    plantSession(root, 's-1', null, null);
    writeDevice(root, recording());
    const bytes = readFileSync(sqliteStorePath(root));

    expect(sizeOf(root)).toBe(1);
    expect(readFileSync(sqliteStorePath(root)).equals(bytes)).toBe(true);
  });

  it('refuses a test process a store outside the temporary directory', () => {
    const root = mintedRoot();
    const before = process.env.TMPDIR;
    process.env.TMPDIR = join(tempBase, 'elsewhere');
    try {
      expect(() => sizeOf(root)).toThrow('a test opens stores under tmpdir() only');
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
    }
    expect(sizeOf(root)).toBe(0);
  });

  it('throws for a file that is no store', () => {
    const root = freshRoot();
    mkdirSync(dirname(sqliteStorePath(root)), { recursive: true });
    writeFileSync(sqliteStorePath(root), 'not a database, and long enough to be read as a header by SQLite');

    expect(() => sizeOf(root)).toThrow('file is not a database');
  });
});
