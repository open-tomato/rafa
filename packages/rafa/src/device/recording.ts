/**
 * Recording which device a store is on: {@link recordDevice}, the one
 * function that writes a store's device rows for a command. `rafa effort
 * collect` calls it once its rows are stored and before the hub contact.
 * `rafa loop start` calls it once its preflight has let the run through
 * and before its first session.
 *
 * ## What one recording does
 *
 *  1. It opens the store under the state root for a write, which gives a
 *     store due an id its own (`settleStoreIdentity` in
 *     `../effort/store/store-meta.ts`). The store is created when there is
 *     none. One that ends with no id, as outside a repository with a
 *     commit, is where the recording stops: nothing is minted and nothing
 *     is said, since there is no store to link the device to.
 *  2. It mints the device record when this machine has none (`record.ts`),
 *     and says the notice (`messages.ts`) in the one run that minted.
 *  3. It hands `writeDevice` (`../effort/store/devices.ts`) the device's
 *     id and the name in effect, which adds the rows the store lacks. A
 *     store that knows this device by this name gets none.
 *
 * The notice names the name in effect, which is what the store records and
 * a push carries: the configured one when `device.name` is set.
 *
 * ## A failure is one warning
 *
 * {@link recordDevice} never throws. A home, a record or a store that is
 * refused gives one warning, and the command goes on: which device a
 * session ran on is worth less than the command's own work, and the next
 * recording adds what this one could not. A record minted before the
 * store refused its rows stays.
 *
 * The caller settles whether the store may be written at all. A command
 * refused for a missing hub adoption returns before it gets here, and so
 * leaves no record and no row.
 */
import type { MintDeviceSeams } from './record.js';
import type { DeviceSettings } from '../config-schema-device.js';
import type { Output } from '../ports/index.js';

import { messageOf } from '../core/config/sections.js';
import { sayTo } from '../core/output/index.js';
import { writeDevice } from '../effort/store/devices.js';
import { sqliteStorePath, withSqliteStore } from '../effort/store/sqlite.js';
import { readStoreMeta } from '../effort/store/store-meta.js';

import { deviceMinted } from './messages.js';
import { deviceNameInEffect } from './name.js';
import { mintDeviceRecord } from './record.js';

/** What {@link recordDevice} records, and where it says so. */
export interface RecordDeviceInput {
  /** The home the device record is under, absolute. It has no default, so no test reaches the real one by leaving it out. */
  readonly home: string;
  /** The project's state root, which the store is under. */
  readonly stateRoot: string;
  /**
   * The resolved `device.name` setting, or null when no config file sets it.
   * Its type is the section's own, so a package importing this file sees
   * `deviceName` on `RafaConfig` too.
   */
  readonly configuredName: DeviceSettings['deviceName'];
  /** Where the notice and the warning go. */
  readonly output: Output;
  /** The clock the rows' first time is read off. The system's when left out. */
  readonly now?: () => Date;
  /** Where a new record's facts are read. The machine's own when left out. */
  readonly machine?: MintDeviceSeams;
}

/** The one line a failed recording is written as, `problem` cut to its first line. */
function failureLine(problem: string): string {
  const [reason = ''] = problem.split('\n');
  return `effort store: which device this is could not be recorded (${reason}); the next rafa effort collect tries again`;
}

/** Whether the store under `stateRoot` has an id once a write has settled it. */
function settlesStoreId(stateRoot: string): boolean {
  return withSqliteStore(sqliteStorePath(stateRoot), 'write', true, (db) => readStoreMeta(db) !== null);
}

/**
 * Records that the store under `stateRoot` is on this device, by the name
 * in effect, and gives this machine its device record first when it has
 * none; see the module note.
 *
 * Returns once the rows are written or the one warning is. It never
 * throws.
 *
 * @example
 * recordDevice({ home: homedir(), stateRoot, configuredName: config.deviceName, output: activeOutput() });
 */
export function recordDevice(input: RecordDeviceInput): void {
  const { home, stateRoot, configuredName, output, now = () => new Date() } = input;
  try {
    if (!settlesStoreId(stateRoot)) return;

    const { record, minted } = mintDeviceRecord(home, input.machine);
    const { deviceId } = record;
    const name = deviceNameInEffect({ configured: configuredName, recorded: record.name });
    if (minted) sayTo(output, deviceMinted({ deviceId, name }));
    writeDevice(stateRoot, { deviceId, name, seenAt: now() });
  } catch (error) {
    output.warn(failureLine(messageOf(error)));
  }
}
