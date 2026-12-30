/**
 * Tests for what a report reads its sessions' devices from
 * (`report-devices-read.ts`), over a home and a repo root of their own
 * under one temporary base. The stores and the device records are real
 * files. A store is minted through `withSqliteStore` with its id
 * injected, and a row another store wrote is planted through `bun:sqlite`
 * as a merge brings one in. Which link and which name wins is read in
 * `packages/rafa/src/effort/store/devices.test.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { deviceRecordPath, mintDeviceRecord } from '@open-tomato/rafa/device/record';
import { writeDevice } from '@open-tomato/rafa/store/devices';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { Database } from 'bun:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { readReportDevices, sessionDevice } from './report-devices-read.js';
import { deviceLabels, reportDevice } from './report-devices.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-report-devices-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const LAPTOP = '1a2b3c4d-0000-4000-8000-000000000001';
const STUDIO = '5e6f7a8b-0000-4000-8000-000000000002';

const FIRST = '2026-12-30T10:00:00.000Z';
const SECOND = '2026-12-30T11:00:00.000Z';

let home = '';
let root = '';

beforeEach(() => {
  const base = mkdtempSync(join(tempBase, 'case-'));
  home = join(base, 'home');
  root = join(base, 'repo');
  mkdirSync(home);
  mkdirSync(root);
});

/** Makes the case's store, minted as `store-a`. */
function plantStore(): void {
  withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
    readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
    newStoreId: () => 'store-a',
  });
}

/** Runs one statement on the case's store. */
function plant(sql: string, values: readonly (string | number | null)[] = []): void {
  const db = new Database(sqliteStorePath(root));
  try {
    db.query(sql).run(...values);
  } finally {
    db.close();
  }
}

/** Plants a session the store `origin` wrote, or one from before origins for null. */
function plantSession(sessionId: string, origin: string | null, originSeq: number | null): void {
  plant(
    'INSERT INTO sessions (session_id, row_json, origin_store, origin_seq) VALUES (?, ?, ?, ?)',
    [sessionId, JSON.stringify({ sessionId }), origin, originSeq],
  );
}

/** Plants what a merge of `store-b`, on the studio, brings in: its link and `name`. */
function plantStudio(name: string): void {
  plant(
    'INSERT INTO store_devices (store_id, device_id, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
    ['store-b', STUDIO, SECOND, 'store-b', 1],
  );
  plant(
    'INSERT INTO devices (device_id, name, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
    [STUDIO, name, SECOND, 'store-b', 1],
  );
}

/** Gives the case's home a device record of the laptop. */
function plantRecord(): void {
  mintDeviceRecord(home, { hostname: () => 'laptop.local', hostId: () => 'host-of-laptop', newId: () => LAPTOP });
}

/** The reading over the case's store and home. */
function read(configuredName: string | null = null): ReturnType<typeof readReportDevices> {
  return readReportDevices({ repoRoot: root, home, configuredName });
}

describe('readReportDevices', () => {
  it('answers the device of each session, one written before origins as the store\'s own', () => {
    plantStore();
    writeDevice(root, { deviceId: LAPTOP, name: 'laptop', seenAt: new Date(FIRST) });
    plantStudio('studio');
    plantSession('s-old', null, null);
    plantSession('s-own', 'store-a', 2);
    plantSession('s-merged', 'store-b', 1);
    plantSession('s-lost', 'store-c', 1);

    const devices = read();
    const ids = ['s-old', 's-own', 's-merged', 's-lost', 's-not-stored'].map((id) => sessionDevice(devices, id));

    expect(ids).toEqual([LAPTOP, LAPTOP, STUDIO, null, null]);
    expect([...deviceLabels(ids, devices).values()]).toEqual(['laptop', 'studio', 'unknown']);
  });

  it('answers a device\'s names newest first', () => {
    plantStore();
    writeDevice(root, { deviceId: LAPTOP, name: 'laptop', seenAt: new Date(FIRST) });
    writeDevice(root, { deviceId: LAPTOP, name: 'desk', seenAt: new Date(SECOND) });

    expect(reportDevice(LAPTOP, read()).deviceNames).toEqual(['desk', 'laptop']);
  });

  it('answers a recorded name holding escape codes as it is stored, and its label without them', () => {
    plantStore();
    plantStudio('\u001b[31mstudio\u001b[0m\n');

    const devices = read();

    expect(devices.recorded.get(STUDIO)).toEqual(['\u001b[31mstudio\u001b[0m\n']);
    expect(deviceLabels([STUDIO], devices).get(STUDIO)).toBe('studio');
  });

  it('answers this machine\'s own device, by the configured name when there is one', () => {
    plantRecord();

    expect(read()).toMatchObject({ own: { deviceId: LAPTOP, name: 'laptop' }, problem: null });
    expect(read('studio').own).toEqual({ deviceId: LAPTOP, name: 'studio' });
    expect(read('\u200b').own).toEqual({ deviceId: LAPTOP, name: 'laptop' });
  });

  it('answers no own device for a home with no record, and leaves it without one', () => {
    plantStore();
    writeDevice(root, { deviceId: LAPTOP, name: 'laptop', seenAt: new Date(FIRST) });

    const devices = read('studio');

    // The configured name is this machine's, and no device is known to be it.
    expect(devices).toMatchObject({ own: null, problem: null });
    expect(deviceLabels([LAPTOP], devices).get(LAPTOP)).toBe('laptop');
    expect(readdirSync(home)).toEqual([]);

    plantRecord();
    expect(existsSync(deviceRecordPath(home))).toBe(true);
  });

  it('answers nothing for a store without the tables, and changes no byte of it', () => {
    plantStore();
    plantSession('s-old', null, null);
    plant('DROP TABLE devices');
    plant('DROP TABLE store_devices');
    const before = readFileSync(sqliteStorePath(root));

    const devices = read();

    expect(devices.sessions.size).toBe(0);
    expect(devices.recorded.size).toBe(0);
    expect(sessionDevice(devices, 's-old')).toBeNull();
    expect(readFileSync(sqliteStorePath(root)).equals(before)).toBe(true);
  });

  it('answers nothing where there is no store, and makes none', () => {
    plantRecord();

    const devices = read();

    expect(devices).toMatchObject({ own: { deviceId: LAPTOP }, recorded: new Map(), sessions: new Map() });
    expect(readdirSync(root)).toEqual([]);
  });

  it('answers the names and sessions beside a device record it cannot read, and says why', () => {
    plantStore();
    writeDevice(root, { deviceId: LAPTOP, name: 'laptop', seenAt: new Date(FIRST) });
    plantSession('s-own', 'store-a', 2);
    const path = deviceRecordPath(home);
    mkdirSync(dirname(path));
    writeFileSync(path, 'not json');

    const devices = read();

    expect(devices).toMatchObject({ own: null, problem: `${path}: the device record is not JSON` });
    expect(sessionDevice(devices, 's-own')).toBe(LAPTOP);
    expect(readFileSync(path, 'utf8')).toBe('not json');
  });

  it('throws for a store file that is none', () => {
    const path = sqliteStorePath(root);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'not a database, and long enough to be read as a header that is wrong');

    expect(() => read()).toThrow('file is not a database');
  });
});
