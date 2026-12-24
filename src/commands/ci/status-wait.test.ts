/**
 * Tests for `rafa ci status --wait` (`status.ts`, "The wait"): the runs
 * of the head commit read again every `CI_POLL_INTERVAL_MS` until every
 * workflow has ended, for up to `--timeout` or the `ci.waitTimeout`
 * config key (`20m` when no layer names it), then the one-shot reading
 * with its exit code, and a wait cut by its bound naming the bound, what
 * set it and each workflow still going.
 *
 * Every case runs the real command from a project of its own beside a
 * home of its own under this file's temporary directory
 * (`tests/cli-capture.ts`), its config the scaffold's text with a
 * `ci:` block appended where the case names one. No case spawns `gh` or
 * `git` or sleeps: each poll's `git ls-remote origin` is answered by the
 * fake origin and its `run list` by the recorded fake
 * (`src/ci/runs-fake.ts`), both over that poll's runs and head,
 * `run view --log-failed` by the captured log under `src/ci/testdata/`,
 * and the sleep moves a fake clock.
 *
 * Controls: the bound read from `ci.waitTimeout: 40m` is read beside the
 * default bound, so a key the command did not read would show as 20m;
 * the flag over the key is read beside the key alone; the run that ends
 * red reads its failed log once, after the wait, beside the polls that
 * read none; the line without `--wait` over the same running runs
 * sleeps not at all; and the wait past a first poll holding only the
 * previous head's ended run is read beside the same polls on a branch
 * origin no longer holds, which ends on that first poll (#1759).
 */
import type { CiStatusReading } from './status.js';
import type { FakeRun } from '../../ci/runs-fake.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { CliEvent } from '@open-tomato/rafa/ports';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { CI_POLL_INTERVAL_MS } from '@open-tomato/rafa/pr/ci-poll';

import { createFakeOrigin, createFakeRunsGh, originHeadsOf, RECORDED_NO_JOB_VIEW } from '../../ci/runs-fake.js';
import { projectConfigText } from '../../project/scaffold.js';
import { dispatchInProject, eventsOf, plantProject } from '../../tests/cli-capture.js';

import { createCiRerunCommand } from './rerun.js';
import { CI_STATUS_EVENT, CI_STATUS_USAGE, createCiStatusCommand } from './status.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-ci-status-wait-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the command routes under. */
const SUBJECTS = [{ name: 'ci', summary: 'continuous integration' }];

/** The branch every case reads, and the two workflows its runs belong to. */
const BRANCH = 'stretch/9';
const VERIFY = 'verify';
const LINT = 'lint';

/** The commit every planted run ran on, and how the text abbreviates it. */
const SHA = 'c4da2c4c63b2e9d585d3a76ffbda1c49e3ce60d1';
const SHORT = 'c4da2c4';

/** The captured failed log of run 37190089292: three cases in one file. */
const THREE_CASES = await Bun.file(new URL('../../ci/testdata/three-cases.log-failed.txt', import.meta.url)).text();

/** The run ids of the two workflows. */
const VERIFY_ID = 37190089292;
const LINT_ID = 37190089111;

/** A run of `workflow` on {@link BRANCH} at {@link SHA}, finished green unless `fields` say otherwise. */
function plantedRun(workflow: string, fields: Partial<FakeRun> = {}): FakeRun {
  return {
    databaseId: workflow === VERIFY
      ? VERIFY_ID
      : LINT_ID,
    workflowName: workflow,
    headBranch: BRANCH,
    headSha: SHA,
    status: 'completed',
    conclusion: 'success',
    createdAt: workflow === VERIFY
      ? '2026-10-07T03:00:00Z'
      : '2026-10-07T02:59:00Z',
    ...fields,
  };
}

/** `verify` still running beside a green `lint`. */
const RUNNING = [plantedRun(VERIFY, { status: 'in_progress', conclusion: '' }), plantedRun(LINT)];

/** Both workflows ended green. */
const GREEN = [plantedRun(VERIFY), plantedRun(LINT)];

/** `verify` ended red beside a green `lint`. */
const RED = [plantedRun(VERIFY, { conclusion: 'failure' }), plantedRun(LINT)];

/** A case's gh, git and clock: each poll answered by its own runs and head, the last held once the list runs out. */
interface CaseRun {
  readonly seams: {
    readonly gh: (root: string) => GhRunner;
    readonly git: (root: string) => GitRunner;
    readonly now: () => number;
    readonly sleep: (ms: number) => Promise<void>;
  };
  /** Every `gh` call, in order. */
  readonly calls: () => readonly (readonly string[])[];
  /** Every `git` call, in order. */
  readonly gitCalls: () => readonly (readonly string[])[];
  /** Every sleep asked for, in milliseconds. */
  readonly sleeps: () => readonly number[];
  /** The roots a runner was made for. */
  readonly made: () => readonly string[];
}

/** Poll `poll`'s entry of `list`, its last entry once the list runs out. */
function atPoll<T>(list: readonly T[], poll: number): T | undefined {
  return list[Math.min(poll, list.length - 1)];
}

/**
 * A runner answering poll `n` with `polls[n]`, beside an origin whose
 * head of {@link BRANCH} is `heads[n]` (null for a branch it does not
 * hold), or the newest run's commit of `polls[n]` when `heads` is left
 * out: the `git ls-remote` opens a poll, one per poll, and the `run
 * list` calls after it are answered from the same runs.
 */
function caseRun(polls: readonly (readonly FakeRun[])[], heads?: readonly (string | null)[]): CaseRun {
  const calls: (readonly string[])[] = [];
  const gitCalls: (readonly string[])[] = [];
  const sleeps: number[] = [];
  const roots: string[] = [];
  let at = 0;
  let poll = -1;
  const runsNow = (): readonly FakeRun[] => atPoll(polls, poll) ?? [];
  const gh: GhRunner = (args) => {
    calls.push([...args]);
    if (args[0] === 'run' && args[1] === 'view' && args[3] === '--log-failed') return Promise.resolve({ ok: true, stdout: THREE_CASES, stderr: '' });
    return createFakeRunsGh(runsNow()).gh(args);
  };
  const git: GitRunner = (args) => {
    gitCalls.push([...args]);
    poll += 1;
    const head = heads === undefined
      ? originHeadsOf(runsNow())[BRANCH] ?? null
      : atPoll(heads, poll) ?? null;
    return createFakeOrigin(head === null
      ? {}
      : { [BRANCH]: head }).git(args);
  };
  return {
    seams: {
      gh: (root) => {
        roots.push(root);
        return gh;
      },
      git: () => git,
      now: () => at,
      sleep: (ms) => {
        sleeps.push(ms);
        at += ms;
        return Promise.resolve();
      },
    },
    calls: () => [...calls],
    gitCalls: () => [...gitCalls],
    sleeps: () => [...sleeps],
    made: () => [...roots],
  };
}

/** A project of this case's own, its config the scaffold's text with `extra` appended. */
function freshProject(extra = ''): PlantedProject {
  return plantProject(mkdtempSync(join(tempBase, 'case-')), `${projectConfigText()}${extra}`);
}

/** The `ci` block naming `ci.waitTimeout` as `value`. */
function ciBlock(value: string): string {
  return `ci:\n  waitTimeout: ${value}\n`;
}

/** Dispatches `rafa ci status` over `run`, with `words` after the action. */
async function ran(run: CaseRun, words: readonly string[], project = freshProject()): Promise<CapturedRun> {
  return dispatchInProject(['ci', 'status', ...words], SUBJECTS, [createCiStatusCommand(run.seams)], project);
}

/** The lines a run wrote to stdout, blank ones left out. */
function linesOf(run: CapturedRun): string[] {
  return run.stdout.split('\n').filter((line) => line !== '');
}

/** The `run view` calls among `calls`. */
function viewCalls(calls: readonly (readonly string[])[]): (readonly string[])[] {
  return calls.filter((call) => call[1] === 'view');
}

/** How many polls a wait bounded at `boundMs` makes before it stops: the last falls one interval short of the bound. */
function pollsWithin(boundMs: number): number {
  return Math.ceil(boundMs / CI_POLL_INTERVAL_MS);
}

/** The data of the named `ci-status` event a json run wrote. */
function readingOf(events: readonly CliEvent[]): CiStatusReading {
  const event = events.find((held) => (held as { name?: string }).name === CI_STATUS_EVENT);
  if (event === undefined) throw new Error(`no ${CI_STATUS_EVENT} event among ${JSON.stringify(events)}`);
  return (event as unknown as { data: CiStatusReading }).data;
}

describe('rafa ci status --wait, ending on the workflows', () => {
  it('polls at CI_POLL_INTERVAL_MS until the running workflow ends green, then exits 0 on the one-shot reading', async () => {
    const run = caseRun([RUNNING, RUNNING, GREEN]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);

    expect([captured.exitCode, captured.stderr]).toEqual([0, '']);
    expect(run.sleeps()).toEqual([CI_POLL_INTERVAL_MS, CI_POLL_INTERVAL_MS]);
    expect(linesOf(captured)).toEqual([
      `⏳ waiting for the workflows on ${BRANCH}, up to 20m (ci.waitTimeout)`,
      '   [0s] 1 of 2 workflows ended',
      '   [20s] 1 of 2 workflows ended',
      '   [40s] 2 of 2 workflows ended',
      `✅ ${BRANCH}: green on ${SHORT}, 2 workflows.`,
      `   ✅ ${VERIFY} run ${String(VERIFY_ID)} is success.`,
      `   ✅ ${LINT} run ${String(LINT_ID)} is success.`,
    ]);
  });

  it('exits 1 once the running workflow ends red, reading its failed log once after the wait and none during it', async () => {
    const run = caseRun([RUNNING, RED]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);

    expect(captured.exitCode).toBe(1);
    const lines = linesOf(captured);
    expect(lines.slice(3, 6)).toEqual([
      `❌ ${BRANCH}: red on ${SHORT}, 2 workflows.`,
      `   ❌ ${VERIFY} run ${String(VERIFY_ID)} is failure.`,
      '     src/tests/task-gate-spawned.test.ts',
    ]);
    expect(lines.some((line) => line.includes('had not ended'))).toBe(false);
    expect(viewCalls(run.calls())).toEqual([['run', 'view', String(VERIFY_ID), '--log-failed']]);
    expect(run.calls().at(-1)).toEqual(['run', 'view', String(VERIFY_ID), '--log-failed']);
  });

  it('sleeps not at all without --wait over the same running runs, exiting 3 at once', async () => {
    const run = caseRun([RUNNING, GREEN]);

    const captured = await ran(run, [`--branch=${BRANCH}`]);

    expect(captured.exitCode).toBe(3);
    expect(run.sleeps()).toEqual([]);
    expect(linesOf(captured)[0]).toBe(`⏳ ${BRANCH}: running on ${SHORT}, 2 workflows.`);
  });

  it('ends on its first poll for a branch with no run, exiting 2', async () => {
    const run = caseRun([[]]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);

    expect(captured.exitCode).toBe(2);
    expect(run.sleeps()).toEqual([]);
    expect(linesOf(captured).at(-1)).toBe(`⚪ No run on ${BRANCH}.`);
  });
});

describe('rafa ci status --wait, ending on its bound', () => {
  it('stops at the 20m default bound, naming ci.waitTimeout and the workflow still going, and exits 3', async () => {
    const run = caseRun([RUNNING]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);

    expect(captured.exitCode).toBe(3);
    expect(run.sleeps()).toHaveLength(pollsWithin(20 * 60_000) - 1);
    const lines = linesOf(captured);
    expect(lines[0]).toBe(`⏳ waiting for the workflows on ${BRANCH}, up to 20m (ci.waitTimeout)`);
    expect(lines.slice(-4)).toEqual([
      `⏳ ${BRANCH}: running on ${SHORT}, 2 workflows.`,
      `   ⏳ ${VERIFY} run ${String(VERIFY_ID)} is in_progress.`,
      `   ✅ ${LINT} run ${String(LINT_ID)} is success.`,
      `⏳ rafa ci status: the workflows on ${BRANCH} had not ended after 20m, the bound ci.waitTimeout sets; still going: ${VERIFY}.`,
    ]);
  });

  it('reads a 40-minute bound from ci.waitTimeout: 40m, twice the polls of the default', async () => {
    const run = caseRun([RUNNING]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait'], freshProject(ciBlock('40m')));

    expect(captured.exitCode).toBe(3);
    expect(run.sleeps()).toHaveLength(pollsWithin(40 * 60_000) - 1);
    expect(linesOf(captured)[0]).toBe(`⏳ waiting for the workflows on ${BRANCH}, up to 40m (ci.waitTimeout)`);
    expect(linesOf(captured).at(-1)).toBe(
      `⏳ rafa ci status: the workflows on ${BRANCH} had not ended after 40m, the bound ci.waitTimeout sets; still going: ${VERIFY}.`,
    );
  });

  it('takes --timeout over the key, naming the flag as what set the bound', async () => {
    const run = caseRun([RUNNING]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait', '--timeout=90s'], freshProject(ciBlock('40m')));

    expect(captured.exitCode).toBe(3);
    expect(run.sleeps()).toHaveLength(pollsWithin(90_000) - 1);
    expect(linesOf(captured)[0]).toBe(`⏳ waiting for the workflows on ${BRANCH}, up to 90s (--timeout)`);
    expect(linesOf(captured).at(-1)).toBe(
      `⏳ rafa ci status: the workflows on ${BRANCH} had not ended after 90s, the bound --timeout sets; still going: ${VERIFY}.`,
    );
  });

  it('exits 1 at the bound when an ended workflow is red beside one still going, naming the one still going', async () => {
    const run = caseRun([[plantedRun(VERIFY, { conclusion: 'failure' }), plantedRun(LINT, { status: 'queued', conclusion: '' })]]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait', '--timeout=1m']);

    expect(captured.exitCode).toBe(1);
    expect(linesOf(captured).at(-1)).toBe(
      `⏳ rafa ci status: the workflows on ${BRANCH} had not ended after 1m, the bound --timeout sets; still going: ${LINT}.`,
    );
  });

  it('writes the wait into the json reading, settled false at the bound', async () => {
    const run = caseRun([RUNNING]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait', '--timeout=1m', '--output=json']);

    expect(captured.exitCode).toBe(3);
    const reading = readingOf(eventsOf(captured.stdout).filter((event) => (event as { name?: string }).name === CI_STATUS_EVENT));
    expect([reading.verdict, reading.exitCode]).toEqual(['running', 3]);
    expect(reading.wait).toEqual({ settled: false, polls: 3, elapsedMs: 40_000, bound: '1m', setBy: '--timeout', running: [VERIFY] });
  });
});

/** The head pushed over {@link SHA} (#1759): origin holds it before GitHub registers its runs. Planted. */
const PUSHED = '572fb0381a2b3c4d5e6f708192a3b4c5d6e7f809';
const PUSHED_SHORT = '572fb03';

/** A run of `workflow` on {@link PUSHED}, ids apart from the old head's, finished green unless `fields` say otherwise. */
function pushedRun(workflow: string, fields: Partial<FakeRun> = {}): FakeRun {
  return plantedRun(workflow, {
    databaseId: workflow === VERIFY
      ? VERIFY_ID + 1_000
      : LINT_ID + 1_000,
    headSha: PUSHED,
    createdAt: workflow === VERIFY
      ? '2026-10-07T04:00:00Z'
      : '2026-10-07T03:59:00Z',
    ...fields,
  });
}

describe('rafa ci status --wait right after a push, on the head origin holds (#1759)', () => {
  it('keeps waiting past a first poll holding only the previous head\'s ended runs, then reads the pushed head\'s', async () => {
    const polls = [GREEN, [pushedRun(VERIFY, { status: 'in_progress', conclusion: '' }), pushedRun(LINT), ...GREEN], [pushedRun(VERIFY), pushedRun(LINT), ...GREEN]];
    const run = caseRun(polls, [PUSHED]);
    const gone = caseRun(polls, [null]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);
    const control = await ran(gone, [`--branch=${BRANCH}`, '--wait']);

    expect([captured.exitCode, captured.stderr]).toEqual([0, '']);
    expect(linesOf(captured)).toEqual([
      `⏳ waiting for the workflows on ${BRANCH}, up to 20m (ci.waitTimeout)`,
      `   [0s] no run of ${PUSHED_SHORT} yet`,
      '   [20s] 1 of 2 workflows ended',
      '   [40s] 2 of 2 workflows ended',
      `✅ ${BRANCH}: green on ${PUSHED_SHORT}, 2 workflows.`,
      `   ✅ ${VERIFY} run ${String(VERIFY_ID + 1_000)} is success.`,
      `   ✅ ${LINT} run ${String(LINT_ID + 1_000)} is success.`,
    ]);
    expect(run.gitCalls()).toEqual(Array.from({ length: 3 }, () => ['ls-remote', 'origin', `refs/heads/${BRANCH}`]));
    const lists = run.calls().filter((call) => call[1] === 'list');
    expect([lists.length, lists.every((call) => call.includes(PUSHED))]).toEqual([3, true]);
    expect([control.exitCode, gone.sleeps(), linesOf(control).slice(1, 3)]).toEqual([0, [], ['   [0s] 2 of 2 workflows ended', `✅ ${BRANCH}: green on ${SHORT}, 2 workflows.`]]);
  });

  it('stops at its bound while no run of the head has started, saying so, and exits 3 with no workflow still going', async () => {
    const run = caseRun([RED], [PUSHED]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait', '--timeout=1m', '--output=json']);

    expect(captured.exitCode).toBe(3);
    expect(run.sleeps()).toHaveLength(pollsWithin(60_000) - 1);
    expect(run.gitCalls()).toHaveLength(pollsWithin(60_000));
    expect(viewCalls(run.calls())).toEqual([]);
    const reading = readingOf(eventsOf(captured.stdout).filter((event) => (event as { name?: string }).name === CI_STATUS_EVENT));
    expect(reading).toMatchObject({ commit: PUSHED, verdict: 'running', workflows: [], exitCode: 3 });
    expect(reading.wait).toEqual({ settled: false, polls: 3, elapsedMs: 40_000, bound: '1m', setBy: '--timeout', running: [] });
  });

  it('prints the bound line naming the head with no run, in text mode', async () => {
    const run = caseRun([GREEN], [PUSHED]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait', '--timeout=1m']);

    expect(captured.exitCode).toBe(3);
    expect(linesOf(captured).slice(-2)).toEqual([
      `⏳ ${BRANCH}: no run of ${PUSHED_SHORT} yet.`,
      `⏳ rafa ci status: no run of ${PUSHED_SHORT} on ${BRANCH} had started after 1m, the bound --timeout sets.`,
    ]);
  });

  it('waits on the newest run\'s commit for a branch origin no longer holds, as it did before origin was read', async () => {
    const run = caseRun([RUNNING, GREEN], [null]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);

    expect(captured.exitCode).toBe(0);
    expect(run.sleeps()).toEqual([CI_POLL_INTERVAL_MS]);
    expect(linesOf(captured).slice(1, 4)).toEqual([
      '   [0s] 1 of 2 workflows ended',
      '   [20s] 2 of 2 workflows ended',
      `✅ ${BRANCH}: green on ${SHORT}, 2 workflows.`,
    ]);
    expect(run.calls().filter((call) => call[1] === 'list' && !call.includes('--commit'))).toHaveLength(2);
  });
});

/** The no-job `startup_failure` of a fragment run, its view as `gh` answered run 49777602013's. */
const NO_JOB_FRAGMENT = plantedRun('Release bot fragment', {
  databaseId: 49777602013,
  conclusion: 'startup_failure',
  createdAt: '2026-10-07T03:01:00Z',
  view: RECORDED_NO_JOB_VIEW,
});

describe('rafa ci status --wait over a run that is not counted (#1760)', () => {
  it('keeps waiting while the head holds only the no-job fragment run, then exits 0 once verify is green', async () => {
    const run = caseRun([[NO_JOB_FRAGMENT], [NO_JOB_FRAGMENT, plantedRun(VERIFY)]]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait']);

    expect([captured.exitCode, captured.stderr]).toEqual([0, '']);
    expect(run.sleeps()).toEqual([CI_POLL_INTERVAL_MS]);
    expect(linesOf(captured)).toEqual([
      `⏳ waiting for the workflows on ${BRANCH}, up to 20m (ci.waitTimeout)`,
      `   [0s] no run of ${SHORT} yet`,
      '   [20s] 2 of 2 workflows ended',
      `✅ ${BRANCH}: green on ${SHORT}, 2 workflows, 1 not counted.`,
      '   ⚪ Release bot fragment: startup_failure, not counted (run 49777602013).',
      `   ✅ ${VERIFY} run ${String(VERIFY_ID)} is success.`,
    ]);
    expect(viewCalls(run.calls())).toEqual([
      ['run', 'view', '49777602013', '--json', 'event,jobs'],
      ['run', 'view', '49777602013', '--json', 'event,jobs'],
    ]);
  });

  it('exits 3 at once without --wait over the same first poll (the control: the wait is what kept going)', async () => {
    const run = caseRun([[NO_JOB_FRAGMENT], [NO_JOB_FRAGMENT, plantedRun(VERIFY)]]);

    const captured = await ran(run, [`--branch=${BRANCH}`]);

    expect(captured.exitCode).toBe(3);
    expect(run.sleeps()).toEqual([]);
    expect(linesOf(captured)[0]).toBe(`⏳ ${BRANCH}: no run of ${SHORT} yet.`);
  });
});

describe('the wait\'s refusals, exit code 4 and no runner', () => {
  it('refuses --timeout without --wait and one no wait duration spells, beside a valid --timeout that makes a runner', async () => {
    const refused = caseRun([GREEN]);
    const accepted = caseRun([GREEN]);
    const lines: readonly (readonly [readonly string[], string])[] = [
      [[`--branch=${BRANCH}`, '--timeout=20m'], '--timeout bounds --wait, and the line gives no --wait.'],
      [[`--branch=${BRANCH}`, '--wait', '--timeout=20'], '--timeout is "20", expected a duration of whole seconds, minutes or hours above zero'],
      [[`--branch=${BRANCH}`, '--wait', '--timeout=0m'], '--timeout is "0m", expected'],
      [[`--branch=${BRANCH}`, '--wait=yes'], '--wait takes no value'],
    ];

    for (const [words, problem] of lines) {
      const run = await ran(refused, words);
      expect([run.exitCode, run.stderr]).toEqual([4, expect.stringContaining(problem)]);
      expect(run.stderr).toContain(`Usage: ${CI_STATUS_USAGE}`);
    }
    const control = await ran(accepted, [`--branch=${BRANCH}`, '--wait', '--timeout=20m']);

    expect(refused.made()).toEqual([]);
    expect([control.exitCode, accepted.made()]).toEqual([0, [expect.any(String)]]);
  });

  it('refuses a config whose ci.waitTimeout no wait duration spells, naming the key', async () => {
    const run = caseRun([GREEN]);

    const captured = await ran(run, [`--branch=${BRANCH}`, '--wait'], freshProject(ciBlock('20')));

    expect(captured.exitCode).toBe(4);
    expect(captured.stderr).toContain('ci.waitTimeout is 20, expected a duration');
    expect(run.made()).toEqual([]);
  });
});

describe('rafa ci status --wait then rafa ci rerun over one branch, right after a push (#1759, #1760)', () => {
  it('waits past the previous head\'s red run to a green verify beside a no-job fragment run, and rerun then starts nothing', async () => {
    const fragment = plantedRun('Release bot fragment', {
      databaseId: 49777602013,
      headSha: PUSHED,
      conclusion: 'startup_failure',
      createdAt: '2026-10-07T03:59:30Z',
      view: RECORDED_NO_JOB_VIEW,
    });
    const previousRed = plantedRun(VERIFY, { conclusion: 'failure' });
    const run = caseRun([[previousRed], [previousRed, pushedRun(VERIFY), fragment]], [PUSHED]);
    const project = freshProject();

    const waited = await ran(run, [`--branch=${BRANCH}`, '--wait'], project);
    const rerun = await dispatchInProject(['ci', 'rerun', `--branch=${BRANCH}`], SUBJECTS, [createCiRerunCommand({ gh: run.seams.gh })], project);

    expect([waited.exitCode, waited.stderr]).toEqual([0, '']);
    expect(run.sleeps()).toEqual([CI_POLL_INTERVAL_MS]);
    expect(linesOf(waited)).toEqual([
      `⏳ waiting for the workflows on ${BRANCH}, up to 20m (ci.waitTimeout)`,
      `   [0s] no run of ${PUSHED_SHORT} yet`,
      '   [20s] 2 of 2 workflows ended',
      `✅ ${BRANCH}: green on ${PUSHED_SHORT}, 2 workflows, 1 not counted.`,
      `   ✅ ${VERIFY} run ${String(VERIFY_ID + 1_000)} is success.`,
      '   ⚪ Release bot fragment: startup_failure, not counted (run 49777602013).',
    ]);
    expect([rerun.exitCode, rerun.stderr]).toEqual([0, '']);
    expect(linesOf(rerun)[0]).toBe(`✅ ${BRANCH}: nothing to rerun on ${PUSHED_SHORT}, no newest attempt of 2 workflows failed, 1 not counted.`);
    expect(run.calls().filter((call) => call[1] === 'rerun')).toEqual([]);
  });
});
