/**
 * The hub key store (`key-store.ts`): minting and digesting a key, the
 * keys file's name in `dataDir` and beside a project's files, the old
 * place a keys file is opened at for one release, under fixture
 * directories of the case's own, and the SQLite adapter's
 * calls, create answering the plain key once, the name rules, pause,
 * delete keeping the row, last use, the picks a key is created with,
 * granted and revoked and what refuses them, a file of the shape before
 * the picks migrated once, a reopen, and a read of every
 * column of every row and every byte of the file finding no plain key,
 * with a control showing that read finds a key a table does hold.
 *
 * Every case opens its own store, in `:memory:` or a file under a
 * scratch directory of its own, so no case reads another's rows.
 */
import type { HubKey, HubKeyPick, HubKeyStore } from './key-store.js';
import type { HubLevel } from './port.js';

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { devicesFileName, indexFileName } from '../store/sqlite.js';

import {
  HubKeyRefused,
  KEY_BYTES,
  KEY_NAME,
  KEYS_FILE,
  keyDigest,
  keysFileName,
  mintKey,
  oldKeysFileName,
  openSqliteKeyStore,
  resolveKeysFile,
} from './key-store.js';

/** A minted key: the prefix, then 32 bytes as 43 base64url characters. */
const MINTED = /^rafa_[A-Za-z0-9_-]{43}$/;

/** The picks of a key that opens every project, as a migrated one holds. */
const EVERY: readonly HubKeyPick[] = [{ project: '*', level: 'full' }];

/** A clock that answers `start`, a minute later each time it is read. */
function ticking(start = '2026-11-17T10:00:00.000Z'): () => Date {
  let at = Date.parse(start);
  return () => {
    const answer = new Date(at);
    at += 60_000;
    return answer;
  };
}

/** The reason `call` was refused for, failing the case when it was answered. */
async function refusalOf(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    expect(error).toBeInstanceOf(HubKeyRefused);
    return (error as HubKeyRefused).reason;
  }
  throw new Error('expected the call to be refused');
}

/** Every cell of every row of every table in the file at `path`, as text. */
function everyCell(path: string): readonly string[] {
  const db = new Database(path, { readonly: true });
  try {
    const tables = db
      .query<{ name: string }, []>('SELECT name FROM sqlite_master WHERE type = \'table\'')
      .all()
      .map(({ name }) => name);
    return tables.flatMap((table) => db
      .query<Record<string, unknown>, []>(`SELECT * FROM "${table}"`)
      .all()
      .flatMap((row) => Object.values(row).map((cell) => String(cell))));
  } finally {
    db.close();
  }
}

/** The bytes of the file at `path` and of its WAL and shared-memory files, as latin1 text. */
function fileBytes(path: string): string {
  return [path, `${path}-wal`, `${path}-shm`]
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file).toString('latin1'))
    .join('');
}

describe('mintKey', () => {
  it('answers rafa_ and 32 random bytes in base64url, a new key each time', () => {
    const first = mintKey();
    const second = mintKey();
    expect(first).toMatch(MINTED);
    expect(second).toMatch(MINTED);
    expect(first).not.toBe(second);
    expect(Buffer.from(first.slice('rafa_'.length), 'base64url')).toHaveLength(KEY_BYTES);
  });

  it('spells the bytes it is handed', () => {
    const bytes = new Uint8Array(KEY_BYTES).fill(0xff);
    expect(mintKey(bytes)).toBe(`rafa_${'_'.repeat(42)}8`);
  });

  it('refuses bytes other than 32', () => {
    expect(() => mintKey(new Uint8Array(KEY_BYTES - 1))).toThrow(RangeError);
  });
});

describe('keyDigest', () => {
  it('answers the SHA-256 of the key in lower-case hex', () => {
    const plain = mintKey();
    const expected = createHash('sha256')
      .update(plain)
      .digest('hex');
    expect(keyDigest(plain)).toBe(expected);
    expect(keyDigest(plain)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('keysFileName', () => {
  it('names rafa-hub.keys.sqlite in the data directory', () => {
    expect(keysFileName('/data')).toBe(`/data/${KEYS_FILE}`);
    expect(keysFileName('/srv/hub/')).toBe(`/srv/hub/${KEYS_FILE}`);
    expect(keysFileName('.')).toBe(KEYS_FILE);
  });

  it('is none of the project\'s store, devices or index files, the store in the data directory', () => {
    const store = '/srv/hub/rafa-hub.sqlite';
    const files = [store, devicesFileName(store), indexFileName(store)];
    expect(files).not.toContain(keysFileName('/srv/hub'));
  });
});

describe('oldKeysFileName', () => {
  it('names rafa-hub.keys.sqlite in the store path\'s directory', () => {
    expect(oldKeysFileName('/srv/hub/rafa-hub.sqlite')).toBe(`/srv/hub/${KEYS_FILE}`);
    expect(oldKeysFileName('/srv/hub/projects/alpha.sqlite')).toBe(`/srv/hub/projects/${KEYS_FILE}`);
    expect(oldKeysFileName('rafa-hub.sqlite')).toBe(KEYS_FILE);
  });
});

describe('resolveKeysFile', () => {
  let root = '';
  let dataDir = '';
  let storePath = '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'rafa-hub-keys-place-'));
    dataDir = join(root, 'data');
    storePath = join(root, 'store', 'rafa-hub.sqlite');
    mkdirSync(dataDir);
    mkdirSync(join(root, 'store'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** Writes a fixture keys file at `path`; its bytes are never opened. */
  function fixture(path: string): void {
    writeFileSync(path, 'fixture keys file');
  }

  it('answers the file in dataDir, no warning, when neither place holds one', () => {
    expect(resolveKeysFile(dataDir, storePath)).toEqual({ path: join(dataDir, KEYS_FILE), warning: null });
  });

  it('answers the file in dataDir, no warning, when dataDir holds one', () => {
    fixture(join(dataDir, KEYS_FILE));

    expect(resolveKeysFile(dataDir, storePath)).toEqual({ path: join(dataDir, KEYS_FILE), warning: null });
  });

  it('answers the file in dataDir, no warning, when both places hold one', () => {
    fixture(join(dataDir, KEYS_FILE));
    fixture(join(root, 'store', KEYS_FILE));

    expect(resolveKeysFile(dataDir, storePath)).toEqual({ path: join(dataDir, KEYS_FILE), warning: null });
  });

  it('answers the file beside hub.storePath, with one warning naming the new place, when it is found there alone', () => {
    const old = join(root, 'store', KEYS_FILE);
    fixture(old);

    const place = resolveKeysFile(dataDir, storePath);

    expect(place.path).toBe(old);
    expect(place.warning).toBe(`${old}: the keys file is found beside hub.storePath alone, so it is opened there for this release; its place is now ${join(dataDir, KEYS_FILE)}, in the install record's dataDir: move it there before the next release`);
  });

  it('gives no warning when the old place is dataDir itself, as in the image', () => {
    fixture(join(dataDir, KEYS_FILE));

    expect(resolveKeysFile(dataDir, join(dataDir, 'rafa-hub.sqlite'))).toEqual({ path: join(dataDir, KEYS_FILE), warning: null });
    expect(resolveKeysFile(`${dataDir}/`, join(dataDir, '.', 'rafa-hub.sqlite')).warning).toBeNull();
  });

  it('asks the exists it is handed, never the disk, when one is handed', () => {
    const asked: string[] = [];
    const exists = (path: string): boolean => {
      asked.push(path);
      return path === oldKeysFileName('/elsewhere/rafa-hub.sqlite');
    };

    const place = resolveKeysFile('/nowhere', '/elsewhere/rafa-hub.sqlite', exists);

    expect(place.path).toBe(`/elsewhere/${KEYS_FILE}`);
    expect(place.warning).toContain(`/nowhere/${KEYS_FILE}`);
    expect(asked).toContain(`/nowhere/${KEYS_FILE}`);
  });
});

describe('KEY_NAME', () => {
  it('takes a lower-case letter or digit, then up to 63 of those, dots, underscores or dashes', () => {
    for (const name of ['ci', '0', 'laptop.markos', 'build_bot-2', `a${'b'.repeat(63)}`]) expect(KEY_NAME.test(name)).toBe(true);
    for (const name of ['', 'CI', '.ci', '-ci', '_ci', 'ci key', 'ci/key', `a${'b'.repeat(64)}`]) expect(KEY_NAME.test(name)).toBe(false);
  });
});

describe('openSqliteKeyStore', () => {
  let store: HubKeyStore;

  beforeEach(() => {
    store = openSqliteKeyStore({ path: ':memory:', now: ticking(), reservedNames: ['RAFA_HUB_KEY', 'ci_env'] });
  });

  afterEach(() => {
    store.close();
  });

  it('creates a key, answering the plain key once and a row holding none of it', async () => {
    const created = await store.create('laptop', 'markos', EVERY);
    expect(created.plain).toMatch(MINTED);
    expect(created.key).toEqual({
      name: 'laptop',
      createdBy: 'markos',
      createdAt: '2026-11-17T10:00:00.000Z',
      lastUsedAt: null,
      paused: false,
      deleted: false,
      projects: [{ project: '*', level: 'full' }],
    });
    expect(JSON.stringify(created.key)).not.toContain(created.plain);
    expect(JSON.stringify(await store.list())).not.toContain(created.plain);
  });

  it('finds a key by its digest, and nothing by the plain key or an unknown digest', async () => {
    const { plain } = await store.create('laptop', 'markos', EVERY);
    expect((await store.findByDigest(keyDigest(plain)))?.name).toBe('laptop');
    expect(await store.findByDigest(plain)).toBeUndefined();
    expect(await store.findByDigest(keyDigest(mintKey()))).toBeUndefined();
  });

  it('refuses a name off the pattern, and a reserved one, as invalid-name', async () => {
    expect(await refusalOf(store.create('Laptop', 'markos', EVERY))).toBe('invalid-name');
    expect(await refusalOf(store.create('', 'markos', EVERY))).toBe('invalid-name');
    expect(await refusalOf(store.create(`a${'b'.repeat(64)}`, 'markos', EVERY))).toBe('invalid-name');
    expect(await refusalOf(store.create('ci_env', 'markos', EVERY))).toBe('invalid-name');
    expect(await store.list()).toEqual([]);
  });

  it('refuses a name a key holds, or a deleted key held, as name-taken', async () => {
    await store.create('laptop', 'markos', EVERY);
    await store.create('ci', 'markos', EVERY);
    await store.delete('ci');
    expect(await refusalOf(store.create('laptop', 'someone', EVERY))).toBe('name-taken');
    expect(await refusalOf(store.create('ci', 'someone', EVERY))).toBe('name-taken');
    expect((await store.list()).map(({ name }) => name)).toEqual(['laptop', 'ci']);
  });

  it('names the key and never the key value in a refusal', async () => {
    const { plain } = await store.create('laptop', 'markos', EVERY);
    try {
      await store.create('laptop', 'markos', EVERY);
      throw new Error('expected the create to be refused');
    } catch (error) {
      expect((error as HubKeyRefused).keyName).toBe('laptop');
      expect((error as Error).message).toContain('laptop');
      expect((error as Error).message).not.toContain(plain);
      expect((error as Error).message).not.toContain(keyDigest(plain));
    }
  });

  it('lists every key oldest first, deleted ones included', async () => {
    await store.create('first', 'markos', EVERY);
    await store.create('second', 'markos', EVERY);
    await store.create('third', 'markos', EVERY);
    await store.pause('second');
    await store.delete('third');
    const listed = await store.list();
    expect(listed.map(({ name, paused, deleted }) => ({ name, paused, deleted }))).toEqual([
      { name: 'first', paused: false, deleted: false },
      { name: 'second', paused: true, deleted: false },
      { name: 'third', paused: false, deleted: true },
    ]);
  });

  it('pauses a key, answering its row, and a pause again changes nothing', async () => {
    const { plain } = await store.create('laptop', 'markos', EVERY);
    expect((await store.pause('laptop')).paused).toBe(true);
    expect((await store.pause('laptop')).paused).toBe(true);
    expect((await store.findByDigest(keyDigest(plain)))?.paused).toBe(true);
  });

  it('refuses to pause an unknown key as unknown, and a deleted one as deleted', async () => {
    await store.create('laptop', 'markos', EVERY);
    await store.delete('laptop');
    expect(await refusalOf(store.pause('nobody'))).toBe('unknown');
    expect(await refusalOf(store.pause('laptop'))).toBe('deleted');
    expect((await store.list())[0]?.paused).toBe(false);
  });

  it('deletes a key by marking it, keeping its name, creator and last use', async () => {
    const { plain } = await store.create('laptop', 'markos', EVERY);
    await store.stampUse('laptop');
    const before = (await store.list())[0] as HubKey;
    const deleted = await store.delete('laptop');
    expect(deleted).toEqual({ ...before, deleted: true });
    expect(deleted.lastUsedAt).toBe('2026-11-17T10:01:00.000Z');
    expect((await store.findByDigest(keyDigest(plain)))?.deleted).toBe(true);
    expect((await store.delete('laptop')).deleted).toBe(true);
  });

  it('refuses to delete an unknown key as unknown', async () => {
    expect(await refusalOf(store.delete('nobody'))).toBe('unknown');
  });

  it('stamps a key\'s last use at now(), and reads the time back', async () => {
    await store.create('laptop', 'markos', EVERY);
    await store.stampUse('laptop');
    expect((await store.list())[0]?.lastUsedAt).toBe('2026-11-17T10:01:00.000Z');
    await store.stampUse('laptop');
    expect((await store.list())[0]?.lastUsedAt).toBe('2026-11-17T10:02:00.000Z');
  });

  it('stamps a paused key, and leaves a deleted or unknown name as it was', async () => {
    await store.create('paused', 'markos', EVERY);
    await store.create('gone', 'markos', EVERY);
    await store.pause('paused');
    await store.delete('gone');
    await store.stampUse('paused');
    await store.stampUse('gone');
    await store.stampUse('nobody');
    const listed = await store.list();
    expect(listed.map(({ name, lastUsedAt }) => ({ name, lastUsedAt }))).toEqual([
      { name: 'paused', lastUsedAt: '2026-11-17T10:02:00.000Z' },
      { name: 'gone', lastUsedAt: null },
    ]);
  });
});

describe('openSqliteKeyStore, a key\'s picks', () => {
  let store: HubKeyStore;

  beforeEach(() => {
    store = openSqliteKeyStore({ path: ':memory:', now: ticking() });
  });

  afterEach(() => {
    store.close();
  });

  /** The picks the store lists for the key named `name`. */
  async function picksOf(name: string): Promise<readonly HubKeyPick[] | undefined> {
    return (await store.list()).find((key) => key.name === name)?.projects;
  }

  it('refuses a create with no pick as no-pick, leaving no key', async () => {
    expect(await refusalOf(store.create('laptop', 'markos', []))).toBe('no-pick');
    expect(await store.list()).toEqual([]);
  });

  it('refuses a create picking a project twice as project-twice, leaving no key', async () => {
    const twice: readonly HubKeyPick[] = [{ project: 'alpha', level: 'full' }, { project: 'beta', level: 'read' }, { project: 'alpha', level: 'read' }];
    expect(await refusalOf(store.create('laptop', 'markos', twice))).toBe('project-twice');
    expect(await store.list()).toEqual([]);
  });

  it('refuses a grant and a revoke on a deleted key as deleted, its picks unchanged', async () => {
    await store.create('laptop', 'markos', [{ project: 'alpha', level: 'full' }, { project: 'beta', level: 'read' }]);
    await store.delete('laptop');
    expect(await refusalOf(store.grant('laptop', { project: 'gamma', level: 'read' }))).toBe('deleted');
    expect(await refusalOf(store.grant('laptop', { project: 'beta', level: 'full' }))).toBe('deleted');
    expect(await refusalOf(store.revoke('laptop', 'alpha'))).toBe('deleted');
    expect(await picksOf('laptop')).toEqual([{ project: 'alpha', level: 'full' }, { project: 'beta', level: 'read' }]);
  });

  it('refuses to revoke the last pick as last-pick, naming pause and delete, and keeps it', async () => {
    await store.create('laptop', 'markos', [{ project: 'alpha', level: 'full' }]);
    const refusal: unknown = await store.revoke('laptop', 'alpha').catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(HubKeyRefused);
    expect((refusal as HubKeyRefused).reason).toBe('last-pick');
    expect((refusal as HubKeyRefused).message).toContain('pause or delete');
    expect(await picksOf('laptop')).toEqual([{ project: 'alpha', level: 'full' }]);
  });

  it('refuses to revoke a pick the key does not hold as unknown-pick, on a key with one pick too', async () => {
    await store.create('laptop', 'markos', [{ project: 'alpha', level: 'full' }]);
    expect(await refusalOf(store.revoke('laptop', 'beta'))).toBe('unknown-pick');
    expect(await refusalOf(store.revoke('laptop', '*'))).toBe('unknown-pick');
    expect(await picksOf('laptop')).toEqual([{ project: 'alpha', level: 'full' }]);
  });

  it('refuses a grant and a revoke on an unknown key as unknown', async () => {
    expect(await refusalOf(store.grant('nobody', { project: 'alpha', level: 'full' }))).toBe('unknown');
    expect(await refusalOf(store.revoke('nobody', 'alpha'))).toBe('unknown');
    expect(await store.list()).toEqual([]);
  });

  it('leaves no key and no pick when a create fails after the key and its first pick were written', async () => {
    const offTheList = 'write' as HubLevel;
    const failing: readonly HubKeyPick[] = [{ project: 'alpha', level: 'full' }, { project: 'beta', level: offTheList }];
    await expect(store.create('laptop', 'markos', failing)).rejects.toThrow('CHECK constraint failed');
    expect(await store.list()).toEqual([]);

    await store.create('laptop', 'markos', [{ project: 'gamma', level: 'read' }]);
    expect(await picksOf('laptop')).toEqual([{ project: 'gamma', level: 'read' }]);
  });

  it('leaves the level a pick held when a grant fails', async () => {
    await store.create('laptop', 'markos', [{ project: 'alpha', level: 'read' }]);
    await expect(store.grant('laptop', { project: 'alpha', level: 'write' as HubLevel })).rejects.toThrow('CHECK constraint failed');
    expect(await picksOf('laptop')).toEqual([{ project: 'alpha', level: 'read' }]);
  });

  it('answers the picks by project id wherever it answers the key, each key its own', async () => {
    const laptop = await store.create('laptop', 'markos', [{ project: 'beta', level: 'read' }, { project: 'alpha', level: 'full' }]);
    await store.create('ci', 'markos', [{ project: 'beta', level: 'full' }]);
    const held: readonly HubKeyPick[] = [{ project: 'alpha', level: 'full' }, { project: 'beta', level: 'read' }];
    expect(laptop.key.projects).toEqual(held);
    expect((await store.findByDigest(keyDigest(laptop.plain)))?.projects).toEqual(held);
    expect((await store.list()).map(({ name, projects }) => ({ name, projects }))).toEqual([
      { name: 'laptop', projects: held },
      { name: 'ci', projects: [{ project: 'beta', level: 'full' }] },
    ]);
    expect((await store.pause('laptop')).projects).toEqual(held);
    expect((await store.delete('laptop')).projects).toEqual(held);
  });

  it('grants a new project, and sets the level of one the key holds, on a paused key too', async () => {
    await store.create('laptop', 'markos', [{ project: 'alpha', level: 'full' }]);
    await store.create('ci', 'markos', [{ project: 'alpha', level: 'full' }]);
    expect((await store.grant('laptop', { project: 'beta', level: 'read' })).projects).toEqual([{ project: 'alpha', level: 'full' }, { project: 'beta', level: 'read' }]);
    await store.pause('laptop');
    expect((await store.grant('laptop', { project: 'alpha', level: 'read' })).projects).toEqual([{ project: 'alpha', level: 'read' }, { project: 'beta', level: 'read' }]);
    expect(await picksOf('ci')).toEqual([{ project: 'alpha', level: 'full' }]);
  });

  it('revokes one pick, the one on every project included, once the key holds another', async () => {
    await store.create('laptop', 'markos', EVERY);
    await store.create('ci', 'markos', EVERY);
    expect(await refusalOf(store.revoke('laptop', '*'))).toBe('last-pick');
    await store.grant('laptop', { project: 'alpha', level: 'read' });
    const revoked = await store.revoke('laptop', '*');
    expect(revoked.key.projects).toEqual([{ project: 'alpha', level: 'read' }]);
    expect(revoked.pick).toEqual({ project: '*', level: 'full' });
    expect(await picksOf('ci')).toEqual([...EVERY]);
  });
});

describe('openSqliteKeyStore over a file', () => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'rafa-hub-key-store-'));
    path = keysFileName(directory);
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('creates the file in WAL mode on open, and keeps its rows across a reopen', async () => {
    const first = openSqliteKeyStore({ path, now: ticking() });
    const { plain } = await first.create('laptop', 'markos', EVERY);
    first.close();
    expect(existsSync(path)).toBe(true);

    const reopened = openSqliteKeyStore({ path, now: ticking() });
    try {
      expect((await reopened.findByDigest(keyDigest(plain)))?.name).toBe('laptop');
      expect(await reopened.list()).toHaveLength(1);
    } finally {
      reopened.close();
    }

    const db = new Database(path, { readonly: true });
    try {
      expect(db.query<{ journal_mode: string }, []>('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
    } finally {
      db.close();
    }
  });

  it('holds no plain key in any column of any row, nor in any byte of the file', async () => {
    const store = openSqliteKeyStore({ path, now: ticking() });
    const plains: string[] = [];
    try {
      for (const name of ['laptop', 'ci', 'desktop', 'old']) plains.push((await store.create(name, 'markos', EVERY)).plain);
      await store.stampUse('laptop');
      await store.pause('ci');
      await store.stampUse('old');
      await store.delete('old');
      const open = fileBytes(path);
      for (const plain of plains) expect(open).not.toContain(plain);
    } finally {
      store.close();
    }

    const cells = everyCell(path);
    const bytes = fileBytes(path);
    for (const plain of plains) {
      const body = plain.slice('rafa_'.length);
      expect(cells.some((cell) => cell.includes(body))).toBe(false);
      expect(bytes).not.toContain(body);
      expect(cells).toContain(keyDigest(plain));
    }
    expect(cells).toContain('laptop');
    expect(cells).toContain('old');
  });

  it('control: the same read finds a key a table does hold', () => {
    const plain = mintKey();
    const db = new Database(path, { create: true, readwrite: true, strict: true });
    db.run('CREATE TABLE leaked (note TEXT) STRICT');
    db.query('INSERT INTO leaked (note) VALUES ($note)').run({ note: `key=${plain}` });
    db.close();
    const body = plain.slice('rafa_'.length);
    expect(everyCell(path).some((cell) => cell.includes(body))).toBe(true);
    expect(fileBytes(path)).toContain(body);
  });
});

describe('openSqliteKeyStore over a file older than the picks', () => {
  /** The keys table as the hub made it before a key held picks. */
  const OLD_SCHEMA = `CREATE TABLE IF NOT EXISTS hub_keys (
  name TEXT PRIMARY KEY NOT NULL,
  digest TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))
) STRICT`;

  const USED = '2026-11-18T09:00:00.000Z';

  let directory: string;
  let path: string;
  let active: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'rafa-hub-key-store-old-'));
    path = keysFileName(directory);
    active = mintKey();
    const db = new Database(path, { create: true, readwrite: true, strict: true });
    db.run('PRAGMA journal_mode = WAL');
    db.run(OLD_SCHEMA);
    const insert = db.query('INSERT INTO hub_keys (name, digest, created_by, created_at, last_used_at, paused, deleted) VALUES ($name, $digest, \'markos\', $at, $used, $paused, $deleted)');
    insert.run({ name: 'active', digest: keyDigest(active), at: '2026-11-17T10:00:00.000Z', used: USED, paused: 0, deleted: 0 });
    insert.run({ name: 'paused', digest: keyDigest(mintKey()), at: '2026-11-17T10:01:00.000Z', used: null, paused: 1, deleted: 0 });
    insert.run({ name: 'gone', digest: keyDigest(mintKey()), at: '2026-11-17T10:02:00.000Z', used: USED, paused: 0, deleted: 1 });
    db.close();
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  /** Opens the file, hands the store to `work`, and closes it. */
  async function withStore<T>(work: (store: HubKeyStore) => Promise<T>): Promise<T> {
    const store = openSqliteKeyStore({ path, now: ticking() });
    try {
      return await work(store);
    } finally {
      store.close();
    }
  }

  /** Runs `sql` on the file by hand, as no store call does, answering its rows. */
  function byHand(sql: string): readonly unknown[] {
    const db = new Database(path, { readwrite: true, strict: true });
    try {
      return db.query(sql).all();
    } finally {
      db.close();
    }
  }

  const PICKS = 'SELECT key_name, project, level FROM hub_key_projects ORDER BY key_name';

  it('gives each key, active, paused and deleted, every project at full, the rest of its row as it was', async () => {
    await withStore(async (store) => {
      const common = { createdBy: 'markos', projects: [{ project: '*', level: 'full' as const }] };
      expect(await store.list()).toEqual([
        { ...common, name: 'active', createdAt: '2026-11-17T10:00:00.000Z', lastUsedAt: USED, paused: false, deleted: false },
        { ...common, name: 'paused', createdAt: '2026-11-17T10:01:00.000Z', lastUsedAt: null, paused: true, deleted: false },
        { ...common, name: 'gone', createdAt: '2026-11-17T10:02:00.000Z', lastUsedAt: USED, paused: false, deleted: true },
      ]);
      expect((await store.findByDigest(keyDigest(active)))?.name).toBe('active');
    });
  });

  it('adds no row on a second open, nor to a key narrowed since', async () => {
    await withStore((store) => store.list());
    const filled = byHand(PICKS);
    expect(filled).toHaveLength(3);
    await withStore((store) => store.list());
    expect(byHand(PICKS)).toEqual(filled);

    await withStore(async (store) => {
      await store.grant('active', { project: 'alpha', level: 'read' });
      await store.revoke('active', '*');
    });
    const narrowed = await withStore((store) => store.list());
    expect(narrowed[0]?.projects).toEqual([{ project: 'alpha', level: 'read' }]);
  });

  it('gives nothing back to a key whose picks were removed by hand, listing it with none', async () => {
    await withStore((store) => store.list());
    byHand('DELETE FROM hub_key_projects WHERE key_name = \'active\'');

    const listed = await withStore((store) => store.list());

    expect(listed.map(({ name, projects }) => ({ name, projects }))).toEqual([
      { name: 'active', projects: [] },
      { name: 'paused', projects: [...EVERY] },
      { name: 'gone', projects: [...EVERY] },
    ]);
  });

  it('gives nothing back to a file whose picks were all removed by hand', async () => {
    await withStore((store) => store.list());
    byHand('DELETE FROM hub_key_projects');
    expect((await withStore((store) => store.list())).map(({ projects }) => projects)).toEqual([[], [], []]);
  });

  it('waits for another process migrating the file, and fills in nothing after it', async () => {
    const migrating = `
      import { Database } from 'bun:sqlite';
      const db = new Database(${JSON.stringify(path)}, { readwrite: true, strict: true });
      db.run('BEGIN IMMEDIATE');
      db.run("CREATE TABLE hub_key_projects (key_name TEXT NOT NULL, project TEXT NOT NULL, level TEXT NOT NULL, PRIMARY KEY (key_name, project)) STRICT");
      db.run("INSERT INTO hub_key_projects VALUES ('active', 'alpha', 'read')");
      await Bun.write(Bun.stdout, 'locked');
      await Bun.sleep(300);
      db.run('COMMIT');
      db.close();
    `;
    const other = Bun.spawn([process.execPath, '-e', migrating], { stdout: 'pipe', stderr: 'inherit' });
    try {
      const reader = other.stdout.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('locked');
      expect(byHand('SELECT name FROM sqlite_master WHERE name = \'hub_key_projects\'')).toEqual([]);

      const listed = await withStore((store) => store.list());

      expect(listed.map(({ projects }) => projects)).toEqual([[{ project: 'alpha', level: 'read' }], [], []]);
      expect(await other.exited).toBe(0);
    } finally {
      other.kill();
    }
  });
});
