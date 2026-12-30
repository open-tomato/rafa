/**
 * The device record, `~/.rafa/device.json`: which device this machine is
 * (#445). It is JSON that rafa writes and nobody edits:
 *
 * ```json
 * { "deviceId": "<uuid>", "name": "laptop", "hostId": "<hash>" }
 * ```
 *
 * - `deviceId` is a random UUID. Reports group and match devices by it.
 * - `name` is the machine's default name, its hostname with the domain
 *   suffix removed (`name.ts`), or null when the hostname gives none. The
 *   setting `device.name` overrides it (`deviceNameInEffect`) and is never
 *   written here.
 * - `hostId` is what `readHostId` answers
 *   (`packages/rafa/src/effort/store/store-identity.ts`), a keyed hash. One
 *   that no longer matches the machine tells of a copied `~/.rafa/` or, on
 *   a machine whose host id comes from its hostname, a renamed host.
 *
 * ## Minting
 *
 * {@link mintDeviceRecord} writes the three together, once. A record that
 * is there already is kept as it is, and the answer says which it was, so
 * only the command that minted says the notice (`messages.ts`).
 *
 * Two first commands can mint at one moment. The record is written beside
 * its place and then linked into it, and a link never replaces a file, so
 * the first one stands and the other reads it. A reader finds a whole
 * record or none. The home's file system has to support hard links; on one
 * that does not, the mint fails as any other write there would.
 *
 * ## Reading
 *
 * {@link readDeviceRecord} answers null where there is no file, and creates
 * nothing. A file that cannot be read, is not JSON, or holds a key of
 * another shape is a {@link DeviceRecordError}. It opens with the file's
 * path and never repeats what the file holds. A mint refuses such a file
 * too and leaves it: a new id in its place would make one machine two
 * devices, so deleting it is a person's choice. A key beside the three is
 * passed over, and a name is cleaned as it is read.
 *
 * The home is an argument with no default, and one that is not absolute is
 * refused: it would put the record into the working directory.
 */
import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname as systemHostname } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

import { messageOf } from '../core/config/sections.js';
import { readHostId } from '../effort/store/store-identity.js';
import { SCOPE_DIR } from '../project/scope.js';

import { cleanDeviceName, defaultDeviceName } from './name.js';

/** The device record's name, in the user scope's directory. */
export const DEVICE_FILE = 'device.json';

/** The mode the file is written with: its owner alone. */
const OWNER_ONLY = 0o600;

/** A device's id: a UUID in lower case. */
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What this machine records of itself; see the module note. */
export interface DeviceRecord {
  /** The device's id, a UUID in lower case. */
  readonly deviceId: string;
  /** The default name, or null when the hostname gave none. */
  readonly name: string | null;
  /** The host id the record was minted on. */
  readonly hostId: string;
}

/** What {@link mintDeviceRecord} reads the machine through, each asked only when a record is made. */
export interface MintDeviceSeams {
  /** The machine's hostname. `os.hostname()` when absent. */
  readonly hostname?: () => string;
  /** The machine's host id. `readHostId()` when absent. */
  readonly hostId?: () => string;
  /** The new device's id. A random UUID when absent. */
  readonly newId?: () => string;
}

/** The record {@link mintDeviceRecord} ended with, and whether that call made it. */
export interface MintedDevice {
  /** The record that is on disk now. */
  readonly record: DeviceRecord;
  /** True for the one call that wrote it. */
  readonly minted: boolean;
}

/** A device record that cannot be read or written. */
export class DeviceRecordError extends Error {
  override readonly name = 'DeviceRecordError';
}

/** The device record's path under `home`. */
export function deviceRecordPath(home: string): string {
  if (!isAbsolute(home)) throw new DeviceRecordError('the home that holds the device record is not an absolute path');
  return join(home, SCOPE_DIR, DEVICE_FILE);
}

/** The `code` of a file system error, or undefined for any other. */
function codeOf(error: unknown): unknown {
  return error instanceof Error && 'code' in error
    ? error.code
    : undefined;
}

/** The text of the file at `path`, or null when there is none. */
function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw new DeviceRecordError(`${path}: the device record could not be read: ${messageOf(error)}`);
  }
}

/** `text`, the content of the file at `path`, as a record. */
function recordOf(path: string, text: string): DeviceRecord {
  const refuse = (problem: string): never => {
    throw new DeviceRecordError(`${path}: ${problem}`);
  };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message can quote the content, so it is left out.
    return refuse('the device record is not JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return refuse('the device record holds no JSON object');
  }
  const { deviceId, name, hostId } = value as Record<string, unknown>;
  if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) return refuse('its deviceId is not a UUID in lower case');
  if (name !== null && typeof name !== 'string') return refuse('its name is neither text nor null');
  if (typeof hostId !== 'string' || hostId.trim() === '') return refuse('its hostId is not a host id');
  return {
    deviceId,
    name: name === null
      ? null
      : cleanDeviceName(name),
    hostId,
  };
}

/**
 * The device record under `home`, or null when this machine has none.
 *
 * @throws DeviceRecordError for a home or a file the module note lists as
 * refused.
 */
export function readDeviceRecord(home: string): DeviceRecord | null {
  const path = deviceRecordPath(home);
  const text = readText(path);
  return text === null
    ? null
    : recordOf(path, text);
}

/** Gives the file `staged` the name `path` as well, or answers false when something is there already. */
function linkNew(staged: string, path: string): boolean {
  try {
    linkSync(staged, path);
    return true;
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false;
    throw error;
  }
}

/** Writes `record` to `path` whole, or answers false and changes nothing when something is there already. */
function writeNew(path: string, record: DeviceRecord): boolean {
  const staged = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(staged, `${JSON.stringify(record, null, 2)}\n`, { mode: OWNER_ONLY, flag: 'wx' });
    return linkNew(staged, path);
  } catch (error) {
    throw new DeviceRecordError(`${path}: the device record could not be written: ${messageOf(error)}`);
  } finally {
    rmSync(staged, { force: true });
  }
}

/**
 * This machine's device record under `home`, made now when there is none;
 * see the module note.
 *
 * @param home - The home directory, absolute.
 * @param seams - Where the machine's facts are read. A test passes them all.
 * @throws DeviceRecordError, with nothing changed, for a home or a file a
 * read refuses, or a write that fails.
 */
export function mintDeviceRecord(home: string, seams: MintDeviceSeams = {}): MintedDevice {
  const found = readDeviceRecord(home);
  if (found !== null) return { record: found, minted: false };

  const record: DeviceRecord = {
    deviceId: (seams.newId ?? randomUUID)(),
    name: defaultDeviceName((seams.hostname ?? systemHostname)()),
    hostId: (seams.hostId ?? readHostId)(),
  };
  const path = deviceRecordPath(home);
  if (writeNew(path, record)) return { record, minted: true };

  // Another command minted since the read above, and its record stands.
  const winner = readDeviceRecord(home);
  if (winner === null) throw new DeviceRecordError(`${path}: the device record could not be written: its path is taken, and holds no record`);
  return { record: winner, minted: false };
}
