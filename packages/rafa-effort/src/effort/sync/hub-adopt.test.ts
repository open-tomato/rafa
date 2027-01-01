/**
 * Tests for the adoption's steps (`hub-adopt.ts` beside this file), over a
 * stub `service` strategy that records every call it is asked.
 *
 * The stub keeps a real push cursor over five rows of three origins, and a
 * hub that keeps each row it was sent, so "every page of every row" is read
 * off what the hub holds and not off the calls alone. Each push also reads
 * the store it is asked over: the refs recorded by then, and whether the
 * adoption is. The store, the checkout and its bare `origin` are real and
 * under `tmpdir()`, the pull requests' heads are a stub's, and no hub, no
 * network and no secret store is reached.
 *
 * A case whose pull, push or record failed once runs the same project a
 * second time with nothing failing: its control, and the retry a person
 * makes.
 */
import type { HubAddress } from './hub-address.js';
import type { HubAdoptionInput, HubAdoptionReading } from './hub-adopt.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { Sync, SyncPullRequest, SyncPushRequest } from '@open-tomato/rafa/ports';
import type { HubAdoption } from '@open-tomato/rafa/store';

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { readHubAdoption, recordHubAdoption, WIRE_CONTRACT_VERSION } from '@open-tomato/rafa/store';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { adoptHub } from './hub-adopt.js';
import { HubIdRefused } from './hub-id-check.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adopt-')));

/** A checkout whose `origin` holds `main` alone, made once: no case writes to it. */
let checkout = '';

/** A fresh folder of the suite's own. */
function freshDir(): string {
  return mkdtempSync(join(scope, 'dir-'));
}

/** Runs a fixture step, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): void {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

/** Makes `dir` a repository on `main` with one commit. */
function plantRepository(dir: string): GitRunner {
  const git = createGitRunner(dir);
  must(git, 'init', '--quiet', '--initial-branch=main');
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  must(git, 'commit', '--quiet', '--allow-empty', '-m', 'root');
  return git;
}

beforeAll(() => {
  // Every state root lies in this one, so a store there records its origin and a copy of it is told apart.
  plantRepository(scope);
  checkout = freshDir();
  const bare = join(freshDir(), 'origin.git');
  const git = plantRepository(checkout);
  must(git, 'init', '--quiet', '--bare', bare);
  must(git, 'remote', 'add', 'origin', bare);
  must(git, 'push', '--quiet', 'origin', 'main');
});

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const HUB_ID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const OTHER_ID = '9c8b7a6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const HUB_URL = 'http://127.0.0.1:7373';
const PROJECT = 'a'.repeat(40);
const KEY_NAME = 'laptop';
const AT = new Date('2026-12-30T08:00:00.000Z');

/** The address of a project that is not locked, and of one locked to {@link HUB_ID}. */
const OPEN: HubAddress = { url: HUB_URL, tokenSecret: 'hub-token', hubId: null };
const LOCKED: HubAddress = { ...OPEN, hubId: HUB_ID };

/** The rows the store shares, this store's own and those two other stores handed it as files. */
const ROWS: readonly string[] = ['own:1', 'own:2', 'second:1', 'third:1', 'third:2'];

/** What the hub's status answers unless a case says otherwise. */
const STATUS = Object.freeze({ contractVersion: WIRE_CONTRACT_VERSION, projectId: PROJECT, projectName: 'rafa', hubId: HUB_ID });

/** The record a whole adoption leaves. */
const RECORD: HubAdoption = { hubId: HUB_ID, project: PROJECT, keyName: KEY_NAME, adoptedAt: AT.toISOString() };

const PULL = 'pull {"from":null,"dryRun":false}';

/** What a call of the stub came to when it is not what a working hub does: thrown, or answered as it stands. */
type Planned = Error | Readonly<Record<string, unknown>> | undefined;

/** How the stub differs from a working strategy and hub. */
interface StubOptions {
  /** The hub's status; {@link STATUS} when left out. */
  readonly status?: Planned;
  /** The hub's `maxPayloadRows`; none when left out. */
  readonly cap?: number;
  /** The rows each pull's page carries, in order; a pull past the last finds nothing. */
  readonly pages?: readonly number[];
  /** What the pull at `index`, counted over every run, comes to instead. */
  readonly pull?: (index: number) => Planned;
  /** What the push at `index`, counted over every run, comes to instead, sending nothing and moving no cursor. */
  readonly push?: (index: number) => Planned;
  /** What a count of the rows waiting answers instead of their number. */
  readonly pending?: (waiting: number) => unknown;
  /** The methods beside core's port the strategy lacks. */
  readonly without?: readonly ('hubStatus' | 'pendingPush' | 'restartCursors')[];
}

/** What the store held when a push was asked. */
interface AtPush {
  readonly refs: readonly string[];
  readonly recorded: boolean;
}

/** The stub, what it was asked, and what the hub holds. */
interface Stub {
  readonly sync: Sync;
  readonly calls: string[];
  /** The rows of each payload the hub took. */
  readonly payloads: (readonly string[])[];
  readonly atPush: AtPush[];
}

/** `planned` thrown when it is an error, and answered otherwise. */
function came(planned: Exclude<Planned, undefined>): Readonly<Record<string, unknown>> {
  if (planned instanceof Error) throw planned;
  return planned;
}

/** A strategy over the store file at `path`, whose push cursor starts past `sent` rows. */
function stubOver(path: string, options: StubOptions, sent: number): Stub {
  const calls: string[] = [];
  const payloads: (readonly string[])[] = [];
  const atPush: AtPush[] = [];
  let cursor = sent;
  let pushes = 0;
  let pulls = 0;

  const extras = {
    hubStatus: async () => {
      calls.push('hubStatus');
      return came(options.status ?? { ...STATUS, maxPayloadRows: options.cap ?? null });
    },
    pendingPush: async () => {
      calls.push('pendingPush');
      const waiting = ROWS.length - cursor;
      return options.pending === undefined
        ? waiting
        : options.pending(waiting);
    },
    restartCursors: async () => {
      calls.push('restartCursors');
      cursor = 0;
    },
  };
  const sync = {
    kind: 'service',
    pull: async (request: SyncPullRequest) => {
      calls.push(`pull ${JSON.stringify(request)}`);
      const planned = options.pull?.(pulls);
      const rows = options.pages?.[pulls] ?? 0;
      pulls += 1;
      if (planned !== undefined) return came(planned);
      return rows === 0
        ? { status: 'nothing-to-sync' }
        : { status: 'pulled', rows, notice: `took ${String(rows)}`, merge: { rowsAdded: rows, rowsSkipped: 0, rowsInConflict: 1, rowsHeld: 0, rowsRefilled: 0, gapsRewritten: 0 } };
    },
    push: async (request: SyncPushRequest) => {
      calls.push(`push ${JSON.stringify(request)}`);
      if (existsSync(path)) {
        atPush.push({
          refs: withSqliteStore(path, 'read', false, (db) => db.query<{ ref: string }, []>('SELECT ref FROM public_refs ORDER BY ref').all()
            .map(({ ref }) => ref)),
          recorded: readHubAdoption(path, HUB_ID) !== null,
        });
      }
      const planned = options.push?.(pushes);
      pushes += 1;
      if (planned !== undefined) return came(planned);
      const { limit = ROWS.length } = request as { readonly limit?: number };
      const taken = ROWS.slice(cursor, cursor + limit);
      payloads.push(taken);
      cursor += taken.length;
      return { status: 'pushed', path: null };
    },
    ...Object.fromEntries(Object.entries(extras).filter(([name]) => options.without?.some((left) => left === name) !== true)),
  } as unknown as Sync;
  return { sync, calls, payloads, atPush };
}

/** One project: its store, its stub, the lines it was warned with and a run of the adoption. */
interface Project extends Stub {
  readonly path: string;
  readonly warnings: string[];
  readonly adopt: (over?: Partial<Pick<HubAdoptionInput, 'keyName' | 'listHeads'>>) => Promise<HubAdoptionReading>;
  /** What the store holds of an adoption by {@link HUB_ID}. */
  readonly record: () => HubAdoption | null;
}

/** What a project is planted with beside its stub. */
interface ProjectOptions extends StubOptions {
  /** `effort.syncMerge`, which no step may read. */
  readonly syncMerge?: 'ff-only' | 'merge';
  readonly address?: HubAddress;
  /** The hubs the store has a record for before the run. */
  readonly adopted?: readonly string[];
  /** The rows the push cursor is past before the run. */
  readonly sent?: number;
  /** Whether there is a store file; true when left out. */
  readonly store?: boolean;
}

/** The folder of `path`, made. */
function madeFor(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

/** A project under a state root of its own, its store holding one session on a branch `origin` no longer has. */
function plant({ syncMerge = 'ff-only', address = OPEN, adopted = [], sent = 0, store = true, ...options }: ProjectOptions = {}): Project {
  const stateRoot = freshDir();
  const path = sqliteStorePath(stateRoot);
  if (store) {
    withSqliteStore(path, 'write', true, (db) => {
      db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)').run('session-1', '{"gitBranchCounts":{"feat/gone":1}}');
    });
  }
  for (const hubId of adopted) recordHubAdoption(path, { hubId, project: PROJECT, keyName: null, adoptedAt: new Date(0) });

  const text = `effort:\n  sync: service\n  syncMerge: ${syncMerge}\nhub:\n  url: ${HUB_URL}\n`;
  const { config } = resolveConfig({ cli: {}, file: parseConfigText(text, join(stateRoot, 'config.yaml')), user: null });
  if (config.effortSyncMerge !== syncMerge) throw new Error('the fixture\'s effort.syncMerge did not reach the config');

  const stub = stubOver(path, options, sent);
  const warnings: string[] = [];
  const adopt: Project['adopt'] = (over = {}) => adoptHub({
    selected: { sync: stub.sync, address },
    stateRoot,
    checkout,
    config,
    keyName: KEY_NAME,
    listHeads: async () => {
      stub.calls.push('listHeads');
      return [{ headRefName: 'feat/gone', headRefOid: 'b'.repeat(40) }];
    },
    warn: (message) => warnings.push(message),
    now: () => AT,
    ...over,
  });
  return { ...stub, path, warnings, adopt, record: () => readHubAdoption(path, HUB_ID) };
}

/** `calls` without the counts of the rows waiting, which reach no hub. */
function steps(calls: readonly string[]): readonly string[] {
  return calls.filter((call) => call !== 'pendingPush');
}

/** An error the hub client throws for a hub that answered `status`. */
function refused(status: number): Error {
  return Object.assign(new Error(`the hub refused: HTTP ${String(status)}`), { name: 'HubRefused', status });
}

describe('adoptHub, when a step does not come through', () => {
  const offline = Object.assign(new Error('connect ECONNREFUSED'), { name: 'HubUnreachable' });

  it.each([
    ['cannot be reached', offline],
    ['refuses the key', refused(401)],
  ])('stops at the status of a hub that %s, moving nothing', async (_label, status) => {
    const { adopt, calls, record } = plant({ status });

    expect(await adopt()).toEqual({ outcome: 'stopped', step: 'status', error: status });
    expect(calls).toEqual(['hubStatus']);
    expect(record()).toBeNull();
  });

  it.each<[string, ProjectOptions, string]>([
    ['answers no id', { status: { ...STATUS, hubId: null } }, `the hub at ${HUB_URL} answers no id, so it is older than adoption`],
    ['answers no id under a lock', { status: { ...STATUS, hubId: null }, address: LOCKED }, `the hub at ${HUB_URL} answers no id, so it is older than adoption`],
    ['is reached by a module that reads no status', { without: ['hubStatus'] }, `the hub at ${HUB_URL} answers no id, so it is older than adoption`],
    ['is not the one the lock requires', { status: { ...STATUS, hubId: OTHER_ID }, address: LOCKED }, `rafa.lock requires the hub ${HUB_ID}, and the hub at ${HUB_URL} is ${OTHER_ID}`],
  ])('refuses a hub that %s, moving nothing', async (_label, options, line) => {
    const { adopt, calls, record } = plant(options);

    const reading = await adopt();

    if (reading.outcome !== 'stopped') throw new Error('the adoption went on');
    expect(reading.step).toBe('status');
    expect(reading.error).toBeInstanceOf(HubIdRefused);
    expect(String(reading.error)).toContain(line);
    expect(steps(calls).filter((call) => call !== 'hubStatus')).toEqual([]);
    expect(record()).toBeNull();
  });

  it('stops at a status naming no project, which a record could not name either', async () => {
    const { adopt, calls, record } = plant({ status: { ...STATUS, projectId: null } });

    expect(await adopt()).toMatchObject({ outcome: 'stopped', step: 'status' });
    expect([calls, record()]).toEqual([['hubStatus'], null]);
  });

  it('stops before the pull at a module that cannot start its cursors over', async () => {
    const { adopt, calls, record } = plant({ without: ['restartCursors'] });

    const reading = await adopt();

    expect(reading).toMatchObject({ outcome: 'stopped', step: 'cursors' });
    expect(steps(calls)).toEqual(['hubStatus']);
    expect(record()).toBeNull();
  });

  it('needs no cursor started over for a store this hub adopted before, the control', async () => {
    const { adopt } = plant({ without: ['restartCursors'], adopted: [HUB_ID] });

    expect(await adopt()).toMatchObject({ outcome: 'adopted' });
  });

  it('pushes nothing after a pull that was refused, and completes on the second run', async () => {
    const error = refused(403);
    const { adopt, calls, record, payloads } = plant({ pull: (index) => (index === 0
      ? error
      : undefined) });

    expect(await adopt()).toEqual({ outcome: 'stopped', step: 'pull', error });
    expect(steps(calls)).toEqual(['hubStatus', 'restartCursors', PULL]);
    expect([record(), payloads]).toEqual([null, []]);

    expect(await adopt()).toMatchObject({ outcome: 'adopted' });
    expect([record(), payloads.flat()]).toEqual([RECORD, [...ROWS]]);
  });

  it.each<[string, (index: number) => Planned, string, number]>([
    ['a refused push', (index) => (index === 0
      ? refused(403)
      : undefined), 'HTTP 403', 0],
    ['a push that lost the hub', (index) => (index === 0
      ? offline
      : undefined), 'ECONNREFUSED', 0],
    ['a push refused after its first page', (index) => (index === 1
      ? refused(409)
      : undefined), 'HTTP 409', 1],
    ['a push whose cursor did not move', (index) => (index === 1
      ? { status: 'pushed', path: null }
      : undefined), 'its push cursor did not move', 1],
    ['a push that found no store on its last page', (index) => (index === 2
      ? { status: 'nothing-to-sync' }
      : undefined), 'the push found no store to send', 2],
  ])('writes no record after %s, and completes on the second run with every row sent again', async (_label, push, why, taken) => {
    const { adopt, calls, record, payloads } = plant({ push, cap: 2 });

    const reading = await adopt();

    if (reading.outcome !== 'stopped') throw new Error('the adoption went on');
    expect(reading.step).toBe('push');
    expect(String(reading.error)).toContain(why);
    expect(payloads).toHaveLength(taken);
    expect(record()).toBeNull();

    const before = calls.length;
    expect(await adopt()).toMatchObject({ outcome: 'adopted' });
    expect(steps(calls.slice(before)).slice(0, 3)).toEqual(['hubStatus', 'restartCursors', PULL]);
    expect(payloads.slice(taken).flat()).toEqual([...ROWS]);
    expect(record()).toEqual(RECORD);
  });

  it('writes no record when git could not say which rows are shared, and completes once it can', async () => {
    const problem = 'git for-each-ref failed: not a git repository';
    const { adopt, record } = plant({ push: (index) => (index === 0
      ? { status: 'pushed', path: null, problem }
      : undefined) });

    const reading = await adopt();

    expect(reading).toMatchObject({ outcome: 'stopped', step: 'push' });
    expect(String((reading as { readonly error?: unknown }).error)).toContain(`git could not say what is on origin (${problem})`);
    expect(record()).toBeNull();
    expect(await adopt()).toMatchObject({ outcome: 'adopted' });
    expect(record()).toEqual(RECORD);
  });

  it.each<[string, (waiting: number) => unknown, string]>([
    ['rows still wait', (waiting) => waiting + 3, '3 shared rows still wait'],
    ['the rows waiting cannot be counted', () => 'many', 'could not count the rows still waiting'],
  ])('writes no record when %s after a push of one payload', async (_label, pending, why) => {
    const { adopt, record, payloads } = plant({ pending });

    const reading = await adopt();

    if (reading.outcome !== 'stopped') throw new Error('the adoption went on');
    expect([reading.step, payloads.flat(), record()]).toEqual(['push', [...ROWS], null]);
    expect(String(reading.error)).toContain(why);
  });

  it('stops at a record the store refuses, and completes with one it takes', async () => {
    const { adopt, record } = plant();

    expect(await adopt({ keyName: '' })).toMatchObject({ outcome: 'stopped', step: 'record' });
    expect(record()).toBeNull();
    expect(await adopt({ keyName: null })).toMatchObject({ outcome: 'adopted' });
    expect(record()).toEqual({ ...RECORD, keyName: null });
  });

  it('makes no store where there is none, and says so at the push', async () => {
    const { adopt, path } = plant({ store: false, push: () => ({ status: 'nothing-to-sync' }) });
    madeFor(path);

    const reading = await adopt();

    expect(reading).toMatchObject({ outcome: 'stopped', step: 'push' });
    expect(readdirSync(dirname(path))).toEqual([]);
  });
});

describe('adoptHub, over a hub that takes the push', () => {
  it.each(['ff-only', 'merge'] as const)('runs its steps in one order under effort.syncMerge: %s', async (syncMerge) => {
    const { adopt, calls, atPush, record } = plant({ syncMerge });

    const reading = await adopt();

    expect(steps(calls)).toEqual(['hubStatus', 'restartCursors', PULL, 'listHeads', 'push {"to":null}']);
    expect(atPush).toEqual([{ refs: ['feat/gone', 'main'], recorded: false }]);
    expect(record()).toEqual(RECORD);
    expect(reading).toEqual({
      outcome: 'adopted',
      adoption: { ...RECORD, adoptedAt: AT },
      facts: { contractVersion: WIRE_CONTRACT_VERSION, projectId: PROJECT, projectName: 'rafa', pulled: 0, heldBack: 0, conflicts: 0 },
    });
  });

  it('goes on when the pull requests cannot be read, the rows of their branches staying held', async () => {
    const { adopt, atPush, warnings, record } = plant();

    await adopt({ listHeads: async () => Promise.reject(new Error('gh: not logged in')) });

    expect(atPush).toEqual([{ refs: ['main'], recorded: false }]);
    expect(warnings).toEqual([expect.stringContaining('gh: not logged in')]);
    expect(record()).toEqual(RECORD);
  });

  it('sends every row of every origin, a page at a time under the hub\'s cap', async () => {
    const { adopt, calls, payloads, record } = plant({ cap: 2 });

    await adopt();

    expect(payloads).toEqual([['own:1', 'own:2'], ['second:1', 'third:1'], ['third:2']]);
    expect(calls.filter((call) => call.startsWith('push '))).toEqual(Array.from({ length: 3 }, () => 'push {"to":null,"limit":2}'));
    expect(record()).toEqual(RECORD);
  });

  it('sends them whole to a hub naming no cap, and through a module that counts no waiting rows', async () => {
    const uncapped = plant();
    const uncounted = plant({ cap: 2, without: ['pendingPush'] });

    await uncapped.adopt();
    await uncounted.adopt();

    expect([uncapped.payloads, uncounted.payloads]).toEqual([[[...ROWS]], [[...ROWS]]]);
    expect([uncapped.record(), uncounted.record()]).toEqual([RECORD, RECORD]);
  });

  it('pulls every page before it pushes, telling each page\'s notice and answering their sum', async () => {
    const { adopt, calls, warnings } = plant({ cap: 2, pages: [2, 2, 1] });

    const reading = await adopt();

    expect(steps(calls).slice(2, 7)).toEqual([PULL, PULL, PULL, 'listHeads', 'push {"to":null,"limit":2}']);
    expect(warnings).toEqual(['took 2', 'took 2', 'took 1']);
    expect(reading).toMatchObject({ facts: { pulled: 5, heldBack: 0, conflicts: 3 } });
  });

  it('starts the cursors over for a store only another hub adopted, sending the rows that hub had', async () => {
    const { adopt, calls, payloads, path } = plant({ adopted: [OTHER_ID], sent: 4 });

    await adopt();

    expect(calls).toContain('restartCursors');
    expect(payloads.flat()).toEqual([...ROWS]);
    expect(readHubAdoption(path, OTHER_ID)).not.toBeNull();
  });

  it('keeps the cursors of a store this hub adopted before, and dates its record anew', async () => {
    const { adopt, calls, payloads, record } = plant({ adopted: [HUB_ID], sent: 4 });

    await adopt();

    expect(calls).not.toContain('restartCursors');
    expect(payloads.flat()).toEqual(['third:2']);
    expect(record()).toEqual(RECORD);
  });

  it('starts them over for a copy of an adopted store, whose record is the original\'s', async () => {
    const original = plant({ adopted: [HUB_ID] });
    const copy = plant({ store: false, sent: 4 });
    copyFileSync(original.path, madeFor(copy.path));
    expect(copy.record()).not.toBeNull();

    await copy.adopt();

    expect(copy.calls).toContain('restartCursors');
    expect(copy.payloads.flat()).toEqual([...ROWS]);
    expect(copy.record()).toEqual(RECORD);
  });

  it('adopts in a checkout locked to the hub that answers', async () => {
    const { adopt, record } = plant({ address: LOCKED });

    expect(await adopt()).toMatchObject({ outcome: 'adopted' });
    expect(record()).toEqual(RECORD);
  });
});
