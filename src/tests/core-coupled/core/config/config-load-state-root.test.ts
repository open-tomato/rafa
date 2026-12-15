/**
 * Tests for the project's two config places in a linked worktree: the
 * local YAML layer read from `<stateRoot>/.rafa/config.yaml`, the module
 * layer from `root`, as `resolveScope` answers the two for a worktree
 * whose state the main checkout holds.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts` setting
 * `plan.dir`, with one worktree beside it and one under its
 * `.rafa/worktrees`, both checked out after the commit. Every git here
 * runs with its global and system config switched off and its home in
 * the temporary root, so no case reads the operator's repository or
 * config; the home `loadConfig` reads is an empty folder of its own.
 *
 * Each reading is paired with the control that shows it could have
 * failed: the main checkout's YAML key read from a worktree beside the
 * same worktree loaded without a `stateRoot`, which answers the default;
 * the branch's module file edit read in its own worktree beside the
 * other worktree and the main checkout, which still answer the
 * committed value.
 */
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { setActiveLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import { loadConfig } from '@open-tomato/rafa/core/config/config-load';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { setActiveStoreSettings } from '@open-tomato/rafa/store/settings';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { CONFIG_DEFAULTS } from '../../../../config-registry.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-config-load-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every load reads, holding no config. */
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

/** The `plan.dir` the main checkout's committed module file sets. */
const COMMITTED_PLAN_DIR = 'plans-committed';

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

/** A module file's text setting `plan.dir` to `planDir`. */
function moduleText(planDir: string): string {
  return `export default ${JSON.stringify({ plan: { dir: planDir } })};\n`;
}

let planted = 0;

/**
 * A main checkout committing a `rafa.config.ts` that sets `plan.dir`,
 * with a worktree beside it and one under its `.rafa/worktrees`.
 */
function plantRepository(): { main: string; beside: string; nested: string } {
  planted += 1;
  const base = join(tempRoot, `case-${String(planted)}`);
  const main = join(base, 'main');
  mkdirSync(main, { recursive: true });
  git(main, ['init', '-q']);
  plantFile(main, 'rafa.config.ts', moduleText(COMMITTED_PLAN_DIR));
  git(main, ['add', '.']);
  git(main, ['commit', '-q', '-m', 'init']);
  const beside = join(base, 'beside');
  const nested = join(main, '.rafa', 'worktrees', 'task');
  git(main, ['worktree', 'add', '-q', '-b', 'beside', beside]);
  git(main, ['worktree', 'add', '-q', '-b', 'nested', nested]);
  return { main, beside, nested };
}

/** The project `resolveScope` finds from `start`, failing the case when it finds none. */
function foundFrom(start: string): ProjectFound {
  const resolution = resolveScope(start, { home });
  if (!resolution.found) throw new Error(`expected a project, got the hint: ${resolution.hint}`);
  return resolution;
}

describe('loadConfig in a linked worktree, the local layer read from the state root', () => {
  it('reads a key set in the main checkout\'s .rafa/config.yaml from each worktree of it', async () => {
    const { main, beside, nested } = plantRepository();
    const localFile = plantFile(main, join('.rafa', 'config.yaml'), 'store: ndjson\n');
    const fromBeside = foundFrom(beside);

    const besideLoaded = await loadConfig(fromBeside, {}, quiet);
    const nestedLoaded = await loadConfig(foundFrom(nested), {}, quiet);
    const withoutStateRoot = await loadConfig({ root: fromBeside.root, home }, {}, quiet);

    expect(fromBeside.stateRoot).toBe(main);
    expect([besideLoaded.config.store, besideLoaded.sources.store, besideLoaded.localPath]).toEqual(['ndjson', 'local', localFile]);
    expect([nestedLoaded.config.store, nestedLoaded.sources.store, nestedLoaded.localPath]).toEqual(['ndjson', 'local', localFile]);
    expect([withoutStateRoot.config.store, withoutStateRoot.sources.store, withoutStateRoot.localPath])
      .toEqual([CONFIG_DEFAULTS.store, 'default', null]);
  });
});

describe('loadConfig in a linked worktree, the module layer read from the root', () => {
  it('reads a branch\'s rafa.config.ts edit in its own worktree, and the committed value elsewhere', async () => {
    const { main, beside, nested } = plantRepository();
    plantFile(main, join('.rafa', 'config.yaml'), 'store: ndjson\n');
    const edited = plantFile(beside, 'rafa.config.ts', moduleText('plans-branch'));
    git(beside, ['commit', '-q', '-am', 'edit the module config']);

    const besideLoaded = await loadConfig(foundFrom(beside), {}, quiet);
    const nestedLoaded = await loadConfig(foundFrom(nested), {}, quiet);
    const mainLoaded = await loadConfig(foundFrom(main), {}, quiet);

    expect([besideLoaded.config.planDir, besideLoaded.sources.planDir, besideLoaded.path]).toEqual(['plans-branch', 'file', edited]);
    expect(besideLoaded.config.store).toBe('ndjson');
    expect([nestedLoaded.config.planDir, nestedLoaded.path]).toEqual([COMMITTED_PLAN_DIR, join(nested, 'rafa.config.ts')]);
    expect([mainLoaded.config.planDir, mainLoaded.path]).toEqual([COMMITTED_PLAN_DIR, join(main, 'rafa.config.ts')]);
  });
});
