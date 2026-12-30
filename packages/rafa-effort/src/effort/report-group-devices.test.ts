/**
 * Tests for the devices of a report's groups (`report-group-devices.ts`):
 * the count, the order and the cell of a list, over planted devices. A
 * report built over real stores is read in
 * `src/tests/effort-coupled/effort/report-devices-build.test.ts`, since the
 * store a report selects comes from the adapters the root registers. The
 * labels have their own cases in `report-devices.test.ts`.
 */
import type { GroupDevice } from './report-group-devices.js';

import { describe, expect, it } from 'bun:test';

import { labelsOf } from './report-devices.js';
import { countDevice, distinctDevices, formatGroupDevices, sortGroupDevices } from './report-group-devices.js';

const LAPTOP = '1a2b3c4d-0000-4000-8000-000000000001';
const STUDIO = '5e6f7a8b-0000-4000-8000-000000000002';

/** A device by `deviceId`, of one name or none, that ran `sessions`. */
function device(deviceId: string | null, deviceName: string | null, sessions: number): GroupDevice {
  return {
    deviceId,
    deviceName,
    deviceNames: deviceName === null
      ? []
      : [deviceName],
    sessions,
  };
}

describe('countDevice', () => {
  it('counts each device by its id, two of one name apart and the unknown ones together', () => {
    const ran = [device(LAPTOP, 'laptop', 0), device(STUDIO, 'laptop', 0), device(null, null, 0), device(null, null, 0), device(LAPTOP, 'laptop', 0)];
    const none: readonly GroupDevice[] = [];

    const counted = ran.reduce((held, next) => countDevice(held, next), none);

    expect(counted).toEqual([device(LAPTOP, 'laptop', 2), device(STUDIO, 'laptop', 1), device(null, null, 2)]);
    expect(none).toEqual([]);
  });
});

describe('sortGroupDevices', () => {
  it('puts the most sessions first, then orders by name and by id, whatever order it is handed', () => {
    const ordered = [
      device(null, null, 5),
      device(LAPTOP, 'laptop', 2),
      device(STUDIO, 'laptop', 2),
      device('0-id', 'studio', 2),
      device('a-id', null, 2),
      device(null, null, 2),
    ];

    expect(sortGroupDevices([...ordered].reverse())).toEqual(ordered);
    expect(sortGroupDevices(ordered)).toEqual(ordered);
  });
});

describe('distinctDevices', () => {
  it('answers each device of every list once by its id, two of one name apart', () => {
    const lists = [
      [device(LAPTOP, 'laptop', 2), device(null, null, 1)],
      [],
      [device(STUDIO, 'laptop', 3), device(null, null, 4), device(LAPTOP, 'laptop', 1)],
    ];

    expect(distinctDevices(lists).map(({ deviceId }) => deviceId)).toEqual([LAPTOP, null, STUDIO]);
    expect(distinctDevices([])).toEqual([]);
  });
});

describe('formatGroupDevices', () => {
  it('writes how many devices there are, then their labels', () => {
    const devices = [device(LAPTOP, 'laptop', 3), device(STUDIO, 'studio', 1), device(null, null, 1)];

    expect(formatGroupDevices(devices, labelsOf(devices))).toBe('3 (laptop, studio, unknown)');
  });

  it('writes a dash for no session', () => {
    expect(formatGroupDevices([], labelsOf([]))).toBe('-');
  });
});
