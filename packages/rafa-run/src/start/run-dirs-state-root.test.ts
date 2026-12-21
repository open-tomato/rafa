/**
 * Tests for the state sites of `packages/rafa-run` read from a linked
 * worktree: the run's directories `resolveRunDirs` answers
 * (`./checkout.ts`), the folder `worktreePathFor` adds the plan's
 * worktree at (`./worktree.ts`), the store id the claim seams read
 * (`./preflight-claim.ts`), and the continue criteria
 * `refuseUnusableCriteria` reads (`./continue-args.ts`), each from the
 * project `resolveScope` finds.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts`, with
 * one worktree beside it checked out after the commit, so the worktree
 * holds the file and no `.rafa/config.yaml` of its own. Every git that
 * plants the repository runs with its global and system config switched
 * off and its home in the temporary root; the home the project is found
 * under is an empty folder of its own.
 *
 * Each reading is paired with the control that shows it could have
 * failed: the found root handed in alone, which is what every site read
 * before this plan, answers the worktree's own empty `.rafa/`.
 */
import type { ProjectFound } from '@open-tomato/rafa/project/scope';
import type { RefreshConfig } from '@open-tomato/rafa-board/board/project/refresh';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { afterAll, describe, expect, it } from 'bun:test';

import { resolveRunDirs } from './checkout.js';
import { refuseUnusableCriteria } from './continue-args.js';
import { createStartPreflightClaim } from './preflight-claim.js';
import { worktreePathFor } from './worktree.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-run-dirs-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every project is found under, holding no config. */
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
function git(cwd: string, args: readonly string[]): void {
  const run = spawnSync('git', [...args], { cwd, encoding: 'utf8', env: gitEnv() });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
}

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

let planted = 0;

/** A main checkout committing a `rafa.config.ts`, with a worktree beside it checked out after the commit. */
function plantRepository(): { main: string; beside: string } {
  planted += 1;
  const base = join(tempRoot, `case-${String(planted)}`);
  const main = join(base, 'main');
  mkdirSync(main, { recursive: true });
  git(main, ['init', '-q']);
  plantFile(main, 'rafa.config.ts', 'export default {};\n');
  git(main, ['add', '.']);
  git(main, ['commit', '-q', '-m', 'init']);
  const beside = join(base, 'beside');
  git(main, ['worktree', 'add', '-q', '-b', 'beside', beside]);
  return { main, beside };
}

/** The project `resolveScope` finds from `start`, failing the case when it finds none. */
function foundFrom(start: string): ProjectFound {
  const resolution = resolveScope(start, { home });
  if (!resolution.found) throw new Error(`expected a project, got the hint: ${resolution.hint}`);
  return resolution;
}

/** The board keys the claim seams read, none of them naming a project. */
const NO_PROJECT: RefreshConfig = {
  boardProjectNumber: null,
  boardProjectRetries: false,
  boardProjectRetryWaitSeconds: 1,
  boardProjectWriteBatchSize: 5,
  boardProjectWritePauseMs: 0,
  boardRelationships: 'labels',
  roadmapIssue: null,
  releaseFragments: '.changes',
};

/** A claim config with no provider and a SQLite store. */
const CLAIM_CONFIG = {
  prProvider: 'none' as const,
  store: 'sqlite' as const,
  claimsStaleAfter: '36h' as const,
  namingBranch: 'feat/{stub}',
  ...NO_PROJECT,
};

/** The continue settings a `replace` run reads its criteria file under. */
const CRITERIA_CONFIG = {
  loopContinueCriteria: join('.rafa', 'continue-criteria.md'),
  loopContinueCriteriaMode: 'replace' as const,
};

describe('the run\'s directories from a linked worktree', () => {
  it('answers the main checkout as the project root and the worktree as the checkout', () => {
    const { main, beside } = plantRepository();
    const found = foundFrom(beside);

    const dirs = resolveRunDirs(found, { cwd: beside });
    const control = resolveRunDirs(found.root, { cwd: beside });

    expect([found.root, found.stateRoot]).toEqual([beside, main]);
    expect(dirs).toEqual({ projectRoot: main, checkout: beside });
    expect(control).toEqual({ projectRoot: beside, checkout: beside });
  });

  it('falls back to the found root as the checkout, never the state root, from no repository', () => {
    const { main, beside } = plantRepository();
    const outside = join(tempRoot, `outside-${String(planted)}`);
    mkdirSync(outside);

    expect(resolveRunDirs(foundFrom(beside), { cwd: outside })).toEqual({ projectRoot: main, checkout: beside });
  });

  it('adds the plan\'s worktree under the main checkout\'s .rafa/worktrees', () => {
    const { main, beside } = plantRepository();
    const found = foundFrom(beside);
    const dir = join('.rafa', 'worktrees');

    expect(worktreePathFor(found, dir, 'feature')).toBe(join(main, dir, 'feature'));
    expect(worktreePathFor(found.root, dir, 'feature')).toBe(join(beside, dir, 'feature'));
  });
});

describe('the state a run reads from a linked worktree', () => {
  it('reads this device\'s store id from the main checkout\'s effort store', () => {
    const { main, beside } = plantRepository();
    const found = foundFrom(beside);

    const read = createStartPreflightClaim(found.root, CLAIM_CONFIG, found.stateRoot).readStoreId();
    const control = createStartPreflightClaim(found.root, CLAIM_CONFIG).readStoreId();

    expect(read).toMatchObject({ ok: false, cause: 'absent' });
    expect(JSON.stringify(read)).toContain(sqliteStorePath(main));
    expect(JSON.stringify(control)).toContain(sqliteStorePath(beside));
  });

  it('reads the continue criteria the main checkout holds under .rafa/', () => {
    const { main, beside } = plantRepository();
    plantFile(main, CRITERIA_CONFIG.loopContinueCriteria, '- stop when the suite is red\n');
    const found = foundFrom(beside);

    expect(() => refuseUnusableCriteria({ on: true }, found, CRITERIA_CONFIG)).not.toThrow();
    expect(() => refuseUnusableCriteria({ on: true }, found.root, CRITERIA_CONFIG)).toThrow(CommandExit);
  });
});
