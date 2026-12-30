/**
 * How a report writes a device: the three json fields, and the label in
 * text. Pure over the names it is handed; `report-devices-read.ts` reads
 * them.
 *
 * Devices are told apart by their id alone. A name is for a person to
 * read, and two devices may share one.
 *
 * ## The label
 *
 * | Case | Text |
 * | --- | --- |
 * | one name, unique in the report | `laptop` |
 * | more than one name | the latest with `*`: `studio*` |
 * | this machine's own device | the name in effect, with `*` when another name is recorded |
 * | a name two devices share | `laptop·` and the first 8 characters of the device id |
 * | no name | the first 8 characters of the device id |
 * | no device known | `unknown` |
 *
 * Two cases can meet: a device that shares its name and also has several
 * reads `laptop·1a2b3c4d*`, the `*` last as everywhere else. Whether a
 * name is shared is judged on the name without its `*`, over the devices
 * the caller hands in, which are the ones its report draws.
 *
 * This machine's own device follows the name in effect because a name
 * taken up again records no new row, so the latest recorded one can be a
 * name it no longer has. With no name in effect it is written as any
 * other device.
 *
 * ## The names
 *
 * A recorded name can come from another machine, so each is cleaned here
 * (`cleanDeviceName`) before it is compared or written. One with nothing
 * left is dropped. Two that clean to one name are one, first seen when
 * the earlier of them was.
 */
import { cleanDeviceName, shortDeviceId } from '@open-tomato/rafa/device/name';

/** The label of a session whose device is not known. */
export const UNKNOWN_DEVICE = 'unknown';

/** What follows the name of a device that has had another one. */
const RENAMED_MARK = '*';

/** What stands between a shared name and the start of the device id. */
const ID_SEPARATOR = '·';

/** This machine's own device. */
export interface OwnDevice {
  readonly deviceId: string;
  /** The name in effect (`deviceNameInEffect`), or null when it has none. */
  readonly name: string | null;
}

/** The names a report writes its devices by. */
export interface DeviceNames {
  /** This machine's own device, or null when it has no readable device record. */
  readonly own: OwnDevice | null;
  /** The recorded names by device id, newest first, as they are stored. */
  readonly recorded: ReadonlyMap<string, readonly string[]>;
}

/** A device as a report's json gives it. The `*` and the id prefix are for text alone. */
export interface ReportDevice {
  /** The device's id, or null when it is not known. */
  readonly deviceId: string | null;
  /** The name the device is written by, or null when it has none or is not known. */
  readonly deviceName: string | null;
  /**
   * Every recorded name, newest first. A name in effect that no store has
   * recorded yet is in `deviceName` alone.
   */
  readonly deviceNames: readonly string[];
}

/** `stored`, a device's names newest first, cleaned and each once; see the module note. */
function cleanNames(stored: readonly string[]): readonly string[] {
  const names = stored.map(cleanDeviceName).filter((name) => name !== null);
  return names.filter((name, index) => names.lastIndexOf(name) === index);
}

/**
 * The three json fields of one device.
 *
 * @param deviceId - The device, or null for one that is not known.
 */
export function reportDevice(deviceId: string | null, { own, recorded }: DeviceNames): ReportDevice {
  if (deviceId === null) return { deviceId, deviceName: null, deviceNames: [] };

  const deviceNames = cleanNames(recorded.get(deviceId) ?? []);
  const inEffect = own?.deviceId === deviceId
    ? own.name
    : null;
  return { deviceId, deviceName: inEffect ?? deviceNames[0] ?? null, deviceNames };
}

/** The label of `device`, `shared` when another device of the report has its name. */
function labelOf({ deviceId, deviceName, deviceNames }: ReportDevice, shared: boolean): string {
  if (deviceId === null) return UNKNOWN_DEVICE;
  if (deviceName === null) return shortDeviceId(deviceId);

  const name = shared
    ? `${deviceName}${ID_SEPARATOR}${shortDeviceId(deviceId)}`
    : deviceName;
  const renamed = deviceNames.some((other) => other !== deviceName);
  return renamed
    ? `${name}${RENAMED_MARK}`
    : name;
}

/**
 * The label of each of `devices`, by device id, in their order. Hand it
 * every device the report draws, each once: a shared name is judged over
 * these alone.
 */
export function labelsOf(devices: readonly ReportDevice[]): ReadonlyMap<string | null, string> {
  const isShared = ({ deviceName }: ReportDevice): boolean => devices.filter((other) => other.deviceName === deviceName).length > 1;
  return new Map(devices.map((device) => [device.deviceId, labelOf(device, isShared(device))]));
}

/**
 * The label of each device of one report, by device id, in the order each
 * first comes in `deviceIds`. Null, a device that is not known, is one
 * entry however often it comes, as every id is; so the size of the answer
 * is the number of devices.
 *
 * @param deviceIds - The device of every session the report draws.
 *
 * @example
 * deviceLabels([id, id, null], names); // Map { id => 'laptop', null => 'unknown' }
 */
export function deviceLabels(deviceIds: Iterable<string | null>, names: DeviceNames): ReadonlyMap<string | null, string> {
  return labelsOf([...new Set(deviceIds)].map((deviceId) => reportDevice(deviceId, names)));
}
