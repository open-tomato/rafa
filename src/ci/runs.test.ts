import type { FakeRun } from './runs-fake.js';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { describe, expect, it } from 'bun:test';

import { createFakeOrigin, createFakeRunsGh, originHeadsOf, RECORDED_NO_JOB_VIEW, RECORDED_STRETCH_111, RECORDED_STRETCH_120 } from './runs-fake.js';
import {
  HEAD_RUN_LIMIT,
  headRunsArgs,
  originHeadArgs,
  readHeadRuns,
  readNewestRun,
  readOriginHead,
  readRunStart,
  RUN_LIST_FIELDS,
  RUN_VIEW_FIELDS,
  runListArgs,
  runStartArgs,
} from './runs.js';

const SHA_RED = 'b1748d99413b773649728a00fab7dcdbee52c0b5';
const SHA_GREEN = '18b373104cf0c4c430c1b8c6d5fa1aec4676318a';

/**
 * `gh run list --repo open-tomato/rafa --branch stretch/4 --workflow verify
 * --limit 1 --json databaseId,workflowName,status,conclusion,headSha`, as
 * `gh` 2.102.0 wrote it on 2026-10-07.
 */
const RECORDED_COMPLETED = `[{"conclusion":"failure","databaseId":37565187144,"headSha":"${SHA_RED}","status":"completed","workflowName":"verify"}]\n`;

/** A running run on `cli/cli`, the same day: an empty conclusion. */
const RECORDED_RUNNING = '[{"conclusion":"","databaseId":37584752754,"headSha":"17142e08db2e300b37e6da1ddcfb651eb6d9c587","status":"in_progress","workflowName":"Dependabot PR Triage (skills-driven)"}]\n';

const SHA_BEHIND = '7ade9b90745ab5674709720215c94587fd0a98fb';
const SHA_AHEAD = 'fb9abe9cf62d3f39356ed4b29bee25bbdd3724b4';
const SHA_NO_RUN = '0123456789abcdef0123456789abcdef01234567';

/**
 * `gh run list --repo open-tomato/rafa --branch stretch/5 --commit
 * 7ade9b90745ab5674709720215c94587fd0a98fb --limit 1 --json
 * databaseId,workflowName,status,conclusion,headSha`, as `gh` 2.102.0
 * wrote it on 2026-10-12, while the branch's newest run was of
 * `fb9abe9c`.
 */
const RECORDED_BY_COMMIT = `[{"conclusion":"success","databaseId":38253956537,"headSha":"${SHA_BEHIND}","status":"completed","workflowName":"verify"}]\n`;

/** The same command with `--commit fb9abe9c...`, `--workflow verify` and no `--limit`: two runs of one commit. */
const RECORDED_TWO_OF_A_COMMIT = `[{"conclusion":"success","databaseId":38269528759,"headSha":"${SHA_AHEAD}","status":"completed","workflowName":"verify"},{"conclusion":"success","databaseId":38267238905,"headSha":"${SHA_AHEAD}","status":"completed","workflowName":"verify"}]\n`;

/** A runner answering `result` to anything, recording what it was handed. */
function answering(result: GhResult): { gh: GhRunner; calls: (readonly string[])[] } {
  const calls: (readonly string[])[] = [];
  return {
    calls,
    gh: (args) => {
      calls.push(args);
      return Promise.resolve(result);
    },
  };
}

function ok(stdout: string): GhResult {
  return { ok: true, stdout, stderr: '' };
}

function run(overrides: Partial<FakeRun>): FakeRun {
  return {
    databaseId: 1,
    workflowName: 'verify',
    headBranch: 'stretch/4',
    headSha: SHA_GREEN,
    status: 'completed',
    conclusion: 'success',
    createdAt: '2026-10-06T15:58:34Z',
    ...overrides,
  };
}

describe('runListArgs', () => {
  it('reads one run of a branch, with the fields the reader takes', () => {
    expect(runListArgs({ branch: 'stretch/4' })).toEqual([
      'run', 'list', '--branch', 'stretch/4', '--limit', '1', '--json', 'databaseId,workflowName,status,conclusion,headSha',
    ]);
  });

  it('names the workflow when one is given', () => {
    expect(runListArgs({ branch: 'main', workflow: 'verify' })).toEqual([
      'run', 'list', '--branch', 'main', '--workflow', 'verify', '--limit', '1', '--json', RUN_LIST_FIELDS.join(','),
    ]);
  });

  it.each([
    [{ branch: '' }, 'branch ""'],
    [{ branch: '  ' }, 'branch "  "'],
    [{ branch: 'main', workflow: '' }, 'workflow ""'],
  ])('refuses an empty value: %p', (query, named) => {
    expect(() => runListArgs(query)).toThrow(`ci runs: refused a ${named}, expected a non-empty string`);
  });

  it('names the commit after the branch, keeping --limit 1', () => {
    expect(runListArgs({ branch: 'stretch/5', commit: SHA_BEHIND })).toEqual([
      'run', 'list', '--branch', 'stretch/5', '--commit', SHA_BEHIND, '--limit', '1', '--json', RUN_LIST_FIELDS.join(','),
    ]);
  });

  it('keeps the workflow after the commit when both are named', () => {
    expect(runListArgs({ branch: 'stretch/5', commit: SHA_BEHIND, workflow: 'verify' })).toEqual([
      'run', 'list', '--branch', 'stretch/5', '--commit', SHA_BEHIND, '--workflow', 'verify', '--limit', '1', '--json', RUN_LIST_FIELDS.join(','),
    ]);
  });

  it('builds for a query with no commit what it built before the commit was added', () => {
    expect(runListArgs({ branch: 'stretch/5' }).includes('--commit')).toBe(false);
    expect(runListArgs({ branch: 'stretch/5', workflow: 'verify' }).includes('--commit')).toBe(false);
  });

  it.each([
    ['an empty value', ''],
    ['an abbreviated sha', '7ade9b9'],
    ['39 characters', SHA_BEHIND.slice(1)],
    ['41 characters', `${SHA_BEHIND}0`],
    ['40 characters that are not hex', 'g'.repeat(40)],
    ['the sha in upper case', SHA_BEHIND.toUpperCase()],
    ['a sha with a space after it', `${SHA_BEHIND} `],
    ['a placeholder', '<merge-commit>'],
  ])('refuses a commit that is not a 40-character sha: %s', (_name, commit) => {
    expect(() => runListArgs({ branch: 'stretch/5', commit })).toThrow(
      `ci runs: refused a commit ${JSON.stringify(commit)}, expected a 40-character sha`,
    );
  });

  it('refuses the branch before the commit, and takes the same query once the commit is whole (the control)', () => {
    expect(() => runListArgs({ branch: '', commit: '7ade9b9' })).toThrow('ci runs: refused a branch ""');
    expect(() => runListArgs({ branch: 'stretch/5', commit: SHA_BEHIND })).not.toThrow();
  });
});

describe('readNewestRun over recorded output', () => {
  it('reads a finished run: id, workflow, state, conclusion and commit', async () => {
    const { gh, calls } = answering(ok(RECORDED_COMPLETED));
    expect(await readNewestRun(gh, { branch: 'stretch/4', workflow: 'verify' })).toEqual({
      id: 37565187144,
      workflow: 'verify',
      state: 'completed',
      conclusion: 'failure',
      commit: SHA_RED,
    });
    expect(calls).toEqual([runListArgs({ branch: 'stretch/4', workflow: 'verify' })]);
  });

  it('reads a running run\'s empty conclusion as null', async () => {
    const { gh } = answering(ok(RECORDED_RUNNING));
    expect(await readNewestRun(gh, { branch: 'trunk' })).toMatchObject({ state: 'in_progress', conclusion: null });
  });

  it('answers null for a branch with no run', async () => {
    const { gh } = answering(ok('[]\n'));
    expect(await readNewestRun(gh, { branch: 'no-such-branch' })).toBeNull();
  });

  it('throws on a failed command, naming it and quoting what gh wrote', async () => {
    const { gh } = answering({ ok: false, stdout: '', stderr: 'could not find any workflows named nope\n' });
    await expect(readNewestRun(gh, { branch: 'main', workflow: 'nope' })).rejects.toThrow(
      'ci runs: gh run list --branch main --workflow nope --limit 1 --json databaseId,workflowName,status,conclusion,headSha failed: could not find any workflows named nope',
    );
  });

  it('throws on a failure that wrote nothing', async () => {
    const { gh } = answering({ ok: false, stdout: '', stderr: '' });
    await expect(readNewestRun(gh, { branch: 'main' })).rejects.toThrow('it exited non-zero and wrote nothing');
  });
});

describe('readNewestRun refuses what is not a run list', () => {
  const ROW = { conclusion: 'success', databaseId: 7, headSha: SHA_GREEN, status: 'completed', workflowName: 'verify' };

  it.each([
    ['not JSON', 'nope', 'wrote output that is not JSON'],
    ['a mapping', '{}', 'answered a mapping, expected a list'],
    ['a scalar row', '[3]', 'answered a row 3, expected an object'],
    ['a missing id', JSON.stringify([{ ...ROW, databaseId: undefined }]), 'databaseId undefined, expected a positive integer'],
    ['a string id', JSON.stringify([{ ...ROW, databaseId: '7' }]), 'databaseId "7", expected a positive integer'],
    ['an unknown status', JSON.stringify([{ ...ROW, status: 'done' }]), 'status "done", expected one of: queued, in_progress, completed'],
    ['a null conclusion', JSON.stringify([{ ...ROW, conclusion: null }]), 'conclusion null, expected a string'],
    ['a missing workflow', JSON.stringify([{ ...ROW, workflowName: undefined }]), 'workflowName undefined, expected a string'],
    ['a short sha', JSON.stringify([{ ...ROW, headSha: 'b1748d9' }]), 'headSha "b1748d9", expected a 40-character sha'],
  ])('%s', async (_name, stdout, message) => {
    const { gh } = answering(ok(stdout));
    await expect(readNewestRun(gh, { branch: 'main' })).rejects.toThrow(message);
  });

  it('reads the same row once it is well formed (the control for the refusals)', async () => {
    const { gh } = answering(ok(JSON.stringify([ROW])));
    expect(await readNewestRun(gh, { branch: 'main' })).toEqual({
      id: 7, workflow: 'verify', state: 'completed', conclusion: 'success', commit: SHA_GREEN,
    });
  });
});

describe('readNewestRun through the recorded fake', () => {
  const RUNS: readonly FakeRun[] = [
    run({ databaseId: 37475959369, createdAt: '2026-10-06T14:04:45Z' }),
    run({ databaseId: 37565187144, headSha: SHA_RED, conclusion: 'failure', createdAt: '2026-10-07T03:06:22Z' }),
    run({ databaseId: 37491979473, createdAt: '2026-10-06T15:58:34Z' }),
    run({ databaseId: 900, workflowName: 'lint', createdAt: '2026-10-07T05:00:00Z', status: 'queued', conclusion: '' }),
    run({ databaseId: 901, headBranch: 'main', createdAt: '2026-10-07T09:00:00Z' }),
  ];

  it('answers the bytes gh wrote for the same run', async () => {
    const fake = createFakeRunsGh(RUNS);
    const result = await fake.gh(runListArgs({ branch: 'stretch/4', workflow: 'verify' }));
    expect(result).toEqual(ok(RECORDED_COMPLETED));
  });

  it('returns the newest run of the named workflow on the branch', async () => {
    const fake = createFakeRunsGh(RUNS);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/4', workflow: 'verify' })).toMatchObject({
      id: 37565187144,
      conclusion: 'failure',
      commit: SHA_RED,
    });
  });

  it('returns the newest run of any workflow when none is named', async () => {
    const fake = createFakeRunsGh(RUNS);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/4' })).toEqual({
      id: 900, workflow: 'lint', state: 'queued', conclusion: null, commit: SHA_GREEN,
    });
  });

  it('answers null for a branch with no run, of a workflow with none there', async () => {
    const fake = createFakeRunsGh(RUNS, ['deploy']);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/9' })).toBeNull();
    expect(await readNewestRun(fake.gh, { branch: 'stretch/4', workflow: 'deploy' })).toBeNull();
  });

  it('throws on a workflow the repository does not have', async () => {
    const fake = createFakeRunsGh(RUNS);
    await expect(readNewestRun(fake.gh, { branch: 'stretch/4', workflow: 'nope' })).rejects.toThrow(
      'could not find any workflows named nope',
    );
  });

  it('records the one command it was sent', async () => {
    const fake = createFakeRunsGh(RUNS);
    await readNewestRun(fake.gh, { branch: 'main' });
    expect(fake.calls()).toEqual([runListArgs({ branch: 'main' })]);
  });
});

describe('readNewestRun by commit, where a newer run on the branch is listed first', () => {
  /** `stretch/5` of `open-tomato/rafa` as the recording read it: two runs of `fb9abe9c` above one of `7ade9b90`. */
  const RUNS: readonly FakeRun[] = [
    run({ databaseId: 38253956537, headBranch: 'stretch/5', headSha: SHA_BEHIND, createdAt: '2026-10-12T13:11:28Z' }),
    run({ databaseId: 38253997303, headBranch: 'stretch/101', headSha: SHA_BEHIND, createdAt: '2026-10-12T13:11:50Z' }),
    run({ databaseId: 38267238905, headBranch: 'stretch/5', headSha: SHA_AHEAD, createdAt: '2026-10-12T15:01:56Z' }),
    run({ databaseId: 38269528759, headBranch: 'stretch/5', headSha: SHA_AHEAD, createdAt: '2026-10-12T15:20:36Z' }),
    run({ databaseId: 902, workflowName: 'lint', headBranch: 'stretch/5', headSha: SHA_BEHIND, createdAt: '2026-10-12T13:30:00Z', conclusion: 'failure' }),
  ];

  it('reads the named commit\'s run of a workflow, not the branch\'s newest', async () => {
    const fake = createFakeRunsGh(RUNS);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/5', commit: SHA_BEHIND, workflow: 'verify' })).toEqual({
      id: 38253956537, workflow: 'verify', state: 'completed', conclusion: 'success', commit: SHA_BEHIND,
    });
    expect(fake.calls()).toEqual([[
      'run', 'list', '--branch', 'stretch/5', '--commit', SHA_BEHIND, '--workflow', 'verify', '--limit', '1', '--json', RUN_LIST_FIELDS.join(','),
    ]]);
  });

  it('reads the branch\'s newest run, of the other commit, for the same query with no commit (the control)', async () => {
    const fake = createFakeRunsGh(RUNS);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/5', workflow: 'verify' })).toMatchObject({
      id: 38269528759,
      commit: SHA_AHEAD,
    });
  });

  it('reads the newest run of the commit, of any workflow, when none is named', async () => {
    const fake = createFakeRunsGh(RUNS);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/5', commit: SHA_BEHIND })).toMatchObject({
      id: 902,
      workflow: 'lint',
      conclusion: 'failure',
      commit: SHA_BEHIND,
    });
    expect(await readNewestRun(fake.gh, { branch: 'stretch/5', commit: SHA_AHEAD })).toMatchObject({ id: 38269528759 });
  });

  it('answers null for a commit with no run on the branch, although the branch has runs', async () => {
    const fake = createFakeRunsGh(RUNS);
    expect(await readNewestRun(fake.gh, { branch: 'stretch/5', commit: SHA_NO_RUN })).toBeNull();
    expect(await readNewestRun(fake.gh, { branch: 'stretch/4', commit: SHA_BEHIND })).toBeNull();
  });

  it('reads the bytes gh wrote for the command it sends', async () => {
    const { gh, calls } = answering(ok(RECORDED_BY_COMMIT));
    expect(await readNewestRun(gh, { branch: 'stretch/5', commit: SHA_BEHIND })).toMatchObject({ id: 38253956537, commit: SHA_BEHIND });
    expect(calls).toEqual([runListArgs({ branch: 'stretch/5', commit: SHA_BEHIND })]);
  });

  it('sends nothing for a commit that is not a 40-character sha', async () => {
    const fake = createFakeRunsGh(RUNS);
    await expect(readNewestRun(fake.gh, { branch: 'stretch/5', commit: '7ade9b9' })).rejects.toThrow(
      'ci runs: refused a commit "7ade9b9", expected a 40-character sha',
    );
    expect(fake.calls()).toEqual([]);
  });
});

describe('the fake filters by --commit as gh was recorded', () => {
  const FIELDS = RUN_LIST_FIELDS.join(',');
  /** The runs of `open-tomato/rafa` the recording read, on 2026-10-12. */
  const RUNS: readonly FakeRun[] = [
    run({ databaseId: 38253956537, headBranch: 'stretch/5', headSha: SHA_BEHIND, createdAt: '2026-10-12T13:11:28Z' }),
    run({ databaseId: 38253997303, headBranch: 'stretch/101', headSha: SHA_BEHIND, createdAt: '2026-10-12T13:11:50Z' }),
    run({ databaseId: 38267238905, headBranch: 'stretch/5', headSha: SHA_AHEAD, createdAt: '2026-10-12T15:01:56Z' }),
    run({ databaseId: 38269528759, headBranch: 'stretch/5', headSha: SHA_AHEAD, createdAt: '2026-10-12T15:20:36Z' }),
  ];

  function list(...flags: string[]): Promise<GhResult> {
    return createFakeRunsGh(RUNS).gh(['run', 'list', ...flags, '--json', FIELDS]);
  }

  it.each([
    ['beside its branch', ['--branch', 'stretch/5', '--commit', SHA_NO_RUN, '--limit', '1']],
    ['beside its branch and a workflow', ['--branch', 'stretch/5', '--commit', SHA_NO_RUN, '--workflow', 'verify', '--limit', '1']],
    ['alone', ['--commit', SHA_NO_RUN]],
  ])('answers [] and exit 0 for a commit with no run, %s', async (_name, flags) => {
    expect(await list(...flags)).toEqual(ok('[]\n'));
  });

  it('answers the run of a commit that sits behind a newer run of the same branch, in the bytes gh wrote', async () => {
    expect(await list('--branch', 'stretch/5', '--commit', SHA_BEHIND, '--limit', '1')).toEqual(ok(RECORDED_BY_COMMIT));
  });

  it('answers the newer commit\'s run to the same command with no --commit (the control for the filter)', async () => {
    const rows = JSON.parse((await list('--branch', 'stretch/5', '--limit', '1')).stdout) as unknown;
    expect(rows).toEqual([expect.objectContaining({ databaseId: 38269528759, headSha: SHA_AHEAD })]);
  });

  it('answers every run of the commit on the branch, newest first, when no --limit cuts them', async () => {
    expect(await list('--branch', 'stretch/5', '--commit', SHA_AHEAD, '--workflow', 'verify')).toEqual(ok(RECORDED_TWO_OF_A_COMMIT));
    expect(await list('--branch', 'stretch/5', '--commit', SHA_BEHIND)).toEqual(ok(RECORDED_BY_COMMIT));
  });

  it('keeps --branch as a filter beside --commit: another branch\'s run of the commit is left out', async () => {
    expect(await list('--branch', 'stretch/4', '--commit', SHA_BEHIND)).toEqual(ok('[]\n'));
    const rows = JSON.parse((await list('--commit', SHA_BEHIND)).stdout) as unknown;
    expect(rows).toEqual([
      expect.objectContaining({ databaseId: 38253997303 }),
      expect.objectContaining({ databaseId: 38253956537 }),
    ]);
  });

  it.each([
    ['an abbreviated sha', '7ade9b9', '[]\n'],
    ['a value that is no sha', 'nothex', '[]\n'],
    ['the full sha in upper case', SHA_BEHIND.toUpperCase(), RECORDED_BY_COMMIT],
  ])('answers %s as gh did', async (_name, commit, stdout) => {
    expect(await list('--branch', 'stretch/5', '--commit', commit, '--limit', '1')).toEqual(ok(stdout));
  });

  it('still fails on a workflow the repository does not have, as gh did beside --commit', async () => {
    const result = await list('--branch', 'stretch/5', '--commit', SHA_BEHIND, '--workflow', 'nope', '--limit', '1');
    expect(result).toEqual({ ok: false, stdout: '', stderr: 'could not find any workflows named nope\n' });
  });
});

describe('the fake is strict', () => {
  const fake = createFakeRunsGh([run({})]);

  it.each([
    [['run', 'view', '1'], 'fake gh: command not modelled: run view 1'],
    [['run', 'list', '--status', 'completed', '--json', 'status'], 'fake gh: flag not modelled: --status'],
    [['run', 'list', '--branch'], 'fake gh: flag --branch has no value'],
    [['run', 'list', '--json', 'status', '--commit'], 'fake gh: flag --commit has no value'],
    [['run', 'list', '--commit', '', '--json', 'status'], 'fake gh: --commit "" is empty, which gh reads as no filter'],
    [['run', 'list', '--json', 'status', '--json', 'status'], 'fake gh: flag --json given twice'],
    [['run', 'list', '--branch', 'main'], 'fake gh: run list is modelled with --json only'],
    [['run', 'list', '--limit', '0', '--json', 'status'], 'fake gh: --limit 0 is not a positive integer'],
    [['run', 'list', '--json', 'bogus'], 'Unknown JSON field: "bogus"'],
  ])('refuses %p', async (args, message) => {
    const result = await fake.gh(args);
    expect(result.ok).toBe(false);
    expect(result.stderr).toStartWith(message);
  });

  it('answers a modelled command (the control for the refusals)', async () => {
    expect((await fake.gh(['run', 'list', '--json', 'status'])).stdout).toBe('[{"status":"completed"}]\n');
  });
});

const SHA_PLANTED = '90471b00a1d620a6e81f23c2dd625b3c36ae1511';
const SHA_HEAD_111 = 'af33ef179a697221713e0612b3095e88cb1e1089';

/**
 * `gh run list --repo open-tomato/rafa --branch stretch/111 --commit
 * 90471b00a1d620a6e81f23c2dd625b3c36ae1511 --limit 100 --json
 * databaseId,workflowName,status,conclusion,headSha`, as `gh` 2.103.3
 * wrote it on 2026-11-04: a skipped run newer than two failed ones.
 */
const RECORDED_PLANTED_PAIR = `[{"conclusion":"skipped","databaseId":41456634201,"headSha":"${SHA_PLANTED}","status":"completed","workflowName":"Release bot fragment"},{"conclusion":"failure","databaseId":41456633215,"headSha":"${SHA_PLANTED}","status":"completed","workflowName":"verify"},{"conclusion":"failure","databaseId":41456159309,"headSha":"${SHA_PLANTED}","status":"completed","workflowName":"verify"}]\n`;

/** `gh run list --repo open-tomato/rafa --branch stretch/111 --limit 1 --json ...`, the same day. */
const RECORDED_NEWEST_111 = `[{"conclusion":"success","databaseId":41462572168,"headSha":"${SHA_HEAD_111}","status":"completed","workflowName":"verify"}]\n`;

/** A runner answering `results` in turn, recording what it was handed. */
function answeringInTurn(...results: GhResult[]): { gh: GhRunner; calls: (readonly string[])[] } {
  const calls: (readonly string[])[] = [];
  return {
    calls,
    gh: (args) => {
      calls.push(args);
      return Promise.resolve(results[calls.length - 1] ?? { ok: false, stdout: '', stderr: 'no answer planted\n' });
    },
  };
}

describe('headRunsArgs', () => {
  it('reads every run of the commit on the branch, up to the limit, with the fields the reader takes', () => {
    expect(headRunsArgs('stretch/111', SHA_PLANTED)).toEqual([
      'run', 'list', '--branch', 'stretch/111', '--commit', SHA_PLANTED, '--limit', '100', '--json', 'databaseId,workflowName,status,conclusion,headSha',
    ]);
  });

  it('refuses an empty branch and a commit that is not a 40-character sha, and takes the whole pair (the control)', () => {
    expect(() => headRunsArgs('', SHA_PLANTED)).toThrow('ci runs: refused a branch ""');
    expect(() => headRunsArgs('stretch/111', '90471b0')).toThrow('ci runs: refused a commit "90471b0", expected a 40-character sha');
    expect(() => headRunsArgs('stretch/111', SHA_PLANTED)).not.toThrow();
  });
});

describe('readHeadRuns over recorded output', () => {
  it('reads every run of the head commit, the failed ones below a newer skip included', async () => {
    const newest = `[{"conclusion":"skipped","databaseId":41456634201,"headSha":"${SHA_PLANTED}","status":"completed","workflowName":"Release bot fragment"}]\n`;
    const { gh, calls } = answeringInTurn(ok(newest), ok(RECORDED_PLANTED_PAIR));
    expect(await readHeadRuns(gh, 'stretch/111')).toEqual({
      commit: SHA_PLANTED,
      runs: [
        { id: 41456634201, workflow: 'Release bot fragment', state: 'completed', conclusion: 'skipped', commit: SHA_PLANTED },
        { id: 41456633215, workflow: 'verify', state: 'completed', conclusion: 'failure', commit: SHA_PLANTED },
        { id: 41456159309, workflow: 'verify', state: 'completed', conclusion: 'failure', commit: SHA_PLANTED },
      ],
    });
    expect(calls).toEqual([runListArgs({ branch: 'stretch/111' }), headRunsArgs('stretch/111', SHA_PLANTED)]);
  });

  it('answers null for a branch with no run, sending one command', async () => {
    const { gh, calls } = answeringInTurn(ok('[]\n'));
    expect(await readHeadRuns(gh, 'stretch/9')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('throws on a failed second command, naming it', async () => {
    const { gh } = answeringInTurn(ok(RECORDED_NEWEST_111), { ok: false, stdout: '', stderr: 'HTTP 502\n' });
    await expect(readHeadRuns(gh, 'stretch/111')).rejects.toThrow(
      `ci runs: gh run list --branch stretch/111 --commit ${SHA_HEAD_111} --limit 100 --json databaseId,workflowName,status,conclusion,headSha failed: HTTP 502`,
    );
  });

  it('throws on an empty list of the head commit, which cannot be every run of a commit that has one', async () => {
    const { gh } = answeringInTurn(ok(RECORDED_NEWEST_111), ok('[]\n'));
    await expect(readHeadRuns(gh, 'stretch/111')).rejects.toThrow('answered no run, although the newest run on the branch, 41462572168, is of that commit');
  });

  it('throws on a run of another commit in the list', async () => {
    const { gh } = answeringInTurn(ok(RECORDED_NEWEST_111), ok(RECORDED_PLANTED_PAIR));
    await expect(readHeadRuns(gh, 'stretch/111')).rejects.toThrow(
      `answered run 41456634201 of commit ${SHA_PLANTED}, expected only runs of ${SHA_HEAD_111}`,
    );
  });

  it('throws on a malformed row below a good one, which readNewestRun\'s single row never shows', async () => {
    const rows = JSON.stringify([JSON.parse(RECORDED_NEWEST_111)[0], { databaseId: 2 }]);
    const { gh } = answeringInTurn(ok(RECORDED_NEWEST_111), ok(rows));
    await expect(readHeadRuns(gh, 'stretch/111')).rejects.toThrow('workflowName undefined, expected a string');
  });
});

describe('readHeadRuns through the recorded fake', () => {
  it('reads the three runs of af33ef17, the head of stretch/111, and none of the older commits', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111);
    const head = await readHeadRuns(fake.gh, 'stretch/111');
    expect(head?.commit).toBe(SHA_HEAD_111);
    expect(head?.runs.map((r) => [r.id, r.workflow, r.conclusion])).toEqual([
      [41462572168, 'verify', 'success'],
      [41462566369, 'Release bot fragment', 'skipped'],
      [41462556004, 'verify', 'success'],
    ]);
    expect(fake.calls()).toEqual([runListArgs({ branch: 'stretch/111' }), headRunsArgs('stretch/111', SHA_HEAD_111)]);
  });

  it('reads the planted pair when 90471b00 is the head: both failed verify runs under the newer skip', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111.filter((r) => r.headSha !== SHA_HEAD_111));
    const head = await readHeadRuns(fake.gh, 'stretch/111');
    expect(head?.commit).toBe(SHA_PLANTED);
    expect(head?.runs.map((r) => [r.id, r.conclusion])).toEqual([
      [41456634201, 'skipped'],
      [41456633215, 'failure'],
      [41456159309, 'failure'],
    ]);
  });

  it('reads only the skip through readNewestRun on the same runs (the control: the reading readHeadRuns fixes)', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111.filter((r) => r.headSha !== SHA_HEAD_111));
    expect(await readNewestRun(fake.gh, { branch: 'stretch/111', commit: SHA_PLANTED })).toMatchObject({
      id: 41456634201,
      conclusion: 'skipped',
    });
  });

  it('answers the bytes gh wrote for the head-commit command', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111);
    expect(await fake.gh(headRunsArgs('stretch/111', SHA_PLANTED))).toEqual(ok(RECORDED_PLANTED_PAIR));
    expect(await fake.gh(runListArgs({ branch: 'stretch/111' }))).toEqual(ok(RECORDED_NEWEST_111));
  });

  it('cuts the list at --limit as gh did: two of the three', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111);
    const rows = JSON.parse((await fake.gh(['run', 'list', '--branch', 'stretch/111', '--commit', SHA_PLANTED, '--limit', '2', '--json', 'databaseId'])).stdout) as unknown;
    expect(rows).toEqual([{ databaseId: 41456634201 }, { databaseId: 41456633215 }]);
  });

  it('answers null for a branch with no run', async () => {
    expect(await readHeadRuns(createFakeRunsGh(RECORDED_STRETCH_111).gh, 'stretch/4')).toBeNull();
  });

  it('throws on a head commit with as many runs as the limit, and reads one run fewer (the control)', async () => {
    const many = (count: number): FakeRun[] => Array.from({ length: count }, (_, index) => run({
      databaseId: index + 1,
      headBranch: 'stretch/7',
      createdAt: `2026-11-02T10:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}Z`,
    }));
    await expect(readHeadRuns(createFakeRunsGh(many(HEAD_RUN_LIMIT)).gh, 'stretch/7')).rejects.toThrow(
      'answered 100 runs, as many as the limit, so the list may be cut',
    );
    expect((await readHeadRuns(createFakeRunsGh(many(HEAD_RUN_LIMIT - 1)).gh, 'stretch/7'))?.runs).toHaveLength(99);
  });
});

/** `git ls-remote origin refs/heads/stretch/121` as git 2.53.0 wrote it on 2026-12-24. */
const SHA_STRETCH_121 = 'ceb40fc6819018cbec9fa76f3850bad53882671c';
const RECORDED_LS_REMOTE_121 = `${SHA_STRETCH_121}\trefs/heads/stretch/121\n`;

/** A git runner answering `result` to anything, recording what it was handed. */
function gitAnswering(result: GitResult): { git: GitRunner; calls: (readonly string[])[] } {
  const calls: (readonly string[])[] = [];
  return {
    calls,
    git: (args) => {
      calls.push([...args]);
      return result;
    },
  };
}

describe('originHeadArgs', () => {
  it('asks origin for the one branch ref, and refuses an empty branch', () => {
    expect(originHeadArgs('stretch/121')).toEqual(['ls-remote', 'origin', 'refs/heads/stretch/121']);
    expect(() => originHeadArgs(' ')).toThrow('ci runs: refused a branch " "');
  });
});

describe('readOriginHead', () => {
  it('reads the sha of the recorded line, in one git call', () => {
    const { git, calls } = gitAnswering({ ok: true, stdout: RECORDED_LS_REMOTE_121, stderr: '' });
    expect(readOriginHead(git, 'stretch/121')).toBe(SHA_STRETCH_121);
    expect(calls).toEqual([originHeadArgs('stretch/121')]);
  });

  it('answers null for a branch origin does not hold, which git answers with nothing and exit 0', () => {
    expect(readOriginHead(gitAnswering({ ok: true, stdout: '', stderr: '' }).git, 'stretch/120')).toBeNull();
  });

  it('keeps only the line naming the ref whole, not one whose tail matches it', () => {
    const tail = `${SHA_GREEN}\trefs/remotes/fork/refs/heads/stretch/121\n`;
    expect(readOriginHead(gitAnswering({ ok: true, stdout: tail, stderr: '' }).git, 'stretch/121')).toBeNull();
    expect(readOriginHead(gitAnswering({ ok: true, stdout: `${tail}${RECORDED_LS_REMOTE_121}`, stderr: '' }).git, 'stretch/121'))
      .toBe(SHA_STRETCH_121);
  });

  it('throws on a failed git, naming the command and quoting what it wrote, rather than reading a gone branch', () => {
    const failed = gitAnswering({ ok: false, stdout: '', stderr: 'fatal: \'origin\' does not appear to be a git repository\n' });
    expect(() => readOriginHead(failed.git, 'stretch/121')).toThrow(
      'ci runs: git ls-remote origin refs/heads/stretch/121 failed: fatal: \'origin\' does not appear to be a git repository',
    );
  });

  it('throws on the branch\'s line holding no 40-character sha', () => {
    const short = gitAnswering({ ok: true, stdout: 'ceb40fc\trefs/heads/stretch/121\n', stderr: '' });
    expect(() => readOriginHead(short.git, 'stretch/121')).toThrow(
      'ci runs: git ls-remote origin refs/heads/stretch/121 answered "ceb40fc" for refs/heads/stretch/121, expected a 40-character sha',
    );
  });
});

describe('the fake origin', () => {
  it('answers the bytes git wrote for a branch it holds, and nothing for one it does not', () => {
    const origin = createFakeOrigin({ 'stretch/121': SHA_STRETCH_121 });
    expect(origin.git(originHeadArgs('stretch/121'))).toEqual({ ok: true, stdout: RECORDED_LS_REMOTE_121, stderr: '' });
    expect(origin.git(originHeadArgs('stretch/120'))).toEqual({ ok: true, stdout: '', stderr: '' });
    expect(origin.calls()).toEqual([originHeadArgs('stretch/121'), originHeadArgs('stretch/120')]);
  });

  it('refuses any other git command', () => {
    const origin = createFakeOrigin({});
    expect(origin.git(['ls-remote', '--heads', 'origin', 'stretch/121']).stderr).toContain('fake git: command not modelled');
    expect(origin.git(['fetch', 'origin']).ok).toBe(false);
  });

  it('holds each branch at its newest planted run\'s commit', () => {
    expect(originHeadsOf(RECORDED_STRETCH_111)).toEqual({ 'stretch/111': SHA_HEAD_111 });
  });
});

describe('readHeadRuns on the head origin holds (#1759)', () => {
  it('reads the runs of origin\'s head, not the newest run\'s commit, sending no --limit 1 read', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111);
    const head = await readHeadRuns(fake.gh, 'stretch/111', SHA_PLANTED);
    expect(head?.commit).toBe(SHA_PLANTED);
    expect(head?.runs.map((r) => r.id)).toEqual([41456634201, 41456633215, 41456159309]);
    expect(fake.calls()).toEqual([headRunsArgs('stretch/111', SHA_PLANTED)]);
  });

  it('answers the head with no run while only an older commit has runs, where the newest run would read that commit', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_111);
    expect(await readHeadRuns(fake.gh, 'stretch/111', SHA_NO_RUN)).toEqual({ commit: SHA_NO_RUN, runs: [] });
    expect((await readHeadRuns(fake.gh, 'stretch/111'))?.commit).toBe(SHA_HEAD_111);
  });

  it('falls back to the newest run\'s commit for a branch gone from origin, as with no head given', async () => {
    const gone = createFakeRunsGh(RECORDED_STRETCH_111);
    const unread = createFakeRunsGh(RECORDED_STRETCH_111);
    expect(await readHeadRuns(gone.gh, 'stretch/111', null)).toEqual(await readHeadRuns(unread.gh, 'stretch/111'));
    expect(gone.calls()).toEqual([runListArgs({ branch: 'stretch/111' }), headRunsArgs('stretch/111', SHA_HEAD_111)]);
    expect(await readHeadRuns(createFakeRunsGh(RECORDED_STRETCH_111).gh, 'stretch/4', null)).toBeNull();
  });

  it('throws on a run of another commit in the head\'s list, and sends nothing for a head that is not a whole sha', async () => {
    const { gh } = answeringInTurn(ok(RECORDED_PLANTED_PAIR));
    await expect(readHeadRuns(gh, 'stretch/111', SHA_HEAD_111)).rejects.toThrow(
      `answered run 41456634201 of commit ${SHA_PLANTED}, expected only runs of ${SHA_HEAD_111}`,
    );
    const unsent = answeringInTurn(ok('[]\n'));
    await expect(readHeadRuns(unsent.gh, 'stretch/111', 'af33ef1')).rejects.toThrow('ci runs: refused a commit "af33ef1"');
    expect(unsent.calls).toEqual([]);
  });
});

/** The `startup_failure` runs of stretches 119 and 120 whose `gh run view --json event,jobs` is under `./testdata/`. */
const NO_JOB_RUNS = [49271285496, 49316074914, 49397001218, 49400912820, 49777602013] as const;

/** What `gh run view <id> --repo open-tomato/rafa --json event,jobs` wrote for run `id` on 2026-12-24. */
async function recordedView(id: number): Promise<string> {
  return Bun.file(new URL(`./testdata/${String(id)}.run-view.json`, import.meta.url)).text();
}

describe('runStartArgs', () => {
  it('views one run with the two fields the reader takes, and refuses an id that is not a positive integer', () => {
    expect(RUN_VIEW_FIELDS).toEqual(['event', 'jobs']);
    expect(runStartArgs(49777602013)).toEqual(['run', 'view', '49777602013', '--json', 'event,jobs']);
    for (const id of [0, -1, 1.5, Number.NaN]) expect(() => runStartArgs(id)).toThrow(TypeError);
  });
});

describe('readRunStart over recorded output (#1760)', () => {
  it('reads each recorded startup_failure run as a pull_request_target run that started no job', async () => {
    for (const id of NO_JOB_RUNS) {
      const stand = answering(ok(await recordedView(id)));

      expect(await readRunStart(stand.gh, id)).toEqual({ event: 'pull_request_target', jobs: 0 });
      expect(stand.calls).toEqual([runStartArgs(id)]);
    }
  });

  it('reads the controls\' jobs: verify 49777601972 on pull_request and the failed push run 49228546594, four each', async () => {
    expect(await readRunStart(answering(ok(await recordedView(49777601972))).gh, 49777601972)).toEqual({ event: 'pull_request', jobs: 4 });
    expect(await readRunStart(answering(ok(await recordedView(49228546594))).gh, 49228546594)).toEqual({ event: 'push', jobs: 4 });
  });

  it.each([
    ['not JSON', 'nope', 'wrote output that is not JSON'],
    ['a list', '[]\n', 'answered a list, expected an object'],
    ['no event', '{"jobs":[]}\n', 'answered event undefined, expected a string'],
    ['jobs that are no list', '{"event":"push","jobs":0}\n', 'answered jobs 0, expected a list'],
  ])('refuses an answer that is %s', async (_name, stdout, message) => {
    await expect(readRunStart(answering(ok(stdout)).gh, 1)).rejects.toThrow(message);
  });

  it('throws on a failed view, naming the command and quoting what gh wrote', async () => {
    const refused = answering({ ok: false, stdout: '', stderr: 'failed to get run: HTTP 404: Not Found\n' });

    await expect(readRunStart(refused.gh, 1)).rejects.toThrow('ci runs: gh run view 1 --json event,jobs failed: failed to get run: HTTP 404: Not Found');
  });
});

describe('the fake answers run view as gh was recorded (#1760)', () => {
  it('answers the planted no-job view in the bytes gh wrote for each recorded run', async () => {
    for (const id of NO_JOB_RUNS) {
      const fake = createFakeRunsGh([run({ databaseId: id, conclusion: 'startup_failure', view: RECORDED_NO_JOB_VIEW })]);

      expect((await fake.gh(runStartArgs(id))).stdout).toBe(await recordedView(id));
    }
  });

  it('answers the fields asked, sorted, and the planted view of stretch/120\'s fragment run', async () => {
    const fake = createFakeRunsGh(RECORDED_STRETCH_120);

    expect((await fake.gh(['run', 'view', '49777602013', '--json', 'jobs,event'])).stdout).toBe(await recordedView(49777602013));
    expect((await fake.gh(['run', 'view', '49777602013', '--json', 'event'])).stdout).toBe('{"event":"pull_request_target"}\n');
  });

  it.each([
    [['run', 'view', '49777602013', '--json', 'attempt'], 'fake gh: run view is modelled with --json event,jobs only, not attempt'],
    [['run', 'view', '49777601972', '--json', 'event,jobs'], 'fake gh: run 49777601972 has no planted view'],
    [['run', 'view', '1', '--json', 'event,jobs'], 'failed to get run: HTTP 404: Not Found'],
    [['run', 'view', '49777602013', '--json', 'event,jobs', '--log'], 'fake gh: command not modelled'],
  ])('refuses %p', async (args, message) => {
    const result = await createFakeRunsGh(RECORDED_STRETCH_120).gh(args);

    expect(result.ok).toBe(false);
    expect(result.stderr).toStartWith(message);
  });
});
