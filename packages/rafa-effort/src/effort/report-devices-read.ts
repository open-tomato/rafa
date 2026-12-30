/**
 * Reads what a report writes its sessions' devices by: the device of each
 * stored session, the names each device had, and this machine's own
 * device. `report-devices.ts` turns them into labels and json fields.
 *
 * `store.read('sessions')` answers rows without the store that wrote
 * them, so the devices are a map read beside the rows, by session id.
 *
 * ## The read
 *
 * The sessions and the names come from the SQLite store under the repo
 * root, whichever backend `store` selects, through the readers of
 * `packages/rafa/src/effort/store/devices.ts`, whose module note says
 * which device a session reads as. This machine's own device comes from
 * the device record under the home handed in.
 *
 * Nothing is written. A store with no file or without the tables answers
 * no session and no name, and a home with no device record answers no own
 * device and is left without one: only `rafa init` and a recording mint
 * it.
 *
 * A device record that cannot be read costs the report this machine's
 * name in effect and nothing else: the answer has no own device, and its
 * `problem` says why. Any other error is thrown, a store file SQLite
 * cannot read among them.
 */
import type { DeviceNames, OwnDevice } from './report-devices.js';
import type { DeviceSettings } from '@open-tomato/rafa/config-schema-device';

import { deviceNameInEffect } from '@open-tomato/rafa/device/name';
import { DeviceRecordError, readDeviceRecord } from '@open-tomato/rafa/device/record';
import { readDeviceNames, readSessionDevices } from '@open-tomato/rafa/store/devices';

/** Where {@link readReportDevices} reads from. */
export interface ReportDevicesInput {
  /** The project's state root, which the store is under. */
  readonly repoRoot: string;
  /** The home the device record is under, absolute. No default. */
  readonly home: string;
  /** The resolved `device.name` setting, or null when no config file sets it. */
  readonly configuredName: DeviceSettings['deviceName'];
}

/** The devices of a store's sessions, and the names to write them by. */
export interface ReportDevices extends DeviceNames {
  /** The device of each stored session, null where it is not known. Read it through {@link sessionDevice}. */
  readonly sessions: ReadonlyMap<string, string | null>;
  /** Why the device record could not be read, opening with its path; null when it was read or is absent. */
  readonly problem: string | null;
}

/** This machine's own device, or why it could not be read. */
function readOwnDevice({ home, configuredName }: ReportDevicesInput): Pick<ReportDevices, 'own' | 'problem'> {
  try {
    const record = readDeviceRecord(home);
    const own: OwnDevice | null = record === null
      ? null
      : { deviceId: record.deviceId, name: deviceNameInEffect({ configured: configuredName, recorded: record.name }) };
    return { own, problem: null };
  } catch (error) {
    if (!(error instanceof DeviceRecordError)) throw error;
    return { own: null, problem: error.message };
  }
}

/**
 * Reads the devices of the store under `input.repoRoot` and this
 * machine's own under `input.home`, writing nothing; see the module note.
 *
 * @example
 * const devices = readReportDevices({ repoRoot, home, configuredName: config.deviceName });
 * const labels = deviceLabels(rows.map((row) => sessionDevice(devices, row.sessionId)), devices);
 */
export function readReportDevices(input: ReportDevicesInput): ReportDevices {
  const { repoRoot } = input;
  const recorded = [...readDeviceNames(repoRoot)]
    .map(([deviceId, rows]) => [deviceId, rows.map(({ name }) => name)] as const);
  return { ...readOwnDevice(input), recorded: new Map(recorded), sessions: readSessionDevices(repoRoot) };
}

/**
 * The device `sessionId` ran on, or null when it is not known: no row
 * links the store that wrote the session to a device, or the SQLite store
 * holds no such session.
 */
export function sessionDevice({ sessions }: Pick<ReportDevices, 'sessions'>, sessionId: string): string | null {
  return sessions.get(sessionId) ?? null;
}
