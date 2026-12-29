/**
 * The adoption record over real store files, under this machine's host id
 * and the scratch repository's own project: what stays of `hub_adoption`
 * when a backup is put back over its store, when the file is copied to
 * another path, and when `rafa effort merge`, spawned as a real
 * subprocess (`bun src/rafa.ts`), merges an adopted store into another.
 *
 * `store-meta.test.ts` covers each mint reason under installed seams;
 * this file installs none. A read settles nothing, so every case makes a
 * writing open before it expects a record to be gone, and reads the
 * store's origin to show that the open did mint.
 */
import type { ScratchRepo } from './cli-capture.js';

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { readHubAdoption, recordHubAdoption } from '@open-tomato/rafa/store';
import { vacuumInto } from '@open-tomato/rafa/store/copy';
import { writeSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { readStoreOrigin } from '@open-tomato/rafa/store/store-meta';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { expectExit, plantScratchRepo, runRafa } from './cli-capture.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adoption-files-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** How long a case that spawns may take before it is killed. */
const SPAWN_TIMEOUT = 60_000;

const HUB = 'hub-one';
const OTHER_HUB = 'hub-two';
const ADOPTED_AT = new Date('2026-09-30T07:00:00.000Z');
const RECORD = { hubId: HUB, project: 'project-one', keyName: 'laptop', adoptedAt: ADOPTED_AT.toISOString() };

/** A scratch repository with one commit, so a mint of a store under it knows its project. */
function committedRepo(): ScratchRepo {
  const scratch = plantScratchRepo(scope);
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'root'], {
    cwd: scratch.repo,
    stdio: 'pipe',
    env: { ...process.env, HOME: scratch.home, GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
  });
  return scratch;
}

/** The path of a store in the directory `device` of `scratch`, not yet made. */
function storePath(scratch: ScratchRepo, device: string): string {
  const path = join(scratch.repo, device, 'effort.sqlite');
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

/** A writing open that inserts no row: it settles the store's identity, making the store when there is none. */
function openForWrite(path: string): void {
  writeSqliteStore(path, 1, undefined, () => undefined);
}

/** A new store in `device` of `scratch`, joined to `hubId`. */
function adoptedStore(scratch: ScratchRepo, device: string, hubId = HUB): string {
  const path = storePath(scratch, device);
  recordHubAdoption(path, { hubId, project: RECORD.project, keyName: RECORD.keyName, adoptedAt: ADOPTED_AT });
  return path;
}

/** The origin of the store at `path`, which must have one. */
function originOf(path: string): string {
  const origin = readStoreOrigin(path);
  if (origin === null) throw new Error(`no origin in ${path}`);
  return origin;
}

/** Plants one session under the store's own origin, on a connection that settles no identity. */
function plantSession(path: string, key: string): void {
  const db = new Database(path, { readwrite: true });
  try {
    db.query('INSERT INTO sessions (seq, origin_store, origin_seq, session_id, row_json) VALUES (1, ?, 1, ?, ?)')
      .run(originOf(path), `session-${key}`, '{}');
  } finally {
    db.close();
  }
}

/** The hub ids in `hub_adoption` of the file at `path`. */
function adoptedHubs(path: string): string[] {
  const db = new Database(path, { readonly: true });
  try {
    return db.query<{ hub_id: string }, []>('SELECT hub_id FROM hub_adoption ORDER BY hub_id').all()
      .map((row) => row.hub_id);
  } finally {
    db.close();
  }
}

/** The session ids of the file at `path`. */
function sessionsOf(path: string): string[] {
  const db = new Database(path, { readonly: true });
  try {
    return db.query<{ session_id: string }, []>('SELECT session_id FROM sessions ORDER BY session_id').all()
      .map((row) => row.session_id);
  } finally {
    db.close();
  }
}

describe('a .bak put back over its store', () => {
  it('keeps the adoption through the mint its next write makes', () => {
    const path = adoptedStore(committedRepo(), 'device-a');
    const origin = originOf(path);
    const backup = `${path}.bak`;
    vacuumInto(path, backup);

    renameSync(backup, path);
    openForWrite(path);

    expect(originOf(path)).not.toBe(origin);
    expect(readHubAdoption(path, HUB)).toEqual(RECORD);
  });

  it('keeps the adoption when it is copied into the file of a store written since', () => {
    const path = adoptedStore(committedRepo(), 'device-a');
    const origin = originOf(path);
    const backup = `${path}.bak`;
    copyFileSync(path, backup);
    openForWrite(path);

    copyFileSync(backup, path);
    openForWrite(path);

    expect(originOf(path)).not.toBe(origin);
    expect(readHubAdoption(path, HUB)).toEqual(RECORD);
  });
});

describe('a copy opened at another path', () => {
  it('has no adoption from its first write on, and leaves the original its own', () => {
    const scratch = committedRepo();
    const path = adoptedStore(scratch, 'device-a');
    const copy = storePath(scratch, 'device-b');
    copyFileSync(path, copy);
    expect(readHubAdoption(copy, HUB)).toEqual(RECORD);

    openForWrite(copy);

    expect(originOf(copy)).not.toBe(originOf(path));
    expect(readHubAdoption(copy, HUB)).toBeNull();
    expect(adoptedHubs(copy)).toEqual([]);
    expect(readHubAdoption(path, HUB)).toEqual(RECORD);
  });
});

describe('rafa effort merge of an adopted store into another', () => {
  /** Merges an adopted store holding one session into the one `into` makes, and answers both paths. */
  function mergeAdopted(into: (scratch: ScratchRepo) => string): { path: string; otherPath: string } {
    const scratch = committedRepo();
    const otherPath = adoptedStore(scratch, 'device-b');
    plantSession(otherPath, 'b1');
    const path = into(scratch);

    const outcome = runRafa(scratch, scratch.repo, ['effort', 'merge', otherPath], { RAFA_EFFORT_DIR: dirname(path) });

    expectExit(outcome, 0, scratch);
    return { path, otherPath };
  }

  it('brings the rows and no adoption into a store that has none', () => {
    const { path, otherPath } = mergeAdopted((scratch) => {
      const fresh = storePath(scratch, 'device-a');
      openForWrite(fresh);
      return fresh;
    });

    openForWrite(path);

    expect(sessionsOf(path)).toEqual(['session-b1']);
    expect(adoptedHubs(path)).toEqual([]);
    expect(readHubAdoption(otherPath, HUB)).toEqual(RECORD);
  }, SPAWN_TIMEOUT);

  it('leaves the receiving store its own adoption and no other, in it and in the backup', () => {
    const { path } = mergeAdopted((scratch) => adoptedStore(scratch, 'device-a', OTHER_HUB));

    openForWrite(path);

    expect(sessionsOf(path)).toEqual(['session-b1']);
    expect(adoptedHubs(path)).toEqual([OTHER_HUB]);
    const backup = readdirSync(dirname(path)).find((name) => name.endsWith('.bak'));
    expect(backup).toBeDefined();
    expect(adoptedHubs(join(dirname(path), backup ?? ''))).toEqual([OTHER_HUB]);
  }, SPAWN_TIMEOUT);
});
