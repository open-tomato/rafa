/**
 * The hub's key store: the API keys a login creates, kept hashed in a
 * hub-wide SQLite file of the hub's own, which the `api-key` adapter
 * reads on every request. {@link HubKeyStore} is the port and
 * {@link openSqliteKeyStore} its `bun:sqlite` adapter.
 *
 * ## The file
 *
 * {@link keysFileName} names it: `rafa-hub.keys.sqlite` in the install
 * record's `dataDir` (`install-record.ts`), since the file is the hub's
 * own and no project's. It is none of a project's files, neither its
 * store, its devices file (`devicesFileName`) nor its index file, so no
 * project's merge swap or listing touches it. The login credentials live in the same file,
 * in a table of their own. It is opened with `strict: true` and in WAL
 * mode, and its tables are created on open when they are not there. A
 * call finding the file locked by another process waits
 * {@link BUSY_TIMEOUT_MS} for it before it rejects.
 *
 * ## The old place, for one release
 *
 * Before the file followed `dataDir` it lived in the directory of
 * `hub.storePath`, the first project's store when `hub.projects` is set
 * ({@link oldKeysFileName}). {@link resolveKeysFile} answers the place a
 * hub or `rafa-hub login` opens: the file in `dataDir`, unless the file
 * is found at the old place alone, which is then opened there, for this
 * release, with one warning line naming the new place. A file at both
 * places opens the one in `dataDir` and says nothing, and so does a
 * file at neither, which the open then creates in `dataDir`.
 *
 * ## A key
 *
 * {@link mintKey} answers `rafa_` and 32 random bytes in base64url. The
 * store keeps only its SHA-256 digest, as {@link keyDigest} spells it,
 * and answers the plain key once, from {@link HubKeyStore.create}; no
 * other call returns it, no column holds it and this module logs
 * nothing. A lookup by digest leaks nothing of the key, since the
 * digest of a random key tells nothing about the key.
 *
 * ## A row
 *
 * One row per key: its name, digest, who created it and when, its last
 * use, and whether it is paused or deleted. A name matches
 * {@link KEY_NAME} and is unique over every row, deleted ones included,
 * and never equals a name the store was opened with as reserved (the
 * variables `hub.auth.apiKeys` names), since both name a served caller.
 * A delete marks the row and keeps its name and last use, so the list
 * still shows who used the key; a deleted key is never paused, stamped
 * or created again. Timestamps are ISO-8601 strings from the injected
 * `now()`.
 *
 * ## A key's picks
 *
 * A pick is one key's level, `read` or `full`, on one project, and
 * {@link EVERY_PROJECT} as the project means every one. The table
 * `hub_key_projects` holds one row per key and project, and every row
 * the port answers is read together with its picks, in one statement, so
 * no answer pairs a key with picks it never had. A key is created with
 * its picks in one transaction, so a create failing halfway leaves
 * neither. {@link HubKeyStore.grant} sets one pick and
 * {@link HubKeyStore.revoke} removes one, never the last: a key is
 * stopped by a pause or a delete. The store does not know which projects
 * the hub lists, so whoever calls it checks that; a pick on a project
 * the hub no longer lists stays until it is revoked.
 *
 * ## A file older than the picks
 *
 * A file without `hub_key_projects` was written when a key opened every
 * project. Its first open makes the table and gives every key, deleted
 * ones included, {@link EVERY_PROJECT} at `full`, in one immediate
 * transaction that looks for the table again once it holds the lock, so
 * two hubs opening the file at once fill it once. A file that has the
 * table is never filled in: a key whose picks are gone keeps none.
 *
 * ## What a refusal says
 *
 * A call the store refuses rejects with {@link HubKeyRefused}, whose
 * reason a route maps to its status and whose message names the key's
 * name, and a pick's project where one is at fault, never a key or a
 * digest.
 */
import type { HubLevel } from './port.js';

import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { Database } from 'bun:sqlite';

/** The keys file's name, in the install record's `dataDir`. */
export const KEYS_FILE = 'rafa-hub.keys.sqlite';

/** What every minted key opens with. */
export const KEY_PREFIX = 'rafa_';

/** How many random bytes a minted key carries after {@link KEY_PREFIX}. */
export const KEY_BYTES = 32;

/** A key's name: a lower-case letter or digit, then up to 63 of those, `.`, `_` or `-`. */
export const KEY_NAME: RegExp = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** The `project` of a pick that opens every project. */
export const EVERY_PROJECT = '*';

/** How long a call waits for a file another process has locked, in milliseconds. */
export const BUSY_TIMEOUT_MS = 5000;

/** One key's level on one project. */
export interface HubKeyPick {
  /** A project's id, or {@link EVERY_PROJECT}. */
  readonly project: string;
  readonly level: HubLevel;
}

/** One key as the store lists it, never holding the key or its digest. */
export interface HubKey {
  /** The key's name, the `id` of the caller it serves. */
  readonly name: string;
  /** Who created it, as the login named them. */
  readonly createdBy: string;
  /** When it was created, ISO-8601. */
  readonly createdAt: string;
  /** When it last served a request, ISO-8601, or null when it never has. */
  readonly lastUsedAt: string | null;
  /** Whether it is paused, refused `forbidden` until it is no longer. */
  readonly paused: boolean;
  /** Whether it is deleted, refused `unauthenticated` from then on. */
  readonly deleted: boolean;
  /** What it opens, one pick per project, by project id; empty when it opens nothing. */
  readonly projects: readonly HubKeyPick[];
}

/** What {@link HubKeyStore.create} answers: the row and, this once, the plain key. */
export interface CreatedHubKey {
  readonly key: HubKey;
  /** The plain key, answered here alone and kept nowhere. */
  readonly plain: string;
}

/** What {@link HubKeyStore.revoke} answers: the row, and the pick it no longer holds. */
export interface RevokedHubKeyPick {
  readonly key: HubKey;
  /** The pick removed, at the level it held. */
  readonly pick: HubKeyPick;
}

/** Why the store refused a call. */
export type HubKeyRefusalReason =
  | 'invalid-name'
  | 'name-taken'
  | 'unknown'
  | 'deleted'
  /** A create with no pick. */
  | 'no-pick'
  /** A create picking one project twice. */
  | 'project-twice'
  /** A revoke of a pick the key does not hold. */
  | 'unknown-pick'
  /** A revoke of the only pick the key holds. */
  | 'last-pick';

/** A call the store refused; its message names the key's name and nothing secret. */
export class HubKeyRefused extends Error {
  override readonly name = 'HubKeyRefused';
  readonly reason: HubKeyRefusalReason;
  /** The key name the call was given. */
  readonly keyName: string;

  constructor(reason: HubKeyRefusalReason, keyName: string, message: string) {
    super(message);
    this.reason = reason;
    this.keyName = keyName;
  }
}

/** The hub's key store port; every call answers a promise, so a server-backed adapter fits. */
export interface HubKeyStore {
  /**
   * Mints a key named `name`, created by `createdBy` and holding
   * `picks`, keeping its digest alone, and answers the plain key this
   * once. The key and its picks are written together or not at all.
   *
   * @throws {HubKeyRefused} `invalid-name` when `name` is off
   *   {@link KEY_NAME} or reserved, `no-pick` when `picks` is empty,
   *   `project-twice` when two of them name one project, `name-taken`
   *   when a row, deleted or not, holds `name`.
   */
  readonly create: (name: string, createdBy: string, picks: readonly HubKeyPick[]) => Promise<CreatedHubKey>;
  /**
   * Gives the key named `name` the level of `pick` on its project, in
   * place of the level it held there, and answers its row.
   *
   * @throws {HubKeyRefused} `unknown` when no row holds `name`, `deleted`
   *   when its key is deleted.
   */
  readonly grant: (name: string, pick: HubKeyPick) => Promise<HubKey>;
  /**
   * Removes the pick on `project` from the key named `name`, and answers
   * its row beside the pick removed.
   *
   * @throws {HubKeyRefused} `unknown` when no row holds `name`, `deleted`
   *   when its key is deleted, `unknown-pick` when it holds no pick on
   *   `project`, `last-pick` when it holds no other.
   */
  readonly revoke: (name: string, project: string) => Promise<RevokedHubKeyPick>;
  /** The key whose digest is `digest`, paused or deleted as it is, or undefined. */
  readonly findByDigest: (digest: string) => Promise<HubKey | undefined>;
  /** Every key, deleted ones included, oldest first. */
  readonly list: () => Promise<readonly HubKey[]>;
  /**
   * Pauses the key named `name`, answering its row; pausing a paused key
   * changes nothing.
   *
   * @throws {HubKeyRefused} `unknown` when no row holds `name`, `deleted`
   *   when its key is deleted.
   */
  readonly pause: (name: string) => Promise<HubKey>;
  /**
   * Marks the key named `name` deleted, keeping its name and last use,
   * and answers its row; deleting a deleted key changes nothing.
   *
   * @throws {HubKeyRefused} `unknown` when no row holds `name`.
   */
  readonly delete: (name: string) => Promise<HubKey>;
  /** Stamps the key named `name` as used now; a deleted or unknown name changes nothing. */
  readonly stampUse: (name: string) => Promise<void>;
  /** Closes the store; no call is answered after. */
  readonly close: () => void;
}

/** What {@link openSqliteKeyStore} is opened with. */
export interface SqliteKeyStoreOptions {
  /** The keys file, as {@link resolveKeysFile} answers it, or `:memory:`. */
  readonly path: string;
  /** The clock every timestamp is read from; the system clock when left out. */
  readonly now?: () => Date;
  /** Names no key may take: the variables `hub.auth.apiKeys` names. */
  readonly reservedNames?: readonly string[];
}

/** A key's row beside one of its picks, or beside nulls for a key with none. */
interface KeyRow {
  readonly name: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly paused: number;
  readonly deleted: number;
  readonly project: string | null;
  readonly level: HubLevel | null;
}

const KEYS_SCHEMA = `CREATE TABLE IF NOT EXISTS hub_keys (
  name TEXT PRIMARY KEY NOT NULL,
  digest TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))
) STRICT`;

const PICKS_SCHEMA = `CREATE TABLE hub_key_projects (
  key_name TEXT NOT NULL,
  project TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('read', 'full')),
  PRIMARY KEY (key_name, project)
) STRICT`;

const FIND_PICKS_TABLE = 'SELECT name FROM sqlite_master WHERE type = \'table\' AND name = \'hub_key_projects\'';

const PICK_EVERY_PROJECT = 'INSERT INTO hub_key_projects (key_name, project, level) SELECT name, $project, \'full\' FROM hub_keys';

/** Every key beside each of its picks, a key with none once; a `WHERE` and {@link IN_ORDER} follow. */
const READ_KEYS = `SELECT name, created_by AS createdBy, created_at AS createdAt, last_used_at AS lastUsedAt, paused, deleted, project, level
  FROM hub_keys LEFT JOIN hub_key_projects ON key_name = name`;

const IN_ORDER = 'ORDER BY created_at, name, project';

const INSERT_KEY = 'INSERT INTO hub_keys (name, digest, created_by, created_at) VALUES ($name, $digest, $createdBy, $createdAt)';

const READ_BY_NAME = `${READ_KEYS} WHERE name = $name ${IN_ORDER}`;

const READ_BY_DIGEST = `${READ_KEYS} WHERE digest = $digest ${IN_ORDER}`;

const READ_ALL = `${READ_KEYS} ${IN_ORDER}`;

const SET_PICK = 'INSERT INTO hub_key_projects (key_name, project, level) VALUES ($name, $project, $level) ON CONFLICT (key_name, project) DO UPDATE SET level = excluded.level';

const REMOVE_PICK = 'DELETE FROM hub_key_projects WHERE key_name = $name AND project = $project';

const PAUSE_KEY = 'UPDATE hub_keys SET paused = 1 WHERE name = $name AND deleted = 0';

const DELETE_KEY = 'UPDATE hub_keys SET deleted = 1 WHERE name = $name';

const STAMP_KEY = 'UPDATE hub_keys SET last_used_at = $at WHERE name = $name AND deleted = 0';

/** The keys file in the hub's data directory `dataDir` (the install record's): {@link KEYS_FILE} there. */
export function keysFileName(dataDir: string): string {
  return join(dataDir, KEYS_FILE);
}

/**
 * Where the keys file lived before it followed `dataDir`: {@link KEYS_FILE}
 * in the directory of the store at `storePath` (a name or a path).
 * Read for one release, by {@link resolveKeysFile}.
 */
export function oldKeysFileName(storePath: string): string {
  return join(dirname(storePath), KEYS_FILE);
}

/** The keys file {@link resolveKeysFile} answers, and the warning an old place gives. */
export interface KeysFilePlace {
  /** The keys file to open. */
  readonly path: string;
  /**
   * One warning line naming the new place when the file was found
   * beside `hub.storePath` alone and is opened there; null otherwise.
   */
  readonly warning: string | null;
}

/**
 * The keys file a hub over `dataDir` and `storePath` (`hub.storePath`,
 * the first listed project's under `hub.projects`) opens:
 * {@link keysFileName} of `dataDir`, unless the file is found at
 * {@link oldKeysFileName} of `storePath` alone, which answers the old
 * place with one warning line naming the new one. `exists` asks whether
 * a file is there; `existsSync` when left out.
 */
export function resolveKeysFile(dataDir: string, storePath: string, exists: (path: string) => boolean = existsSync): KeysFilePlace {
  const path = keysFileName(dataDir);
  const old = oldKeysFileName(storePath);
  if (resolve(old) === resolve(path) || exists(path) || !exists(old)) return Object.freeze({ path, warning: null });

  const warning = `${old}: the keys file is found beside hub.storePath alone, so it is opened there for this release; its place is now ${path}, in the install record's dataDir: move it there before the next release`;
  return Object.freeze({ path: old, warning });
}

/**
 * A new key: {@link KEY_PREFIX} and `bytes` in base64url, 32 random
 * bytes when left out.
 *
 * @throws {RangeError} When `bytes` holds other than {@link KEY_BYTES} bytes.
 */
export function mintKey(bytes: Uint8Array = randomBytes(KEY_BYTES)): string {
  if (bytes.length !== KEY_BYTES) throw new RangeError(`a key carries ${KEY_BYTES} random bytes, not ${bytes.length}`);
  return `${KEY_PREFIX}${Buffer.from(bytes).toString('base64url')}`;
}

/** The digest the store keeps of `plain`: its SHA-256 in lower-case hex. */
export function keyDigest(plain: string): string {
  return createHash('sha256')
    .update(plain)
    .digest('hex');
}

/** The key `row` holds beside `picks`, frozen. */
function keyOf(row: KeyRow, picks: readonly HubKeyPick[]): HubKey {
  return Object.freeze({
    name: row.name,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    paused: row.paused === 1,
    deleted: row.deleted === 1,
    projects: Object.freeze(picks),
  });
}

/** The keys `rows` hold, in their order, each beside its picks: none for a row of nulls. */
function keysOf(rows: readonly KeyRow[]): readonly HubKey[] {
  const held = new Map<string, { readonly row: KeyRow; readonly picks: HubKeyPick[] }>();
  for (const row of rows) {
    const key = held.get(row.name) ?? { row, picks: [] };
    if (row.project !== null && row.level !== null) key.picks.push(Object.freeze({ project: row.project, level: row.level }));
    held.set(row.name, key);
  }
  return Object.freeze([...held.values()].map(({ row, picks }) => keyOf(row, picks)));
}

/** Runs `work` now, answering its value or its throw as a promise. */
function settle<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}

/** Refuses `name` when it is off {@link KEY_NAME} or among `reserved`. */
function refuseName(name: string, reserved: ReadonlySet<string>): void {
  if (!KEY_NAME.test(name)) {
    throw new HubKeyRefused('invalid-name', name, `a key name is a lower-case letter or digit, then up to 63 of those, ".", "_" or "-"; "${name}" is not`);
  }
  if (reserved.has(name)) {
    throw new HubKeyRefused('invalid-name', name, `key name ${name} is a variable hub.auth.apiKeys names; pick another`);
  }
}

/** Refuses the `picks` a create of `name` was given when there is none, or two on one project. */
function refusePicks(name: string, picks: readonly HubKeyPick[]): void {
  if (picks.length === 0) {
    throw new HubKeyRefused('no-pick', name, `key ${name} picks no project; a key is created with at least one, each at read or full`);
  }
  const projects = picks.map(({ project }) => project);
  const twice = projects.find((project, at) => projects.indexOf(project) !== at);
  if (twice !== undefined) {
    throw new HubKeyRefused('project-twice', name, `key ${name} picks project ${twice} twice; a key holds one level on a project`);
  }
}

/**
 * Makes the picks table in a file that has none, giving every key there
 * {@link EVERY_PROJECT} at `full`; see "A file older than the picks" in
 * the module note.
 */
function migratePicks(db: Database): void {
  const hasPicks = (): boolean => db.query(FIND_PICKS_TABLE).get() !== null;
  if (hasPicks()) return;
  db.transaction(() => {
    if (hasPicks()) return;
    db.run(PICKS_SCHEMA);
    db.query(PICK_EVERY_PROJECT).run({ project: EVERY_PROJECT });
  }).immediate();
}

/**
 * Opens the key store at `options.path`, creating the file and its
 * tables when they are not there, and giving the keys of a file older
 * than the picks theirs.
 */
export function openSqliteKeyStore(options: SqliteKeyStoreOptions): HubKeyStore {
  const now = options.now ?? (() => new Date());
  const reserved: ReadonlySet<string> = new Set(options.reservedNames ?? []);
  const db = new Database(options.path, { create: true, readwrite: true, strict: true });
  db.run(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
  db.run('PRAGMA journal_mode = WAL');
  db.run(KEYS_SCHEMA);
  migratePicks(db);

  /** Runs `work` holding the file's write lock, undoing all it wrote when it throws. */
  const write = <T>(work: () => T): T => db.transaction(work).immediate();

  const byName = (name: string): HubKey | undefined => keysOf(db.query<KeyRow, { name: string }>(READ_BY_NAME).all({ name }))[0];

  /** The key named `name`, refusing a name no row holds. */
  const known = (name: string): HubKey => {
    const key = byName(name);
    if (key === undefined) throw new HubKeyRefused('unknown', name, `no key is named ${name}`);
    return key;
  };

  /** The key named `name`, refusing one whose picks are never changed again. */
  const editable = (name: string): HubKey => {
    const key = known(name);
    if (key.deleted) throw new HubKeyRefused('deleted', name, `key ${name} is deleted, so its projects cannot be changed`);
    return key;
  };

  const setPick = (name: string, { project, level }: HubKeyPick): void => {
    db.query(SET_PICK).run({ name, project, level });
  };

  const create = (name: string, createdBy: string, picks: readonly HubKeyPick[]): CreatedHubKey => {
    refuseName(name, reserved);
    refusePicks(name, picks);
    return write(() => {
      if (byName(name) !== undefined) {
        throw new HubKeyRefused('name-taken', name, `a key named ${name} exists, or was deleted; names are never reused, so pick another`);
      }
      const plain = mintKey();
      db.query(INSERT_KEY).run({ name, digest: keyDigest(plain), createdBy, createdAt: now().toISOString() });
      for (const pick of picks) setPick(name, pick);
      return Object.freeze({ key: known(name), plain });
    });
  };

  const grant = (name: string, pick: HubKeyPick): HubKey => write(() => {
    editable(name);
    setPick(name, pick);
    return known(name);
  });

  const revoke = (name: string, project: string): RevokedHubKeyPick => write(() => {
    const { projects } = editable(name);
    const pick = projects.find((held) => held.project === project);
    if (pick === undefined) {
      throw new HubKeyRefused('unknown-pick', name, `key ${name} holds no pick on project ${project}`);
    }
    if (projects.length === 1) {
      throw new HubKeyRefused('last-pick', name, `project ${project} is the last one key ${name} opens, so it stays; pause or delete the key to stop it`);
    }
    db.query(REMOVE_PICK).run({ name, project });
    return Object.freeze({ key: known(name), pick });
  });

  const pause = (name: string): HubKey => {
    if (known(name).deleted) throw new HubKeyRefused('deleted', name, `key ${name} is deleted, so it cannot be paused`);
    db.query(PAUSE_KEY).run({ name });
    return known(name);
  };

  const remove = (name: string): HubKey => {
    known(name);
    db.query(DELETE_KEY).run({ name });
    return known(name);
  };

  return {
    create: (name, createdBy, picks) => settle(() => create(name, createdBy, picks)),
    grant: (name, pick) => settle(() => grant(name, pick)),
    revoke: (name, project) => settle(() => revoke(name, project)),
    findByDigest: (digest) => settle(() => keysOf(db.query<KeyRow, { digest: string }>(READ_BY_DIGEST).all({ digest }))[0]),
    list: () => settle(() => keysOf(db.query<KeyRow, []>(READ_ALL).all())),
    pause: (name) => settle(() => pause(name)),
    delete: (name) => settle(() => remove(name)),
    stampUse: (name) => settle(() => {
      db.query(STAMP_KEY).run({ name, at: now().toISOString() });
    }),
    close: () => {
      db.close();
    },
  };
}
