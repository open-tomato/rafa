/**
 * Tests for the state sites of `packages/rafa` read from a linked
 * worktree: the plans `resolvePlansDir` lists, the directory
 * `worktreeDirAt` adds the loop's worktrees under, the project's
 * instinct scope beside its skill tier (`schema/tiers.ts`), and the run
 * records, hop record, position file and effort store each helper finds
 * under the state root `resolveScope` answers.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts`, with
 * one worktree beside it checked out after the commit, so the worktree
 * holds the file and no `.rafa/config.yaml` of its own. Every git here
 * runs with its global and system config switched off and its home in
 * the temporary root, so no case reads the operator's repository or
 * config; the home the project is found under is an empty folder of its
 * own. One case's module file sets `plan.dir` to `docs/plans` on purpose,
 * the exemption `default-plan-dirs.sweep.test.ts` carves out for a test:
 * it is the relative value outside `.rafa/` that stays on the checkout.
 *
 * Each reading is paired with the control that shows it could have
 * failed: the same project handed in with its state root set back to
 * its root, which is what every site read before this plan, answers the
 * worktree's own empty `.rafa/`; and a value outside `.rafa/` (the
 * project's skills, a `plan.dir` or `loop.worktreeDir` that names
 * another folder) still answers the worktree.
 */
import type { ProjectFound } from '../../project/scope.js';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';

import { setActiveLoggerSettings } from '../../adapters/logger/settings.js';
import { CORE_SECTION } from '../../core/config/core-section.js';
import {
  EMPTY_CONFIG_REGISTRY,
  registerConfigSections,
  restoreConfigSections,
  setConfigLoadHook,
} from '../../core/config/section.js';
import { readSessions } from '../../core/loop/index.js';
import { effortStoreDir } from '../../effort/store/location.js';
import { setActiveStoreSettings } from '../../effort/store/settings.js';
import { readHopRecord } from '../../next/hop-record.js';
import { readPositionFile } from '../../project/position.js';
import { resolveScope } from '../../project/scope.js';
import { instinctScopeDirectory, skillTierDirectory } from '../../schema/tiers.js';
import { worktreeDirAt } from '../../start/worktree-dir.js';
import { gitIdentityEnv } from '../../tests/git-identity.js';

import { resolvePlansDir } from './plan-files.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-plan-files-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every project is found under, holding no config. */
const home = join(tempRoot, 'home');
mkdirSync(home);

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

// `loadConfig` hands the effort store and the logger the settings it
// resolved, which a later file would otherwise open with.
afterEach(() => {
  setActiveStoreSettings(null);
  setActiveLoggerSettings(null);
});

/** A warning sink that keeps nothing. */
function quiet(): void {}

/** The environment every git here runs with; see the module note. */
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

/** Writes `text` at `name` under `dir`, creating its folder, and answers its path. */
function plantFile(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

let planted = 0;

/**
 * A main checkout committing a `rafa.config.ts` whose text is `module`,
 * with a worktree beside it checked out after the commit.
 */
function plantRepository(module = 'export default {};\n'): { main: string; beside: string } {
  planted += 1;
  const base = join(tempRoot, `case-${String(planted)}`);
  const main = join(base, 'main');
  mkdirSync(main, { recursive: true });
  git(main, ['init', '-q']);
  plantFile(main, 'rafa.config.ts', module);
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

/** `found` as every site read it before this plan: its state root set back to its root. */
function asIsland(found: ProjectFound): ProjectFound {
  return { ...found, stateRoot: found.root };
}

/** A plan file's text with one open task. */
const PLAN_TEXT = '# Plan: feature\n\n- [ ] Do the thing\n';

/** A run record a `loop start` in the main checkout would have written. */
const RECORD = {
  sessionId: '11111111-2222-4333-8444-555555555555',
  planStub: 'feature',
  plan: '.rafa/plans/PLAN-feature.md',
  branch: 'main',
  pid: 1,
  startedAt: '2026-12-14T10:00:00.000Z',
  state: 'stopped',
  task: null,
};

describe('the plans a linked worktree lists, read from the state root', () => {
  // resolvePlansDir loads the config, which needs core's section registered. Run with the whole
  // suite an earlier file registers it; run per package, as CI does, nothing has (#1129).
  let previousSections: ReturnType<typeof registerConfigSections>;
  let previousHook: ReturnType<typeof setConfigLoadHook>;

  beforeAll(() => {
    previousSections = registerConfigSections([]);
    restoreConfigSections(EMPTY_CONFIG_REGISTRY);
    registerConfigSections([CORE_SECTION]);
    // The load hook hands the logger this config's `logger` keys, which core's section lacks: off here.
    previousHook = setConfigLoadHook(null);
  });

  afterAll(() => {
    setConfigLoadHook(previousHook);
    restoreConfigSections(previousSections);
  });

  it('lists the main checkout\'s .rafa/plans from the worktree, and the worktree\'s own once its state root is its root', async () => {
    const { main, beside } = plantRepository();
    plantFile(main, join('.rafa', 'plans', 'PLAN-feature.md'), PLAN_TEXT);
    const found = foundFrom(beside);

    const plans = await resolvePlansDir(found, 'plan list', quiet);
    const island = await resolvePlansDir(asIsland(found), 'plan list', quiet);

    expect([found.root, found.stateRoot]).toEqual([beside, main]);
    expect(plans).toEqual({ label: join('.rafa', 'plans'), path: join(main, '.rafa', 'plans') });
    expect(readdirSync(plans.path)).toEqual(['PLAN-feature.md']);
    expect(island).toEqual({ label: join('.rafa', 'plans'), path: join(beside, '.rafa', 'plans') });
  });

  it('reads a plan.dir outside .rafa/ from the worktree\'s own checkout', async () => {
    const { beside } = plantRepository(`export default ${JSON.stringify({ plan: { dir: 'docs/plans' } })};\n`);

    const plans = await resolvePlansDir(foundFrom(beside), 'plan list', quiet);

    expect(plans).toEqual({ label: 'docs/plans', path: join(beside, 'docs', 'plans') });
  });
});

describe('the other state sites of packages/rafa, read from a linked worktree', () => {
  it('adds the loop\'s worktrees under the main checkout\'s .rafa/, and a value outside it beside the checkout', () => {
    const { main, beside } = plantRepository();
    const found = foundFrom(beside);

    expect(worktreeDirAt(found, join('.rafa', 'worktrees'))).toBe(join(main, '.rafa', 'worktrees'));
    expect(worktreeDirAt(asIsland(found), join('.rafa', 'worktrees'))).toBe(join(beside, '.rafa', 'worktrees'));
    expect(worktreeDirAt(found, join('..', 'trees'))).toBe(join(dirname(beside), 'trees'));
  });

  it('reads the project\'s instincts under the main checkout and its skills under the worktree', () => {
    const { main, beside } = plantRepository();
    const found = foundFrom(beside);
    const seams = { home, projectRoot: found.root, stateRoot: found.stateRoot };

    expect(instinctScopeDirectory('project', seams)).toBe(join(main, '.rafa', 'instincts'));
    expect(instinctScopeDirectory('project', { home, projectRoot: found.root })).toBe(join(beside, '.rafa', 'instincts'));
    expect(skillTierDirectory('project', seams)).toBe(join(beside, '.claude', 'skills'));
  });

  it('finds the run records, hop record, position file and effort store the main checkout holds', () => {
    const { main, beside } = plantRepository();
    plantFile(main, join('.rafa', 'runs', `${RECORD.sessionId}.json`), `${JSON.stringify(RECORD, null, 2)}\n`);
    plantFile(main, join('.rafa', 'hop.json'), '{}\n');
    plantFile(main, join('.rafa', 'position.json'), `${JSON.stringify({
      current: { board: 1, epic: 2 },
      previous: null,
      home: { board: 1, epic: 2 },
    })}\n`);
    const found = foundFrom(beside);

    expect(readSessions(found.stateRoot).map((record) => record.sessionId)).toEqual([RECORD.sessionId]);
    expect(readSessions(found.root)).toEqual([]);
    expect(readHopRecord(found.stateRoot)).toMatchObject({ set: false, reason: 'wrong-shape' });
    expect(readHopRecord(found.root)).toMatchObject({ set: false, reason: 'absent' });
    expect(readPositionFile(found.stateRoot)).toMatchObject({ set: true });
    expect(readPositionFile(found.root)).toMatchObject({ set: false, reason: 'absent' });
    expect(effortStoreDir(found.stateRoot, {})).toBe(join(main, '.rafa', 'effort'));
    expect(found.project.dir).toBe(join(main, '.rafa'));
  });
});
