/**
 * The worktree refusal of `rafa stretch item` (#1772), read by a real git
 * over planted repositories: a bare `origin`, a main checkout whose
 * `.rafa/config.yaml` is tracked as `pr.base: integration` and edited,
 * uncommitted, to `stretch/1` beside `.rafa/stretch/1/`, as
 * `stretch start` leaves it, and a loop's linked worktree made with
 * `git worktree add`, whose tracked config still names `integration`.
 * Every process but git is a fake that records its calls, so a case reads
 * whether the line reached `gh`, a `rafa` child or a loop launch.
 */
import type { LaunchedLoop, StretchItemSeams } from './item.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { stretchFolder } from '../../stretch/folder.js';
import { dispatchInProject, expectExit, plantProjectConfig } from '../../tests/cli-capture.js';

import { createStretchItemCommand, itemLogPath } from './item.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-item-worktree-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH = 1;
const ISSUE = 1;
const PR = 901;
const TRACKED_CONFIG = 'version: 1\npr:\n  base: integration\n';
const STRETCH_CONFIG = 'version: 1\npr:\n  base: stretch/1\n';

/** The refusal stretch 119 met in a loop worktree, which the worktree refusal must come before. */
const BASE_REFUSAL = 'pr.base is "integration"';

/** Runs a fixture's git step and answers its trimmed stdout; throws when it fails. */
function step(cwd: string, ...args: readonly string[]): string {
  const env = { ...process.env, ...gitIdentityEnv(), LC_ALL: 'C' };
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Writes `text` to `path` under `root`, making its folder. */
function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, 'utf8');
}

/** One planted repository: the main checkout and the loop's linked worktree, each a project with an empty home. */
interface Planted {
  readonly main: PlantedProject;
  readonly worktree: PlantedProject;
}

/** What a plant holds beyond the shared shape. */
interface PlantOptions {
  /** Whether the main checkout holds `.rafa/stretch/1/`; true unless a case says otherwise. */
  readonly stretchFolder?: boolean;
}

/**
 * Plants the shape of the module note: `origin` bare on `integration`, the
 * main checkout's tracked config edited to `stretch/1`, and the linked
 * worktree under `.rafa/worktrees/loop` on a branch of its own.
 */
function plant(options: PlantOptions = {}): Planted {
  const caseDir = mkdtempSync(join(scope, 'case-'));
  const origin = join(caseDir, 'origin.git');
  const main = join(caseDir, 'main');
  const worktree = join(main, '.rafa', 'worktrees', 'loop');
  const home = join(caseDir, 'home');
  mkdirSync(home);
  step(caseDir, 'init', '--quiet', '--bare', '--initial-branch=integration', origin);
  step(caseDir, 'clone', '--quiet', origin, main);
  step(main, 'switch', '--quiet', '-C', 'integration');
  plantProjectConfig(main, TRACKED_CONFIG);
  put(main, '.gitignore', '.rafa/stretch/\n.rafa/worktrees/\n');
  step(main, 'add', '--all');
  step(main, 'commit', '--quiet', '-m', 'track the config');
  step(main, 'push', '--quiet', 'origin', 'integration');
  step(main, 'worktree', 'add', '--quiet', '-b', 'loop', worktree);
  plantProjectConfig(main, STRETCH_CONFIG);
  if (options.stretchFolder !== false) mkdirSync(stretchFolder(main, STRETCH), { recursive: true });
  return { main: { root: main, home }, worktree: { root: worktree, home } };
}

/** Plants a linked worktree of the bare `origin` itself, whose common dir's parent is the case folder. */
function plantBareWorktree(): PlantedProject {
  const caseDir = mkdtempSync(join(scope, 'bare-'));
  const origin = join(caseDir, 'origin.git');
  const seed = join(caseDir, 'seed');
  const worktree = join(caseDir, 'tree');
  const home = join(caseDir, 'home');
  mkdirSync(home);
  step(caseDir, 'init', '--quiet', '--bare', '--initial-branch=integration', origin);
  step(caseDir, 'clone', '--quiet', origin, seed);
  step(seed, 'switch', '--quiet', '-C', 'integration');
  plantProjectConfig(seed, STRETCH_CONFIG);
  step(seed, 'add', '--all');
  step(seed, 'commit', '--quiet', '-m', 'track the config');
  step(seed, 'push', '--quiet', 'origin', 'integration');
  step(origin, 'worktree', 'add', '--quiet', worktree, 'integration');
  return { root: worktree, home };
}

/** What a case's fakes were asked to run. */
interface Calls {
  readonly gh: string[][];
  readonly rafa: string[][];
  readonly launches: string[][];
}

/** Fakes that record every call: `gh` answers a closed pull request, `rafa` exits 0 and a launch never starts. */
function seams(calls: Calls): StretchItemSeams {
  const gh: GhRunner = (args) => {
    calls.gh.push([...args]);
    const row = { baseRefName: 'stretch/1', body: '', headRefName: 'feat/rafa-1-x', mergeCommit: null, mergeable: 'UNKNOWN', number: PR, state: 'CLOSED' };
    return Promise.resolve({ ok: true, stdout: `${JSON.stringify(row)}\n`, stderr: '' });
  };
  return {
    runRafa: async (argv) => {
      calls.rafa.push([...argv]);
      return Promise.resolve(0);
    },
    launch: (argv): LaunchedLoop | null => {
      calls.launches.push([...argv]);
      return null;
    },
    isAlive: () => false,
    gh: () => gh,
    tracker: () => {
      throw new Error('fake tracker: not modelled');
    },
    readDashboard: () => Promise.reject(new Error('fake dashboard: not modelled')),
    recheck: () => Promise.reject(new Error('fake recheck: not modelled')),
    git: () => () => ({ ok: false, stdout: '', stderr: 'fake git: not modelled' }),
    sleep: async () => Promise.resolve(),
    now: () => new Date('2026-12-24T09:00:00.000Z'),
    rafa: ['rafa'],
    runProbe: () => Promise.reject(new Error('fake probe: not modelled')),
  };
}

/** Runs `rafa stretch item 1 <flags>` in `project`, answering the run and the calls its fakes saw. */
async function item(project: PlantedProject, ...flags: readonly string[]): Promise<{ outcome: CapturedRun; calls: Calls }> {
  const calls: Calls = { gh: [], rafa: [], launches: [] };
  const command = createStretchItemCommand(seams(calls));
  const subject = { name: 'stretch', summary: 'stretches' };
  const outcome = await dispatchInProject(['stretch', 'item', String(ISSUE), ...flags], [subject], [command], project, { PATH: process.env['PATH'] ?? '' });
  return { outcome, calls };
}

/** Asserts the line reached no `gh`, no `rafa` child and no loop launch. */
function expectNothingRun(calls: Calls): void {
  expect(calls).toEqual({ gh: [], rafa: [], launches: [] });
}

describe('rafa stretch item in a loop\'s linked worktree (#1772)', () => {
  const lines: readonly (readonly string[])[] = [['--resume'], ['--wait'], ['--dry-run'], []];
  for (const flags of lines) {
    const typed = ['rafa stretch item 1', ...flags].join(' ');
    it(`refuses ${typed} with exit code 1, naming the main checkout and the line to run there`, async () => {
      const planted = plant();

      const { outcome, calls } = await item(planted.worktree, ...flags);

      expectExit(outcome, 1);
      expect(outcome.stderr).toContain(`${planted.worktree.root} is a linked worktree`);
      expect(outcome.stderr).toContain(`run it from the main checkout: cd ${planted.main.root} && ${typed}\n`);
      expect(outcome.stderr).not.toContain(BASE_REFUSAL);
      expect(outcome.stdout).toBe('');
      expectNothingRun(calls);
    });
  }

  it('repeats the caller\'s own flags, a value among them, in the line to run', async () => {
    const planted = plant();

    const { outcome, calls } = await item(planted.worktree, '--dry-run', '--checks-wait=40m', '--wait');

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(`cd ${planted.main.root} && rafa stretch item 1 --wait --checks-wait=40m --dry-run\n`);
    expectNothingRun(calls);
  });

  it('says the main checkout could not be found when the common dir\'s parent holds no .rafa/stretch/', async () => {
    const planted = plant({ stretchFolder: false });

    const { outcome, calls } = await item(planted.worktree, '--resume');

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(`${planted.worktree.root} is a linked worktree`);
    expect(outcome.stderr).toContain(`The main checkout could not be found: ${planted.main.root}, the parent of git's common dir`
      + ` ${join(planted.main.root, '.git')}, holds no .rafa/stretch/ folder.`);
    expect(outcome.stderr).not.toContain(' && rafa stretch item');
    expect(outcome.stderr).not.toContain(BASE_REFUSAL);
    expectNothingRun(calls);
  });

  it('says the main checkout could not be found for a linked worktree of a bare repository', async () => {
    const tree = plantBareWorktree();
    const origin = join(dirname(tree.root), 'origin.git');

    const { outcome, calls } = await item(tree, '--resume');

    expectExit(outcome, 1);
    expect(outcome.stderr).toContain(`The main checkout could not be found: ${dirname(origin)}, the parent of git's common dir ${origin}`);
    expectNothingRun(calls);
  });
});

describe('rafa stretch item in the main checkout, beside a linked worktree (#1772)', () => {
  it('runs --resume as before: reads pr.base, reads the log and asks gh for the pull request', async () => {
    const planted = plant();
    const main = planted.main.root;
    put(main, '.rafa/plans/PLAN-rafa-1-x.md', '# Plan\n\n- [ ] a task\n');
    put(main, relative(main, itemLogPath(main, STRETCH, ISSUE)), `rafa· pr #${String(PR)} opened\n`);

    const { outcome, calls } = await item(planted.main, '--resume');

    expectExit(outcome, 1);
    expect(outcome.stdout).toContain('stretch item #1: stretch 1 (pr.base stretch/1), resumed');
    expect(outcome.stdout).toContain(`read #${String(PR)} from ${itemLogPath(main, STRETCH, ISSUE)}`);
    expect(outcome.stderr).toContain(`#${String(PR)} is CLOSED, neither open nor merged. Nothing was run.`);
    expect(outcome.stderr).not.toContain('linked worktree');
    expect(calls.gh.map((args) => args.slice(0, 3))).toEqual([['pr', 'view', String(PR)]]);
  });

  it('prints the resume steps under --resume --dry-run and runs none', async () => {
    const planted = plant();

    const { outcome, calls } = await item(planted.main, '--resume', '--dry-run');

    expectExit(outcome, 0);
    expect(outcome.stdout).toContain(`read the pull request from ${itemLogPath(planted.main.root, STRETCH, ISSUE)}`);
    expectNothingRun(calls);
  });
});
