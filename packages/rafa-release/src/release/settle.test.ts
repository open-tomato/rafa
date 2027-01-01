/**
 * Tests for `readSettle` and `buildSettle` (`settle.ts`): settle's
 * reading and its release commit, read off real repositories — a bare
 * origin, a clone that lands fragments on `main` as merges would, and
 * the caller's clone on a feature branch with work in flight, which
 * builds in the scratch worktree `withSettleWorktree` makes.
 *
 * What is measured is git's own state: the commit a build made, what it
 * changed, and what it left alone. Every "nothing was written" reading
 * is paired with a case where the same probe sees a write, so a clean
 * status cannot be a probe that never looks.
 *
 * The fragments land in an order that is NOT their names' order, and
 * with committer dates of their own, so an order taken from names or a
 * date taken from the clock would fail the cases that read them.
 */
import type { SettleWorktree } from './settle-worktree.js';
import type { SettleBuild, SettleSettings, SettleUnitFold } from './settle.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { Fragment } from '@open-tomato/rafa/release/fragment';

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { serializeFragment } from '@open-tomato/rafa/release/fragment';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { afterAll, describe, expect, it } from 'bun:test';

import { LOCK_FILE, projectLockText } from '../project/lock.js';

import { RAFA_PACKAGE_NAME } from './settle-lock.js';
import { withSettleWorktree } from './settle-worktree.js';
import { buildSettle, CHANGELOG_TITLE, readSettle } from './settle.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-settle-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How many worlds this file has made, so each gets its own directories. */
let worldCount = 0;

/** The settings every case settles under unless it names others. */
const SETTINGS: SettleSettings = {
  releaseVersionFile: 'package.json',
  releaseChangelog: 'CHANGELOG.md',
  releaseFragments: '.changes',
  releaseStrategy: 'semver-by-level',
  releaseHeading: '## {version} — {date}, {title}',
  releaseMoveLock: false,
};

/** The manifest on `main`: tab-indented and with no trailing newline, so a byte-unsafe write would show. */
const MANIFEST = '{\n\t"name": "demo",\n\t"version": "0.4.0",\n\t"tool": { "version": "9.9.9" }\n}';

/** The settings a case under `release.moveLock` settles with. */
const LOCK_SETTINGS: SettleSettings = { ...SETTINGS, releaseMoveLock: true };

/** The manifest on `main` when the project is rafa itself, otherwise {@link MANIFEST} byte for byte. */
const RAFA_MANIFEST = MANIFEST.replace('"demo"', JSON.stringify(RAFA_PACKAGE_NAME));

/** The lock on `main` when a case seeds one: rafa at the base version. */
const LOCK_AT_BASE = projectLockText('0.4.0');

/** A lock in a format this rafa does not read, as a newer rafa would write it. */
const UNKNOWN_LOCK = '{\n  "lockfileVersion": 99,\n  "rafa": "0.4.0"\n}\n';

/** The root manifest of a workspace base: {@link MANIFEST} with `workspaces` naming `packages/*`. */
const WORKSPACE_MANIFEST = MANIFEST.replace('\n}', ',\n\t"workspaces": ["packages/*"]\n}');

/** The publishable member's manifest on `main`. */
const PLUGIN_MANIFEST = '{\n  "name": "@scope/plugin",\n  "version": "0.1.0"\n}\n';

/** The private member's manifest on `main`. */
const CORE_MANIFEST = '{\n  "name": "@scope/core",\n  "version": "0.0.0",\n  "private": true\n}\n';

/** What a workspace world seeds `main` with: the root manifest, a publishable `packages/plugin` and a private `packages/core`. */
const WORKSPACE_SEED: Seed = {
  'package.json': WORKSPACE_MANIFEST,
  'packages/plugin/package.json': PLUGIN_MANIFEST,
  'packages/core/package.json': CORE_MANIFEST,
};

/** The changelog on `main`: a preamble, then the last release. */
const CHANGELOG = '# Changelog\n\nEvery release.\n\n## 0.4.0 — 2026-08-01, older\n\n- Loop: old line\n';

/** The committer date every setup commit gets unless one is named. */
const SETUP_DATE = '2026-09-01T12:00:00Z';

/** The environment every setup git runs under, isolated from the operator's config. */
function isolatedEnv(home: string, date: string): Record<string, string> {
  return {
    PATH: process.env['PATH'] ?? '',
    HOME: home,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...gitIdentityEnv(),
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
    LC_ALL: 'C',
  };
}

/** A fragment's text. */
function fragmentText(plan: string, level: Fragment['level'], notes: readonly string[]): string {
  return serializeFragment({ plan, title: `title of ${plan}`, level, package: null, notes });
}

/** A fragment's text naming `name` as its package. */
function packageFragmentText(plan: string, level: Fragment['level'], name: string, notes: readonly string[]): string {
  return serializeFragment({ plan, title: `title of ${plan}`, level, package: name, notes });
}

/** A bare origin, a clone that lands commits on `main`, and the caller's clone. */
interface World {
  readonly caller: string;
  readonly other: string;
  readonly scratchRoot: string;
  /** Runs git in `cwd` under the isolated environment, answering stdout trimmed. */
  readonly git: (cwd: string, args: readonly string[], date?: string) => string;
  /** Writes each path's text in the other clone, commits at `date` and pushes `main`. */
  readonly land: (files: Readonly<Record<string, string>>, message: string, date?: string) => string;
}

/** What {@link world} starts `main` with, file by file; a case may drop or replace one. */
type Seed = Readonly<Record<string, string | null>>;

/**
 * Builds a {@link World}. `main` holds the manifest and the changelog
 * (or `seed`'s replacements); the caller is on `feat` with an
 * uncommitted edit, and commits under a local identity with no signing
 * and hooks from a directory of the world's own.
 */
function world(seed: Seed = {}): World {
  worldCount += 1;
  const dir = join(tempBase, `world-${String(worldCount)}`);
  const home = join(dir, 'home');
  const hooks = join(dir, 'hooks');
  const origin = join(dir, 'origin.git');
  const caller = join(dir, 'caller');
  const other = join(dir, 'other');
  const scratchRoot = join(dir, 'scratch');
  for (const path of [home, hooks, scratchRoot]) mkdirSync(path, { recursive: true });
  const git = (cwd: string, args: readonly string[], date = SETUP_DATE): string => execFileSync('git', [...args], { cwd, encoding: 'utf8', env: isolatedEnv(home, date), stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const land = (files: Readonly<Record<string, string>>, message: string, date = SETUP_DATE): string => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(other, path)), { recursive: true });
      writeFileSync(join(other, path), text);
    }
    git(other, ['add', '-A']);
    git(other, ['commit', '-q', '-m', message], date);
    git(other, ['push', '-q', 'origin', 'main']);
    return git(other, ['rev-parse', 'HEAD']);
  };

  git(dir, ['init', '-q', '--bare', '--initial-branch=main', origin]);
  git(dir, ['clone', '-q', origin, other]);
  const files = { 'package.json': MANIFEST, 'CHANGELOG.md': CHANGELOG, 'README.md': 'first\n', ...seed };
  land(Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => entry[1] !== null)), 'first');

  git(dir, ['clone', '-q', origin, caller]);
  for (const [key, value] of [['user.name', 'rafa settle'], ['user.email', 'settle@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', hooks]]) {
    git(caller, ['config', key, value]);
  }
  git(caller, ['switch', '-q', '-c', 'feat']);
  writeFileSync(join(caller, 'README.md'), 'work in flight\n');
  return { caller, other, scratchRoot, git, land };
}

/** The one unit a reading folded; throws when it folded none or several, so a case reading it cannot pass on the wrong unit. */
function soleUnit(reading: { readonly units: readonly SettleUnitFold[] }): SettleUnitFold {
  const [unit, ...more] = reading.units;
  if (unit === undefined || more.length > 0) throw new Error(`expected one unit, read ${String(reading.units.length)}`);
  return unit;
}

/** Lands two fragments in two commits: `rafa-9` (minor) first, then `rafa-1` (patch) a day later. */
function landTwo(w: World): { readonly first: string; readonly second: string } {
  const first = w.land({ '.changes/rafa-9.md': fragmentText('rafa-9', 'minor', ['- Walk: one hop']) }, 'merge rafa-9', '2026-09-10T12:00:00Z');
  const second = w.land({ '.changes/rafa-1.md': fragmentText('rafa-1', 'patch', ['- Loop: a fix']) }, 'merge rafa-1', '2026-09-11T23:30:00Z');
  return { first, second };
}

/** The caller's checkout and refs as a person would read them. */
function callerState(w: World): { branch: string; status: string; refs: string } {
  return {
    branch: w.git(w.caller, ['branch', '--show-current']),
    status: w.git(w.caller, ['status', '--porcelain']),
    refs: w.git(w.caller, ['for-each-ref', '--format=%(refname) %(objectname)']),
  };
}

/** The files {@link buildIn} reads back from the worktree after the build. */
const BUILT_FILES = [
  'package.json',
  'CHANGELOG.md',
  LOCK_FILE,
  '.changes/rafa-1.md',
  '.changes/rafa-9.md',
  '.changes/rafa-7.md',
  'packages/plugin/package.json',
  'packages/plugin/CHANGELOG.md',
  'packages/core/package.json',
] as const;

/** What a build answered, with the worktree's state read before it was removed. */
interface Built {
  readonly build: SettleBuild;
  /** The worktree's HEAD before the build. */
  readonly before: string;
  /** The worktree's HEAD after the build. */
  readonly head: string;
  /** `git status --porcelain` in the worktree after the build. */
  readonly status: string;
  /** Files read from the worktree after the build, by path. */
  readonly files: Readonly<Record<string, string>>;
}

/** Runs `buildSettle` in a settle worktree of the caller's `origin/main`, reading its state after. */
async function buildIn(
  w: World,
  settings: SettleSettings = SETTINGS,
  prepare: (worktree: SettleWorktree) => SettleWorktree = (worktree) => worktree,
): Promise<Built> {
  const outcome = await withSettleWorktree({ git: createGitRunner(w.caller), scratchRoot: w.scratchRoot }, (made) => {
    const worktree = prepare(made);
    const before = worktree.git(['rev-parse', 'HEAD']).stdout.trim();
    const build = buildSettle(worktree, settings);
    const read = (path: string): string => {
      try {
        return readFileSync(join(worktree.path, path), 'utf8');
      } catch {
        return '<absent>';
      }
    };
    return {
      build,
      before,
      head: worktree.git(['rev-parse', 'HEAD']).stdout.trim(),
      status: worktree.git(['status', '--porcelain']).stdout.trim(),
      files: Object.fromEntries(BUILT_FILES.map((path) => [path, read(path)])),
    };
  });
  if (!outcome.ok) throw new Error(outcome.problem);
  return outcome.value;
}

describe('readSettle, the dry run', () => {
  it('folds the fragments on origin/main in the order main received them, naming the strategy', () => {
    const w = world();
    const { first, second } = landTwo(w);
    const git = createGitRunner(w.caller);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(git, 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('folded');
    if (reading.outcome !== 'folded') return;
    expect(reading.strategy).toBe('semver-by-level');
    expect(reading.commit).toBe(second);
    expect(reading.baseVersion).toBe('0.4.0');
    expect(soleUnit(reading).version).toBe('0.5.0');
    expect(reading.fragments.map((each) => [each.id, each.path, each.commit, each.addedOn])).toEqual([
      ['rafa-9', '.changes/rafa-9.md', first, '2026-09-10'],
      ['rafa-1', '.changes/rafa-1.md', second, '2026-09-11'],
    ]);
    expect(soleUnit(reading).changelogMissing).toBe(false);
    expect(soleUnit(reading).section).toBe([
      '## 0.5.0 — 2026-09-11, title of rafa-9; title of rafa-1',
      '<!-- rafa:fragments rafa-9 rafa-1 -->',
      '',
      '- Walk: one hop',
      '- Loop: a fix',
    ].join('\n'));
  });

  it('reads a changelog the base lacks as missing, from the tree alone', () => {
    const w = world({ 'CHANGELOG.md': null });
    landTwo(w);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);
    // The caller's own checkout holds one, so a reading off the working tree would say present.
    writeFileSync(join(w.caller, 'CHANGELOG.md'), CHANGELOG);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('folded');
    if (reading.outcome !== 'folded') return;
    expect(soleUnit(reading).changelogMissing).toBe(true);
  });

  it('writes nothing: the caller\'s status, branch and every ref read the same after', () => {
    const w = world();
    landTwo(w);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);
    const before = callerState(w);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('folded');
    expect(callerState(w)).toEqual(before);
    // The control: the same probe sees the caller's own work in flight.
    expect(before.status).toBe('M README.md');
  });

  it('answers nothing for a base with no fragments directory, listing none', () => {
    const w = world();
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('nothing');
    if (reading.outcome !== 'nothing') return;
    expect(reading.fragments).toEqual([]);
    expect(reading.strategy).toBe('semver-by-level');
  });

  it('answers nothing for only none fragments, listing them', () => {
    const w = world();
    w.land({ '.changes/rafa-3.md': fragmentText('rafa-3', 'none', []) }, 'merge rafa-3');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('nothing');
    if (reading.outcome !== 'nothing') return;
    expect(reading.fragments.map((each) => each.id)).toEqual(['rafa-3']);
  });

  it('answers the strategy\'s throw as one line naming it, when the base version is no semver', () => {
    const w = world({ 'package.json': '{ "version": "not-a-version" }\n' });
    landTwo(w);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('failed');
    if (reading.outcome !== 'failed') return;
    expect(reading.strategy).toBe('semver-by-level');
    expect(reading.line).toBe('release strategy semver-by-level failed: the base version "not-a-version" is no semantic version to bump');
    expect(reading.fragments.map((each) => each.id)).toEqual(['rafa-9', 'rafa-1']);
  });

  it('refuses the whole batch when one fragment does not parse, naming its path', () => {
    const w = world();
    landTwo(w);
    w.land({ '.changes/rafa-5.md': '---\nplan: rafa-5\ntitle: t\nlevel: huge\n---\n\n- x\n' }, 'merge rafa-5');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('malformed');
    if (reading.outcome !== 'malformed') return;
    expect(reading.problems).toHaveLength(1);
    expect(reading.problems[0]).toStartWith('.changes/rafa-5.md does not parse: ');
    expect(reading.strategy).toBe('semver-by-level');
  });

  it('answers unread for a tree git cannot resolve', () => {
    const w = world();

    const reading = readSettle(createGitRunner(w.caller), 'origin/no-such-branch', SETTINGS);

    expect(reading.outcome).toBe('unread');
    if (reading.outcome !== 'unread') return;
    expect(reading.problem).toStartWith('the tree of origin/no-such-branch could not be read');
  });

  it('answers unread for a base with no version file, before folding anything', () => {
    const w = world({ 'package.json': null });
    landTwo(w);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('unread');
    if (reading.outcome !== 'unread') return;
    expect(reading.problem).toMatch(/^[0-9a-f]{40}:package\.json could not be read: /);
  });
});

describe('readSettle over a workspace, one unit per package', () => {
  it('refuses a fragment naming a package the workspace lacks as malformed, writing nothing', async () => {
    const w = world(WORKSPACE_SEED);
    landTwo(w);
    const head = w.land({ '.changes/rafa-1200.md': packageFragmentText('rafa-1200', 'minor', '@scope/missing', ['- Plugin: a line']) }, 'merge rafa-1200');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);
    const built = await buildIn(w);

    expect(reading.outcome).toBe('malformed');
    if (reading.outcome !== 'malformed') return;
    expect(reading.problems).toEqual([
      `.changes/rafa-1200.md names package @scope/missing, which the workspace at ${head.slice(0, 12)} does not hold`,
    ]);
    expect(built.build.outcome).toBe('malformed');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
    expect(built.files['package.json']).toBe(WORKSPACE_MANIFEST);
    expect(built.files['CHANGELOG.md']).toBe(CHANGELOG);
  });

  it('refuses a fragment naming the private core as malformed, writing nothing', async () => {
    const w = world(WORKSPACE_SEED);
    landTwo(w);
    w.land({ '.changes/rafa-1201.md': packageFragmentText('rafa-1201', 'patch', '@scope/core', ['- Core: a line']) }, 'merge rafa-1201');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);
    const built = await buildIn(w);

    expect(reading.outcome).toBe('malformed');
    if (reading.outcome !== 'malformed') return;
    expect(reading.problems).toEqual(['.changes/rafa-1201.md names package @scope/core, which is private and never publishes']);
    expect(built.build.outcome).toBe('malformed');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
  });

  it('names only the fragment that does not parse when the batch also names a missing package', () => {
    const w = world(WORKSPACE_SEED);
    w.land({ '.changes/rafa-1200.md': packageFragmentText('rafa-1200', 'minor', '@scope/missing', ['- Plugin: a line']) }, 'merge rafa-1200');
    w.land({ '.changes/rafa-5.md': '---\nplan: rafa-5\ntitle: t\nlevel: huge\n---\n\n- x\n' }, 'merge rafa-5');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('malformed');
    if (reading.outcome !== 'malformed') return;
    expect(reading.problems).toHaveLength(1);
    expect(reading.problems[0]).toStartWith('.changes/rafa-5.md does not parse: ');
  });

  it('settles three-field fragments into the root alone, folding no package', () => {
    const w = world(WORKSPACE_SEED);
    landTwo(w);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('folded');
    if (reading.outcome !== 'folded') return;
    const unit = soleUnit(reading);
    expect({ ...unit, section: undefined, fragments: unit.fragments.map((each) => each.id) }).toEqual({
      package: null,
      dir: '.',
      versionFile: 'package.json',
      changelog: 'CHANGELOG.md',
      baseVersion: '0.4.0',
      version: '0.5.0',
      section: undefined,
      changelogMissing: false,
      fragments: ['rafa-9', 'rafa-1'],
    });
    expect(reading.baseVersion).toBe('0.4.0');
  });

  it('folds one unit per package a fragment names, each from its own manifest and changelog at the base', () => {
    const w = world(WORKSPACE_SEED);
    const root = w.land({ '.changes/rafa-9.md': fragmentText('rafa-9', 'minor', ['- Walk: one hop']) }, 'merge rafa-9', '2026-09-10T12:00:00Z');
    const plugin = w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'minor', '@scope/plugin', ['- Plugin: a hook']) }, 'merge rafa-7', '2026-09-11T12:00:00Z');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);
    // The caller's own checkout says otherwise, so a reading off the working tree would show.
    writeFileSync(join(w.caller, 'packages/plugin/package.json'), PLUGIN_MANIFEST.replace('0.1.0', '9.9.9'));
    writeFileSync(join(w.caller, 'packages/plugin/CHANGELOG.md'), CHANGELOG);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('folded');
    if (reading.outcome !== 'folded') return;
    expect(reading.units.map((unit) => [unit.package, unit.dir, unit.versionFile, unit.changelog, unit.baseVersion, unit.version, unit.changelogMissing])).toEqual([
      [null, '.', 'package.json', 'CHANGELOG.md', '0.4.0', '0.5.0', false],
      ['@scope/plugin', 'packages/plugin', 'packages/plugin/package.json', 'packages/plugin/CHANGELOG.md', '0.1.0', '0.2.0', true],
    ]);
    expect(reading.units.map((unit) => unit.fragments.map((each) => [each.id, each.commit]))).toEqual([[['rafa-9', root]], [['rafa-7', plugin]]]);
    expect(reading.units[1]?.section).toBe([
      '## 0.2.0 — 2026-09-11, title of rafa-7',
      '<!-- rafa:fragments rafa-7 -->',
      '',
      '- Plugin: a hook',
    ].join('\n'));
    expect(reading.fragments.map((each) => each.id)).toEqual(['rafa-9', 'rafa-7']);
    expect(reading.baseVersion).toBe('0.4.0');
  });

  it('folds a package alone and reads no lock when the root\'s only fragment is none', () => {
    const w = world(WORKSPACE_SEED);
    w.land({ '.changes/rafa-3.md': fragmentText('rafa-3', 'none', []) }, 'merge rafa-3');
    w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'patch', '@scope/plugin', ['- Plugin: a fix']) }, 'merge rafa-7');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);
    const git = createGitRunner(w.caller);

    const reading = readSettle(git, 'origin/main', LOCK_SETTINGS);

    expect(reading.outcome).toBe('folded');
    if (reading.outcome !== 'folded') return;
    expect(soleUnit(reading).package).toBe('@scope/plugin');
    expect(soleUnit(reading).version).toBe('0.1.1');
    expect(reading.lock).toBeNull();
    expect(reading.fragments.map((each) => each.id)).toEqual(['rafa-3', 'rafa-7']);
    // The control: once the root folds too, the lock step runs and refuses this manifest, which is not rafa's.
    w.land({ '.changes/rafa-1.md': fragmentText('rafa-1', 'patch', ['- Loop: a fix']) }, 'merge rafa-1');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);
    const both = readSettle(git, 'origin/main', LOCK_SETTINGS);
    expect(both.outcome).toBe('unread');
    if (both.outcome !== 'unread') return;
    expect(both.problem).toContain('release.moveLock');
  });

  it('answers nothing when every unit folds nothing, a package\'s none fragment included', () => {
    const w = world(WORKSPACE_SEED);
    w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'none', '@scope/plugin', []) }, 'merge rafa-7');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('nothing');
    if (reading.outcome !== 'nothing') return;
    expect(reading.fragments.map((each) => each.id)).toEqual(['rafa-7']);
  });

  it('answers failed naming the package when its version is no semver', () => {
    const w = world({ ...WORKSPACE_SEED, 'packages/plugin/package.json': '{ "name": "@scope/plugin", "version": "not-a-version" }\n' });
    w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'minor', '@scope/plugin', ['- Plugin: a hook']) }, 'merge rafa-7');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('failed');
    if (reading.outcome !== 'failed') return;
    expect(reading.line).toBe('@scope/plugin: release strategy semver-by-level failed: the base version "not-a-version" is no semantic version to bump');
    expect(reading.baseVersion).toBe('0.4.0');
  });

  it('answers unread when a named package\'s manifest declares no version', () => {
    const w = world({ ...WORKSPACE_SEED, 'packages/plugin/package.json': '{ "name": "@scope/plugin" }\n' });
    const head = w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'minor', '@scope/plugin', ['- Plugin: a hook']) }, 'merge rafa-7');
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', SETTINGS);

    expect(reading.outcome).toBe('unread');
    if (reading.outcome !== 'unread') return;
    expect(reading.problem).toBe(`${head}:packages/plugin/package.json declares no version`);
  });
});

describe('buildSettle, the release commit', () => {
  it('commits the version, the section and the deletions on the base commit, and pushes nothing', async () => {
    const w = world();
    const { second } = landTwo(w);
    const originBefore = w.git(w.other, ['ls-remote', 'origin', 'main']);
    // The worktree's own fetch moves origin/main; fetch first so the snapshot reads what settle could write.
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);
    const callerBefore = callerState(w);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(soleUnit(built.build).version).toBe('0.5.0');
    expect(built.build.strategy).toBe('semver-by-level');
    expect(built.build.release).toBe(built.head);
    expect(built.before).toBe(second);
    expect(built.build.commit).toBe(second);
    expect(built.build.deleted).toEqual([{ package: null, paths: ['.changes/rafa-9.md', '.changes/rafa-1.md'] }]);
    expect(built.build.insertPoints).toEqual([{ package: null, changelog: 'CHANGELOG.md', point: 'before-next-heading' }]);
    expect(built.status).toBe('');

    expect(w.git(w.caller, ['log', '-1', '--format=%s%n%P', built.head])).toBe(`chore: release 0.5.0\n${second}`);
    expect(w.git(w.caller, ['diff', '--name-status', second, built.head]).split('\n')).toEqual([
      'D\t.changes/rafa-1.md',
      'D\t.changes/rafa-9.md',
      'M\tCHANGELOG.md',
      'M\tpackage.json',
    ]);
    expect(w.git(w.other, ['ls-remote', 'origin', 'main'])).toBe(originBefore);
    expect(callerState(w)).toEqual(callerBefore);
  });

  it('writes the version byte-safely and the section at the changelog\'s insert point', async () => {
    const w = world();
    landTwo(w);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.files['package.json']).toBe(MANIFEST.replace('"version": "0.4.0"', '"version": "0.5.0"'));
    expect(built.files['CHANGELOG.md']).toBe([
      '# Changelog',
      '',
      'Every release.',
      '',
      soleUnit(built.build).section,
      '',
      '## 0.4.0 — 2026-08-01, older',
      '',
      '- Loop: old line',
      '',
    ].join('\n'));
    expect(built.files['.changes/rafa-1.md']).toBe('<absent>');
    expect(built.files['.changes/rafa-9.md']).toBe('<absent>');
  });

  it('deletes none fragments with the batch that ships, and names them in the receipt', async () => {
    const w = world();
    w.land({ '.changes/rafa-3.md': fragmentText('rafa-3', 'none', []) }, 'merge rafa-3');
    w.land({ '.changes/rafa-1.md': fragmentText('rafa-1', 'patch', ['- Loop: a fix']) }, 'merge rafa-1');

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(soleUnit(built.build).version).toBe('0.4.1');
    expect(built.build.deleted).toEqual([{ package: null, paths: ['.changes/rafa-3.md', '.changes/rafa-1.md'] }]);
    expect(soleUnit(built.build).section).toContain('<!-- rafa:fragments rafa-3 rafa-1 -->');
  });

  it('commits nothing when there is nothing to settle, leaving none fragments waiting', async () => {
    const w = world();
    w.land({ '.changes/rafa-3.md': fragmentText('rafa-3', 'none', []) }, 'merge rafa-3');

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('nothing');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
    expect(built.files['package.json']).toBe(MANIFEST);
    expect(built.files['CHANGELOG.md']).toBe(CHANGELOG);
  });

  it('writes nothing when the strategy throws', async () => {
    const manifest = '{ "version": "not-a-version" }\n';
    const w = world({ 'package.json': manifest });
    landTwo(w);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('failed');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
    expect(built.files['package.json']).toBe(manifest);
    expect(built.files['CHANGELOG.md']).toBe(CHANGELOG);
  });

  it('writes nothing when a fragment does not parse', async () => {
    const w = world();
    landTwo(w);
    w.land({ '.changes/rafa-5.md': '---\nplan: rafa-5\n---\n' }, 'merge rafa-5');

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('malformed');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
  });

  it('creates a missing changelog holding the heading and the section, and says it created it', async () => {
    const w = world({ 'CHANGELOG.md': null });
    const { second } = landTwo(w);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(soleUnit(built.build).changelogMissing).toBe(true);
    expect(built.build.createdChangelog).toEqual(['CHANGELOG.md']);
    expect(built.build.insertPoints).toEqual([{ package: null, changelog: 'CHANGELOG.md', point: 'file-end' }]);
    expect(built.files['CHANGELOG.md']).toBe(`${CHANGELOG_TITLE}\n\n${soleUnit(built.build).section}\n`);
    expect(built.status).toBe('');
    expect(w.git(w.caller, ['diff', '--name-status', second, built.head]).split('\n')).toContain('A\tCHANGELOG.md');
  });

  it('inserts into a changelog that exists, creating nothing', async () => {
    const w = world();
    landTwo(w);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(soleUnit(built.build).changelogMissing).toBe(false);
    expect(built.build.createdChangelog).toEqual([]);
    expect(built.files['CHANGELOG.md']).toStartWith('# Changelog\n\nEvery release.\n\n## 0.5.0');
  });

  it('answers unbuilt, committing nothing, when a missing changelog\'s directory refuses the write', async () => {
    const w = world({ 'CHANGELOG.md': null });
    landTwo(w);

    const outcome = await withSettleWorktree({ git: createGitRunner(w.caller), scratchRoot: w.scratchRoot }, (worktree) => {
      const before = worktree.git(['rev-parse', 'HEAD']).stdout.trim();
      chmodSync(worktree.path, 0o555);
      try {
        // The control: the directory really refuses a new file, so the problem below is the write's.
        expect(() => {
          writeFileSync(join(worktree.path, 'probe'), '');
        }).toThrow();
        const build = buildSettle(worktree, SETTINGS);
        return { build, before, head: worktree.git(['rev-parse', 'HEAD']).stdout.trim() };
      } finally {
        chmodSync(worktree.path, 0o755);
      }
    });
    if (!outcome.ok) throw new Error(outcome.problem);
    const { build, before, head } = outcome.value;

    expect(build.outcome).toBe('unbuilt');
    if (build.outcome !== 'unbuilt') return;
    expect(build.problem).toStartWith('CHANGELOG.md could not be created: ');
    expect(build.problem).toContain('EACCES');
    expect(head).toBe(before);
  });

  it('answers unbuilt when the changelog exists and cannot be read', async () => {
    const w = world();
    landTwo(w);

    const outcome = await withSettleWorktree({ git: createGitRunner(w.caller), scratchRoot: w.scratchRoot }, (worktree) => {
      const changelog = join(worktree.path, 'CHANGELOG.md');
      chmodSync(changelog, 0o000);
      try {
        return buildSettle(worktree, SETTINGS);
      } finally {
        chmodSync(changelog, 0o644);
      }
    });
    if (!outcome.ok) throw new Error(outcome.problem);

    expect(outcome.value.outcome).toBe('unbuilt');
    if (outcome.value.outcome !== 'unbuilt') return;
    expect(outcome.value.problem).toStartWith('CHANGELOG.md could not be read: ');
  });

  it('refuses a worktree whose version file is not the base commit\'s', async () => {
    const w = world();
    landTwo(w);

    const built = await buildIn(w, SETTINGS, (worktree) => {
      writeFileSync(join(worktree.path, 'package.json'), MANIFEST.replace('0.4.0', '0.4.7'));
      return worktree;
    });

    expect(built.build.outcome).toBe('unbuilt');
    if (built.build.outcome !== 'unbuilt') return;
    expect(built.build.problem).toBe('package.json declared 0.4.7 in the worktree, where the base commit declares 0.4.0');
    expect(built.head).toBe(built.before);
  });

  it('runs the repository\'s pre-commit hook, and answers its refusal as unbuilt', async () => {
    const w = world();
    landTwo(w);
    const hooks = w.git(w.caller, ['config', '--get', 'core.hooksPath']);
    const hook = join(hooks, 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "planted hook refusal" >&2\nexit 1\n');
    chmodSync(hook, 0o755);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('unbuilt');
    if (built.build.outcome !== 'unbuilt') return;
    expect(built.build.problem).toStartWith('chore: release 0.5.0 could not be committed: ');
    expect(built.build.problem).toContain('planted hook refusal');
    expect(built.head).toBe(built.before);
  });

  it('answers unbuilt when the fragments cannot be deleted', async () => {
    const w = world();
    landTwo(w);
    const failRm = (worktree: SettleWorktree): SettleWorktree => {
      const git: GitRunner = (args) => args[0] === 'rm'
        ? { ok: false, stdout: '', stderr: 'planted failure of git rm' }
        : worktree.git(args);
      return { ...worktree, git };
    };

    const built = await buildIn(w, SETTINGS, failRm);

    expect(built.build.outcome).toBe('unbuilt');
    if (built.build.outcome !== 'unbuilt') return;
    expect(built.build.problem).toBe('the folded fragments could not be deleted: planted failure of git rm');
    expect(built.head).toBe(built.before);
  });
});

describe('buildSettle over a workspace, one commit for every unit', () => {
  it('moves both versions and writes both changelogs in one commit, deleting every unit\'s fragments', async () => {
    const w = world(WORKSPACE_SEED);
    w.land({ '.changes/rafa-9.md': fragmentText('rafa-9', 'minor', ['- Walk: one hop']) }, 'merge rafa-9', '2026-09-10T12:00:00Z');
    const head = w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'minor', '@scope/plugin', ['- Plugin: a hook']) }, 'merge rafa-7', '2026-09-11T12:00:00Z');

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.before).toBe(head);
    expect(built.build.release).toBe(built.head);
    expect(built.status).toBe('');
    expect(w.git(w.caller, ['log', '-1', '--format=%s%n%P', built.head])).toBe(`chore: release 0.5.0, @scope/plugin@0.2.0\n${head}`);
    expect(w.git(w.caller, ['diff', '--name-status', head, built.head]).split('\n')).toEqual([
      'D\t.changes/rafa-7.md',
      'D\t.changes/rafa-9.md',
      'M\tCHANGELOG.md',
      'M\tpackage.json',
      'A\tpackages/plugin/CHANGELOG.md',
      'M\tpackages/plugin/package.json',
    ]);
    expect(built.files['package.json']).toBe(WORKSPACE_MANIFEST.replace('"version": "0.4.0"', '"version": "0.5.0"'));
    expect(built.files['packages/plugin/package.json']).toBe(PLUGIN_MANIFEST.replace('"version": "0.1.0"', '"version": "0.2.0"'));
    const [root, plugin] = built.build.units;
    expect(built.files['CHANGELOG.md']).toStartWith(`# Changelog\n\nEvery release.\n\n${String(root?.section)}\n\n## 0.4.0`);
    expect(built.files['packages/plugin/CHANGELOG.md']).toBe(`${CHANGELOG_TITLE}\n\n${String(plugin?.section)}\n`);
    expect(plugin?.section).toContain('<!-- rafa:fragments rafa-7 -->');
    expect(built.build.deleted).toEqual([
      { package: null, paths: ['.changes/rafa-9.md'] },
      { package: '@scope/plugin', paths: ['.changes/rafa-7.md'] },
    ]);
    expect(built.build.insertPoints).toEqual([
      { package: null, changelog: 'CHANGELOG.md', point: 'before-next-heading' },
      { package: '@scope/plugin', changelog: 'packages/plugin/CHANGELOG.md', point: 'file-end' },
    ]);
    expect(built.build.createdChangelog).toEqual(['packages/plugin/CHANGELOG.md']);
    expect(built.files['packages/core/package.json']).toBe(CORE_MANIFEST);
  });

  it('leaves a package no fragment names byte-identical while the root moves', async () => {
    const w = world(WORKSPACE_SEED);
    const { second } = landTwo(w);

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.files['packages/plugin/package.json']).toBe(PLUGIN_MANIFEST);
    expect(built.files['packages/plugin/CHANGELOG.md']).toBe('<absent>');
    expect(built.build.createdChangelog).toEqual([]);
    expect(w.git(w.caller, ['diff', '--name-only', second, built.head]).split('\n')).toEqual([
      '.changes/rafa-1.md',
      '.changes/rafa-9.md',
      'CHANGELOG.md',
      'package.json',
    ]);
    expect(w.git(w.caller, ['log', '-1', '--format=%s', built.head])).toBe('chore: release 0.5.0');
    // The control: the same build moved the root's manifest, so a plugin left alone is the grouping's doing.
    expect(built.files['package.json']).toBe(WORKSPACE_MANIFEST.replace('"version": "0.4.0"', '"version": "0.5.0"'));
  });

  it('leaves the root byte-identical when only a package moves, naming the package alone in the subject', async () => {
    const w = world(WORKSPACE_SEED);
    const head = w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'patch', '@scope/plugin', ['- Plugin: a fix']) }, 'merge rafa-7');

    const built = await buildIn(w);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.files['package.json']).toBe(WORKSPACE_MANIFEST);
    expect(built.files['CHANGELOG.md']).toBe(CHANGELOG);
    expect(built.files['packages/plugin/package.json']).toBe(PLUGIN_MANIFEST.replace('"version": "0.1.0"', '"version": "0.1.1"'));
    expect(w.git(w.caller, ['log', '-1', '--format=%s', built.head])).toBe('chore: release @scope/plugin@0.1.1');
    expect(w.git(w.caller, ['diff', '--name-only', head, built.head]).split('\n')).toEqual([
      '.changes/rafa-7.md',
      'packages/plugin/CHANGELOG.md',
      'packages/plugin/package.json',
    ]);
  });

  it('refuses a package manifest whose version in the worktree is not the base commit\'s, committing nothing', async () => {
    const w = world(WORKSPACE_SEED);
    w.land({ '.changes/rafa-9.md': fragmentText('rafa-9', 'minor', ['- Walk: one hop']) }, 'merge rafa-9');
    w.land({ '.changes/rafa-7.md': packageFragmentText('rafa-7', 'minor', '@scope/plugin', ['- Plugin: a hook']) }, 'merge rafa-7');

    const built = await buildIn(w, SETTINGS, (worktree) => {
      writeFileSync(join(worktree.path, 'packages/plugin/package.json'), PLUGIN_MANIFEST.replace('0.1.0', '0.1.5'));
      return worktree;
    });

    expect(built.build.outcome).toBe('unbuilt');
    if (built.build.outcome !== 'unbuilt') return;
    expect(built.build.problem).toBe('packages/plugin/package.json declared 0.1.5 in the worktree, where the base commit declares 0.1.0');
    expect(built.head).toBe(built.before);
  });
});

describe('readSettle and buildSettle under release.moveLock', () => {
  it('refuses a lock in a format it does not read as unread, writing nothing', async () => {
    const w = world({ 'package.json': RAFA_MANIFEST, [LOCK_FILE]: UNKNOWN_LOCK });
    landTwo(w);

    const built = await buildIn(w, LOCK_SETTINGS);

    expect(built.build.outcome).toBe('unread');
    if (built.build.outcome !== 'unread') return;
    expect(built.build.problem).toBe('rafa.lock is in lockfileVersion 99, and this rafa reads 1 and 2: a newer rafa wrote it');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
    expect(built.files[LOCK_FILE]).toBe(UNKNOWN_LOCK);
    expect(built.files['package.json']).toBe(RAFA_MANIFEST);
    expect(built.files['CHANGELOG.md']).toBe(CHANGELOG);
  });

  it('refuses a manifest that is not rafa\'s as unread, naming release.moveLock and the name found', async () => {
    const w = world({ [LOCK_FILE]: LOCK_AT_BASE });
    landTwo(w);

    const built = await buildIn(w, LOCK_SETTINGS);

    expect(built.build.outcome).toBe('unread');
    if (built.build.outcome !== 'unread') return;
    expect(built.build.problem).toContain('release.moveLock');
    expect(built.build.problem).toContain('"demo"');
    expect(built.head).toBe(built.before);
    expect(built.status).toBe('');
    expect(built.files[LOCK_FILE]).toBe(LOCK_AT_BASE);
    expect(built.files['package.json']).toBe(MANIFEST);
    expect(built.files['CHANGELOG.md']).toBe(CHANGELOG);
  });

  it('leaves the lock byte-identical with the key off, in rafa\'s own project', async () => {
    const w = world({ 'package.json': RAFA_MANIFEST, [LOCK_FILE]: LOCK_AT_BASE });
    const { second } = landTwo(w);

    const built = await buildIn(w, SETTINGS);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.build.lock).toBeNull();
    expect(built.files[LOCK_FILE]).toBe(LOCK_AT_BASE);
    expect(w.git(w.caller, ['diff', '--name-only', second, built.head]).split('\n')).not.toContain(LOCK_FILE);
    // The control: the same build moved the version file, so a lock left alone is the key's doing.
    expect(built.files['package.json']).toBe(RAFA_MANIFEST.replace('"version": "0.4.0"', '"version": "0.5.0"'));
  });

  it('moves the lock to the folded version in the same commit as the version file and the changelog', async () => {
    const w = world({ 'package.json': RAFA_MANIFEST, [LOCK_FILE]: LOCK_AT_BASE });
    const { second } = landTwo(w);
    w.git(w.caller, ['fetch', '-q', 'origin', 'main']);

    const reading = readSettle(createGitRunner(w.caller), 'origin/main', LOCK_SETTINGS);
    const built = await buildIn(w, LOCK_SETTINGS);

    expect(reading.outcome).toBe('folded');
    if (reading.outcome !== 'folded') return;
    expect(reading.lock).toEqual({ path: LOCK_FILE, from: '0.4.0', held: true, to: '0.5.0' });
    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.build.lock).toEqual({ path: LOCK_FILE, from: '0.4.0', held: true, to: '0.5.0' });
    expect(built.files[LOCK_FILE]).toBe(projectLockText('0.5.0'));
    expect(built.status).toBe('');
    expect(w.git(w.caller, ['log', '-1', '--format=%s%n%P', built.head])).toBe(`chore: release 0.5.0\n${second}`);
    expect(w.git(w.caller, ['diff', '--name-status', second, built.head]).split('\n')).toEqual([
      'D\t.changes/rafa-1.md',
      'D\t.changes/rafa-9.md',
      'M\tCHANGELOG.md',
      'M\tpackage.json',
      `M\t${LOCK_FILE}`,
    ]);
  });

  it('commits a version 2 lock with rafa moved and hub and project byte for byte', async () => {
    const hub = `"hub": {"adoption" :"required", "project":"${'0123456789'.repeat(4)}",\t"id": "3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c"}`;
    const project = `"project":{ "keys": { "a": [1, 2.50] }, "digest": "sha256:${'ab'.repeat(32)}" }`;
    const lockAt = (version: string): string => `{ "lockfileVersion": 2, ${hub},\n  "rafa":  "${version}", ${project} }\n`;
    const w = world({ 'package.json': RAFA_MANIFEST, [LOCK_FILE]: lockAt('0.4.0') });
    landTwo(w);

    const built = await buildIn(w, LOCK_SETTINGS);

    expect(built.build.outcome).toBe('built');
    expect(built.status).toBe('');
    expect(built.files[LOCK_FILE]).toContain(hub);
    expect(built.files[LOCK_FILE]).toContain(project);
    expect(built.files[LOCK_FILE]).toBe(lockAt('0.5.0'));
  });

  it('creates a missing lock at the folded version in the release commit', async () => {
    const w = world({ 'package.json': RAFA_MANIFEST });
    const { second } = landTwo(w);

    const built = await buildIn(w, LOCK_SETTINGS);

    expect(built.build.outcome).toBe('built');
    if (built.build.outcome !== 'built') return;
    expect(built.build.lock).toEqual({ path: LOCK_FILE, from: null, held: false, to: '0.5.0' });
    expect(built.files[LOCK_FILE]).toBe(projectLockText('0.5.0'));
    expect(built.status).toBe('');
    expect(w.git(w.caller, ['diff', '--name-status', second, built.head]).split('\n')).toContain(`A\t${LOCK_FILE}`);
  });

  it('stages the lock beside the two files, which the status probe sees when the commit is refused', async () => {
    // The control for the refusals above: an empty status there is not a probe that misses a lock write.
    const w = world({ 'package.json': RAFA_MANIFEST, [LOCK_FILE]: LOCK_AT_BASE });
    landTwo(w);
    const hook = join(w.git(w.caller, ['config', '--get', 'core.hooksPath']), 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    chmodSync(hook, 0o755);

    const built = await buildIn(w, LOCK_SETTINGS);

    expect(built.build.outcome).toBe('unbuilt');
    expect(built.head).toBe(built.before);
    expect(built.status.split('\n')).toContain(`M  ${LOCK_FILE}`);
    expect(built.files[LOCK_FILE]).toBe(projectLockText('0.5.0'));
  });
});
