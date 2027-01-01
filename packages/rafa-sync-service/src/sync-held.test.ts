/**
 * Tests for the rows a push of the `service` strategy (`sync.ts`) holds
 * back under `effort.syncRefs: tracked`, and lets go: first the pushes
 * that must change nothing, then the rows held and released, then the
 * order the list and the cursor are written in.
 *
 * Each device is a real effort store in a scratch git repository of this
 * file's temporary directory, whose bare `origin` has `main` alone until
 * a case pushes a branch. Each hub is the `Bun.serve` stand-in of
 * `testdata/stand-in-hub.ts`, and the token reader is a stand-in too.
 */
import type { ServiceHub, ServiceSync, ServiceSyncOptions } from './sync.js';
import type { StandInHub } from './testdata/stand-in-hub.js';
import type { CommitEffortRow, SessionEffortRow, SqliteEffortStore } from '@open-tomato/rafa/store';

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { exportWirePayload, openSqliteStore, readConflictedRows } from '@open-tomato/rafa/store';
import { Database } from 'bun:sqlite';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { SYNC_STATE_FILE_NAME } from './state.js';
import { createServiceSync } from './sync.js';
import { startStandInHub } from './testdata/stand-in-hub.js';

const TOKEN = 'ghp_sync_held_test_token';
const TOKEN_SECRET = 'hub-token';

/** Long enough for a local answer. */
const TIMEOUT_MS = 2000;

/** When the pushes of a case run, unless it names another time. */
const FIRST = '2026-12-01T08:00:00.000Z';
const LATER = '2026-12-02T08:00:00.000Z';

/** The branch only the device has until a case pushes it. */
const LOCAL = 'feat/local';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-sync-held-')));

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

let hubs: StandInHub[] = [];

afterEach(async () => {
  await Promise.all(hubs.map((hub) => hub.stop()));
  hubs = [];
});

/** A stand-in hub, stopped after the case. */
function hub(): StandInHub {
  const started = startStandInHub();
  hubs = [...hubs, started];
  return started;
}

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

/** Pushes `branch` of `at` to its `origin`, from when on its rows are public. */
function publish(at: Device, branch = LOCAL): void {
  git(at.root, 'push', '-q', '--no-verify', 'origin', branch);
}

/** Records the session `sessionId` on `branch` in `at`'s store. */
function record(at: Device, sessionId: string, branch: string): void {
  at.store.append('sessions', [{ sessionId, gitBranchCounts: { [branch]: 1 } } as unknown as SessionEffortRow]);
}

/** Runs `use` over the store file at `path`. */
function over<T>(path: string, use: (db: Database) => T): T {
  const db = new Database(path, { readwrite: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** Renames a copy of `at`'s store file over it, so the next write gives the store a new origin. */
function replaceByCopy(at: Device): void {
  copyFileSync(at.path, `${at.path}.copy`);
  renameSync(`${at.path}.copy`, at.path);
}

/** One row of `push_held` as a case reads it. */
interface Listed {
  readonly table: string;
  readonly seq: number;
  readonly ref: string | null;
  readonly since: string;
}

/** The rows `at`'s store lists as held back. */
function listed(at: Device): Listed[] {
  return over(at.path, (db) => db
    .query<Listed, []>('SELECT table_name AS "table", local_seq AS seq, ref, held_since AS since FROM push_held ORDER BY table_name, local_seq')
    .all());
}

/** The session `seq`, held by {@link LOCAL} since {@link FIRST}. */
function heldSession(seq: number): Listed {
  return { table: 'sessions', seq, ref: LOCAL, since: FIRST };
}

/** The state file of `at`'s store. */
function statePathOf(at: Device): string {
  return join(dirname(at.path), SYNC_STATE_FILE_NAME);
}

/** The state file's text, null when there is none. */
function stateText(at: Device): string | null {
  return existsSync(statePathOf(at))
    ? readFileSync(statePathOf(at), 'utf8')
    : null;
}

/** The push cursor of `table`, of the one store `at`'s state file names. */
function pushCursor(at: Device, table = 'sessions'): number | undefined {
  const { stores } = JSON.parse(readFileSync(statePathOf(at), 'utf8')) as { stores: Record<string, { push: Record<string, number> }> };
  const [entry] = Object.values(stores);
  return entry?.push[table];
}

/** What a push of `at` could change: its list and its state file. */
function changeable(at: Device): { readonly list: Listed[]; readonly state: string | null } {
  return { list: listed(at), state: stateText(at) };
}

/** The strategy over `at`'s store for `to`, naming no `syncRefs` unless `hubOver` does. */
function serviceOf(at: Device, to: StandInHub, hubOver: Partial<ServiceHub> = {}, options: Partial<ServiceSyncOptions> = {}): ServiceSync {
  return createServiceSync({
    repoRoot: at.root,
    backend: 'sqlite',
    hub: { url: to.url, tokenSecret: TOKEN_SECRET, timeoutMs: TIMEOUT_MS, ...hubOver },
    readSecret: async () => TOKEN,
    now: () => new Date(FIRST),
    ...options,
  });
}

/** The sessions `to` holds, in the order it took them. */
function taken(to: StandInHub): string[] {
  return to.held('sessions').map((row) => String(row['session_id']));
}

/** The rows each push `to` saw carried. */
function pushed(to: StandInHub): number[] {
  return to.requests.filter(({ path }) => path === '/v1/effort/push').map(({ rows }) => rows);
}

/** The error `call` rejected with. */
async function rejectionOf(call: Promise<unknown>): Promise<Error> {
  try {
    await call;
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error(`rejected with a non-error: ${String(error)}`);
  }
  throw new Error('the call resolved');
}

/** What a push the hub took answers. */
const PUSHED = { status: 'pushed', path: null } as const;

/**
 * A device whose next push has every change to make: a row listed by an
 * earlier push that is public by now, a row to list, and a row to send
 * past the cursor.
 */
async function deviceWithChanges(to: StandInHub): Promise<Device> {
  const at = device();
  record(at, 'was-held', LOCAL);
  await serviceOf(at, to).push({ to: null });
  publish(at);
  git(at.root, 'branch', 'spike/other');
  record(at, 'to-hold', 'spike/other');
  record(at, 'public', 'main');
  expect(changeable(at)).toMatchObject({ list: [heldSession(1)] });
  expect(pushCursor(at)).toBe(1);
  return at;
}

/** The push {@link deviceWithChanges} waits for, which proves the calls before it could have changed both. */
async function expectChanges(at: Device, to: StandInHub, before: ReturnType<typeof changeable>): Promise<void> {
  expect(changeable(at)).toEqual(before);
  expect(taken(to)).toEqual([]);
  expect(await serviceOf(at, to).push({ to: null })).toEqual(PUSHED);
  expect(listed(at)).toEqual([{ table: 'sessions', seq: 2, ref: 'spike/other', since: FIRST }]);
  expect(pushCursor(at)).toBe(3);
  expect(taken(to)).toEqual(['was-held', 'public']);
}

describe('a push that must change neither push_held nor the state file', () => {
  it.each([
    ['a 409 naming the migrations the hub lacks', 409, { missing: ['9999-from-a-newer-rafa'] }, 'HubUpgradeRequired'],
    ['a 401', 401, {}, 'HubRefused'],
  ])('is one the hub refused with %s, where the push it takes changes both', async (_case, status, body, name) => {
    const to = hub();
    const at = await deviceWithChanges(to);
    const before = changeable(at);

    to.setFault(() => Response.json({ success: false, error: 'refused', ...body }, { status }));
    expect((await rejectionOf(serviceOf(at, to).push({ to: null }))).name).toBe(name);
    expect(pushed(to)).toEqual([0, 2]);

    to.setFault(null);
    await expectChanges(at, to, before);
  });

  it('is one that failed once it was sent, or never reached the hub', async () => {
    const to = hub();
    const at = await deviceWithChanges(to);
    const before = changeable(at);

    to.setFault(() => new Response('down', { status: 503 }));
    expect((await rejectionOf(serviceOf(at, to).push({ to: null }))).name).toBe('HubUnreachable');
    expect(pushed(to)).toEqual([0, 2]);
    const gone = startStandInHub();
    await gone.stop();
    expect((await rejectionOf(serviceOf(at, gone).push({ to: null }))).name).toBe('HubUnreachable');

    to.setFault(null);
    await expectChanges(at, to, before);
  });

  it('is a dry run, and a count of the rows waiting, both counting the released row and not the held one', async () => {
    const to = hub();
    const at = await deviceWithChanges(to);
    const before = changeable(at);

    expect(await serviceOf(at, to).push({ to: null, dryRun: true })).toEqual({ ...PUSHED, dryRun: true, rows: 2 });
    expect(await serviceOf(at, to).push({ to: null, dryRun: true, limit: 1 })).toEqual({ ...PUSHED, dryRun: true, rows: 1 });
    expect(await serviceOf(at, to).pendingPush()).toBe(2);
    expect(pushed(to)).toEqual([0]);

    await expectChanges(at, to, before);
  });
});

describe('a held row', () => {
  it('is left out of the push, listed with its ref, and waits below the cursor, for a hub naming no syncRefs or tracked', async () => {
    for (const named of [{}, { syncRefs: 'tracked' as const }]) {
      const to = hub();
      const at = device();
      record(at, 'public', 'main');
      record(at, 'private', LOCAL);
      const service = serviceOf(at, to, named);

      expect(await service.pendingPush()).toBe(1);
      expect(await service.push({ to: null })).toEqual(PUSHED);
      expect(taken(to)).toEqual(['public']);
      expect(listed(at)).toEqual([heldSession(2)]);
      expect(pushCursor(at)).toBe(2);
      expect(await service.pendingPush()).toBe(0);
    }
  });

  it('goes with the push after its branch reached origin, leaves the list, and is not sent again', async () => {
    const to = hub();
    const at = device();
    record(at, 'private', LOCAL);
    record(at, 'public', 'main');
    await serviceOf(at, to).push({ to: null });
    await serviceOf(at, to).push({ to: null });
    expect(listed(at)).toEqual([heldSession(1)]);

    publish(at);
    expect(await serviceOf(at, to).pendingPush()).toBe(1);
    await serviceOf(at, to).push({ to: null });
    expect(taken(to)).toEqual(['public', 'private']);
    expect(listed(at)).toEqual([]);
    expect(pushCursor(at)).toBe(2);

    await serviceOf(at, to).push({ to: null });
    expect(pushed(to)).toEqual([1, 0, 1, 0]);
  });

  it('is taken off the list by a push that sends nothing once its table no longer holds it', async () => {
    const to = hub();
    const at = device();
    record(at, 'private', LOCAL);
    await serviceOf(at, to).push({ to: null });
    over(at.path, (db) => db.run('DELETE FROM sessions'));

    await serviceOf(at, to).push({ to: null });
    expect(listed(at)).toEqual([]);
    expect(pushed(to)).toEqual([0, 0]);
  });

  it('is in a push whose rows are all held, which reaches the hub with none and leaves none waiting', async () => {
    const to = hub();
    const at = device();
    record(at, 'one', LOCAL);
    record(at, 'two', LOCAL);

    expect(await serviceOf(at, to).push({ to: null })).toEqual(PUSHED);
    expect(pushed(to)).toEqual([0]);
    expect(listed(at)).toEqual([heldSession(1), heldSession(2)]);
    expect(pushCursor(at)).toBe(2);
    expect(await serviceOf(at, to).pendingPush()).toBe(0);
  });
});

describe('a push under a limit', () => {
  it('smaller than the released rows sends them over several pushes, the cursor still until the last of them went', async () => {
    const to = hub();
    const at = device();
    for (const id of ['h1', 'h2', 'h3']) record(at, id, LOCAL);
    await serviceOf(at, to).push({ to: null });
    publish(at);
    record(at, 'new', 'main');
    const service = serviceOf(at, to);

    await service.push({ to: null, limit: 2 });
    expect(taken(to)).toEqual(['h1', 'h2']);
    expect(listed(at)).toEqual([heldSession(3)]);
    expect(pushCursor(at)).toBe(3);
    expect(await service.pendingPush()).toBe(2);

    await service.push({ to: null, limit: 1 });
    expect(taken(to)).toEqual(['h1', 'h2', 'h3']);
    expect(listed(at)).toEqual([]);
    expect(pushCursor(at)).toBe(3);

    await service.push({ to: null, limit: 1 });
    expect(taken(to)).toEqual(['h1', 'h2', 'h3', 'new']);
    expect(pushCursor(at)).toBe(4);
    expect(await service.pendingPush()).toBe(0);
  });

  it('lists the held rows its cursor passes and leaves those after the cut to the next push', async () => {
    const to = hub();
    const at = device();
    record(at, 'p1', 'main');
    record(at, 'h2', LOCAL);
    record(at, 'p3', 'main');
    record(at, 'h4', LOCAL);
    record(at, 'p5', 'main');
    const service = serviceOf(at, to);

    await service.push({ to: null, limit: 2 });
    expect(pushCursor(at)).toBe(3);
    expect(listed(at)).toEqual([heldSession(2)]);

    await service.push({ to: null, limit: 2 });
    expect(pushCursor(at)).toBe(5);
    expect(listed(at)).toEqual([heldSession(2), heldSession(4)]);
    expect(taken(to)).toEqual(['p1', 'p3', 'p5']);
  });
});

describe('a store given a new origin', () => {
  it('starts its cursor over, keeps its held row listed since the first time, and sends it once when released', async () => {
    const to = hub();
    const at = device();
    record(at, 'public', 'main');
    record(at, 'private', LOCAL);
    await serviceOf(at, to).push({ to: null });
    replaceByCopy(at);
    record(at, 'after', 'main');
    const later = { now: () => new Date(LATER) };

    await serviceOf(at, to, {}, later).push({ to: null });
    expect(to.requests[0]?.device).not.toBe(to.requests[1]?.device);
    expect(pushed(to)).toEqual([1, 2]);
    expect(listed(at)).toEqual([heldSession(2)]);
    expect(pushCursor(at)).toBe(3);

    // Another origin starts the cursor over again, so the released row is both listed and past it.
    publish(at);
    replaceByCopy(at);
    record(at, 'last', 'main');
    await serviceOf(at, to, {}, later).push({ to: null });
    expect(pushed(to)).toEqual([1, 2, 4]);
    expect(taken(to)).toEqual(['public', 'after', 'private', 'last']);
    expect(listed(at)).toEqual([]);
  });
});

describe('a released row merge_conflicts names', () => {
  /** A device whose one listed commit is public by now and in conflict with a peer's row on the hub. */
  async function conflicted(): Promise<{ readonly at: Device; readonly to: StandInHub }> {
    const to = hub();
    const at = device();
    git(at.root, 'checkout', '-q', LOCAL);
    git(at.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'local');
    const sha = git(at.root, 'rev-parse', 'HEAD');
    at.store.append('commits', [{ sha, timestamp: '2026-10-01T10:00:00.000Z' } as CommitEffortRow]);
    await serviceOf(at, to).push({ to: null });
    expect(listed(at)).toEqual([{ table: 'commits', seq: 1, ref: null, since: FIRST }]);

    const peer = device();
    peer.store.append('commits', [{ sha, timestamp: '2026-10-01T09:00:00.000Z' } as CommitEffortRow]);
    await serviceOf(peer, to, { syncRefs: 'all' }).push({ to: null });
    expect(await serviceOf(at, to).pull({ from: null, dryRun: false })).toMatchObject({ status: 'pulled', merge: { rowsInConflict: 1 } });
    expect(readConflictedRows(at.path)).toEqual(new Map([['commits', new Set([1])]]));
    expect(listed(at)).toHaveLength(1);
    publish(at);
    return { at, to };
  }

  it('is left out and counted as conflicted, leaves the list, and is never sent after', async () => {
    const { at, to } = await conflicted();
    const service = serviceOf(at, to);

    expect(await service.push({ to: null, dryRun: true, leaveOutConflicted: true })).toEqual({ ...PUSHED, dryRun: true, rows: 0, conflicted: 1 });
    expect(listed(at)).toHaveLength(1);
    expect(await service.push({ to: null, leaveOutConflicted: true })).toEqual({ ...PUSHED, conflicted: 1 });
    expect(listed(at)).toEqual([]);
    expect(await service.push({ to: null, leaveOutConflicted: true })).toEqual({ ...PUSHED, conflicted: 0 });
    expect(await service.push({ to: null })).toEqual(PUSHED);
    expect(to.held('commits')).toHaveLength(1);
  });

  it('is sent by a push that leaves no conflicted row out', async () => {
    const { at, to } = await conflicted();
    await serviceOf(at, to).push({ to: null });
    expect(to.held('commits')).toHaveLength(2);
    expect(listed(at)).toEqual([]);
  });
});

describe('effort.syncRefs: all', () => {
  it('sends every listed row beside those past the cursor, and lists none', async () => {
    const to = hub();
    const at = device();
    for (const id of ['h1', 'h2']) record(at, id, LOCAL);
    await serviceOf(at, to).push({ to: null });
    expect(listed(at)).toHaveLength(2);
    record(at, 'h3', LOCAL);
    const everything = serviceOf(at, to, { syncRefs: 'all' });

    expect(await everything.pendingPush()).toBe(3);
    await everything.push({ to: null });
    expect(taken(to)).toEqual(['h1', 'h2', 'h3']);
    expect(listed(at)).toEqual([]);
    expect(pushCursor(at)).toBe(exportWirePayload({ path: at.path }).cursor['sessions']);
  });
});

describe('a push whose git fails', () => {
  /** A device with one session on each of `branches`, whose repository git can no longer read. */
  function broken(branches: readonly string[]): Device {
    const at = device();
    for (const branch of branches) record(at, `on-${branch}`, branch);
    renameSync(join(at.root, '.git'), join(at.root, 'git-away'));
    return at;
  }

  /** The strategy over `at`, its project named by the config since no git can answer a root commit. */
  const named = (at: Device, to: StandInHub, over: Partial<ServiceHub> = {}): ServiceSync => serviceOf(at, to, { project: 'scratch', ...over });

  it('holds the rows and answers git\'s reason, in a dry run too, until git answers again', async () => {
    const to = hub();
    const at = broken(['main']);
    const problem = expect.stringContaining('git for-each-ref failed: ');

    expect(await named(at, to).push({ to: null, dryRun: true })).toEqual({ ...PUSHED, dryRun: true, rows: 0, problem });
    expect(await named(at, to).push({ to: null, leaveOutConflicted: true })).toEqual({ ...PUSHED, conflicted: 0, problem });
    expect(taken(to)).toEqual([]);
    expect(listed(at)).toHaveLength(1);

    renameSync(join(at.root, 'git-away'), join(at.root, '.git'));
    expect(await named(at, to).push({ to: null })).toEqual(PUSHED);
    expect(taken(to)).toEqual(['on-main']);
  });

  it('answers no reason when it held no row: every branch recorded as public, or all', async () => {
    const to = hub();
    const known = broken(['main']);
    over(known.path, (db) => db.run(
      'INSERT INTO public_refs (ref, tip_oid, first_seen_at, source) VALUES (?, ?, ?, ?)',
      ['main', 'a'.repeat(40), FIRST, 'origin'],
    ));

    expect(await named(known, to).push({ to: null })).toEqual(PUSHED);
    expect(await named(broken(['main']), to, { syncRefs: 'all' }).push({ to: null })).toEqual(PUSHED);
    expect(taken(to)).toEqual(['on-main', 'on-main']);
  });
});

describe('the order the list and the cursor are written in', () => {
  /** The strategy over `at` for `to`, running `after` once the hub answered a push. */
  function interrupted(at: Device, to: StandInHub, after: () => void): ServiceSync {
    const through = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const answer = await fetch(input, init);
      if (init?.method === 'POST') after();
      return answer;
    };
    return serviceOf(at, to, {}, { fetch: through as typeof fetch });
  }

  it('lists the held rows before the cursor, so a push stopped between the two resends rows and loses none', async () => {
    const to = hub();
    const at = device();
    record(at, 'private', LOCAL);
    record(at, 'public', 'main');

    // A folder where the state file belongs fails the cursor's write.
    await rejectionOf(interrupted(at, to, () => mkdirSync(statePathOf(at))).push({ to: null }));
    expect(listed(at)).toEqual([heldSession(1)]);

    rmSync(statePathOf(at), { recursive: true });
    await serviceOf(at, to).push({ to: null });
    expect(pushed(to)).toEqual([1, 1]);
    expect(taken(to)).toEqual(['public']);
    expect(listed(at)).toEqual([heldSession(1)]);
    expect(pushCursor(at)).toBe(2);
  });

  it('leaves the cursor where it was when the list cannot be written', async () => {
    const to = hub();
    const at = device();
    record(at, 'private', LOCAL);

    const failed = await rejectionOf(interrupted(at, to, () => over(at.path, (db) => db.run('DROP TABLE push_held'))).push({ to: null }));
    expect(failed.message).toContain('push_held');
    expect(pushed(to)).toEqual([0]);
    expect(stateText(at)).toBeNull();
  });
});
