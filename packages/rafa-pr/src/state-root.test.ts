/**
 * Tests for the state sites of `packages/rafa-pr` read from a linked
 * worktree: the loop worktrees and live loop records `rafa cleanup`
 * weighs (`./cleanup/worktrees.ts`), the loop worktree `rafa pr merge`
 * frees with the plan files it copies out
 * (`./commands/pr/merge-loop-worktree.ts`), and the live loops its
 * self-update follow-up waits on (`./commands/pr/merge-cleanup.ts`),
 * each from the project `resolveScope` finds.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts`, a
 * `package.json` naming rafa's own package and a `.gitignore` keeping
 * `.rafa/` out, with two worktrees checked out after the commit. One,
 * beside the main checkout, is where the command runs: it holds the
 * module config file and no `.rafa/config.yaml` of its own, so its state
 * is the main checkout's. The other is a loop worktree under the main
 * checkout's `.rafa/worktrees/`. Every git that plants the repository
 * runs with its global and system config switched off and its home in
 * the temporary root; the home the project is found under is an empty
 * folder of its own.
 *
 * Each reading is paired with the control that shows it could have
 * failed: the found root handed in alone, which is what every site read
 * before this plan, answers the worktree's own empty `.rafa/`.
 */
import type { ProjectFound } from '@open-tomato/rafa/project/scope';
import type { MergeGuardSettings } from '@open-tomato/rafa-release/release/guard-merge';

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { beginSession } from '@open-tomato/rafa/core/loop';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { afterAll, describe, expect, it } from 'bun:test';

import { defaultWorktreeSeams, readWorktrees } from './cleanup/worktrees.js';
import { followUpsFor } from './commands/pr/merge-cleanup.js';
import { defaultLoopWorktreeSeams, freeLoopHolderBeforeMerge } from './commands/pr/merge-loop-worktree.js';
import { createGitRunner, parseWorktrees } from './pr/index.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every project is found under, holding no config and no runtime. */
const home = join(tempRoot, 'home');
mkdirSync(home);

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/** The environment the scratch repositories are made under; see the module note. */
function gitEnv(): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
  return {
    ...Object.fromEntries(inherited),
    HOME: gitHome,
    XDG_CONFIG_HOME: gitHome,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    ...gitIdentityEnv(),
    LC_ALL: 'C',
  };
}

/** Runs git in `cwd`, throwing with what it said when it fails. */
function git(cwd: string, args: readonly string[]): string {
  const run = spawnSync('git', [...args], { cwd, encoding: 'utf8', env: gitEnv() });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout;
}

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** `loop.worktreeDir` as the default spells it. */
const WORKTREE_DIR = join('.rafa', 'worktrees');

/** `plan.dir` as the default spells it. */
const PLAN_DIR = join('.rafa', 'plans');

/** The loop worktree's stub, and the branch it holds. */
const STUB = 'loop-1';
const LOOP_BRANCH = `feat/${STUB}`;

/** The tracker the loop worktree keeps in its own `.rafa/plans/`. */
const TRACKER = `PLAN_TRACKER-${STUB}.md`;

/** The release off, so the follow-ups read no git for the settle dry run. */
const RELEASE_OFF: MergeGuardSettings = {
  releaseEnabled: false,
  releaseVersionFile: 'package.json',
  releaseChangelog: 'CHANGELOG.md',
  releaseFragments: '.changes',
  releaseStrategy: 'semver-by-level',
  releaseHeading: '## {version} — {date}, {title}',
  prVersionCollision: 'report',
  dangerousAcceptVersionCollision: false,
  releasePackageFragments: 'allow',
  releaseMoveLock: false,
};

let planted = 0;

/** The three checkouts of one scratch repository; see the module note. */
interface Planted {
  readonly main: string;
  readonly beside: string;
  readonly loop: string;
}

/** A main checkout committing a `rafa.config.ts`, with the worktree beside it and the loop worktree under it. */
function plantRepository(): Planted {
  planted += 1;
  const base = join(tempRoot, `case-${String(planted)}`);
  const main = join(base, 'main');
  mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main']);
  plantFile(main, 'rafa.config.ts', 'export default {};\n');
  plantFile(main, 'package.json', '{ "name": "@open-tomato/rafa", "version": "9.9.9" }\n');
  plantFile(main, '.gitignore', '.rafa/\n');
  git(main, ['add', '.']);
  git(main, ['commit', '-q', '-m', 'init']);
  const beside = join(base, 'beside');
  git(main, ['worktree', 'add', '-q', '-b', 'beside', beside]);
  const loop = join(main, WORKTREE_DIR, STUB);
  git(main, ['worktree', 'add', '-q', '-b', LOOP_BRANCH, loop]);
  return { main, beside, loop };
}

/** The project `resolveScope` finds from `start`, failing the case when it finds none. */
function foundFrom(start: string): ProjectFound {
  const resolution = resolveScope(start, { home });
  if (!resolution.found) throw new Error(`expected a project, got the hint: ${resolution.hint}`);
  return resolution;
}

/** Records a running loop on the loop branch under `stateRoot`'s `.rafa/runs/`, its pid this process's. */
function recordLiveLoop(stateRoot: string): void {
  beginSession(stateRoot, {
    sessionId: randomUUID(),
    planStub: STUB,
    plan: `PLAN-${STUB}.md`,
    branch: LOOP_BRANCH,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  });
}

describe('the worktrees rafa cleanup reads from a linked worktree', () => {
  it('lists the main checkout\'s loop worktree, held by the live loop recorded there, where the control lists none', () => {
    const { main, beside, loop } = plantRepository();
    recordLiveLoop(main);
    const found = foundFrom(beside);
    const read = {
      home,
      cwd: beside,
      projectRoot: found.root,
      worktreeDir: WORKTREE_DIR,
      idleDays: 0,
      now: new Date(),
      mergedBranches: [],
    };

    const reading = readWorktrees(defaultWorktreeSeams(beside), { ...read, stateRoot: found.stateRoot });
    const control = readWorktrees(defaultWorktreeSeams(beside), read);

    expect([found.root, found.stateRoot]).toEqual([beside, main]);
    const row = reading.ok
      ? reading.worktrees.find((worktree) => worktree.path === loop)
      : undefined;
    expect(row?.blockers.map((blocker) => blocker.kind)).toContain('session');
    expect(control.ok && control.worktrees).toEqual([]);
  });
});

describe('the loop worktree rafa pr merge frees from a linked worktree', () => {
  it('frees the main checkout\'s loop worktree and copies its tracker into the main checkout\'s plan.dir', () => {
    const { main, beside, loop } = plantRepository();
    plantFile(loop, join(PLAN_DIR, TRACKER), '- [x] a task\n');
    const found = foundFrom(beside);
    const listed = parseWorktrees(git(beside, ['worktree', 'list', '--porcelain']));
    const place = { worktrees: listed, branch: LOOP_BRANCH, mainCheckout: found.root, worktreeDir: WORKTREE_DIR, planDir: PLAN_DIR };
    const seams = defaultLoopWorktreeSeams(beside);

    const control = freeLoopHolderBeforeMerge(seams, place, { root: found.root });
    const freed = freeLoopHolderBeforeMerge(seams, { ...place, stateRoot: found.stateRoot }, { root: found.stateRoot });

    expect(control.kind).toBe('none');
    expect(freed.kind).toBe('freed');
    expect(existsSync(join(main, PLAN_DIR, TRACKER))).toBe(true);
    expect(existsSync(join(beside, PLAN_DIR, TRACKER))).toBe(false);
    expect(existsSync(loop)).toBe(false);
  });
});

describe('the follow-ups rafa pr merge reads from a linked worktree', () => {
  it('waits the self-update on the live loop recorded in the main checkout, where the control names none', () => {
    const { main, beside } = plantRepository();
    recordLiveLoop(main);
    const found = foundFrom(beside);
    const place = { root: found.root, home, base: 'main', release: RELEASE_OFF };
    const gitAt = createGitRunner(beside);

    const [followUp] = followUpsFor({ ...place, stateRoot: found.stateRoot }, gitAt);
    const [control] = followUpsFor(place, gitAt);

    expect(followUp?.why).toContain(`after the loop on ${LOOP_BRANCH} finishes`);
    expect(control?.id).toBe('self-update');
    expect(control?.why).not.toContain('after the loop');
  });
});
