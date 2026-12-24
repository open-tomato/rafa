/**
 * `rafa pr triage --resolve --dry-run` over a `ci-test` red, dispatched
 * through the registered command over the recorded `gh` fake: the
 * route's reading of each failing case and what the dry run prints for
 * it, with the plan the first attempt would run when every case reads
 * `reached`.
 *
 * The failing log is `testdata/ci-test-1755.log`, #1755's red: three
 * cases of `src/tests/project-skills-check.test.ts`. Git is a stub that
 * answers the merge base and the file list, and the test runner is the
 * command's `runCase` seam, a double answering each case at a commit;
 * neither bun nor git runs over a real pull request, and the loop seam
 * is a stand-in that fails the case if it is ever called.
 *
 * Each ending has its control in the cases beside it, over the same log
 * and seams with only the runner's answers changed: every case red at
 * the head alone prints the plan, one green at the head reads `flaky`,
 * one red at the base too reads `inherited`, and a mix names only the
 * cases outside the reach. A reading that took the route for any red
 * would print the plan in all four.
 */
import type { PlantedProject } from '../../../cli-capture.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { TriageSeams } from '@open-tomato/rafa-pr/commands/pr/triage';
import type { FakePrGh } from '@open-tomato/rafa-pr/pr/gh-fake';
import type { GitResult, GitRunner } from '@open-tomato/rafa-pr/pr/index';

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGhPermissions } from '@open-tomato/rafa-board/board/trust';
import { createPrTriageCommand } from '@open-tomato/rafa-pr/commands/pr/triage';
import { createFakePrGh } from '@open-tomato/rafa-pr/pr/gh-fake';
import { createGhPullRequests } from '@open-tomato/rafa-pr/pr/index';

import { dispatchInProject, plantProject } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-resolve-ci-test-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the command routes under. */
const SUBJECTS = [{ name: 'pr', summary: 'pull requests' }];

/** A config naming the GitHub CLI. */
const GH_CONFIG = 'pr:\n  provider: gh\n';

/** The branch the seams answer. */
const BRANCH = 'feat/pr-1755';

/** The pull request number, which is #1755's. */
const NUMBER = 1755;

/** The instant every assessment is stamped with. */
const NOW = '2026-12-14T21:00:00Z';

/** The Actions run the failing check points at. */
const RUN_ID = '9055';

/** The login of the planted author, and the account the fake comments as. */
const AUTHOR = 'octo';
const FAKE_COMMENT_AUTHOR = 'rafa-fake';

/** The merge base the git stub answers. */
const MERGE_BASE = 'b'.repeat(40);

/** The file all three cases are in. */
const CASE_FILE = 'src/tests/project-skills-check.test.ts';

/** The three cases of #1755's red, in the log's order. */
const CASES = [
  'this repository skills tier, checked with the PATH a CI runner provides > exits 0 with no --fix',
  'a planted failing copy of the same tier > reddens once a required field is stripped from one copied file',
  'a planted body naming a tool no PATH directory holds > reddens with a missing-tool failure once one copied file names it',
] as const;

/** Typed by every case so no ending hint spawns `git` or `gh` in the scratch project. */
const NO_HINT = '--no-hint';

/** The `gates`-style failing check, named as the log's job. */
const FAILING_CHECK = {
  name: 'verify',
  state: 'FAILURE',
  link: `https://github.com/open-tomato/rafa/actions/runs/${RUN_ID}/job/1`,
};

/** #1755's `--log-failed` capture. */
const LOG_1755 = readFileSync(new URL('./testdata/ci-test-1755.log', import.meta.url), 'utf8');

/** What a case varies: which cases are red at the head and which at the base. */
interface RedCases {
  /** Case names red at the head; the others read green there. */
  readonly head: readonly string[];
  /** Case names red at the base too. */
  readonly base: readonly string[];
}

/** What one dispatched run left behind. */
interface Ran {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly fake: FakePrGh;
  readonly loops: number;
  readonly worktreeCalls: readonly string[];
  readonly project: PlantedProject;
}

/** A git stub: the merge base, a base holding the file, and every argv recorded. */
function stubGit(sent: string[]): GitRunner {
  return (args): GitResult => {
    sent.push(args.join(' '));
    if (args[0] === 'merge-base') return { ok: true, stdout: `${MERGE_BASE}\n`, stderr: '' };
    if (args[0] === 'ls-tree') return { ok: true, stdout: `${args.at(-1) ?? ''}\n`, stderr: '' };
    return { ok: true, stdout: '', stderr: '' };
  };
}

/** Dispatches `rafa pr triage 1755 --resolve --dry-run` with the cases red as `red` says. */
async function dryRun(red: RedCases): Promise<Ran> {
  const fake = createFakePrGh({ now: () => NOW });
  fake.plant({ number: NUMBER, title: 'rafa-1755: a red test', headRefName: BRANCH, checks: [FAILING_CHECK], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' });
  fake.plantRun(RUN_ID, LOG_1755);
  for (const login of [AUTHOR, FAKE_COMMENT_AUTHOR]) fake.plantPermission(login, 'admin');
  const sent: string[] = [];
  let loops = 0;
  const project = plantProject(mkdtempSync(join(tempBase, 'case-')), GH_CONFIG);
  const seams: TriageSeams = {
    pullRequests: () => createGhPullRequests({ gh: fake.run }),
    readBranch: () => BRANCH,
    readRemote: () => 'git@github.com:open-tomato/rafa.git',
    git: () => stubGit(sent),
    now: () => NOW,
    permissions: () => createGhPermissions({ gh: fake.run }),
    clock: () => Date.parse(NOW),
    sleep: async () => {},
    runCase: (commit, test) => {
      const redAt = commit === MERGE_BASE
        ? red.base
        : red.head;
      return Promise.resolve(redAt.includes(test.name)
        ? { answer: 'red' }
        : { answer: 'green' });
    },
    runLoop: async () => {
      loops += 1;
      return { ok: true, exitCode: 0, argv: ['loop', 'start'], problem: null };
    },
  };
  const command: RafaCommand = createPrTriageCommand(seams);
  const run = await dispatchInProject(
    ['pr', 'triage', String(NUMBER), '--resolve', '--dry-run', NO_HINT],
    SUBJECTS,
    [command],
    project,
  );
  return {
    ...run,
    fake,
    loops,
    worktreeCalls: sent.filter((line) => line.startsWith('worktree')),
    project,
  };
}

/** The quoted line a plan or a stop names a case by. */
function caseLine(name: string): string {
  return `\`${CASE_FILE}\` > ${name}`;
}

/** What a dry run must not have done, whatever it printed. */
function expectNothingDone(ran: Ran): void {
  expect(ran.loops).toBe(0);
  expect(ran.worktreeCalls).toEqual([]);
  expect(ran.fake.pull(NUMBER)?.comments ?? []).toHaveLength(0);
  expect(existsSync(join(ran.project.home, '.rafa', 'resolve'))).toBe(false);
}

describe('rafa pr triage --resolve --dry-run over a ci-test red', () => {
  it('names an inherited case and plans nothing', async () => {
    const ran = await dryRun({ head: [...CASES], base: [CASES[1]] });

    expect(ran.exitCode).toBe(0);
    expect(ran.stdout).toContain('is `ci-test` and 1 of its 3 failing cases is outside the change\'s reach');
    expect(ran.stdout).toContain(`${caseLine(CASES[1])}: inherited, red at the base too`);
    expect(ran.stdout).not.toContain('# Plan:');
    expectNothingDone(ran);
  });

  it('names a flaky case as flaky and plans nothing', async () => {
    const ran = await dryRun({ head: [CASES[0], CASES[2]], base: [] });

    expect(ran.exitCode).toBe(0);
    expect(ran.stdout).toContain('1 of its 3 failing cases is outside the change\'s reach');
    expect(ran.stdout).toContain(caseLine(CASES[1]));
    expect(ran.stdout).toContain('flaky');
    expect(ran.stdout).not.toContain('# Plan:');
    expectNothingDone(ran);
  });

  it('names only the cases outside the reach for a mixed red', async () => {
    const ran = await dryRun({ head: [CASES[0], CASES[1]], base: [CASES[0]] });

    expect(ran.exitCode).toBe(0);
    expect(ran.stdout).toContain('2 of its 3 failing cases are outside the change\'s reach');
    expect(ran.stdout).toContain(`${caseLine(CASES[0])}: inherited`);
    expect(ran.stdout).toContain(`${caseLine(CASES[2])}: flaky`);
    expect(ran.stdout).not.toContain(caseLine(CASES[1]));
    expect(ran.stdout).not.toContain('# Plan:');
    expectNothingDone(ran);
  });

  it('prints the one-task plan naming all three cases when each is red at the head alone', async () => {
    const ran = await dryRun({ head: [...CASES], base: [] });
    const plan = ran.stdout;

    expect(ran.exitCode).toBe(0);
    expect(plan).toContain(`🔍 --dry-run: #${String(NUMBER)} is \`ci-test\`, and resolve attempt 1 of 2 would run`);
    expect(plan).toContain('# Plan: Resolve CI test failure');
    for (const name of CASES) expect(plan).toContain(`> ${caseLine(name)}`);
    expect(plan.split('\n').filter((line) => line.startsWith('- ['))).toHaveLength(1);
    expect(plan).not.toContain('{FAILING_CASES}');
    expectNothingDone(ran);
  });
});
