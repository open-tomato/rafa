/**
 * The hubs file, `~/.rafa/hubs.json`: which hubs this machine has logged
 * in to, each by its id, with its address and the secret store name its
 * key is kept under (#1493). A project's `rafa.lock` names a hub by id and
 * never by address, so this file is where the address comes from.
 *
 * It is JSON that rafa writes and nobody edits. One entry:
 *
 * ```json
 * { "<hub id>": { "url": "https://…", "tokenSecret": "<name>", "keyName": "<name>" } }
 * ```
 *
 * It never holds a key's value. `keyName` is the key's name on the hub,
 * null for a key that was pasted in.
 *
 * ## Reading
 *
 * No file means no hubs, as an empty map. A file that cannot be read, is
 * not JSON, or holds anything but entries of the shape above is a
 * {@link HubsFileError} opening with the file's path. A key beside the
 * three is refused too, since a write would drop it. The refusal never
 * repeats what the file holds: a file edited by hand may hold a token.
 *
 * ## Writing
 *
 * {@link writeHubEntry} sets one entry and keeps the others. The file is
 * written beside its target and renamed over it, so a reader finds the
 * old file or the new one, never a part. The new file is created with
 * mode 0600, which the rename carries over a wider file that was there.
 * A link at the path is replaced by a file, and what it pointed at stays.
 * A file that is refused on a read is refused here, and nothing changes.
 * Two writes at the same moment are not merged: the later one wins whole.
 *
 * The home is an argument with no default, and one that is not absolute is
 * refused: it would put the hub's address into the working directory.
 *
 * ## By address
 *
 * {@link hubEntryAt} finds the login at an address, for a caller that has
 * an address and wants the key made for it.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

import { hubUrl } from '../config-schema-hub.js';
import { messageOf } from '../core/config/sections.js';

import { HUB_ID } from './lock.js';
import { SCOPE_DIR } from './scope.js';

/** The hubs file's name, in the user scope's directory. */
export const HUBS_FILE = 'hubs.json';

/** The mode the file is written with: its owner alone. */
const OWNER_ONLY = 0o600;

/** What this machine knows of one hub. */
export interface HubEntry {
  /** The hub's address: http or https, with no user name or password. */
  readonly url: string;
  /** The secret store name the key is kept under, never the key. */
  readonly tokenSecret: string;
  /** The key's name on the hub, or null for a key that was pasted in. */
  readonly keyName: string | null;
}

/** A hubs file that cannot be read or written, or an entry it cannot hold. */
export class HubsFileError extends Error {
  override readonly name = 'HubsFileError';
}

const ENTRY_KEYS: readonly string[] = ['url', 'tokenSecret', 'keyName'];

/** The hubs file's path under `home`. */
export function hubsFilePath(home: string): string {
  if (!isAbsolute(home)) throw new HubsFileError('the home that holds the hubs file is not an absolute path');
  return join(home, SCOPE_DIR, HUBS_FILE);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` is text holding a character other than whitespace. */
function isName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** `value` as the entry of the hub `id`; the refusal opens with `path` and repeats neither `id` nor `value`. */
function entryOf(path: string, id: string, value: unknown): HubEntry {
  const refuse = (problem: string): never => {
    throw new HubsFileError(`${path}: ${problem}`);
  };
  if (!HUB_ID.test(id)) return refuse('an entry is not under a hub id, a UUID in lower case');
  if (!isObject(value)) return refuse('an entry is no JSON object');
  if (Object.keys(value).some((key) => !ENTRY_KEYS.includes(key))) {
    return refuse(`an entry holds a key other than ${ENTRY_KEYS.join(', ')}`);
  }
  const { url, tokenSecret, keyName } = value;
  if (typeof url !== 'string' || hubUrl(url, { label: path, key: 'url' }).problems.length > 0) {
    return refuse('an entry\'s url is not an http or https URL with no user name or password');
  }
  if (!isName(tokenSecret)) return refuse('an entry\'s tokenSecret is not a secret store name');
  if (keyName !== null && !isName(keyName)) return refuse('an entry\'s keyName is neither a name nor null');
  return { url, tokenSecret, keyName };
}

/** The text of the file at `path`, or null when there is none. */
function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new HubsFileError(`${path}: the hubs file could not be read: ${messageOf(error)}`);
  }
}

/**
 * The hubs the file under `home` holds, by hub id, in the file's order;
 * empty when there is no file.
 *
 * @throws HubsFileError for a file the module note lists as refused.
 */
export function readHubsFile(home: string): ReadonlyMap<string, HubEntry> {
  const path = hubsFilePath(home);
  const text = readText(path);
  if (text === null) return new Map();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message can quote the content, so it is left out.
    throw new HubsFileError(`${path}: the hubs file is not JSON`);
  }
  if (!isObject(value)) throw new HubsFileError(`${path}: the hubs file holds no JSON object`);
  return new Map(Object.entries(value).map(([id, entry]) => [id, entryOf(path, id, entry)]));
}

/**
 * `url`, an `http` or `https` URL, as addresses are compared and shown:
 * with no user name, password, query, fragment or closing slash.
 *
 * @example
 * plainAddress('https://hub.example.org/rafa/?q=1'); // 'https://hub.example.org/rafa'
 */
export function plainAddress(url: string): string {
  const { origin, pathname } = new URL(url);
  return `${origin}${pathname.replace(/\/+$/, '')}`;
}

/**
 * The entry of `hubs` whose address is `url`, compared by
 * {@link plainAddress}, or undefined when this machine has not logged in
 * there. Two entries at one address are one hub that was set up anew, and
 * the later is taken.
 */
export function hubEntryAt(hubs: ReadonlyMap<string, HubEntry>, url: string): HubEntry | undefined {
  const address = plainAddress(url);
  return [...hubs.values()].filter((entry) => plainAddress(entry.url) === address).at(-1);
}

/**
 * Sets the entry of the hub `id` in the file under `home`, creating the
 * file and its directory when they are missing; see the module note.
 *
 * @throws HubsFileError, with nothing changed, for a file there that is
 * refused on a read, an `id` or `entry` the file cannot hold, or a write
 * that fails.
 */
export function writeHubEntry(home: string, id: string, entry: HubEntry): void {
  const path = hubsFilePath(home);
  const hubs = new Map([...readHubsFile(home), [id, entryOf(path, id, entry)]]);
  const staged = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(staged, `${JSON.stringify(Object.fromEntries(hubs), null, 2)}\n`, { mode: OWNER_ONLY, flag: 'wx' });
    renameSync(staged, path);
  } catch (error) {
    rmSync(staged, { force: true });
    throw new HubsFileError(`${path}: the hubs file could not be written: ${messageOf(error)}`);
  }
}
