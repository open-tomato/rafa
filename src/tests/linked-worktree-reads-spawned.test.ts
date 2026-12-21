/**
 * The reads of `rafa plan list`, `rafa loop list`, `rafa status` and
 * `rafa effort report` spawned as the real binary from a linked worktree
 * of a repository that TRACKS a `rafa.config.ts` (#1731).
 *
 * The main checkout holds the project's state under its untracked
 * `.rafa/`: the YAML layer selecting the NDJSON effort store, a plan, a
 * live session record and two collected effort rows. A worktree beside it
 * is checked out from the commit holding `rafa.config.ts`, so it holds the
 * module config and no `.rafa/config.yaml`: its state is the main
 * checkout's, and each command answers from it what it answers from the
 * main checkout itself.
 *
 * A second worktree holds a `.rafa/config.yaml` of its own, an explicit
 * island. The same four commands run from it answer its own state, which
 * holds none of what the main checkout does, so each comparison above
 * could have failed.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { EffortReport } from '@open-tomato/rafa-effort/effort/report';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';
import { plantSession, sessionRecord } from './loop-session-fixtures.js';

/** A case running several spawned commands, each of which starts a `bun`. */
const RUN_TIMEOUT = { timeout: 120_000 };

/** The YAML layer of the main checkout and of the island: the NDJSON store, and no provider, so nothing reads a remote. */
const CONFIG_YAML = 'store: ndjson\npr:\n  provider: none\n';

/** The plan the main checkout holds, relative to its root. */
const PLAN_PATH = '.rafa/plans/PLAN-linked-probe.md';

/** The id of the session record the main checkout holds. */
const SESSION_ID = 'session-linked-probe';

/** The branches of the two planted effort sessions. */
const SESSION_BRANCHES = ['feat/linked-a', 'feat/linked-b'];

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-linked-worktree-reads-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The main checkout and the two worktrees of one repository. */
interface Planted {
  readonly scratch: ScratchRepo;
  /** The worktree deferring its state to the main checkout. */
  readonly beside: string;
  /** The worktree holding a `.rafa/config.yaml` of its own. */
  readonly island: string;
}

/** Runs git in `cwd` under the scratch repository's isolated environment. */
function git(scratch: ScratchRepo, cwd: string, args: readonly string[]): void {
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      HOME: scratch.home,
      GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
    },
  });
}

/** Writes one planted effort session log, a prompt and one billable turn, into `logDir`. */
function writeSessionLog(logDir: string, id: string, branch: string): void {
  const lines = [
    { type: 'queue-operation', operation: 'enqueue', content: `Your scoped task is: probe ${id}` },
    {
      type: 'assistant',
      timestamp: '2026-09-08T10:00:00.000Z',
      gitBranch: branch,
      entrypoint: 'sdk-cli',
      isSidechain: false,
      effort: 'xhigh',
      message: {
        model: 'claude-opus-5',
        usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    },
  ];
  writeFileSync(join(logDir, `${id}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf8');
}

/** Collects the two planted sessions into the main checkout's NDJSON store, by a spawned `rafa effort collect`. */
function collectMainEffort(scratch: ScratchRepo): void {
  const logDir = sessionLogDir(scratch.repo, scratch.home);
  mkdirSync(logDir, { recursive: true });
  SESSION_BRANCHES.forEach((branch, index) => writeSessionLog(logDir, `linked-${String(index)}`, branch));
  const run = runRafa(scratch, scratch.repo, ['effort', 'collect', '--no-git']);
  expectExit(run, 0, scratch);
}

/** The repository every case reads; see the module note. */
function plantRepository(): Planted {
  const scratch = plantScratchRepo(tempBase, { trackedConfig: true });
  const root = dirname(scratch.repo);
  const beside = join(root, 'beside');
  const island = join(root, 'island');
  git(scratch, scratch.repo, ['worktree', 'add', '-q', '-b', 'feat/beside', beside]);
  git(scratch, scratch.repo, ['worktree', 'add', '-q', '-b', 'feat/island', island]);

  plantProjectConfig(scratch.repo, CONFIG_YAML);
  mkdirSync(join(scratch.repo, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(scratch.repo, PLAN_PATH), '# Plan: linked probe\n\n- [ ] The one task\n', 'utf8');
  plantSession(scratch.repo, sessionRecord({ sessionId: SESSION_ID, plan: PLAN_PATH, pid: process.pid }));
  collectMainEffort(scratch);

  plantProjectConfig(island, CONFIG_YAML);
  return { scratch, beside, island };
}

let planted: Planted;
beforeAll(() => {
  planted = plantRepository();
});

/** The `data` of the result event of a json run of `words` from `cwd`; fails the case when the run does not end in one. */
function dataOf<T>(cwd: string, words: readonly string[]): T {
  const { scratch } = planted;
  const run: CapturedRun = runRafa(scratch, cwd, [...words, '--output=json']);
  expectExit(run, 0, scratch);
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: T } | undefined;
  if (result?.data === undefined) throw new Error(`${words.join(' ')} answered no result: ${run.stdout}`);
  return result.data;
}

/** What `rafa plan list` answers: the folder and the stub of each plan. */
interface PlanListData {
  readonly dir: string;
  readonly plans: readonly { stub: string; plan: string }[];
}

/** What `rafa loop list` answers: the id of each session. */
interface LoopListData {
  readonly sessions: readonly { session: { sessionId: string } }[];
}

/** The sections of `rafa status` that read the project's state; its branch and housekeeping sections read the checkout it runs in. */
interface StatusData {
  readonly loops: { live: readonly { sessionId: string }[]; blocked: readonly unknown[] };
  readonly claims: unknown;
  readonly pull: unknown;
  readonly board: unknown;
}

/** The part of a `rafa status` answer that reads the project's state. */
function stateSections(status: StatusData): Pick<StatusData, 'loops' | 'claims' | 'pull' | 'board'> {
  return { loops: status.loops, claims: status.claims, pull: status.pull, board: status.board };
}

describe('rafa from a linked worktree with a tracked rafa.config.ts and no .rafa/config.yaml', () => {
  it('rafa plan list answers the plan list of the main checkout, its plan under the main checkout\'s .rafa/plans', () => {
    const fromMain = dataOf<PlanListData>(planted.scratch.repo, ['plan', 'list']);
    const fromBeside = dataOf<PlanListData>(planted.beside, ['plan', 'list']);

    expect(fromMain.plans.map((plan) => plan.stub)).toEqual(['linked-probe']);
    expect(fromBeside).toEqual(fromMain);
    expect(fromBeside.dir).toBe(join(planted.scratch.repo, '.rafa', 'plans'));
  }, RUN_TIMEOUT);

  it('rafa loop list answers the session the main checkout records', () => {
    const fromMain = dataOf<LoopListData>(planted.scratch.repo, ['loop', 'list']);
    const fromBeside = dataOf<LoopListData>(planted.beside, ['loop', 'list']);

    expect(fromMain.sessions.map((listing) => listing.session.sessionId)).toEqual([SESSION_ID]);
    expect(fromBeside).toEqual(fromMain);
  }, RUN_TIMEOUT);

  it('rafa status answers the loops, claims, pull request and board sections of the main checkout', () => {
    const fromMain = dataOf<StatusData>(planted.scratch.repo, ['status']);
    const fromBeside = dataOf<StatusData>(planted.beside, ['status']);

    expect(fromMain.loops.live.map((loop) => loop.sessionId)).toEqual([SESSION_ID]);
    expect(stateSections(fromBeside)).toEqual(stateSections(fromMain));
  }, RUN_TIMEOUT);

  it('rafa effort report answers the rows the main checkout\'s store holds', () => {
    const fromMain = dataOf<EffortReport>(planted.scratch.repo, ['effort', 'report']);
    const fromBeside = dataOf<EffortReport>(planted.beside, ['effort', 'report']);

    expect(fromMain.rowsRead).toBe(SESSION_BRANCHES.length);
    expect(fromBeside).toEqual(fromMain);
    expect(fromBeside.groups.map((group) => group.key).sort()).toEqual([...SESSION_BRANCHES].sort());
  }, RUN_TIMEOUT);
});

describe('rafa from a linked worktree holding a .rafa/config.yaml of its own', () => {
  it('rafa plan list answers its own empty plan folder, not the main checkout\'s plan', () => {
    const fromIsland = dataOf<PlanListData>(planted.island, ['plan', 'list']);

    expect(fromIsland.plans).toEqual([]);
    expect(fromIsland.dir).toBe(join(planted.island, '.rafa', 'plans'));
  }, RUN_TIMEOUT);

  it('rafa loop list lists none of the main checkout\'s sessions', () => {
    expect(dataOf<LoopListData>(planted.island, ['loop', 'list']).sessions).toEqual([]);
  }, RUN_TIMEOUT);

  it('rafa status reads no live loop', () => {
    const fromIsland = dataOf<StatusData>(planted.island, ['status']);

    expect(fromIsland.loops.live).toEqual([]);
  }, RUN_TIMEOUT);

  it('rafa effort report reads no row of the main checkout\'s store', () => {
    const fromIsland = dataOf<EffortReport>(planted.island, ['effort', 'report']);

    expect(fromIsland.rowsRead).toBe(0);
    expect(fromIsland.groups).toEqual([]);
  }, RUN_TIMEOUT);
});
