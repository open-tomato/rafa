/**
 * The base reading (#1770) of `rafa stretch item 812 --resume`, read by a
 * real git over a planted repository: a bare `origin`, a main checkout on
 * `stretch/4` that is also the project, and an `integration` that moved
 * after the stretch started with a change that conflicts with it. The
 * pull request reads merged already, so no `pr merge` line runs; `gh`, the
 * tracker, the effort dashboard and `rafa effort collect` are fakes, as in
 * `./item-resume.test.ts`.
 *
 * The checkout has fetched the moved branch before the run, so every ref,
 * the `origin/` ones included, must read the same afterwards; that the
 * reading fetches a move itself is `src/stretch/pit-base.test.ts`'s case.
 * The checkout is dirty, and the one file the run may add is the item
 * ledger.
 */
import type { StretchItemSeams } from './item.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { Dashboard } from '@open-tomato/rafa-effort';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { createFakeRunsGh } from '../../ci/runs-fake.js';
import { stretchFolder } from '../../stretch/folder.js';
import { itemsPath } from '../../stretch/items.js';
import { dispatchInProject, expectEvent, expectExit, plantProjectConfig } from '../../tests/cli-capture.js';

import { STRETCH_ITEM_CLOSED_EVENT } from './item-merge.js';
import { createStretchItemCommand, itemLogPath } from './item.js';
import { stretchRecordPath } from './start.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-item-resume-base-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH = 4;
const BRANCH = 'stretch/4';
const PR = 901;
const MERGE_SHA = 'c4da2c4c63b2e9d585d3a76ffbda1c49e3ce60d1';
const BEFORE_START = '2026-10-01T08:00:00Z';
const STARTED_AT = '2026-10-01T09:00:00.000Z';
const AFTER_START = '2026-10-01T10:00:00Z';
const NOW = new Date('2026-10-07T09:00:00.000Z');

/** Runs a fixture's git step, committing at `date`, and answers its trimmed stdout; throws when it fails. */
function step(cwd: string, date: string, ...args: readonly string[]): string {
  const env = { ...process.env, ...gitIdentityEnv(), LC_ALL: 'C', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Writes `text` to `path` under `root`, making its folder. */
function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, 'utf8');
}

/** Commits `text` as `path` on the branch checked out in `cwd`, at `date`, and answers its sha. */
function commitFile(cwd: string, date: string, path: string, text: string): string {
  put(cwd, path, text);
  step(cwd, date, 'add', '--all');
  step(cwd, date, 'commit', '--quiet', '-m', `write ${path}`);
  return step(cwd, date, 'rev-parse', 'HEAD');
}

/** One planted stretch whose checkout is the project. */
interface Planted {
  readonly project: PlantedProject;
  /** The commit `stretch/4` started at. */
  readonly start: string;
  /** The commit `integration` moved to. */
  readonly moved: string;
}

/**
 * Plants the stretch: `stretch/4` pushed one commit past `integration`,
 * then `integration` moved by a commit changing the same line, the item's
 * plan and log, `stretch.json`, and an uncommitted edit.
 */
function plant(): Planted {
  const caseDir = mkdtempSync(join(scope, 'case-'));
  const origin = join(caseDir, 'origin.git');
  const teammate = join(caseDir, 'teammate');
  const root = join(caseDir, 'checkout');
  const home = join(caseDir, 'home');
  mkdirSync(home);
  step(caseDir, BEFORE_START, 'init', '--quiet', '--bare', '--initial-branch=integration', origin);
  step(caseDir, BEFORE_START, 'clone', '--quiet', origin, teammate);
  step(teammate, BEFORE_START, 'switch', '--quiet', '-C', 'integration');
  put(teammate, '.gitignore', '.rafa/\n');
  const start = commitFile(teammate, BEFORE_START, 'shared.txt', 'one\ntwo\nthree\n');
  step(teammate, BEFORE_START, 'push', '--quiet', 'origin', 'integration');

  step(caseDir, BEFORE_START, 'clone', '--quiet', origin, root);
  step(root, AFTER_START, 'switch', '--quiet', '-c', BRANCH);
  commitFile(root, AFTER_START, 'shared.txt', 'one\nSTRETCH\nthree\n');
  step(root, AFTER_START, 'push', '--quiet', 'origin', BRANCH);
  const moved = commitFile(teammate, AFTER_START, 'shared.txt', 'one\nTEAMMATE\nthree\n');
  step(teammate, AFTER_START, 'push', '--quiet', 'origin', 'integration');
  step(root, AFTER_START, 'fetch', '--quiet', 'origin');

  plantProjectConfig(root, `version: 1\npr:\n  base: ${BRANCH}\n`);
  put(root, '.rafa/plans/PLAN-rafa-812-pit-readings.md', '# Plan\n\n- [ ] a task\n');
  put(root, relative(root, itemLogPath(root, STRETCH, 812)), `rafa· pr #${String(PR)} opened\n`);
  mkdirSync(stretchFolder(root, STRETCH), { recursive: true });
  writeFileSync(stretchRecordPath(root, STRETCH), JSON.stringify({
    stretch: STRETCH, branch: BRANCH, defaultBranch: 'integration', prBase: 'integration', startedAt: STARTED_AT,
  }), 'utf8');
  put(root, 'shared.txt', 'uncommitted\n');
  return { project: { root, home }, start, moved };
}

/** Every process but git is a fake: a merged pull request, one passed run on its merge commit and no bug. */
function seams(): StretchItemSeams {
  const gh: GhRunner = (args) => {
    if (args[0] === 'run' && args[1] === 'list') {
      return createFakeRunsGh([{
        databaseId: 37190089292,
        workflowName: 'verify',
        headBranch: BRANCH,
        headSha: MERGE_SHA,
        status: 'completed',
        conclusion: 'success',
        createdAt: '2026-10-07T09:30:00Z',
      }]).gh(args);
    }
    const isView = args[0] === 'pr' && args[1] === 'view';
    if (!isView) return Promise.resolve({ ok: false, stdout: '', stderr: `fake gh: not modelled: ${args.join(' ')}` });
    const row = args.at(-1) === 'files'
      ? { files: [] }
      : {
        baseRefName: BRANCH,
        body: 'Closes #812\n',
        headRefName: 'feat/rafa-812-pit-readings',
        mergeCommit: { oid: MERGE_SHA },
        mergeable: 'UNKNOWN',
        number: PR,
        state: 'MERGED',
      };
    return Promise.resolve({ ok: true, stdout: `${JSON.stringify(row)}\n`, stderr: '' });
  };
  return {
    runRafa: async () => Promise.resolve(0),
    launch: () => null,
    isAlive: () => false,
    gh: () => gh,
    tracker: () => ({
      kind: 'github',
      get: () => Promise.reject(new Error('fake tracker: get is not modelled')),
      editable: () => Promise.reject(new Error('fake tracker: editable is not modelled')),
      openIssues: async () => Promise.resolve([]),
      filedIssues: async () => Promise.resolve([]),
    }),
    readDashboard: () => Promise.resolve({ trend: { metrics: [] }, loops: { rows: [] } } as unknown as Dashboard),
    recheck: () => Promise.reject(new Error('fake recheck: no bug is planted')),
    git: createGitRunner,
    sleep: async () => Promise.resolve(),
    now: () => NOW,
    rafa: ['rafa'],
    runProbe: () => Promise.reject(new Error('fake probe: not modelled')),
  };
}

async function resume(planted: Planted, ...flags: readonly string[]): Promise<CapturedRun> {
  return resumeIn(planted.project, ...flags);
}

/** Runs `rafa stretch item 812 --resume` with `flags` in `project`, whose cwd is the checkout or a worktree of it. */
async function resumeIn(project: PlantedProject, ...flags: readonly string[]): Promise<CapturedRun> {
  const command = createStretchItemCommand(seams());
  const subject = { name: 'stretch', summary: 'stretches' };
  return dispatchInProject(['stretch', 'item', '812', '--resume', ...flags], [subject], [command], project, { PATH: '/fake/bin' });
}

/** Adds the loop's linked worktree under the checkout, whose tracked config names `integration` as `pr.base`. */
function plantLinkedWorktree(planted: Planted): PlantedProject {
  const worktree = join(planted.project.root, '.rafa', 'worktrees', 'loop');
  step(planted.project.root, AFTER_START, 'worktree', 'add', '--quiet', '-b', 'loop', worktree);
  plantProjectConfig(worktree, 'version: 1\npr:\n  base: integration\n');
  return { root: worktree, home: planted.project.home };
}

/** Every file of `root` outside `.git`, by its path from `root`, with its text. */
function filesOf(root: string): Record<string, string> {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return Object.fromEntries(entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('.git/'))
    .map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

/** The checkout's every ref, its `HEAD`, its index's bytes and its files. */
function stateOf(root: string): { refs: string; head: string; index: string; files: Record<string, string> } {
  return {
    refs: step(root, AFTER_START, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)'),
    head: readFileSync(join(root, '.git', 'HEAD'), 'utf8'),
    index: readFileSync(join(root, '.git', 'index')).toString('base64'),
    files: filesOf(root),
  };
}

/** Asserts the run left every ref, `HEAD`, the index and every file as `before` read them, the new item ledger aside. */
function expectCheckoutUnchanged(root: string, before: ReturnType<typeof stateOf>): void {
  const ledger = relative(root, itemsPath(root, STRETCH));
  const after = stateOf(root);
  const { [ledger]: written, ...files } = after.files;
  expect(before.files[ledger]).toBeUndefined();
  expect(written).toContain(`"pullRequest":${String(PR)}`);
  expect({ ...after, files }).toEqual(before);
}

describe('rafa stretch item --resume, a default branch moved with a conflict (#1770)', () => {
  it('names the conflicted file on the closing Base: line, changing no ref or file of the checkout', async () => {
    const planted = plant();
    const before = stateOf(planted.project.root);

    const outcome = await resume(planted);

    expectExit(outcome, 0);
    expect(outcome.stdout.trimEnd().split('\n')
      .at(-1)).toBe(`Base: integration at ${planted.moved.slice(0, 7)}, 1 commit since the stretch started; conflicts in shared.txt.`);
    expectCheckoutUnchanged(planted.project.root, before);
  });

  it('carries the conflicted file in the event\'s baseReading in json mode, changing no ref or file of the checkout', async () => {
    const planted = plant();
    const before = stateOf(planted.project.root);

    const outcome = await resume(planted, '--output=json');

    expectExit(outcome, 0);
    const event = expectEvent(outcome, STRETCH_ITEM_CLOSED_EVENT);
    expect(event.data).toMatchObject({ base: BRANCH });
    expect((event.data as Record<string, unknown>)['baseReading']).toEqual({
      ok: true,
      value: {
        defaultBranch: 'integration',
        sha: planted.moved,
        startSha: planted.start,
        commits: 1,
        clean: false,
        conflicts: ['shared.txt'],
      },
    });
    expectCheckoutUnchanged(planted.project.root, before);
  });
});

describe('rafa stretch item --resume beside the loop\'s linked worktree (#1772)', () => {
  it('refuses from the worktree with the main-checkout refusal, never the pr.base one', async () => {
    const planted = plant();
    const worktree = plantLinkedWorktree(planted);

    const outcome = await resumeIn(worktree);

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(`${worktree.root} is a linked worktree`);
    expect(outcome.stderr).toContain(`cd ${planted.project.root} && rafa stretch item 812 --resume`);
    expect(outcome.stderr).not.toContain('pr.base is "integration"');
    expect(outcome.stdout).toBe('');
  });

  it('reaches the resume steps unchanged from the main checkout', async () => {
    const planted = plant();
    plantLinkedWorktree(planted);

    const outcome = await resume(planted);

    expectExit(outcome, 0);
    expect(outcome.stdout.trimEnd().split('\n')
      .at(-1)).toBe(`Base: integration at ${planted.moved.slice(0, 7)}, 1 commit since the stretch started; conflicts in shared.txt.`);
  });
});
