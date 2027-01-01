/**
 * The devices of one group of `rafa effort report`, or of one loop of
 * its `--trend`: which ones its sessions ran on, how many sessions each
 * ran, and the `devices` cell that names them.
 *
 * A group's list is counted session by session as the rollup folds its
 * rows, then ordered once ({@link sortGroupDevices}). The sessions whose
 * device is not known are one entry, so the counts of a group sum to its
 * `sessions`.
 *
 * The cell is written from the list alone, so the text and the json of one
 * report cannot name different devices. Its labels are judged over every
 * device of the table, which the totals row lists, or
 * {@link distinctDevices} where there is none: judged per row, a name two
 * rows share would lose the id prefix that tells the two apart.
 */
import type { ReportDevices } from './report-devices-read.js';
import type { ReportDevice } from './report-devices.js';

import { sessionDevice } from './report-devices-read.js';
import { labelsOf, reportDevice } from './report-devices.js';

/** One device of a group, as the report's json gives it. */
export interface GroupDevice extends ReportDevice {
  /** How many of the group's sessions ran on it. */
  readonly sessions: number;
}

/** What a report reads its devices from when none was read: every session's is not known. */
export const NO_SESSION_DEVICES: ReportDevices = { own: null, recorded: new Map(), sessions: new Map(), problem: null };

/** Written for a group with no session, as an empty histogram is. */
const NO_DEVICES_CELL = '-';

/** The device `sessionId` ran on, as the report's json gives it. */
export function deviceOfSession(sessionId: string, devices: ReportDevices): ReportDevice {
  return reportDevice(sessionDevice(devices, sessionId), devices);
}

/** `held` with one more session on `device`. */
export function countDevice(held: readonly GroupDevice[], device: ReportDevice): readonly GroupDevice[] {
  if (!held.some(({ deviceId }) => deviceId === device.deviceId)) return [...held, { ...device, sessions: 1 }];
  return held.map((entry) => entry.deviceId === device.deviceId
    ? { ...entry, sessions: entry.sessions + 1 }
    : entry);
}

/** Orders two texts by code unit, null after any text. */
function compareText(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b
    ? -1
    : 1;
}

/**
 * The devices with the most sessions first, ties by name, then by id, a
 * device without either after those with one. Never by the order of the
 * rows, which differs between two stores that merged each other.
 */
export function sortGroupDevices(devices: readonly GroupDevice[]): readonly GroupDevice[] {
  return [...devices].sort((a, b) => b.sessions - a.sessions
    || compareText(a.deviceName, b.deviceName)
    || compareText(a.deviceId, b.deviceId));
}

/** Every device of `lists`, once each by its id, in the order each first comes. */
export function distinctDevices(lists: readonly (readonly ReportDevice[])[]): readonly ReportDevice[] {
  return [...new Map(lists.flat().map((device) => [device.deviceId, device])).values()];
}

/**
 * One group's `devices` cell: how many devices, then their labels in the
 * list's order.
 *
 * @param labels - The labels of the whole table's devices, from
 *   `labelsOf` over the totals row's list or {@link distinctDevices}.
 *
 * @example
 * formatGroupDevices(group.devices, labelsOf(totals.devices)); // '2 (laptop, studio)'
 */
export function formatGroupDevices(devices: readonly GroupDevice[], labels: ReturnType<typeof labelsOf>): string {
  if (devices.length === 0) return NO_DEVICES_CELL;

  const written = devices.map((device) => labels.get(device.deviceId) ?? labelsOf([device]).get(device.deviceId));
  return `${String(devices.length)} (${written.join(', ')})`;
}
