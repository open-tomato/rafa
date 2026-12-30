/**
 * Tests for the recording of a store's device (`recording.ts`), over a
 * home and a git repository of their own under one temporary base, with
 * the machine's facts and the clock handed in. The store and the device
 * record are real files; what a recording left is read through the
 * readers of `devices.ts` and `record.ts`, and the row counts off the
 * file itself. The cases of `mintDevice` read that it opens no store.
 */
import type { MintDeviceSeams } from './record.js';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { readDeviceNames, readStoreDevices } from '../effort/store/devices.js';
import { sqliteStorePath, withSqliteStore } from '../effort/store/sqlite.js';
import { readStoreOrigin } from '../effort/store/store-meta.js';
import { gitIdentityEnv } from '../tests/git-identity.js';
import { sinkOutput } from '../tests/output-sinks.js';

import { deviceRecordPath, readDeviceRecord } from './record.js';
import { mintDevice, recordDevice } from './recording.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-device-recording-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const LAPTOP: MintDeviceSeams = { hostname: () => 'laptop.local', hostId: () => 'host-of-laptop', newId: () => ID };

/** Two times, the second later. */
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

/** Makes `root` a repository with one commit, so its store gets an id on the first write. */
function plantRepository(): void {
  const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() };
  for (const args of [['init', '-q', '.'], ['commit', '-q', '--allow-empty', '-m', 'root']]) {
    execFileSync('git', args, { cwd: root, stdio: 'pipe', env });
  }
}

/** What one recording said, by level. */
interface Said {
  readonly info: readonly string[];
  readonly warn: readonly string[];
}

/** What a case changes in a recording of {@link LAPTOP} at {@link FIRST} with no name configured. */
interface Changes {
  readonly home?: string;
  readonly configuredName?: string;
  readonly at?: string;
  readonly machine?: MintDeviceSeams;
}

/** Records over the case's home and repository, and answers what it said. */
function recordOnce(changes: Changes = {}): Said {
  const info: string[] = [];
  const warn: string[] = [];
  recordDevice({
    home: changes.home ?? home,
    stateRoot: root,
    configuredName: changes.configuredName ?? null,
    output: sinkOutput({ info: (line) => info.push(line), warn: (line) => warn.push(line) }),
    now: () => new Date(changes.at ?? FIRST),
    machine: changes.machine ?? LAPTOP,
  });
  return { info, warn };
}

/** The notice of a mint naming `name`. */
function noticeOf(name: string): string {
  return `device name: ${name} (used for effort synchronization; change it by setting device.name in your user config)`;
}

/** The names recorded for {@link ID}, newest first. */
function namesHeld(): readonly string[] {
  return (readDeviceNames(root).get(ID) ?? []).map(({ name }) => name);
}

/** How many rows the store holds in `devices` and in `store_devices`. */
function rowCounts(): { readonly devices: number; readonly storeDevices: number } {
  const counts = withSqliteStore(sqliteStorePath(root), 'read', false, (db) => db
    .query<{ devices: number; storeDevices: number }, []>(
      'SELECT (SELECT count(*) FROM devices) AS devices, (SELECT count(*) FROM store_devices) AS storeDevices',
    )
    .get());
  if (counts === null) throw new Error('no counts');
  return counts;
}

describe('a recording that fails', () => {
  beforeEach(plantRepository);

  /** Expects `said` to be one warning of one line naming `reason`, and nothing else. */
  function expectOneWarning(said: Said, reason: string): void {
    expect(said.info).toEqual([]);
    expect(said.warn).toHaveLength(1);
    expect(said.warn[0]).toContain(reason);
    expect(said.warn[0]).not.toContain('\n');
  }

  it('warns once of a corrupt record, leaves the file and adds no row', () => {
    mkdirSync(dirname(deviceRecordPath(home)));
    writeFileSync(deviceRecordPath(home), '{ "deviceId": ');

    expectOneWarning(recordOnce(), `${deviceRecordPath(home)}: the device record is not JSON`);

    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe('{ "deviceId": ');
    expect(rowCounts()).toEqual({ devices: 0, storeDevices: 0 });
  });

  it('warns once of a record that cannot be written, adds no row, and records once it can be', () => {
    mkdirSync(dirname(deviceRecordPath(home)));
    symlinkSync(join(home, 'nowhere'), deviceRecordPath(home));

    expectOneWarning(recordOnce(), 'the device record could not be written');
    expect(rowCounts()).toEqual({ devices: 0, storeDevices: 0 });

    rmSync(deviceRecordPath(home));
    expect(recordOnce()).toEqual({ info: [noticeOf('laptop')], warn: [] });
    expect(rowCounts()).toEqual({ devices: 1, storeDevices: 1 });
  });

  it('warns once of a home that is not absolute', () => {
    expectOneWarning(recordOnce({ home: 'some/home' }), 'not an absolute path');
  });

  it('warns once of a store that cannot be opened, and mints no record', () => {
    mkdirSync(join(root, '.rafa'));
    writeFileSync(join(root, '.rafa', 'effort'), 'a file where the folder goes');

    const said = recordOnce();

    expect(said.info).toEqual([]);
    expect(said.warn).toHaveLength(1);
    expect(existsSync(deviceRecordPath(home))).toBe(false);
  });

  it('keeps the record it minted when the store then refuses the rows', () => {
    const said = recordOnce({ at: 'no date' });

    expect(said.info).toEqual([noticeOf('laptop')]);
    expect(said.warn).toHaveLength(1);
    expect(said.warn[0]).toContain('device.seenAt is not a valid date');
    expect(readDeviceRecord(home)?.deviceId).toBe(ID);
    expect(rowCounts()).toEqual({ devices: 0, storeDevices: 0 });
  });
});

describe('a store with no id', () => {
  it('mints nothing and says nothing, and is recorded once its repository has a commit', () => {
    expect(recordOnce()).toEqual({ info: [], warn: [] });
    expect(existsSync(deviceRecordPath(home))).toBe(false);
    expect(rowCounts()).toEqual({ devices: 0, storeDevices: 0 });

    plantRepository();
    expect(recordOnce()).toEqual({ info: [noticeOf('laptop')], warn: [] });
    expect(rowCounts()).toEqual({ devices: 1, storeDevices: 1 });
  });
});

describe('recordDevice', () => {
  beforeEach(plantRepository);

  it('mints the record, says the notice and links the store it made to the device', () => {
    expect(existsSync(sqliteStorePath(root))).toBe(false);

    expect(recordOnce()).toEqual({ info: [noticeOf('laptop')], warn: [] });

    expect(readDeviceRecord(home)).toEqual({ deviceId: ID, name: 'laptop', hostId: 'host-of-laptop' });
    const storeId = readStoreOrigin(sqliteStorePath(root)) ?? '';
    expect(storeId).not.toBe('');
    expect([...readStoreDevices(root).values()]).toEqual([{ storeId, deviceId: ID, firstSeenAt: FIRST }]);
    expect(readDeviceNames(root).get(ID)).toEqual([{ deviceId: ID, name: 'laptop', firstSeenAt: FIRST }]);
  });

  it('adds no row and says nothing the second time', () => {
    recordOnce();
    const record = readFileSync(deviceRecordPath(home), 'utf8');

    expect(recordOnce({ at: SECOND })).toEqual({ info: [], warn: [] });

    expect(rowCounts()).toEqual({ devices: 1, storeDevices: 1 });
    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe(record);
  });

  it('records and announces the configured name, cleaned, and leaves the record its own', () => {
    expect(recordOnce({ configuredName: '\u001b[31mstudio\u001b[0m\n' }).info).toEqual([noticeOf('studio')]);

    expect(namesHeld()).toEqual(['studio']);
    expect(readDeviceRecord(home)?.name).toBe('laptop');
  });

  it('adds one name for a rename since the last recording, and says nothing of it', () => {
    recordOnce();

    expect(recordOnce({ configuredName: 'studio', at: SECOND })).toEqual({ info: [], warn: [] });

    expect(namesHeld()).toEqual(['studio', 'laptop']);
    expect(rowCounts()).toEqual({ devices: 2, storeDevices: 1 });
  });

  it('links a device with no name, and names it by the start of its id', () => {
    const said = recordOnce({ machine: { ...LAPTOP, hostname: () => '' } });

    expect(said).toEqual({ info: [noticeOf(ID.slice(0, 8))], warn: [] });
    expect(rowCounts()).toEqual({ devices: 0, storeDevices: 1 });
  });
});

describe('mintDevice', () => {
  beforeEach(plantRepository);

  /** Mints over the case's home, and answers what it said. */
  function mintOnce(configuredName: string | null = null): Said {
    const info: string[] = [];
    const warn: string[] = [];
    mintDevice({
      home,
      configuredName,
      output: sinkOutput({ info: (line) => info.push(line), warn: (line) => warn.push(line) }),
      machine: LAPTOP,
    });
    return { info, warn };
  }

  it('mints the record and says the notice once, and makes no store', () => {
    expect(mintOnce()).toEqual({ info: [noticeOf('laptop')], warn: [] });
    expect(mintOnce()).toEqual({ info: [], warn: [] });

    expect(readDeviceRecord(home)).toEqual({ deviceId: ID, name: 'laptop', hostId: 'host-of-laptop' });
    expect(existsSync(sqliteStorePath(root))).toBe(false);
  });

  it('leaves the notice said, so the first recording after it adds the rows and says nothing', () => {
    mintOnce();

    expect(recordOnce()).toEqual({ info: [], warn: [] });
    expect(rowCounts()).toEqual({ devices: 1, storeDevices: 1 });
  });

  it('announces the configured name and leaves the record its own', () => {
    expect(mintOnce('studio').info).toEqual([noticeOf('studio')]);
    expect(readDeviceRecord(home)?.name).toBe('laptop');
  });

  it('warns once of a corrupt record and leaves the file', () => {
    mkdirSync(dirname(deviceRecordPath(home)));
    writeFileSync(deviceRecordPath(home), '{ "deviceId": ');

    expect(mintOnce()).toEqual({
      info: [],
      warn: [`which device this is could not be recorded (${deviceRecordPath(home)}: the device record is not JSON); the next rafa effort collect tries again`],
    });
    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe('{ "deviceId": ');
  });
});
