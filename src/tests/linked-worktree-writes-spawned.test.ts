/**
 * The checkout-side reads and writes of `rafa release fragment`,
 * `rafa pr current` and `rafa config show` spawned as the real binary from
 * a linked worktree of a repository that TRACKS a `rafa.config.ts` (#1731),
 * the worktree `linked-worktree-reads-spawned.test.ts` reads state from.
 *
 * The main checkout holds the project's YAML layer under its untracked
 * `.rafa/`; the worktree `beside` holds the module config its branch
 * commits and no `.rafa/config.yaml`, so its state is the main checkout's.
 * That splits what each command touches:
 *
 * - `release fragment` reads `release.enabled` from the main checkout's
 *   YAML and the `pr.base` the branch's module file sets (the scratch origin
 *   holds that branch), yet writes the fragment under the WORKTREE's `.changes/`, a
 *   tracked path that stays on the checkout the command ran in.
 * - `pr current` reads `pr.provider` from the main checkout's YAML, yet
 *   asks the stand-in `gh` for the WORKTREE's branch, since git stays on
 *   the checkout.
 * - A key the branch sets in its `rafa.config.ts` is read from the
 *   worktree's own module file, not from the main checkout's.
 * - A key set with `rafa config set` in the main checkout is read from the
 *   worktree, as the local layer of the shared state.
 */
import type { ScratchRepo } from './cli-capture.js';
import type { ConfigShowSource } from '../commands/config/show.js';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { SEPARATOR } from '@open-tomato/rafa-pr/commands/pr/current';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

/** A case running a spawned command, each of which starts a `bun`. */
const RUN_TIMEOUT = { timeout: 120_000 };

/** The branch the linked worktree is on, which `pr current` looks its pull request up by. */
const BRANCH = 'feat/beside';

/** The main checkout's YAML layer: `gh` named outright, so no origin is needed, and the release module on. */
const CONFIG_YAML = 'pr:\n  provider: gh\nrelease:\n  enabled: true\n';

/** The `pr.base` the branch's `rafa.config.ts` sets. */
const MODULE_BASE = 'trunk';

/** The `naming.branch` that `rafa config set` writes in the main checkout. */
const SET_BRANCH_NAMING = 'work/{stub}';

/** The module config the branch commits. */
const BRANCH_CONFIG_TEXT = `import { defineConfig } from '@open-tomato/rafa/config';\nexport default defineConfig([{ pr: { base: '${MODULE_BASE}' } }]);\n`;

/** What the stand-in `gh` answers a `pr list --head` with. */
const SUMMARY_JSON = JSON.stringify([{
  number: 3,
  title: 'Stand-in beside',
  url: 'https://github.com/o/r/pull/3',
  state: 'OPEN',
  headRefName: BRANCH,
  baseRefName: 'main',
  author: { login: 'octocat', is_bot: false },
  isCrossRepository: false,
  updatedAt: '2026-09-18T00:00:00Z',
}]);

/** What the stand-in `gh` answers a `pr checks` with. */
const CHECKS_JSON = JSON.stringify([{ name: 'build', state: 'SUCCESS', link: 'https://example.invalid/run/1' }]);

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-linked-worktree-writes-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The main checkout, its worktree and the stand-in `gh`'s call log. */
interface Planted {
  readonly scratch: ScratchRepo;
  readonly beside: string;
  readonly ghLog: string;
}

/** Runs git in `cwd` under the scratch repository's isolated environment. */
function git(scratch: ScratchRepo, cwd: string, args: readonly string[]): void {
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      HOME: scratch.home,
      GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
    },
  });
}

/** Writes a stand-in `gh` into `scratch.bin` that logs each call to `ghLog` and answers the two `pr current` sends; any other call exits 1. */
function plantStandInGh(scratch: ScratchRepo, ghLog: string): void {
  const gh = join(scratch.bin, 'gh');
  const script = [
    '#!/bin/sh',
    `printf '%s\\n' "$*" >> '${ghLog}'`,
    'case "$1 $2" in',
    `  "pr list") printf '%s' '${SUMMARY_JSON}' ;;`,
    `  "pr checks") printf '%s' '${CHECKS_JSON}' ;;`,
    '  *)',
    '    echo "linked-worktree-writes: stand-in gh got an unplanned call: $*" >&2',
    '    exit 1',
    '    ;;',
    'esac',
    '',
  ].join('\n');
  writeFileSync(gh, script, 'utf8');
  chmodSync(gh, 0o755);
}

/** Gives `scratch` a bare origin holding {@link MODULE_BASE}, the branch `release fragment` names its free fragment name against. */
function plantOrigin(scratch: ScratchRepo): void {
  const origin = join(dirname(scratch.repo), 'origin.git');
  mkdirSync(origin, { recursive: true });
  git(scratch, origin, ['init', '-q', '--bare']);
  git(scratch, scratch.repo, ['remote', 'add', 'origin', origin]);
  git(scratch, scratch.repo, ['push', '-q', 'origin', `HEAD:refs/heads/${MODULE_BASE}`]);
  git(scratch, scratch.repo, ['fetch', '-q', 'origin']);
}

/** The repository every case reads; see the module note. */
function plantRepository(): Planted {
  const scratch = plantScratchRepo(tempBase, { trackedConfig: true });
  const beside = join(dirname(scratch.repo), 'beside');
  plantOrigin(scratch);
  git(scratch, scratch.repo, ['worktree', 'add', '-q', '-b', BRANCH, beside]);

  plantProjectConfig(scratch.repo, CONFIG_YAML);
  writeFileSync(join(beside, 'rafa.config.ts'), BRANCH_CONFIG_TEXT, 'utf8');
  git(scratch, beside, ['add', 'rafa.config.ts']);
  git(scratch, beside, ['commit', '-q', '-m', 'set pr.base on the branch']);

  const ghLog = join(dirname(scratch.bin), 'gh.log');
  plantStandInGh(scratch, ghLog);
  return { scratch, beside, ghLog };
}

let planted: Planted;
beforeAll(() => {
  planted = plantRepository();
});

/** The settings `rafa config show --sources` answers from `cwd`, by dotted key. */
function sourcesFrom(cwd: string): ReadonlyMap<string, ConfigShowSource> {
  const { scratch } = planted;
  const run = runRafa(scratch, cwd, ['config', 'show', '--sources', '--output=json']);
  expectExit(run, 0, scratch);
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: { settings?: readonly ConfigShowSource[] } } | undefined;
  if (result?.data?.settings === undefined) throw new Error(`config show answered no settings: ${run.stdout}`);
  return new Map(result.data.settings.map((setting) => [setting.key, setting]));
}

describe('rafa from a linked worktree with a tracked rafa.config.ts and no .rafa/config.yaml', () => {
  it('rafa release fragment reads the main checkout\'s release.enabled and writes the worktree\'s .changes/', () => {
    const { scratch, beside } = planted;

    const run = runRafa(scratch, beside, ['release', 'fragment', '--plan=linked-probe', '--level=none', '--title=Probe the worktree']);

    expectExit(run, 0, scratch);
    const written = join(beside, '.changes', 'linked-probe.md');
    expect(readFileSync(written, 'utf8')).toContain('Probe the worktree');
    // The worktree is the project root here, so the path is printed relative to it.
    expect(run.stdout.trim().split('\n')
      .at(-1)).toBe('.changes/linked-probe.md');
    expect(existsSync(join(scratch.repo, '.changes'))).toBe(false);
  }, RUN_TIMEOUT);

  it('rafa pr current reads the main checkout\'s pr.provider and asks the stand-in gh for the worktree\'s branch', () => {
    const { scratch, beside, ghLog } = planted;

    const run = runRafa(scratch, beside, ['pr', 'current']);

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(run.stdout.trim()).toBe(`#3 Stand-in beside${SEPARATOR}open${SEPARATOR}checks green${SEPARATOR}https://github.com/o/r/pull/3`);
    const firstCall = readFileSync(ghLog, 'utf8').split('\n')[0] ?? '';
    expect(firstCall).toContain(`pr list --state open --head ${BRANCH} `);
  }, RUN_TIMEOUT);

  it('reads a key the branch sets in its rafa.config.ts from the project layer, over the default', () => {
    const fromBeside = sourcesFrom(planted.beside).get('pr.base');
    const fromMain = sourcesFrom(planted.scratch.repo).get('pr.base');

    expect(fromBeside?.value).toBe(MODULE_BASE);
    expect(fromBeside?.layer).toBe('project');
    expect(fromBeside?.file).toBe(join(planted.beside, 'rafa.config.ts'));
    // The main checkout holds the module file the first commit tracked, which sets no key.
    expect(fromMain?.layer).toBe('default');
  }, RUN_TIMEOUT);

  it('reads a key set with rafa config set in the main checkout from the local layer', () => {
    const { scratch, beside } = planted;

    const set = runRafa(scratch, scratch.repo, ['config', 'set', `naming.branch=${SET_BRANCH_NAMING}`]);
    expectExit(set, 0, scratch);
    const setting = sourcesFrom(beside).get('naming.branch');

    expect(setting?.value).toBe(SET_BRANCH_NAMING);
    expect(setting?.layer).toBe('local');
    expect(setting?.file).toBe(join(scratch.repo, '.rafa', 'config.yaml'));
    expect(existsSync(join(beside, '.rafa', 'config.yaml'))).toBe(false);
  }, RUN_TIMEOUT);
});
