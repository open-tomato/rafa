/**
 * Tests for `rafa ci rerun` (`rerun.ts`): only the runs whose newest
 * attempt failed on the head commit are rerun through `gh run rerun <id>
 * --failed`, a green head, a running head and an already-rerun run start
 * nothing, `--workflow` reruns that workflow's run on the head commit
 * alone, `--dry-run` starts nothing, the json result, and the refusals.
 *
 * Every dispatching case runs the real command from a project of its own
 * beside a home of its own under this file's temporary directory
 * (`tests/cli-capture.ts`), so no case reads the real home. No case
 * spawns `gh`: `run list` is answered by the recorded fake
 * (`src/ci/runs-fake.ts`) over the runs a case holds, and `run rerun` by
 * a stand-in in this file which, as GitHub does, turns the rerun run's
 * newest attempt to `queued`, keeping its id. Any other command is
 * refused, so a call nobody planted fails its case.
 *
 * Controls: each case that reads no `run rerun` call is read against a
 * case over the same runs, or the same call without the flag, that does
 * send one, so an absent call is not a runner that never reruns. The
 * no-job `startup_failure` fragment run left alone (#1760) is read
 * beside the same run with a started job, which is rerun.
 */
import type { CiRerunReading, CiRerunSeams } from './rerun.js';
import type { FakeRun } from '../../ci/runs-fake.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createFakeRunsGh, RECORDED_NO_JOB_VIEW, RECORDED_STRETCH_111, RECORDED_STRETCH_120 } from '../../ci/runs-fake.js';
import { dispatchInProject, eventsOf, plantProject } from '../../tests/cli-capture.js';

import { CI_RERUN_USAGE, createCiRerunCommand } from './rerun.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-ci-rerun-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the command routes under. */
const SUBJECTS = [{ name: 'ci', summary: 'continuous integration' }];

/** The branch every case reads, and the two workflows its runs belong to. */
const BRANCH = 'stretch/9';
const VERIFY = 'verify';
const FRAGMENT = 'Release bot fragment';

/** The head commit every planted run ran on, and how the text abbreviates it. */
const SHA = 'c4da2c4c63b2e9d585d3a76ffbda1c49e3ce60d1';
const SHORT = 'c4da2c4';

/** An older commit of the branch. */
const OLDER_SHA = '06045dc0eb65ea5e2c0eb6b151a71d731f73df5e';

/** A run of {@link VERIFY} on {@link BRANCH}'s head commit with `fields` over a finished, green one. */
function plantedRun(fields: Partial<FakeRun> = {}): FakeRun {
  return {
    databaseId: 37190089292,
    workflowName: VERIFY,
    headBranch: BRANCH,
    headSha: SHA,
    status: 'completed',
    conclusion: 'success',
    createdAt: '2026-10-07T03:00:00Z',
    ...fields,
  };
}

/** A case's runner: the seams, every call it got, and the roots a runner was made for. */
interface CaseGh {
  readonly seams: CiRerunSeams;
  readonly calls: () => readonly (readonly string[])[];
  readonly made: () => readonly string[];
}

/**
 * A runner over `runs`: `run list` answered by the recorded fake over the
 * runs as they stand, `run rerun <id> --failed` turning that run to
 * `queued` with no conclusion, or answering what `refuse` hands back for
 * that run's id when it hands back a result.
 */
function caseGh(runs: readonly FakeRun[], refuse: (id: number) => GhResult | undefined = () => undefined): CaseGh {
  let held = [...runs];
  const calls: (readonly string[])[] = [];
  const roots: string[] = [];
  const answerRerun = (args: readonly string[]): GhResult => {
    const id = Number(args[2]);
    if (args.length !== 4 || args[3] !== '--failed' || !held.some((run) => run.databaseId === id)) {
      return { ok: false, stdout: '', stderr: `fake gh: rerun not modelled: ${args.join(' ')}\n` };
    }
    const refused = refuse(id);
    if (refused !== undefined) return refused;
    held = held.map((run) => (run.databaseId === id
      ? { ...run, status: 'queued', conclusion: '' }
      : run));
    return { ok: true, stdout: '', stderr: '' };
  };
  const gh: GhRunner = (args) => {
    calls.push([...args]);
    if (args[0] === 'run' && args[1] === 'rerun') return Promise.resolve(answerRerun(args));
    return createFakeRunsGh(held).gh(args);
  };
  return {
    seams: {
      gh: (root) => {
        roots.push(root);
        return gh;
      },
    },
    calls: () => [...calls],
    made: () => [...roots],
  };
}

/** The `run rerun` calls a case's runner got. */
function rerunCalls(gh: CaseGh): (readonly string[])[] {
  return gh.calls().filter((call) => call[1] === 'rerun');
}

/** A project of this case's own. */
function freshProject(): PlantedProject {
  return plantProject(mkdtempSync(join(tempBase, 'case-')));
}

/** Dispatches `rafa ci rerun` over `seams`, with `words` after the action. */
async function ran(seams: CiRerunSeams, words: readonly string[], project = freshProject()): Promise<CapturedRun> {
  return dispatchInProject(['ci', 'rerun', ...words], SUBJECTS, [createCiRerunCommand(seams)], project);
}

/** The lines a run wrote to stdout, blank ones left out. */
function linesOf(run: CapturedRun): string[] {
  return run.stdout.split('\n').filter((line) => line !== '');
}

describe('rafa ci rerun over a fake gh', () => {
  it('reruns the failed jobs of the one failed workflow on the head commit, and leaves the green one', async () => {
    const gh = caseGh([
      plantedRun({ databaseId: 11, conclusion: 'failure', createdAt: '2026-10-07T01:00:00Z' }),
      plantedRun({ databaseId: 12, workflowName: FRAGMENT, conclusion: 'skipped', createdAt: '2026-10-07T02:00:00Z' }),
    ]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`]);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run)).toEqual([
      `🔁 ${BRANCH}: reran the failed jobs of 1 of 2 workflows on ${SHORT}.`,
      `   ✅ ${FRAGMENT} run 12 is skipped: left alone.`,
      `   🔁 ${VERIFY} run 11 is failure: rerun.`,
    ]);
    expect(rerunCalls(gh)).toEqual([['run', 'rerun', '11', '--failed']]);
  });

  it('starts nothing on a green head, against the same runs with one failed that does', async () => {
    const green = caseGh([plantedRun()]);
    const control = caseGh([plantedRun({ conclusion: 'failure' })]);

    const run = await ran(green.seams, [`--branch=${BRANCH}`]);
    await ran(control.seams, [`--branch=${BRANCH}`]);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run)).toEqual([
      `✅ ${BRANCH}: nothing to rerun on ${SHORT}, no newest attempt of 1 workflow failed.`,
      `   ✅ ${VERIFY} run 37190089292 is success: left alone.`,
    ]);
    expect(rerunCalls(green)).toEqual([]);
    expect(rerunCalls(control)).toEqual([['run', 'rerun', '37190089292', '--failed']]);
  });

  it('starts nothing on a running head, and reruns only the failed workflow beside a running one', async () => {
    const running = plantedRun({ databaseId: 21, workflowName: FRAGMENT, status: 'in_progress', conclusion: '', createdAt: '2026-10-07T02:00:00Z' });
    const held = caseGh([running]);
    const mixed = caseGh([running, plantedRun({ databaseId: 22, conclusion: 'cancelled', createdAt: '2026-10-07T01:00:00Z' })]);

    const alone = await ran(held.seams, [`--branch=${BRANCH}`]);
    const beside = await ran(mixed.seams, [`--branch=${BRANCH}`]);

    expect(alone.exitCode).toBe(0);
    expect(linesOf(alone)).toEqual([
      `✅ ${BRANCH}: nothing to rerun on ${SHORT}, no newest attempt of 1 workflow failed.`,
      `   ⏳ ${FRAGMENT} run 21 is in_progress: left running.`,
    ]);
    expect(rerunCalls(held)).toEqual([]);
    expect(beside.exitCode).toBe(0);
    expect(linesOf(beside).slice(1)).toEqual([
      `   ⏳ ${FRAGMENT} run 21 is in_progress: left running.`,
      `   🔁 ${VERIFY} run 22 is cancelled: rerun.`,
    ]);
    expect(rerunCalls(mixed)).toEqual([['run', 'rerun', '22', '--failed']]);
  });

  it('does not rerun an already-rerun run again while its newest attempt is queued', async () => {
    const gh = caseGh([plantedRun({ conclusion: 'failure' })]);
    const project = freshProject();

    const first = await ran(gh.seams, [`--branch=${BRANCH}`], project);
    const second = await ran(gh.seams, [`--branch=${BRANCH}`], project);

    expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
    expect(linesOf(second)).toEqual([
      `✅ ${BRANCH}: nothing to rerun on ${SHORT}, no newest attempt of 1 workflow failed.`,
      `   ⏳ ${VERIFY} run 37190089292 is queued: left running.`,
    ]);
    expect(rerunCalls(gh)).toEqual([['run', 'rerun', '37190089292', '--failed']]);
  });

  it('reads each workflow\'s newest run on the head commit, so an older failed run of a workflow now green is not rerun', async () => {
    const gh = caseGh(RECORDED_STRETCH_111);
    const pair = caseGh(RECORDED_STRETCH_111.filter((run) => run.headSha.startsWith('90471b00')));

    const head = await ran(gh.seams, ['--branch=stretch/111']);
    const control = await ran(pair.seams, ['--branch=stretch/111']);

    expect(head.exitCode).toBe(0);
    expect(linesOf(head)[0]).toBe('✅ stretch/111: nothing to rerun on af33ef1, no newest attempt of 2 workflows failed.');
    expect(rerunCalls(gh)).toEqual([]);
    expect(control.exitCode).toBe(0);
    expect(rerunCalls(pair)).toEqual([['run', 'rerun', '41456633215', '--failed']]);
  });

  it('reruns only the named workflow under --workflow, reading its run on the head commit by --commit and --workflow', async () => {
    const runs = [
      plantedRun({ databaseId: 31, conclusion: 'failure', createdAt: '2026-10-07T01:00:00Z' }),
      plantedRun({ databaseId: 32, workflowName: FRAGMENT, conclusion: 'failure', createdAt: '2026-10-07T02:00:00Z' }),
    ];
    const gh = caseGh(runs);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`, `--workflow=${VERIFY}`]);

    expect(run.exitCode).toBe(0);
    expect(linesOf(run)).toEqual([
      `🔁 ${BRANCH} (${VERIFY}): reran the failed jobs of 1 of 1 workflow on ${SHORT}.`,
      `   🔁 ${VERIFY} run 31 is failure: rerun.`,
    ]);
    const lists = gh.calls().filter((call) => call[1] === 'list');
    expect(lists.at(-1)).toEqual([
      'run', 'list', '--branch', BRANCH, '--commit', SHA, '--workflow', VERIFY, '--limit', '1', '--json', 'databaseId,workflowName,status,conclusion,headSha',
    ]);
    expect(rerunCalls(gh)).toEqual([['run', 'rerun', '31', '--failed']]);
  });

  it('reruns nothing under --workflow when that workflow\'s failed run is of an older commit than the head', async () => {
    const gh = caseGh([
      plantedRun({ databaseId: 41, conclusion: 'success', createdAt: '2026-10-07T02:00:00Z' }),
      plantedRun({ databaseId: 42, workflowName: FRAGMENT, headSha: OLDER_SHA, conclusion: 'failure', createdAt: '2026-10-07T01:00:00Z' }),
    ]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`, `--workflow=${FRAGMENT}`]);

    expect(run.exitCode).toBe(0);
    expect(linesOf(run)).toEqual([`✅ ${BRANCH} (${FRAGMENT}): nothing to rerun on ${SHORT}, no newest attempt of 0 workflows failed.`]);
    expect(rerunCalls(gh)).toEqual([]);
  });

  it('starts nothing under --dry-run, listing what it would rerun, against the same line without it', async () => {
    const runs = [plantedRun({ conclusion: 'failure' })];
    const dry = caseGh(runs);
    const control = caseGh(runs);

    const run = await ran(dry.seams, [`--branch=${BRANCH}`, '--dry-run']);
    await ran(control.seams, [`--branch=${BRANCH}`]);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run)).toEqual([
      `🔁 ${BRANCH}: would rerun the failed jobs of 1 of 1 workflow on ${SHORT} (dry run: nothing started).`,
      `   🔁 ${VERIFY} run 37190089292 is failure: would be rerun.`,
    ]);
    expect(rerunCalls(dry)).toEqual([]);
    expect(rerunCalls(control)).toHaveLength(1);
  });

  it('exits 0 saying so when the branch has no run', async () => {
    const gh = caseGh([plantedRun({ headBranch: 'main', conclusion: 'failure' })]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`]);

    expect(run.exitCode).toBe(0);
    expect(linesOf(run)).toEqual([`⚪ No run on ${BRANCH}: nothing to rerun.`]);
    expect(rerunCalls(gh)).toEqual([]);
  });
});

/** What `gh run view --json event,jobs` answered of `verify` run 49228546594: four jobs that started. */
const STARTED_JOBS = (JSON.parse(await Bun.file(new URL('../../ci/testdata/49228546594.run-view.json', import.meta.url)).text()) as { jobs: unknown[] }).jobs;

/** A fragment run on the head that ended `startup_failure`, viewed as `view`: no job, as run 49777602013 was, unless given. */
function fragmentFailure(view = RECORDED_NO_JOB_VIEW): FakeRun {
  return plantedRun({ databaseId: 61, workflowName: FRAGMENT, conclusion: 'startup_failure', createdAt: '2026-10-07T02:00:00Z', view });
}

describe('rafa ci rerun leaves a startup_failure that started no job alone (#1760)', () => {
  it('reruns verify\'s failed jobs alone beside the no-job fragment run, naming that one not counted', async () => {
    const gh = caseGh([fragmentFailure(), plantedRun({ databaseId: 62, conclusion: 'failure', createdAt: '2026-10-07T01:00:00Z' })]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`]);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run)).toEqual([
      `🔁 ${BRANCH}: reran the failed jobs of 1 of 2 workflows on ${SHORT}, 1 not counted.`,
      `   ⚪ ${FRAGMENT}: startup_failure, not counted (run 61): left alone.`,
      `   🔁 ${VERIFY} run 62 is failure: rerun.`,
    ]);
    expect(rerunCalls(gh)).toEqual([['run', 'rerun', '62', '--failed']]);
    expect(gh.calls().filter((call) => call[1] === 'view')).toEqual([['run', 'view', '61', '--json', 'event,jobs']]);
  });

  it('says nothing is left to rerun when verify is green beside it, against the fragment with a started job, which is rerun', async () => {
    const green = caseGh([fragmentFailure(), plantedRun({ databaseId: 62, createdAt: '2026-10-07T01:00:00Z' })]);
    const started = caseGh([
      fragmentFailure({ event: 'pull_request_target', jobs: STARTED_JOBS }),
      plantedRun({ databaseId: 62, createdAt: '2026-10-07T01:00:00Z' }),
    ]);

    const run = await ran(green.seams, [`--branch=${BRANCH}`]);
    const control = await ran(started.seams, [`--branch=${BRANCH}`]);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run)).toEqual([
      `✅ ${BRANCH}: nothing to rerun on ${SHORT}, no newest attempt of 2 workflows failed, 1 not counted.`,
      `   ⚪ ${FRAGMENT}: startup_failure, not counted (run 61): left alone.`,
      `   ✅ ${VERIFY} run 62 is success: left alone.`,
    ]);
    expect(rerunCalls(green)).toEqual([]);
    expect(control.exitCode).toBe(0);
    expect(rerunCalls(started)).toEqual([['run', 'rerun', '61', '--failed']]);
  });

  it('reruns a broken verify file on a push, a startup_failure with no job of the commit\'s own file', async () => {
    const gh = caseGh([plantedRun({ conclusion: 'startup_failure', view: { event: 'push', jobs: [] } })]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`]);

    expect(linesOf(run)[1]).toBe(`   🔁 ${VERIFY} run 37190089292 is startup_failure: rerun.`);
    expect(rerunCalls(gh)).toEqual([['run', 'rerun', '37190089292', '--failed']]);
  });

  it('reruns nothing on the recorded stretch/120 head, writing the fragment line not counted in json mode', async () => {
    const gh = caseGh(RECORDED_STRETCH_120);

    const run = await ran(gh.seams, ['--branch=stretch/120', '--output=json']);

    expect(run.exitCode).toBe(0);
    const reading = (eventsOf(run.stdout).at(-1) as { data?: CiRerunReading }).data;
    expect(reading).toMatchObject({ commit: 'b1228d718f02a92065e838a73973cdec4529ee14', rerun: [] });
    expect(reading?.workflows.map((line) => [line.workflow, line.run.id, line.counted, line.rerun])).toEqual([
      [FRAGMENT, 49777602013, false, false],
      [VERIFY, 49777601972, true, false],
    ]);
    expect(rerunCalls(gh)).toEqual([]);
  });
});

describe('json mode', () => {
  it('writes the reading as the terminal result, with the ids rerun', async () => {
    const gh = caseGh([
      plantedRun({ databaseId: 51, conclusion: 'failure', createdAt: '2026-10-07T01:00:00Z' }),
      plantedRun({ databaseId: 52, workflowName: FRAGMENT, conclusion: 'skipped', createdAt: '2026-10-07T02:00:00Z' }),
    ]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`, '--dry-run', '--output=json']);

    expect(run.exitCode).toBe(0);
    const reading = (eventsOf(run.stdout).at(-1) as { data?: CiRerunReading }).data;
    expect(reading).toMatchObject({ branch: BRANCH, workflow: null, commit: SHA, dryRun: true, rerun: [51] });
    expect(reading?.workflows.map((line) => [line.workflow, line.run.id, line.rerun])).toEqual([
      [FRAGMENT, 52, false],
      [VERIFY, 51, true],
    ]);
    expect(rerunCalls(gh)).toEqual([]);
  });
});

describe('the failures, with exit code 4', () => {
  /** What `gh` answers a rerun the token may not start. */
  const FORBIDDEN: GhResult = { ok: false, stdout: '', stderr: 'HTTP 403: Resource not accessible\n' };

  it('makes a runner for a valid line, the control the refusals below are read against', async () => {
    const gh = caseGh([plantedRun()]);
    const project = freshProject();

    const run = await ran(gh.seams, [`--branch=${BRANCH}`], project);

    expect(run.exitCode).toBe(0);
    expect(gh.made()).toEqual([project.root]);
  });

  it('refuses a stray word, a branch or workflow left out or blank, and a valued --dry-run, making no runner', async () => {
    const gh = caseGh([plantedRun({ conclusion: 'failure' })]);
    const lines: readonly (readonly [readonly string[], string])[] = [
      [['main', `--branch=${BRANCH}`], 'expected no argument, got 1: main'],
      [[], '--branch is required: --branch=<value>'],
      [['--branch= '], '--branch cannot be blank: --branch=<value>'],
      [[`--branch=${BRANCH}`, '--workflow= '], '--workflow cannot be blank: --workflow=<value>'],
      [[`--branch=${BRANCH}`, '--dry-run=yes'], '--dry-run takes no value'],
    ];

    for (const [words, problem] of lines) {
      const run = await ran(gh.seams, words);
      expect([run.exitCode, run.stderr]).toEqual([4, expect.stringContaining(problem)]);
      expect(run.stderr).toContain(CI_RERUN_USAGE);
    }
    expect(gh.made()).toEqual([]);
  });

  it('exits 4 naming gh for a workflow gh does not know', async () => {
    const gh = caseGh([plantedRun({ conclusion: 'failure' })]);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`, '--workflow=nightly']);

    expect(run.exitCode).toBe(4);
    expect(run.stderr).toContain('could not find any workflows named nightly');
    expect(rerunCalls(gh)).toEqual([]);
  });

  it('exits 4 when gh refuses a rerun, naming the command and that none was started before it', async () => {
    const gh = caseGh([plantedRun({ conclusion: 'failure' })], () => FORBIDDEN);

    const run = await ran(gh.seams, [`--branch=${BRANCH}`]);

    expect(run.exitCode).toBe(4);
    expect(run.stderr).toContain('gh run rerun 37190089292 --failed failed: HTTP 403: Resource not accessible; no rerun was started before it');
  });

  it('exits 4 when gh refuses the second rerun, naming the one started before it', async () => {
    const gh = caseGh([
      plantedRun({ databaseId: 61, conclusion: 'failure', createdAt: '2026-10-07T02:00:00Z' }),
      plantedRun({ databaseId: 62, workflowName: FRAGMENT, conclusion: 'failure', createdAt: '2026-10-07T01:00:00Z' }),
    ], (id) => (id === 62
      ? FORBIDDEN
      : undefined));

    const run = await ran(gh.seams, [`--branch=${BRANCH}`]);

    expect(run.exitCode).toBe(4);
    expect(run.stderr).toContain('gh run rerun 62 --failed failed: HTTP 403: Resource not accessible; started before it: 61');
    expect(rerunCalls(gh)).toEqual([['run', 'rerun', '61', '--failed'], ['run', 'rerun', '62', '--failed']]);
  });
});
