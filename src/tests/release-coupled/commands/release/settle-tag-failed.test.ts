/**
 * `rafa release settle` driven over a push that lands and whose tag then
 * fails, with a warning from the project refresh: what text prints and in
 * which order, what json writes, and the json fields of a settle that
 * succeeds.
 *
 * The tag fails because the bare origin's `update` hook refuses every ref
 * under `refs/tags/`, so the release commit reaches `main` and the tag does
 * not reach origin. The refusal goes to stderr and the rest to stdout, so
 * both streams write into one list here: the order between them is read off
 * that list. The control is the same world with no hook, which tags and
 * exits 0.
 */
import type { PlantedProject } from '../../../cli-capture.js';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { Fragment } from '@open-tomato/rafa/release/fragment';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { ReleaseSettleSeams } from '@open-tomato/rafa-release/commands/release/settle';

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { serializeFragment } from '@open-tomato/rafa/release/fragment';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { createReleaseSettleCommand } from '@open-tomato/rafa-release/commands/release/settle';

import { dispatch } from '../../../../cli/dispatch.js';
import { projectConfigText } from '../../../../project/scaffold.js';
import { eventsOf, plantProjectConfig } from '../../../cli-capture.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-release-settle-tag-failed-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How many worlds this file has made, so each gets its own directories. */
let worldCount = 0;

/** The manifest on `main`. */
const MANIFEST = '{\n\t"name": "demo",\n\t"version": "0.4.0"\n}\n';

/** The changelog on `main`. */
const CHANGELOG = '# Changelog\n\n## 0.4.0 — 2026-08-01, older\n\n- Loop: old line\n';

/** Tagging under `settle`, and a project to refresh, so both a tag and a warning can happen. */
const CONFIG = 'release:\n  tag: settle\nboard:\n  project:\n    number: 6\n';

/** The warning the stand-in refresh answers. */
const WARNING = 'The project\'s field "Rank" was skipped.';

/** An `update` hook refusing every tag, so a branch push lands and a tag push does not. */
const REFUSE_TAGS_HOOK = '#!/bin/sh\ncase "$1" in refs/tags/*) echo "tags are refused here" >&2; exit 1 ;; esac\nexit 0\n';

/** A bare origin and the caller's clone as a project, with one fragment waiting on `main`. */
interface World {
  readonly project: PlantedProject;
  readonly scratchRoot: string;
  /** The commit on origin's `main` that added the fragment. */
  readonly added: string;
  /** Runs git in origin, answering stdout trimmed. */
  readonly originGit: (args: readonly string[]) => string;
}

/** Builds a {@link World}; origin refuses tags when `refusesTags` says so. */
function world(refusesTags: boolean): World {
  worldCount += 1;
  const dir = join(tempBase, `world-${String(worldCount)}`);
  const home = join(dir, 'home');
  const origin = join(dir, 'origin.git');
  const caller = join(dir, 'caller');
  const other = join(dir, 'other');
  const scratchRoot = join(dir, 'scratch');
  for (const path of [home, scratchRoot]) mkdirSync(path, { recursive: true });
  const env = {
    PATH: process.env['PATH'] ?? '',
    HOME: home,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...gitIdentityEnv(),
    LC_ALL: 'C',
  };
  const git = (cwd: string, args: readonly string[]): string => execFileSync('git', [...args], { cwd, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  git(dir, ['init', '-q', '--bare', '--initial-branch=main', origin]);
  git(dir, ['clone', '-q', origin, other]);
  const fragment: Fragment = { plan: 'rafa-9', title: 'title of rafa-9', level: 'minor', package: null, notes: ['- Loop: a line'] };
  const files = { 'package.json': MANIFEST, 'CHANGELOG.md': CHANGELOG, '.changes/rafa-9.md': serializeFragment(fragment) };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(other, path)), { recursive: true });
    writeFileSync(join(other, path), text);
  }
  git(other, ['add', '-A']);
  git(other, ['commit', '-q', '-m', 'first']);
  git(other, ['push', '-q', 'origin', 'main']);
  const added = git(origin, ['rev-parse', 'main']);

  git(dir, ['clone', '-q', origin, caller]);
  const settings: readonly (readonly [string, string])[] = [['user.name', 'rafa settle'], ['user.email', 'settle@example.invalid'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false'], ['core.hooksPath', join(dir, 'no-hooks')]];
  for (const [key, value] of settings) {
    git(caller, ['config', key, value]);
  }
  plantProjectConfig(caller, `${projectConfigText()}${CONFIG}`);

  if (refusesTags) {
    const hook = join(origin, 'hooks', 'update');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, REFUSE_TAGS_HOOK);
    chmodSync(hook, 0o755);
    git(origin, ['config', 'core.hooksPath', join(origin, 'hooks')]);
  }
  return { project: { root: caller, home }, scratchRoot, added, originGit: (args) => git(origin, args) };
}

/** The refresh seams: `gh` answers `commit` with merged pull request #30 closing #21, and the refresh warns. */
function projectSeams(commit: string): ReleaseSettleSeams {
  const pull = { number: 30, state: 'MERGED', baseRefName: 'main', body: 'Closes #21', mergeCommit: { oid: commit }, closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [] } };
  const answer = { data: { repository: { nameWithOwner: 'open-tomato/demo', c0: { associatedPullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull] } } } } };
  const gh: GhRunner = () => Promise.resolve({ ok: true, stdout: JSON.stringify(answer), stderr: '' });
  return {
    gh: () => gh,
    refresh: () => Promise.resolve({ kind: 'skipped', reason: 'no-issues', warnings: [WARNING] }),
  };
}

/** One run: the exit code, stdout alone, and both streams in the order they were written. */
interface Run {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly both: string;
}

/** Dispatches `rafa release settle` with `words` in the world's caller. */
async function settle(w: World, words: readonly string[] = []): Promise<Run> {
  const both: string[] = [];
  const out: string[] = [];
  const stream = (also: string[] | null): OutputStream => ({
    write: (chunk) => {
      both.push(String(chunk));
      also?.push(String(chunk));
      return true;
    },
  });
  const command = createReleaseSettleCommand({ scratchRoot: w.scratchRoot, ...projectSeams(w.added) });
  const { exitCode } = await dispatch(['release', 'settle', ...words], {
    registry: createCommandRegistry({ subjects: [{ name: 'release', summary: 'releases' }], commands: [command] }),
    env: {},
    stdout: stream(out),
    stderr: stream(null),
    now: () => new Date('2026-09-15T12:00:00.000Z'),
    cwd: w.project.root,
    home: w.project.home,
  });
  return { exitCode, stdout: out.join(''), both: both.join('') };
}

/** Where `text` starts in `output`, failing the case when it is not there. */
function positionOf(output: string, text: string): number {
  expect(output).toContain(text);
  return output.indexOf(text);
}

/** The terminal result event of a json run. */
function resultEventOf(stdout: string): Record<string, unknown> {
  return eventsOf(stdout).at(-1) as unknown as Record<string, unknown>;
}

describe('rafa release settle, a push that lands and whose tag then fails, with a project warning', () => {
  it('prints the reading, then the warning, then the refusal in text, exiting 1', async () => {
    const w = world(true);

    const run = await settle(w);

    expect(run.exitCode).toBe(1);
    const reading = positionOf(run.both, 'Strategy: semver-by-level');
    const pushed = positionOf(run.both, '✅ Pushed "chore: release 0.5.0"');
    const warned = positionOf(run.both, `warn: ${WARNING}`);
    const refused = positionOf(run.both, '❌ ');
    expect(reading).toBeLessThan(pushed);
    expect(pushed).toBeLessThan(warned);
    expect(warned).toBeLessThan(refused);
    expect(run.both.slice(refused)).toContain('v0.5.0');
    expect(run.stdout).not.toContain('❌');
    // The push landed and the tag did not.
    expect(w.originGit(['log', '-1', '--format=%s', 'main'])).toBe('chore: release 0.5.0');
    expect(w.originGit(['tag', '--list'])).toBe('');
  });

  it('writes the warning first in json, then a result with ok false, the error and the lines, ref and branch', async () => {
    const w = world(true);

    const run = await settle(w, ['--output=json']);

    expect(run.exitCode).toBe(1);
    const events = eventsOf(run.stdout) as unknown as readonly Record<string, unknown>[];
    // The `start` record opens every run; the warning is the first one the command writes.
    expect(events.map((event) => event['type'])).toEqual(['start', 'log', 'result']);
    expect(events[1]).toMatchObject({ level: 'warn', message: WARNING });
    const result = resultEventOf(run.stdout);
    expect(result['type']).toBe('result');
    expect(result['ok']).toBe(false);
    expect(JSON.stringify(result['error'])).toContain('v0.5.0');
    const data = result['data'] as { lines: readonly string[]; ref: string; branch: string };
    expect(data.ref).toBe('origin/main');
    expect(data.branch).toBe('main');
    expect(data.lines[0]).toBe('Strategy: semver-by-level');
    expect(data.lines.at(-1)).toStartWith('✅ Pushed "chore: release 0.5.0"');
  });
});

describe('rafa release settle, the json result of a settle that succeeds', () => {
  it('keeps the fields it has today, with ref and branch, and carries no error', async () => {
    const w = world(false);

    const run = await settle(w, ['--output=json']);

    expect(run.exitCode).toBe(0);
    const result = resultEventOf(run.stdout);
    expect(result['ok']).toBe(true);
    expect(result).not.toHaveProperty('error');
    const data = result['data'] as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual([
      'branch',
      'delivered',
      'delivery',
      'dryRun',
      'exitCode',
      'lines',
      'next',
      'problem',
      'project',
      'reading',
      'ref',
      'tag',
    ]);
    expect(data).toMatchObject({ dryRun: false, delivery: 'push', exitCode: 0, problem: null, ref: 'origin/main', branch: 'main' });
    expect(data['tag']).toMatchObject({ outcome: 'tagged', tags: ['v0.5.0'] });
    expect(data['project']).toMatchObject({ pullRequests: [30], issues: [21], warnings: [WARNING] });
    expect(data['lines']).toContain('Version: 0.4.0 → 0.5.0');
    expect(data['next']).toHaveLength(1);
  });
});
