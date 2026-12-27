/**
 * The spec's controls of row scope, run through the `service` strategy
 * (`sync.ts`) as a project that names no `effort.syncRefs` makes it: a
 * row goes to the hub only once the ref it was recorded on has been seen
 * on `origin`. One case per control.
 *
 * The device is a real effort store in a scratch git repository of this
 * file's temporary directory with a bare `origin`, its branches pushed,
 * merged and deleted by git itself. The hub is the `Bun.serve` stand-in
 * of `testdata/stand-in-hub.ts`, and the token reader is a stand-in too.
 * No provider is asked: the head a case needs is written to
 * `public_refs` as collect records it, under the source `provider`.
 */
import type { ServiceHub, ServiceSync } from './sync.js';
import type { StandInHub } from './testdata/stand-in-hub.js';
import type { CommitEffortRow, SessionEffortRow, SqliteEffortStore } from '@open-tomato/rafa/store';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openSqliteStore } from '@open-tomato/rafa/store';
import { Database } from 'bun:sqlite';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { createServiceSync } from './sync.js';
import { startStandInHub } from './testdata/stand-in-hub.js';

const TOKEN = 'ghp_row_scope_test_token';
const TOKEN_SECRET = 'hub-token';

/** Long enough for a local answer. */
const TIMEOUT_MS = 2000;

/** The time of every push, and of the head a case records. */
const NOW = '2026-12-01T08:00:00.000Z';

/** The branch only the device has until a case pushes it. */
const LOCAL = 'feat/local';

/** The branch a case merges into `main` and deletes. */
const MERGED = 'feat/merged';

/** What a push the hub took answers. */
const PUSHED = { status: 'pushed', path: null } as const;

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-row-scope-')));

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** Runs git in `cwd` with no `GIT_*` variable reaching it, and answers what it printed. */
function git(cwd: string, ...args: readonly string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const ran = Bun.spawnSync(['git', '-c', 'user.name=rafa-test', '-c', 'user.email=rafa-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${ran.stderr.toString()}`);
  return ran.stdout.toString().trim();
}

/** One device: its repository, its store, and the store's file. */
interface Device {
  readonly root: string;
  readonly store: SqliteEffortStore;
  readonly path: string;
}

/** A device with an empty store, `main` pushed to its bare `origin`, and {@link LOCAL} on no `origin`. */
function device(): Device {
  const bare = mkdtempSync(join(scope, 'origin-'));
  git(bare, 'init', '-q', '--bare', '--initial-branch=main');
  const root = mkdtempSync(join(scope, 'device-'));
  git(root, 'init', '-q', '--initial-branch=main');
  git(root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'root');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '--no-verify', 'origin', 'main');
  git(root, 'branch', LOCAL);
  const store = openSqliteStore(root);
  return { root, store, path: store.path('sessions') };
}

/** Records the session `sessionId` on every branch of `branches` in `at`'s store. */
function record(at: Device, sessionId: string, ...branches: readonly string[]): void {
  const gitBranchCounts = Object.fromEntries(branches.map((branch) => [branch, 1]));
  at.store.append('sessions', [{ sessionId, gitBranchCounts } as unknown as SessionEffortRow]);
}

/** Commits on `branch`, records the commit in `at`'s store, leaves `main` checked out and answers the sha. */
function commitOn(at: Device, branch: string): string {
  git(at.root, 'checkout', '-q', branch);
  git(at.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', `work on ${branch}`);
  const sha = git(at.root, 'rev-parse', 'HEAD');
  git(at.root, 'checkout', '-q', 'main');
  at.store.append('commits', [{ sha, timestamp: NOW } as CommitEffortRow]);
  return sha;
}

/** Runs `use` over `at`'s store file. */
function over<T>(at: Device, use: (db: Database) => T): T {
  const db = new Database(at.path, { readwrite: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** The rows `at`'s store lists as held back, each with the ref that holds it. */
function held(at: Device): { readonly table: string; readonly seq: number; readonly ref: string | null }[] {
  return over(at, (db) => db
    .query<{ table: string; seq: number; ref: string | null }, []>(
      'SELECT table_name AS "table", local_seq AS seq, ref FROM push_held ORDER BY table_name, local_seq',
    )
    .all());
}

/** The strategy over `at`'s store for `to`, naming no `syncRefs` unless `hubOver` does. */
function serviceOf(at: Device, to: StandInHub, hubOver: Partial<ServiceHub> = {}): ServiceSync {
  return createServiceSync({
    repoRoot: at.root,
    backend: 'sqlite',
    hub: { url: to.url, tokenSecret: TOKEN_SECRET, timeoutMs: TIMEOUT_MS, ...hubOver },
    readSecret: async () => TOKEN,
    now: () => new Date(NOW),
  });
}

/** The sessions `to` holds, in the order it took them. */
function sessionsAt(to: StandInHub): string[] {
  return to.held('sessions').map((row) => String(row['session_id']));
}

/** The commits `to` holds, in the order it took them. */
function commitsAt(to: StandInHub): string[] {
  return to.held('commits').map((row) => String(row['sha']));
}

/** The rows each push `to` saw carried. */
function pushed(to: StandInHub): number[] {
  return to.requests.filter(({ path }) => path === '/v1/effort/push').map(({ rows }) => rows);
}

describe('the controls of row scope', () => {
  let to: StandInHub;

  beforeEach(() => {
    to = startStandInHub();
  });

  afterEach(async () => {
    await to.stop();
  });

  it('lists a session on a local-only branch in push_held and leaves it out of the payload', async () => {
    const at = device();
    record(at, 'public', 'main');
    record(at, 'private', LOCAL);

    expect(await serviceOf(at, to).push({ to: null })).toEqual(PUSHED);

    expect(held(at)).toEqual([{ table: 'sessions', seq: 2, ref: LOCAL }]);
    expect(pushed(to)).toEqual([1]);
    expect(sessionsAt(to)).toEqual(['public']);
  });

  it('carries the held session in the sync after its branch is pushed, and empties the list', async () => {
    const at = device();
    record(at, 'private', LOCAL);
    await serviceOf(at, to).push({ to: null });
    expect(held(at)).toHaveLength(1);
    expect(sessionsAt(to)).toEqual([]);

    git(at.root, 'push', '-q', '--no-verify', 'origin', LOCAL);
    expect(await serviceOf(at, to).push({ to: null })).toEqual(PUSHED);

    expect(sessionsAt(to)).toEqual(['private']);
    expect(held(at)).toEqual([]);
  });

  it('shares a merged branch deleted on origin that only its pull request head names', async () => {
    const at = device();
    git(at.root, 'branch', MERGED);
    const head = commitOn(at, MERGED);
    record(at, 'merged', MERGED);
    git(at.root, 'push', '-q', '--no-verify', 'origin', MERGED);
    // A squash merge, so that `main` does not reach the head of the branch.
    git(at.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'squash of the merged branch');
    git(at.root, 'push', '-q', '--no-verify', 'origin', 'main');
    git(at.root, 'push', '-q', '--no-verify', 'origin', '--delete', MERGED);
    git(at.root, 'branch', '-q', '-D', MERGED);
    expect(git(at.root, 'for-each-ref', '--format=%(refname)', 'refs/remotes/origin')).toBe('refs/remotes/origin/main');

    // With no head recorded nothing says the branch was ever on origin.
    await serviceOf(at, to).push({ to: null });
    expect(sessionsAt(to)).toEqual([]);
    expect(commitsAt(to)).toEqual([]);
    expect(held(at)).toHaveLength(2);

    over(at, (db) => db.run(
      'INSERT INTO public_refs (ref, tip_oid, first_seen_at, source) VALUES (?, ?, ?, ?)',
      [MERGED, head, NOW, 'provider'],
    ));
    await serviceOf(at, to).push({ to: null });

    expect(sessionsAt(to)).toEqual(['merged']);
    expect(commitsAt(to)).toEqual([head]);
    expect(held(at)).toEqual([]);
  });

  it('holds a session on two branches of which one is local', async () => {
    const at = device();
    record(at, 'both', 'main', LOCAL);
    record(at, 'public', 'main');

    await serviceOf(at, to).push({ to: null });

    expect(held(at)).toEqual([{ table: 'sessions', seq: 1, ref: LOCAL }]);
    expect(sessionsAt(to)).toEqual(['public']);
  });

  it('counts no row waiting in a store whose public rows are pushed and whose other rows are held', async () => {
    const at = device();
    record(at, 'public', 'main');
    record(at, 'private', LOCAL);
    commitOn(at, LOCAL);
    const service = serviceOf(at, to);
    expect(await service.pendingPush()).toBe(1);

    await service.push({ to: null });

    expect(held(at)).toHaveLength(2);
    expect(await service.pendingPush()).toBe(0);
  });

  it('pushes everything under effort.syncRefs: all', async () => {
    const at = device();
    record(at, 'public', 'main');
    record(at, 'private', LOCAL);
    record(at, 'both', 'main', LOCAL);
    record(at, 'detached', 'HEAD');
    const sha = commitOn(at, LOCAL);
    const service = serviceOf(at, to, { syncRefs: 'all' });
    expect(await service.pendingPush()).toBe(5);

    expect(await service.push({ to: null })).toEqual(PUSHED);

    expect(sessionsAt(to)).toEqual(['public', 'private', 'both', 'detached']);
    expect(commitsAt(to)).toEqual([sha]);
    expect(held(at)).toEqual([]);
    expect(await service.pendingPush()).toBe(0);
  });
});
