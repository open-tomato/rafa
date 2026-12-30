/**
 * The device reading of `rafa doctor`: whether the device record
 * `~/.rafa/device.json` (`packages/rafa/src/device/record.ts`) was made on
 * the machine `doctor` runs on.
 *
 * ## The states
 *
 *   - `none`: there is no record. Nothing is printed and no file is made:
 *     only `rafa init` and a recording mint one.
 *   - `ok`: the record's host id is the one `readHostId` answers.
 *   - `other-host`: it is not. Either `~/.rafa/` was copied from another
 *     machine, and the two report as one device, or this host was renamed,
 *     on a machine whose host id comes from its hostname. The host ids
 *     cannot say which, so the warning names both. The repair is the same:
 *     the file deleted, the next `rafa effort collect` mints another.
 *   - `unreadable`: the file cannot be read as a record. The warning names
 *     it and what is wrong, in the words of `DeviceRecordError`.
 *
 * The two last are one `warn` line each, in text and json mode alike, and
 * json mode gives every state as the result's `device`. None changes the
 * exit code. `./doctor.ts` reads it before the preflight and writes it
 * after, a refusal included.
 */
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { DeviceRecord } from '@open-tomato/rafa/device/record';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { deviceRecordPath, readDeviceRecord } from '@open-tomato/rafa/device/record';
import { readHostId } from '@open-tomato/rafa/store/store-identity';

/** How the device record reads on this machine; see the module note. */
export type DoctorDeviceState = 'none' | 'ok' | 'other-host' | 'unreadable';

/** The device record as `doctor` read it. */
export interface DoctorDeviceReading {
  readonly state: DoctorDeviceState;
  /** The record's device id; null when there is no record or it cannot be read. */
  readonly deviceId: string | null;
  /** The warning `other-host` and `unreadable` print; null for the others. */
  readonly warning: string | null;
}

/** Where the reading takes this machine's facts from. */
export interface DoctorDeviceSeams {
  /** This machine's host id, asked only when there is a record. `readHostId()` when left out. */
  readonly deviceHostId?: () => string;
}

/** The warning for the record at `path`, whose host id is not this machine's. */
export function otherHostWarning(path: string): string {
  return `rafa doctor: ${path} names another host than this one: either ~/.rafa/ was copied from another machine,`
    + ' and both now report as one device, or this host was renamed.'
    + ` Delete ${path}, and the next rafa effort collect mints another, with a new device id.`;
}

/** The warning for a record that cannot be read; `problem` opens with the file's path. */
export function unreadableDeviceWarning(problem: string): string {
  return `rafa doctor: ${problem}. Until it is repaired or deleted, no device is recorded;`
    + ' once it is deleted, the next rafa effort collect mints another, with a new device id.';
}

/** The reading of `record`, found under `home`, on the machine `hostId` names. */
function compareHost(home: string, record: DeviceRecord, hostId: string): DoctorDeviceReading {
  const { deviceId } = record;
  if (record.hostId === hostId) return { state: 'ok', deviceId, warning: null };
  return { state: 'other-host', deviceId, warning: otherHostWarning(deviceRecordPath(home)) };
}

/**
 * Reads the device record under `home`, writing nothing. A record that
 * cannot be read is a state of the answer, never a throw.
 *
 * @param home - The home directory, absolute.
 */
export function readDoctorDevice(home: string, seams: DoctorDeviceSeams = {}): DoctorDeviceReading {
  let record: DeviceRecord | null;
  try {
    record = readDeviceRecord(home);
  } catch (error) {
    return { state: 'unreadable', deviceId: null, warning: unreadableDeviceWarning(messageOf(error)) };
  }
  if (record === null) return { state: 'none', deviceId: null, warning: null };
  return compareHost(home, record, (seams.deviceHostId ?? readHostId)());
}

/** Writes the reading's warning at `warn` when it has one, and nothing otherwise. */
export function writeDoctorDevice(context: Pick<RafaContext, 'output'>, reading: DoctorDeviceReading): void {
  if (reading.warning !== null) context.output.warn(reading.warning);
}
