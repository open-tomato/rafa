/**
 * The root `rafa effort schema` and `rafa effort migrate` open the store
 * under, dispatched from the checkouts of one real repository per case: a
 * main checkout tracking a `rafa.config.ts` and ignoring `.rafa/`, a
 * linked worktree holding no `.rafa/config.yaml`, which defers its state
 * to the main checkout, and one holding its own, an island.
 *
 * Every store is planted by this build with one synthetic migration held
 * back, so a migrate has work to do and shows in the store's own log
 * which file it swapped. Each deferring case has an island case beside it
 * that answers the island's own store, and the live-loop refusal is asked
 * with the loop recorded in one checkout at a time.
 */
import type { CapturedRun } from '../../tests/cli-capture.js';
import type { RuntimeIdentity } from '@open-tomato/rafa/core/runtime';
import type { SqliteMigration } from '@open-tomato/rafa/store/migrations';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { beginSession } from '@open-tomato/rafa/core/loop';
import { bringForward } from '@open-tomato/rafa/store/bring-forward';
import { sqliteStorePath, SQLITE_MIGRATIONS } from '@open-tomato/rafa/store/sqlite';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { dispatchInProject, plantProjectConfig } from '../../tests/cli-capture.js';

import { createMigrateCommand } from './migrate.js';
import { createSchemaCommand } from './schema.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-effort-state-root-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** A case planting a repository with two worktrees. */
const GIT_TIMEOUT = { timeout: 30_000 };

/** The subject both commands sit under, declared for the registry a case dispatches over. */
const EFFORT_SUBJECT = { name: 'effort', summary: 'the effort store' };

/** An installed runtime, which may swap a migrated store in. */
const INSTALLED: RuntimeIdentity = { kind: 'installed', entry: '/home/u/.rafa/runtime/0.62.0/cli.js' };

/** The entry every planted store has pending. */
const PENDING: SqliteMigration = {
  id: 'synthetic-notes',
  breaks: [],
  sql: 'CREATE TABLE synthetic_notes (seq INTEGER PRIMARY KEY, note TEXT);',
};

const MIGRATIONS: readonly SqliteMigration[] = [...SQLITE_MIGRATIONS, PENDING];

/** The line a run prints for a store holding {@link PENDING} not yet applied. */
const PENDING_LINE = 'Pending (1): synthetic-notes';

const SESSION_ID = '11111111-2222-3333-4444-555555555555';

/** The checkouts of one planted repository, and the empty home they are found under. */
interface Planted {
  readonly main: string;
  readonly deferring: string;
  readonly island: string;
  readonly home: string;
}

/** Runs git in `cwd` with no config but the test identity's. */
function git(cwd: string, home: string, args: readonly string[]): void {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: { ...Object.fromEntries(inherited), HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...gitIdentityEnv() },
  });
}

/** Plants the repository a case runs in; see the module note. */
function plant(): Planted {
  const base = realpathSync(mkdtempSync(join(scope, 'case-')));
  const planted = {
    main: join(base, 'main'),
    deferring: join(base, 'deferring'),
    island: join(base, 'island'),
    home: join(base, 'home'),
  };
  mkdirSync(planted.main);
  mkdirSync(planted.home);
  writeFileSync(join(planted.main, 'rafa.config.ts'), 'export default {};\n');
  writeFileSync(join(planted.main, '.gitignore'), '.rafa/\n');
  git(planted.main, planted.home, ['init', '-q', '-b', 'main']);
  git(planted.main, planted.home, ['add', '.']);
  git(planted.main, planted.home, ['commit', '-q', '-m', 'root']);
  git(planted.main, planted.home, ['worktree', 'add', '-q', '-b', 'feat/deferring', planted.deferring]);
  git(planted.main, planted.home, ['worktree', 'add', '-q', '-b', 'feat/island', planted.island]);
  plantProjectConfig(planted.main);
  plantProjectConfig(planted.island);
  return planted;
}

/** Plants a store at `path` with {@link PENDING} held back, and answers the path. */
function plantStore(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, readwrite: true });
  try {
    bringForward(db, path, 'write', 'open', { migrations: SQLITE_MIGRATIONS });
  } finally {
    db.close();
  }
  return path;
}

/** Whether the store at `path` logs {@link PENDING} as applied. */
function isMigrated(path: string): boolean {
  const db = new Database(path, { readonly: true });
  try {
    return db.query('SELECT id FROM schema_migrations WHERE id = ?').all(PENDING.id).length === 1;
  } finally {
    db.close();
  }
}

/** Records a `running` loop under `root`, its pid read as alive by the seam. */
function plantLiveLoop(root: string): void {
  beginSession(root, {
    sessionId: SESSION_ID,
    planStub: 'rafa-23-demo',
    plan: '.rafa/plans/PLAN-rafa-23-demo.md',
    branch: 'feat/rafa-23-demo',
    pid: 424242,
    startedAt: '2026-12-25T09:00:00.000Z',
  }, { isAlive: () => true });
}

/** Dispatches `effort <words>` from `cwd`, over {@link MIGRATIONS}. */
async function run(planted: Planted, cwd: string, words: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<CapturedRun> {
  const commands = [
    createSchemaCommand({ migrations: MIGRATIONS }),
    createMigrateCommand({ migrations: MIGRATIONS, identity: INSTALLED, isAlive: () => true }),
  ];
  return dispatchInProject(['effort', ...words], [EFFORT_SUBJECT], commands, { root: cwd, home: planted.home }, env);
}

describe('rafa effort schema and the project\'s state root', () => {
  it('reads the main checkout\'s store from a deferring worktree, making no .rafa/ there', async () => {
    const planted = plant();
    const store = plantStore(sqliteStorePath(planted.main));
    const before = readFileSync(store);

    const outcome = await run(planted, planted.deferring, ['schema']);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain(`Effort store: ${store}\n`);
    expect(outcome.stdout).toContain(PENDING_LINE);
    expect(readFileSync(store).equals(before)).toBe(true);
    expect(existsSync(join(planted.deferring, '.rafa'))).toBe(false);
  }, GIT_TIMEOUT);

  it('reads an island\'s own store, and calls it absent while only the main checkout holds one', async () => {
    const planted = plant();
    plantStore(sqliteStorePath(planted.main));
    const own = sqliteStorePath(planted.island);

    const absent = await run(planted, planted.island, ['schema']);
    plantStore(own);
    const held = await run(planted, planted.island, ['schema']);

    expect(absent.stdout).toContain(`Effort store: ${own}\nNo store yet`);
    expect(held.exitCode).toBe(0);
    expect(held.stdout).toContain(`Effort store: ${own}\n`);
    expect(held.stdout).toContain(PENDING_LINE);
  }, GIT_TIMEOUT);

  it('reads the store under RAFA_EFFORT_DIR from a deferring worktree', async () => {
    const planted = plant();
    plantStore(sqliteStorePath(planted.main));
    const copyDir = join(planted.home, 'copy');
    const copy = plantStore(join(copyDir, 'effort.sqlite'));

    const outcome = await run(planted, planted.deferring, ['schema'], { RAFA_EFFORT_DIR: copyDir });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain(`Effort store: ${copy}\n`);
  }, GIT_TIMEOUT);

  it('refuses a RAFA_EFFORT_DIR naming the main checkout\'s own store from a deferring worktree', async () => {
    const planted = plant();
    const storeDir = dirname(plantStore(sqliteStorePath(planted.main)));

    const outcome = await run(planted, planted.deferring, ['schema'], { RAFA_EFFORT_DIR: storeDir });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('❌ rafa effort schema:');
    expect(outcome.stderr).toContain('RAFA_EFFORT_DIR');
  }, GIT_TIMEOUT);
});

describe('rafa effort migrate and the project\'s state root', () => {
  it('builds beside the main checkout\'s store under --dry-run from a deferring worktree, leaving both as they were', async () => {
    const planted = plant();
    const store = plantStore(sqliteStorePath(planted.main));
    const before = readFileSync(store);

    const outcome = await run(planted, planted.deferring, ['migrate', '--dry-run']);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain(`Applies synthetic-notes to ${store}`);
    expect(outcome.stdout).toContain('🔍 Dry run:');
    expect(readdirSync(dirname(store))).toEqual(['effort.sqlite']);
    expect(readFileSync(store).equals(before)).toBe(true);
    expect(existsSync(join(planted.deferring, '.rafa'))).toBe(false);
  }, GIT_TIMEOUT);

  it('swaps the main checkout\'s store from a deferring worktree, the backup kept beside it', async () => {
    const planted = plant();
    const store = plantStore(sqliteStorePath(planted.main));

    const outcome = await run(planted, planted.deferring, ['migrate']);

    expect(outcome.exitCode).toBe(0);
    expect(isMigrated(store)).toBe(true);
    expect(readdirSync(dirname(store)).filter((name) => name.endsWith('.bak'))).toHaveLength(1);
    expect(existsSync(join(planted.deferring, '.rafa'))).toBe(false);
  }, GIT_TIMEOUT);

  it('swaps an island\'s own store, leaving the main checkout\'s alone', async () => {
    const planted = plant();
    const store = plantStore(sqliteStorePath(planted.main));
    const own = plantStore(sqliteStorePath(planted.island));

    const outcome = await run(planted, planted.island, ['migrate']);

    expect(outcome.exitCode).toBe(0);
    expect(isMigrated(own)).toBe(true);
    expect(isMigrated(store)).toBe(false);
  }, GIT_TIMEOUT);

  it('swaps the store under RAFA_EFFORT_DIR from a deferring worktree, leaving the main checkout\'s alone', async () => {
    const planted = plant();
    const store = plantStore(sqliteStorePath(planted.main));
    const copyDir = join(planted.home, 'copy');
    const copy = plantStore(join(copyDir, 'effort.sqlite'));

    const outcome = await run(planted, planted.deferring, ['migrate'], { RAFA_EFFORT_DIR: copyDir });

    expect(outcome.exitCode).toBe(0);
    expect(isMigrated(copy)).toBe(true);
    expect(isMigrated(store)).toBe(false);
  }, GIT_TIMEOUT);

  it('refuses from a deferring worktree beside a loop the main checkout records, changing nothing', async () => {
    const planted = plant();
    const store = plantStore(sqliteStorePath(planted.main));
    plantLiveLoop(planted.main);
    const before = readFileSync(store);

    const outcome = await run(planted, planted.deferring, ['migrate']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(`REFUSED — loop ${SESSION_ID} (pid 424242, plan rafa-23-demo) is running on this store`);
    expect(readdirSync(dirname(store))).toEqual(['effort.sqlite']);
    expect(readFileSync(store).equals(before)).toBe(true);
  }, GIT_TIMEOUT);

  it('passes an island by the main checkout\'s loop, and refuses it beside a loop of its own', async () => {
    const planted = plant();
    const own = plantStore(sqliteStorePath(planted.island));
    plantLiveLoop(planted.main);

    const passed = await run(planted, planted.island, ['migrate']);
    rmSync(dirname(own), { recursive: true });
    plantStore(own);
    plantLiveLoop(planted.island);
    const refused = await run(planted, planted.island, ['migrate']);

    expect(passed.exitCode).toBe(0);
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain(`REFUSED — loop ${SESSION_ID}`);
    expect(isMigrated(own)).toBe(false);
  }, GIT_TIMEOUT);
});
