/**
 * Which lines of the loop have a time (`output/milestone.ts`): each step
 * of the loop that says a milestone, driven over a planted clock and
 * again with none.
 *
 * A case names the rows that open with the time and nothing else. The rest
 * is held by the pairing: with the times taken off, a run with a clock says
 * the same words in the same calls as a run without one. In json mode no
 * row, summary or data holds a time at all.
 *
 * Nothing here reaches `gh`, Claude, ESLint, tsc or a real suite. A whole
 * run is in `src/tests/loop-milestone-times-spawned.test.ts`.
 */
import type { PrLifecycleSeams } from './pr-lifecycle.js';
import type { SuiteStepCalls } from './suite-steps-run.js';
import type { CommitAttempt } from '@open-tomato/rafa/core/git';
import type { Message, Output } from '@open-tomato/rafa/ports';
import type { SuiteResult } from '@open-tomato/rafa/suite/run';
import type { TaskInfo } from '@open-tomato/rafa/utils/tracker';
import type { GitRunner, PullRequestDetail, PullRequestSummary } from '@open-tomato/rafa-pr/pr/index';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { messageLines, plainLine, runWithActiveOutput, runWithTerminalHost } from '@open-tomato/rafa/core/output';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { parseChecks, verdictOf } from '@open-tomato/rafa-pr/pr/index';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { openLive } from '../output/live.js';
import { LOOP_TASK } from '../output/messages.js';
import { clearRunClock, startRunClock } from '../output/milestone.js';

import { markBudgetExit } from './budget.js';
import { announceRun, announceStopped } from './check-lines.js';
import { haltIfCheckoutMoved, haltIfWrapUpMoved } from './checkout-watch.js';
import { announceRunDirs } from './checkout.js';
import { commitFinishedTask } from './commit.js';
import { LoopEnd } from './continue-exits.js';
import { renderProgressForDispatch } from './dispatch.js';
import { LOCAL_ESLINT_BIN, runLintStep } from './lint-step.js';
import { verifyPullRequest } from './pr-lifecycle.js';
import { SIGINT_EXIT_CODE } from './suite-step.js';
import { createRunSuiteSteps } from './suite-steps-run.js';
import { announceReportNotStored, announceTaskFailed } from './task-line.js';
import { runTypeStep } from './type-step.js';
import { deliverPullRequest } from './wrap-up-run.js';
import { preserveProgress } from './wrap-up.js';

const NOW = new Date(2026, 11, 28, 14, 5, 9);
const TIME = '14:05:09 ';
const BASE = 'base0000';
const TASK: TaskInfo = { task: 'Water them', status: 'unchecked', lineNum: 2 };
const PR = 61;
const BRANCH = 'feat/times';

let dir: string;
let tracker: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'milestone-lines-'));
  tracker = join(dir, 'PLAN_TRACKER-fixture.md');
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(dir, 'eslint.config.mjs'), 'export default [];\n', 'utf8');
  writeFileSync(join(dir, LOCAL_ESLINT_BIN), '#!/bin/sh\nexit 0\n', 'utf8');
  writeFileSync(join(dir, 'tsconfig.json'), '{}\n', 'utf8');
});

afterEach(() => {
  clearRunClock();
  rmSync(dir, { recursive: true, force: true });
});

/** What a run of one step said: each row drawn, and what a program reads of it, the messages and the warn and error lines. */
interface Said {
  readonly rows: readonly string[];
  readonly read: string;
}

/** Drives `step` once, on a terminal or into a pipe, in `mode`. */
async function saidBy(step: () => unknown, where: 'terminal' | 'pipe', mode: 'text' | 'json'): Promise<Said> {
  writeFileSync(tracker, '# Plan: fixture\n\n- [ ] Water them\n', 'utf8');
  const rows: string[] = [];
  const read: unknown[] = [];
  const add = (text: string): void => void rows.push(...text.split('\n'));
  const report = (text: string): void => {
    read.push(text);
    add(text);
  };
  const refuse = (): never => {
    throw new Error('the step wrote through a method that is not its own');
  };
  const say = (message: Message): void => {
    const { name, summary, data } = message;
    read.push({ name, summary, data });
    for (const row of messageLines(message)) add(plainLine(row));
  };
  const output: Output = { info: refuse, warn: report, error: report, debug: refuse, emit: () => {}, result: refuse, say };
  const host = { echo: () => {}, lend: <T>(body: () => Promise<T>) => body() };
  const run = async (): Promise<void> => {
    await step();
  };
  await runWithActiveOutput(output, mode, () => where === 'terminal'
    ? runWithTerminalHost(host, run)
    : run());
  return { rows, read: JSON.stringify(read) };
}

/** Drives `step` with a clock, holds its words to a run with none, and answers the rows that open with the time, without it. */
async function timedRows(step: () => unknown, where: 'terminal' | 'pipe' = 'pipe'): Promise<readonly string[]> {
  const plain = await saidBy(step, where, 'text');
  startRunClock({ now: () => NOW, timestamps: 'time' });
  const timed = await saidBy(step, where, 'text');
  clearRunClock();

  expect(plain.rows.filter((row) => row.startsWith(TIME))).toEqual([]);
  expect(timed.rows.map((row) => row.replace(TIME, ''))).toEqual([...plain.rows]);
  return timed.rows.filter((row) => row.startsWith(TIME)).map((row) => row.slice(TIME.length));
}

/** A suite run, green unless told otherwise. */
function suite(overrides: Partial<SuiteResult> = {}): SuiteResult {
  return { command: ['bun', 'test'], exitCode: 0, summary: 'Ran 3 tests.', failures: [], errors: 0, junit: 'read', unhandled: [], outputTail: [], ...overrides };
}

const git: GitRunner = (args) => ({
  ok: true,
  stdout: args.includes('--name-status')
    ? 'A\0src/a.test.ts\0'
    : 'src/a.test.ts\0',
  stderr: '',
});

/** A lint step whose ESLint exits `exitCode`. */
const lint = (exitCode: number) => (): Promise<unknown> => runLintStep({
  checkout: dir, base: BASE, task: 'Water them', git, stopCode: SIGINT_EXIT_CODE,
  runLint: () => Promise.resolve({ exitCode, stdout: '[]', stderr: '' }),
});

/** A type step whose tsc answers `exitCode` and `stdout`. */
const types = (exitCode: number, stdout = '') => (): Promise<unknown> => runTypeStep({
  checkout: dir, base: BASE, task: 'Water them', git, stopCode: SIGINT_EXIT_CODE,
  runTypes: () => Promise.resolve({ exitCode, stdout, stderr: exitCode === 2
    ? 'boom'
    : '' }),
});

/** A task whose session returned 0, git answering `attempt` for its commit. */
const finished = (attempt: Partial<CommitAttempt>, over: { readonly holds?: readonly string[]; readonly reported?: boolean } = {}) => (): unknown => {
  // The live line of the task, up as `dispatchTask` leaves it.
  openLive({ say: () => {} } as unknown as Output, LOOP_TASK, { parts: [{ text: 'running' }] });
  return commitFinishedTask({
    trackerPath: tracker, taskInfo: TASK, repoRoot: dir, ...over,
    commit: () => ({ outcome: 'committed', subject: 'feat: water them', sha: 'abcdef0123', failedStep: null, exitCode: null, message: '', ...attempt }),
  });
};
const REFUSED: Partial<CommitAttempt> = { outcome: 'failed', sha: null, failedStep: 'commit', exitCode: 1, message: 'the hook said no' };

const EXPECTED = { projectRoot: '/run', checkout: '/run/gone', branch: BRANCH, head: BASE };
const GONE = { realDir: () => null };

/** The suite steps of a run over scripted calls, asked what comes before the wrap-up. */
const beforeWrapUp = (calls: Partial<SuiteStepCalls>) => (): Promise<unknown> => createRunSuiteSteps({
  repoRoot: dir, checkout: dir, trackerPath: tracker, sessionId: 'session-1', planContent: '',
  gh: () => Promise.reject(new Error('gh was run')),
  settings: { testsAlwaysRun: [], testsFullSuiteTriggers: [], testsIntegration: [], testsRetakeRedAlone: false, testsContract: [], checksTask: [], checksStage: [], checksLoop: [] },
  calls: { ensureBaseline: () => Promise.resolve({ baseline: null, step: null, interrupted: false, halted: false }), ...calls },
}).beforeSession(null);
const RED = { kind: 'pre-wrap-up', step: null, red: true, interrupted: false, blocker: 'red', blockedLine: null, repairInserted: false } as const;

/** Each step that says a milestone into a pipe, and the rows that have the time. */
const PIPED: readonly (readonly [says: string, step: () => unknown, timed: readonly (string | RegExp)[]])[] = [
  ['a suite\'s verdict', () => announceRun('task step', suite(), [{ file: 'src/old.test.ts', name: 'old' }]), ['🧪 task step: bun test exited 0; Ran 3 tests.']],
  ['a suite stopped on SIGINT', () => announceStopped('task step', null), [/^⏹ {2}The task step was interrupted/u]],
  ['a lint\'s verdict', lint(0), [/^🧹 lint step after "Water them": .+ exited 0;/u]],
  ['a lint stopped on SIGINT', lint(SIGINT_EXIT_CODE), [/^⏹ {2}The lint step/u]],
  ['a green type check', types(0), [/no type error\.$/u]],
  ['a type check that read errors', types(1, 'src/a.test.ts(3,7): error TS2322: Not a string.\n'), [/1 error\(s\), 0 already held/u]],
  ['a type check that could not read the files', types(2), [/could not type-check/u]],
  ['a type check stopped on SIGINT', types(SIGINT_EXIT_CODE), [/^⏹ {2}The type step/u]],
  ['a task that is done', finished({}), ['✅ Task done: Water them']],
  ['a task held by its report', finished({}, { holds: ['no water'] }), ['⛔ Task blocked by its own report: Water them']],
  ['a task that left nothing', finished({ outcome: 'nothing-to-commit', sha: null }, { reported: false }), [/^⛔ .+: Water them$/u]],
  ['a task whose commit git refused', finished(REFUSED), ['❌ Commit refused at the commit step (exit 1).']],
  ['a task that ran out of its budget', () => markBudgetExit({ trackerPath: tracker, taskInfo: TASK, dispatch: { flags: [] } }), [/^⛔ Task stopped on its budget/u]],
  ['a halt on a moved checkout', () => haltIfCheckoutMoved({ expected: EXPECTED, trackerPath: tracker, taskInfo: TASK }, GONE), [/\/run\/gone/u]],
  ['the same halt ahead of the wrap-up', () => haltIfWrapUpMoved({ expected: EXPECTED, before: 'dispatch' }, GONE), [/\/run\/gone/u]],
  ['the same halt ahead of the release', () => haltIfWrapUpMoved({ expected: EXPECTED, before: 'release' }, GONE), [/The release was not committed\./u]],
  ['a halt on a progress file that cannot be written', () => renderProgressForDispatch(dir, 'fixture', join(dir, 'gone')), [/^❌ progress\.txt could not be rendered/u]],
  ['a halt on a failed session', () => announceTaskFailed(3), ['❌ Task failed (exit 3). Marked as blocked. Run again to retry.']],
  ['a halt on a report that was not stored', announceReportNotStored, ['   Stopping here. The task stays ticked, so the next run starts after it.']],
  ['a halt on a red step', beforeWrapUp({ runPreWrapUpStep: () => Promise.resolve(RED) }), [/^ {3}Stopping here: no task was left/u]],
  ['a halt on a step red again after its repair', beforeWrapUp({ runPreWrapUpStep: () => Promise.resolve({ ...RED, blockedLine: 2 }) }), [/^ {3}Stopping here: the pre-wrap-up step is red again/u]],
  ['a halt on SIGINT', beforeWrapUp({ runPreWrapUpStep: () => Promise.resolve({ ...RED, red: false, interrupted: true }) }), [/^ {3}Stopping here, as rafa loop stop does/u]],
  ['a halt on the baseline', beforeWrapUp({ ensureBaseline: () => Promise.resolve({ baseline: null, step: null, interrupted: false, halted: true }) }), [/baseline/u]],
];

/** Every timed row matches what is named for it, in order, and there is no other. */
function expectRows(rows: readonly string[], named: readonly (string | RegExp)[]): void {
  expect([...rows]).toEqual(named.map((row) => typeof row === 'string'
    ? row
    : expect.stringMatching(row)));
}

describe('a milestone into a pipe', () => {
  it.each(PIPED)('has the time on one row for %s', async (_says, step, timed) => {
    expectRows(await timedRows(step), timed);
  });

  it.each(PIPED)('has none anywhere in json for %s', async (_says, step) => {
    const plain = await saidBy(step, 'pipe', 'json');
    startRunClock({ now: () => NOW, timestamps: 'datetime' });
    const timed = await saidBy(step, 'pipe', 'json');

    expect(timed.read).not.toBe('[]');
    expect(timed.read).toBe(plain.read);
    expect(timed.read).not.toContain('14:05:09');
  });
});

describe('the end of a task on a terminal', () => {
  it.each([
    ['held by its report', finished({}, { holds: ['no water'] }), '⛔ Task held by its own report: Water them', '⛔ Task blocked by its own report: Water them'],
    ['whose commit git refused', finished(REFUSED), '❌ Task not committed, git refused it: Water them', '❌ Commit refused at the commit step (exit 1).'],
  ] as const)('has the time on the settled row too for a task %s', async (_ends, step, settled, printed) => {
    expect(await timedRows(step, 'terminal')).toEqual([settled, printed]);
  });
});

const SUMMARY: PullRequestSummary = {
  number: PR, title: 't', url: `https://github.com/o/r/pull/${PR}`, state: 'open', headRefName: BRANCH, baseRefName: 'main',
  author: { login: 'octo', isBot: false }, isCrossRepository: false, updatedAt: '2026-12-28T12:00:00Z',
};

/** `gh pr checks` stdout for one check in `state`. */
const check = (state: string): string => JSON.stringify([{ name: 'test', state, link: '' }]);

/** The gate over `polls` in order, the pull request reading back as `merge`. */
const ci = (polls: readonly string[], merge: Partial<PullRequestDetail> | null = {}, attempts = 1) => (): Promise<void> => {
  const left = [...polls];
  let clock = 0;
  const { pulls } = createPullRequestsDouble({
    findOpen: () => Promise.resolve(SUMMARY),
    get: () => Promise.resolve(merge === null
      ? null
      : { ...SUMMARY, body: '', headRefOid: 'deadbeef', headCommittedAt: null, mergeable: 'mergeable', mergeStateStatus: 'CLEAN', labels: [], closes: [], ...merge }),
    checks: () => {
      const next = left.shift();
      if (next === undefined) return Promise.reject(new Error('gh said no'));
      const rows = parseChecks(next);
      return Promise.resolve({ rows, verdict: verdictOf(rows) });
    },
  });
  const seams: Partial<PrLifecycleSeams> = {
    currentBranch: () => BRANCH,
    readProvider: () => ({ provider: 'gh', source: 'config', remote: 'git@github.com:o/r.git', host: 'github.com' }),
    isGhUsable: () => Promise.resolve(true),
    pulls,
    runClaude: () => Promise.resolve(0),
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
  };
  return verifyPullRequest(60_000, attempts, ['local'], 'main', seams);
};

const WAITS = '⏳ Waiting for CI on PR #61 (up to 1 min)...';
const RED_ROW = '❌ CI red on PR #61:';
const NONE = 'no checks reported';

describe('the wait for CI', () => {
  it.each([
    ['green', ci([check('SUCCESS')]), [WAITS, '✅ CI green on PR #61:']],
    ['red, and red again on its last attempt', ci([check('FAILURE'), check('FAILURE')]), [WAITS, RED_ROW, WAITS, /^❌ CI still not green after 1 repair/u]],
    ['still running at the deadline', ci(Array.from({ length: 9 }, () => check('IN_PROGRESS'))), [WAITS, /^⚠️ {2}CI still running after/u]],
    ['no checks', ci([NONE]), [WAITS, /^⚠️ {2}PR #61 reports no checks/u]],
    ['a conflict', ci([NONE, check('SUCCESS')], { mergeStateStatus: 'DIRTY' }), [WAITS, /^❌ PR #61 has no checks/u, WAITS, '✅ CI green on PR #61:']],
    ['merged while it waited', ci([NONE], { state: 'merged' }), [WAITS, '✅ PR #61 is already merged.']],
    ['a poll that could not be read', ci([]), [WAITS, /^❌ Could not read the PR/u]],
  ] as const)('has the time where it starts and on its verdict, and on no poll: %s', async (_ends, step, timed) => {
    expectRows(await timedRows(step), timed);
  });

  it('has it on the settled row of a terminal too', async () => {
    expect(await timedRows(ci([check('FAILURE'), check('SUCCESS')]), 'terminal')).toEqual([
      WAITS, '❌ The CI wait on PR #61 ended: a check failed', RED_ROW, WAITS, '✅ CI green on PR #61:',
    ]);
  });
});

describe('the opened pull request', () => {
  beforeEach(() => {
    const git = (...words: string[]): void => void execFileSync('git', words, { cwd: dir, stdio: 'pipe', env: { ...process.env, ...gitIdentityEnv() } });
    git('init', '-q', '-b', BRANCH);
    git('commit', '-q', '--allow-empty', '--no-verify', '-m', 'seed');
  });

  /** The first wrap-up session, over a branch whose open pull request reads as `number`. */
  const wrapUp = (number: number | null) => (): Promise<string> => preserveProgress('# Plan: fixture\n', ['project'], null, null, null, 'main', dir, 'gh', {
    lookup: () => Promise.resolve(number),
    spawn: () => Promise.resolve({ exitCode: 0, stdout: '' }),
  });

  it('has the time on the line that names what the wrap-up session opened', async () => {
    expect(await timedRows(wrapUp(PR))).toEqual(['✅ Progress preserved; pull request #61 is open on this branch.']);
  });

  it('has none on that line while no pull request is open', async () => {
    expect(await timedRows(wrapUp(null))).toEqual([]);
  });

  it('has the time on the line that names what the loop opened itself', async () => {
    const step = (): Promise<unknown> => deliverPullRequest({ branch: BRANCH, retries: false, previousMessage: '' }, {
      findOpen: () => Promise.resolve(null),
      retry: () => Promise.resolve(''),
      openRunnerPullRequest: () => Promise.resolve({ kind: 'opened', pull: SUMMARY, warnings: [] }),
      isInterrupted: () => false,
    });

    expect(await timedRows(step)).toEqual([`✅ The loop opened pull request #61 for ${BRANCH}: ${SUMMARY.url}`]);
  });
});

describe('the first line of a run in a worktree', () => {
  it('names the checkout behind the date, once', async () => {
    const step = (): void => announceRunDirs({ projectRoot: '/run', checkout: '/run/tree' });
    startRunClock({ now: () => NOW, timestamps: 'time' });
    const first = await saidBy(step, 'pipe', 'text');
    const again = await saidBy(step, 'pipe', 'text');

    expect(first.rows).toEqual([`2026-12-28 ${again.rows.join('\n')}`]);
    expect(first.read).toBe(again.read);
  });
});

describe('the message a run is ended with', () => {
  /** The message of a `LoopEnd` made in `mode`. */
  const endedIn = (mode: 'text' | 'json'): string => runWithActiveOutput({} as Output, mode, () => new LoopEnd(20, '⛔ It is stop').message);

  it('opens with the time in text mode alone, and has none outside a run', () => {
    expect(endedIn('text')).toBe('⛔ It is stop');
    startRunClock({ now: () => NOW, timestamps: 'time' });

    expect(endedIn('text')).toBe('14:05:09 ⛔ It is stop');
    expect(endedIn('json')).toBe('⛔ It is stop');
  });
});
