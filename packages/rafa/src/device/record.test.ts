/**
 * Tests for the device record (`record.ts`), each over a home of its own
 * under one temporary base, with the hostname, the host id and the device
 * id handed in, so none reads the machine it runs on. Every misshapen case
 * is one change to a record that reads, so a reader refusing everything
 * would fail the first case.
 */
import type { DeviceRecord, MintDeviceSeams } from './record.js';

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { DEVICE_FILE, DeviceRecordError, deviceRecordPath, mintDeviceRecord, readDeviceRecord } from './record.js';

const ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const OTHER_ID = '9b2d7c10-55aa-4d0e-8a11-6c1b2a3d4e5f';
const RECORD: DeviceRecord = { deviceId: ID, name: 'laptop', hostId: 'host-of-laptop' };

/** The machine {@link RECORD} is minted on. */
const LAPTOP: MintDeviceSeams = { hostname: () => 'laptop.local', hostId: () => 'host-of-laptop', newId: () => ID };

/** Another reading of a machine, none of whose values {@link RECORD} holds. */
const STUDIO: MintDeviceSeams = { hostname: () => 'studio', hostId: () => 'host-of-studio', newId: () => OTHER_ID };

/** A marker no refusal may repeat. */
const PLANTED = 'planted-value';

let home = '';

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-device-record-')));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** The directory the record sits in. */
function folder(): string {
  return dirname(deviceRecordPath(home));
}

/** Plants `text` as the device record. */
function plant(text: string): void {
  mkdirSync(folder(), { recursive: true });
  writeFileSync(deviceRecordPath(home), text);
}

/** The error `run` throws; fails the case when it throws none. */
function thrownBy(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error('expected a throw');
}

describe('a record that is refused', () => {
  const misshapen: readonly (readonly [string, string])[] = [
    ['an empty file', ''],
    ['text that is not JSON', `{ "${PLANTED}": `],
    ['a list', JSON.stringify([PLANTED])],
    ['null', 'null'],
    ['no device id', JSON.stringify({ ...RECORD, deviceId: undefined })],
    ['a device id that is no UUID', JSON.stringify({ ...RECORD, deviceId: PLANTED })],
    ['a device id in upper case', JSON.stringify({ ...RECORD, deviceId: ID.toUpperCase() })],
    ['no name key', JSON.stringify({ ...RECORD, name: undefined })],
    ['a name that is no text', JSON.stringify({ ...RECORD, name: [PLANTED] })],
    ['no host id', JSON.stringify({ ...RECORD, hostId: undefined })],
    ['a blank host id', JSON.stringify({ ...RECORD, hostId: ' ' })],
    ['a host id that is no text', JSON.stringify({ ...RECORD, hostId: { [PLANTED]: 1 } })],
  ];

  it.each(misshapen)('is a named error for %s, quoting nothing, and a mint leaves it alone', (_what, text) => {
    plant(text);

    for (const run of [() => readDeviceRecord(home), () => mintDeviceRecord(home, STUDIO)]) {
      const error = thrownBy(run);
      expect(error).toBeInstanceOf(DeviceRecordError);
      expect(error.name).toBe('DeviceRecordError');
      expect(error.message).toStartWith(`${deviceRecordPath(home)}: `);
      expect(error.message).not.toContain(PLANTED);
      expect(error.message.toLowerCase()).not.toContain(ID);
    }
    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe(text);
    expect(readdirSync(folder())).toEqual([DEVICE_FILE]);
  });

  it('is a path that cannot be read as a file, rather than no record', () => {
    mkdirSync(deviceRecordPath(home), { recursive: true });

    const error = thrownBy(() => mintDeviceRecord(home, LAPTOP));
    expect(error).toBeInstanceOf(DeviceRecordError);
    expect(error.message).toStartWith(`${deviceRecordPath(home)}: the device record could not be read`);
  });
});

describe('a home that is not absolute', () => {
  it.each(['', '.', 'some/home', '~'])('is refused by the read and the mint: %j', (relative) => {
    expect(() => readDeviceRecord(relative)).toThrow(DeviceRecordError);
    expect(() => mintDeviceRecord(relative, LAPTOP)).toThrow(DeviceRecordError);
  });
});

describe('a folder that cannot be written', () => {
  // Root writes into any folder, so the case would prove nothing.
  it.skipIf(process.getuid?.() === 0)('is a named error, with nothing left in it', () => {
    mkdirSync(folder());
    chmodSync(folder(), 0o500);
    try {
      const error = thrownBy(() => mintDeviceRecord(home, LAPTOP));

      expect(error).toBeInstanceOf(DeviceRecordError);
      expect(error.message).toStartWith(`${deviceRecordPath(home)}: the device record could not be written`);
      expect(readdirSync(folder())).toEqual([]);
    } finally {
      chmodSync(folder(), 0o700);
    }

    // The same folder once it can be written, so the mode is what refused it.
    expect(mintDeviceRecord(home, LAPTOP).minted).toBe(true);
  });

  it('is a named error when the folder is a link that leads nowhere', () => {
    symlinkSync(join(home, 'gone', 'deeper'), folder());

    const error = thrownBy(() => mintDeviceRecord(home, LAPTOP));
    expect(error).toBeInstanceOf(DeviceRecordError);
    expect(error.message).toStartWith(`${deviceRecordPath(home)}: the device record could not be written`);
  });

  it('is a named error when the record is a link that leads nowhere, and the link stays', () => {
    mkdirSync(folder());
    symlinkSync(join(home, 'gone.json'), deviceRecordPath(home));

    const error = thrownBy(() => mintDeviceRecord(home, LAPTOP));
    expect(error).toBeInstanceOf(DeviceRecordError);
    expect(error.message).toStartWith(`${deviceRecordPath(home)}: `);
    expect(readdirSync(folder())).toEqual([DEVICE_FILE]);
    expect(existsSync(join(home, 'gone.json'))).toBe(false);
  });
});

describe('readDeviceRecord', () => {
  it('answers null for a machine with no record, and creates nothing', () => {
    expect(readDeviceRecord(home)).toBeNull();
    expect(readdirSync(home)).toEqual([]);

    mkdirSync(folder());
    expect(readDeviceRecord(home)).toBeNull();
    expect(readdirSync(folder())).toEqual([]);
  });

  it('reads a record, one without a name, and one holding a key it does not know', () => {
    plant(JSON.stringify(RECORD));
    expect(readDeviceRecord(home)).toEqual(RECORD);

    plant(JSON.stringify({ ...RECORD, name: null }));
    expect(readDeviceRecord(home)).toEqual({ ...RECORD, name: null });

    plant(JSON.stringify({ ...RECORD, later: PLANTED }));
    expect(readDeviceRecord(home)).toEqual(RECORD);
  });

  it('cleans a name that was edited by hand, down to none', () => {
    plant(JSON.stringify({ ...RECORD, name: '\u001b[31mlaptop\u001b[0m\n' }));
    expect(readDeviceRecord(home)?.name).toBe('laptop');

    plant(JSON.stringify({ ...RECORD, name: '\u200b' }));
    expect(readDeviceRecord(home)).toEqual({ ...RECORD, name: null });
  });
});

describe('mintDeviceRecord', () => {
  it('writes the id, the default name and the host id together, at mode 0600, with nothing beside the file', () => {
    expect(mintDeviceRecord(home, LAPTOP)).toEqual({ record: RECORD, minted: true });

    expect(deviceRecordPath(home)).toBe(join(home, '.rafa', 'device.json'));
    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe(`${JSON.stringify(RECORD, null, 2)}\n`);
    expect(statSync(deviceRecordPath(home)).mode & 0o777).toBe(0o600);
    expect(readdirSync(folder())).toEqual([DEVICE_FILE]);
    expect(readDeviceRecord(home)).toEqual(RECORD);
  });

  it('keeps the record on a second call, asking the machine nothing', () => {
    mintDeviceRecord(home, LAPTOP);
    const before = readFileSync(deviceRecordPath(home), 'utf8');
    const refuse = (): never => {
      throw new Error('asked the machine');
    };

    expect(mintDeviceRecord(home, { hostname: refuse, hostId: refuse, newId: refuse })).toEqual({ record: RECORD, minted: false });
    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe(before);
  });

  it('ends two mints at once in one record: the later one finds the first one\'s and says it minted none', () => {
    const inner: ReturnType<typeof mintDeviceRecord>[] = [];
    // The host id is asked for after the outer mint found no record and before it writes its own.
    const outer = mintDeviceRecord(home, {
      ...STUDIO,
      hostId: () => {
        inner.push(mintDeviceRecord(home, LAPTOP));
        return 'host-of-studio';
      },
    });

    expect(inner).toEqual([{ record: RECORD, minted: true }]);
    expect(outer).toEqual({ record: RECORD, minted: false });
    expect(readDeviceRecord(home)).toEqual(RECORD);
    expect(readdirSync(folder())).toEqual([DEVICE_FILE]);
  });

  it('names no device whose hostname is empty', () => {
    const { record, minted } = mintDeviceRecord(home, { ...LAPTOP, hostname: () => '' });

    expect(minted).toBe(true);
    expect(record).toEqual({ ...RECORD, name: null });
    expect(readDeviceRecord(home)).toEqual({ ...RECORD, name: null });
  });

  it('gives each machine a random UUID of its own', () => {
    const machine: MintDeviceSeams = { hostname: LAPTOP.hostname, hostId: LAPTOP.hostId };
    const first = mintDeviceRecord(home, machine).record.deviceId;
    rmSync(deviceRecordPath(home));
    const second = mintDeviceRecord(home, machine).record.deviceId;

    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
  });
});
