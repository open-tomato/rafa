/**
 * Tests for the state sites of `packages/rafa-board` read from a linked
 * worktree: the config `issueSubjectConfig` reads (`./issue/issue-tracker.ts`),
 * the `local` tracker's issues the chain lands on, the saved copy
 * `findSavedCopy` finds (`./issue/check.ts`), the saved copies an edit
 * weighs (`../board/issue-edit-state.ts`), the copies the refs column
 * counts (`./doctor-refs.ts`) and the outlines it keeps
 * (`../refs/outline-cache.ts`), each from the project `resolveScope`
 * finds.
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
import type { DescribeDocument } from '@open-tomato/rafa/cli/describe';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { DESCRIBE_BINARY, DESCRIBE_SCHEMA_VERSION } from '@open-tomato/rafa/cli/describe';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { resolveTracker } from '../adapters/tracker/resolve.js';
import { findSavedCopies } from '../board/issue-edit-state.js';
import { OUTLINE_CACHE_DIR, withOutlineCache } from '../refs/outline-cache.js';

import { readDoctorRefs } from './doctor-refs.js';
import { findSavedCopy } from './issue/check.js';
import { issueSubjectConfig } from './issue/issue-tracker.js';
import { registerUpstreamTestAdapters } from './issue/upstream-test-adapters.js';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-board-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** The home every project is found under, holding no config. */
const home = join(tempRoot, 'home');
mkdirSync(home);

/** The trackers the chain resolves, registered when the package's own preload ran (#1586). */
let restoreAdapters: () => void = () => undefined;
beforeAll(() => {
  restoreAdapters = registerUpstreamTestAdapters();
});
afterAll(() => {
  restoreAdapters();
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

/** `specs.dir` as the default spells it. */
const SPECS = join('.rafa', 'specs');

/** The saved copy every case plants, of issue 7. */
const COPY = 'rafa-7-a-spec.md';

/** A roster naming no command; unread, since every case hands its own verifier. */
const ROSTER: DescribeDocument = {
  schemaVersion: DESCRIBE_SCHEMA_VERSION,
  binary: DESCRIBE_BINARY,
  version: '0.0.0-test',
  subjects: [],
  commands: [],
};

describe('the config and the tracker an issue action reads from a linked worktree', () => {
  it('reads the main checkout\'s local layer, where the control reads the worktree\'s empty one', async () => {
    const { main, beside } = plantRepository();
    plantFile(main, join('.rafa', 'config.yaml'), 'tracker:\n  default: local\n  fallback: []\n');
    const found = foundFrom(beside);

    const config = await issueSubjectConfig(found, () => undefined);
    const control = await loadConfig({ root: found.root, home: found.home }, {}, () => undefined);

    expect([found.root, found.stateRoot]).toEqual([beside, main]);
    expect(config.trackerDefault).toBe('local');
    expect(control.config.trackerDefault).not.toBe('local');
  });

  it('files a local issue under the main checkout\'s .rafa/issues', async () => {
    const { main, beside } = plantRepository();
    const found = foundFrom(beside);
    const config = { trackerDefault: 'local' as const, trackerFallback: [] };
    const draft = {
      opt: 0, title: 'A gap', body: 'Seen.\n', type: 'bug' as const, module: 'cli', priority: null, project: null, blockedBy: [],
    };

    const landed = await resolveTracker({ config, context: { repoRoot: found.root, stateRoot: found.stateRoot }, log: () => undefined });
    await landed.tracker.create(draft);
    const control = await resolveTracker({ config, context: { repoRoot: found.root }, log: () => undefined });
    await control.tracker.create(draft);

    expect(readdirSync(join(main, '.rafa', 'issues'))).toHaveLength(1);
    expect(readdirSync(join(beside, '.rafa', 'issues'))).toHaveLength(1);
  });
});

describe('the saved copies read from a linked worktree', () => {
  it('finds the main checkout\'s copy for rafa issue check', () => {
    const { main, beside } = plantRepository();
    plantFile(main, join(SPECS, COPY), '# A spec\n');
    const found = foundFrom(beside);

    expect(findSavedCopy(found, SPECS, 7)).toEqual({ path: join(SPECS, COPY), absolute: join(main, SPECS, COPY) });
    expect(() => findSavedCopy(found.root, SPECS, 7)).toThrow(CommandExit);
  });

  it('weighs the main checkout\'s copies for rafa issue edit, a specs.dir outside .rafa read in the worktree', () => {
    const { main, beside } = plantRepository();
    plantFile(main, join(SPECS, COPY), '# A spec\n');
    plantFile(beside, join('specs', COPY), '# A tracked spec\n');
    const found = foundFrom(beside);

    expect(findSavedCopies(found, SPECS, 7)).toEqual([join(SPECS, COPY)]);
    expect(findSavedCopies(found.root, SPECS, 7)).toEqual([]);
    expect(findSavedCopies(found, 'specs', 7)).toEqual([join('specs', COPY)]);
  });

  it('counts the main checkout\'s copies in the refs column', async () => {
    const { main, beside } = plantRepository();
    plantFile(main, join(SPECS, COPY), '# A spec\n');
    const found = foundFrom(beside);
    const input = { root: found.root, specsDir: SPECS, gh: null, roster: ROSTER };
    const seams = { refsVerifier: () => () => Promise.reject(new Error('no reference is read')) };

    const read = await readDoctorRefs({ ...input, stateRoot: found.stateRoot }, seams);
    const control = await readDoctorRefs(input, seams);

    expect(read.ok && read.copies.map((copy) => copy.issue)).toEqual([7]);
    expect(control.ok && control.copies).toEqual([]);
  });
});

describe('the outlines kept from a linked worktree', () => {
  it('outlines the worktree\'s file and keeps the answer under the main checkout\'s .rafa/cache', async () => {
    const { main, beside } = plantRepository();
    plantFile(beside, 'a.ts', 'export const a = 1;\n');
    const found = foundFrom(beside);
    const outline = withOutlineCache(() => Promise.resolve(['a']), found.root, found.stateRoot);

    expect(await outline?.('a.ts')).toEqual(['a']);
    expect(readdirSync(join(main, OUTLINE_CACHE_DIR))).toHaveLength(1);
    expect(existsSync(join(beside, OUTLINE_CACHE_DIR))).toBe(false);
  });
});
