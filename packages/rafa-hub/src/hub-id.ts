/**
 * The hub's id: one UUID in `rafa-hub.id.json`, a generated file in the
 * install record's `dataDir`. The hub mints it the first time it finds
 * no file, and reads the same id from then on. A project's lock and a
 * store's adoption record name the hub by this id, so a hub that came
 * back with another one would lock out every port that adopted it.
 *
 * ## The file
 *
 * A JSON object holding `id`, the UUID, as `{ "id": "<uuid>" }`. Another
 * key beside `id` is ignored. An id written in upper case is answered in
 * lower case, the one spelling `rafa.lock` accepts.
 *
 * ## Reading and minting
 *
 * {@link readOrMintHubId} mints only when there is no file. A file that
 * exists and cannot be read, is not JSON or holds no UUID is refused and
 * left as it is, never replaced. A `dataDir` that is missing is created,
 * since `rafa-hub install` accepts one that does not exist yet; one that
 * cannot be written is refused. Every refusal is a {@link HubConfigError}
 * whose one problem opens with the file's path. It never quotes what the
 * file holds, since the wrong file put there may hold a secret.
 *
 * ## Two hubs starting together
 *
 * The id is written to a file of its own beside the target, then linked
 * to the target's name. The link creates the name with its whole content
 * and fails when the name is taken, where a rename would replace what is
 * there. So the first of two hubs decides the id, and the other reads
 * it. The staged file's name holds a UUID, not only the process id, since
 * two containers sharing one volume can both run as process 1. A file
 * system without hard links refuses the mint, and so the start.
 */
import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { HubConfigError } from './config.js';

/** The id file's name, in the install record's `dataDir`. */
export const HUB_ID_FILE = 'rafa-hub.id.json';

/** A UUID of any version, in either case. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What a refusal of the file's content ends with. */
const RESTORE = 'restore the file from a backup; the hub never replaces it, since a new id would lock out every project that adopted this hub';

/** The id file's path in the hub's data directory `dataDir`. */
export function hubIdPath(dataDir: string): string {
  return join(dataDir, HUB_ID_FILE);
}

/** The message of a thrown value. */
function reasonOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

/** Whether `error` is the file system's error `code`. */
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code;
}

/** The refusal of the id file at `path`, its one problem opening with the path. */
function refusal(path: string, what: string): HubConfigError {
  return new HubConfigError([`${path}: ${what}`]);
}

/** The id `text`, read from `path`, holds. */
function parseHubId(path: string, text: string): string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // The parser's message can quote the content, so it is left out.
    throw refusal(path, `the hub id file is not valid JSON; ${RESTORE}`);
  }

  const id = typeof raw === 'object' && raw !== null
    ? (raw as Readonly<Record<string, unknown>>)['id']
    : undefined;
  if (typeof id !== 'string' || !UUID.test(id)) throw refusal(path, `the hub id file holds no UUID as its id; ${RESTORE}`);
  return id.toLowerCase();
}

/** The id the file at `path` holds, or null when there is no file. */
async function readHubId(path: string): Promise<string | null> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null;
    throw refusal(path, `the hub id file could not be read: ${reasonOf(error)}`);
  }
  return parseHubId(path, text);
}

/** Writes `id` to `staged`, a new file, and has it reach the disk before it answers. */
async function stageHubId(staged: string, id: string): Promise<void> {
  const file = await open(staged, 'wx');
  try {
    await file.writeFile(`${JSON.stringify({ id }, null, 2)}\n`, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
}

/**
 * Creates the file at `path`, in `dataDir`, whole and holding `id`.
 * Answers false, with nothing changed, when the name is already taken.
 */
async function createHubId(dataDir: string, path: string, id: string): Promise<boolean> {
  const staged = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
  await mkdir(dataDir, { recursive: true });
  try {
    await stageHubId(staged, id);
    await link(staged, path);
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
    throw error;
  } finally {
    await rm(staged, { force: true });
  }
}

/**
 * The id of the hub whose install record names `dataDir`: the one
 * `rafa-hub.id.json` holds there, or a new UUID written to it when there
 * is no file. Two calls that both find no file answer one id.
 *
 * @throws {HubConfigError} When the file cannot be read, is not JSON or
 *   holds no UUID, or when it is missing and cannot be created.
 */
export async function readOrMintHubId(dataDir: string): Promise<string> {
  const path = hubIdPath(dataDir);
  const held = await readHubId(path);
  if (held !== null) return held;

  const minted = randomUUID();
  let created: boolean;
  try {
    created = await createHubId(dataDir, path, minted);
  } catch (error) {
    throw refusal(path, `the hub id file could not be created: ${reasonOf(error)}; the hub needs a data directory it can write to`);
  }
  if (created) return minted;

  // Another hub took the name first, so its id is this hub's too.
  const winner = await readHubId(path);
  if (winner === null) throw refusal(path, 'the name is taken and holds no file, such as a link to a missing one; remove it or restore what it links to');
  return winner;
}
