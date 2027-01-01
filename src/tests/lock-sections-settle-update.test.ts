/**
 * A format 2 `rafa.lock` under the two commands that write its `rafa`
 * section, and under a rafa from before the sections existed.
 *
 * One fixture repository holds a bare origin, a clone that lands a
 * fragment on `main` and the caller's clone as the project. `rafa release
 * settle` moves the lock in its release commit, the caller pulls it, and
 * `rafa update current` moves it once more in that checkout. After both,
 * the lock reads as format 2 and its `hub` and `project` sections hold the
 * bytes they were committed with.
 *
 * The reader of the older rafa is a fixture copy,
 * `./testdata/lock-reader-at-base.ts`.
 */
import type { PlantedProject } from './cli-capture.js';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { projectKeysDigest } from '@open-tomato/rafa/project/lock-project';
import { serializeFragment } from '@open-tomato/rafa/release/fragment';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { BOARD_LABELS } from '@open-tomato/rafa-board/board/setup';
import { createReleaseSettleCommand } from '@open-tomato/rafa-release/commands/release/settle';
import { parseProjectLock, readProjectLock, withLockSection } from '@open-tomato/rafa-release/project/lock';

import { createUpdateCurrentCommand } from '../commands/update/current.js';
import self from '../commands/update/self.js';
import { projectConfigText } from '../project/scaffold.js';

import { dispatchInProject, plantProjectConfig } from './cli-capture.js';
import {
  parseProjectLock as parseAtBase,
  ProjectLockError as ProjectLockErrorAtBase,
  readProjectLock as readAtBase,
} from './testdata/lock-reader-at-base.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-lock-sections-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The version the lock records when the repository is made. */
const COMMITTED = '0.4.0';
/** The version the settle folds the fragment into. */
const SETTLED = '0.4.1';
/** The installed rafa `update current` then brings the project to. */
const INSTALLED = '0.4.2';

/** What the base reader says of a format 2 lock. */
const NEWER_RAFA = 'rafa.lock is in lockfileVersion 2, and this rafa reads 1: a newer rafa wrote it';

const HUB = { id: '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c', project: '0123456789'.repeat(4), adoption: 'required' } as const;
const KEYS = { 'demo.limit': 3, 'demo.paths': ['a', 'b'] };
const PROJECT = { digest: projectKeysDigest(KEYS), keys: KEYS };

/** The two hub sections, spaced and ordered as no JSON round trip gives them back. */
const HUB_MEMBER = `"hub": {"adoption" :"${HUB.adoption}",\t"id": "${HUB.id}" , "project":"${HUB.project}"}`;
const PROJECT_MEMBER = `"project":{ "keys": { "demo.limit":3, "demo.paths": ["a",  "b"] },
      "digest": "${PROJECT.digest}" }`;

/** The format 2 lock at `version`, with `rafa` between the two hub sections. */
function lockAt(version: string): string {
  return `{ "lockfileVersion": 2,\n  ${HUB_MEMBER},\n  "rafa":  "${version}",\n\t${PROJECT_MEMBER}\n}\n`;
}

interface World {
  readonly origin: string;
  readonly project: PlantedProject;
  readonly git: (cwd: string, args: readonly string[]) => string;
}

/** The environment the setup git runs under, isolated from the operator's config. */
function isolatedEnv(home: string): Record<string, string> {
  return {
    PATH: process.env['PATH'] ?? '',
    HOME: home,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...gitIdentityEnv(),
    LC_ALL: 'C',
  };
}

/** A repository holding {@link lockAt} {@link COMMITTED} and one patch fragment, cloned as a project. */
function world(): World {
  const home = join(tempBase, 'home');
  const origin = join(tempBase, 'origin.git');
  const caller = join(tempBase, 'caller');
  const other = join(tempBase, 'other');
  mkdirSync(home);
  const git = (cwd: string, args: readonly string[]): string => execFileSync('git', [...args], { cwd, encoding: 'utf8', env: isolatedEnv(home), stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  git(tempBase, ['init', '-q', '--bare', '--initial-branch=main', origin]);
  git(tempBase, ['clone', '-q', origin, other]);
  writeFileSync(join(other, 'package.json'), `{\n\t"name": "@open-tomato/rafa",\n\t"version": "${COMMITTED}"\n}\n`);
  writeFileSync(join(other, 'CHANGELOG.md'), '# Changelog\n');
  writeFileSync(join(other, 'rafa.lock'), lockAt(COMMITTED));
  mkdirSync(join(other, '.changes'));
  writeFileSync(join(other, '.changes', 'rafa-1.md'), serializeFragment({ plan: 'rafa-1', title: 'a fix', level: 'patch', package: null, notes: ['- Loop: a line'] }));
  git(other, ['add', '-A']);
  git(other, ['commit', '-q', '-m', 'first']);
  git(other, ['push', '-q', 'origin', 'main']);

  git(tempBase, ['clone', '-q', origin, caller]);
  const settings: readonly (readonly [string, string])[] = [['user.name', 'rafa settle'], ['user.email', 'settle@example.invalid'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false'], ['core.hooksPath', join(tempBase, 'no-hooks')]];
  for (const [key, value] of settings) git(caller, ['config', key, value]);
  plantProjectConfig(caller, `${projectConfigText()}release:\n  moveLock: true\n`);
  return { origin, project: { root: caller, home }, git };
}

/** `rafa release settle` in the caller's clone, delivering by push. */
function settle(w: World): ReturnType<typeof dispatchInProject> {
  const scratchRoot = join(tempBase, 'scratch');
  mkdirSync(scratchRoot);
  return dispatchInProject(['release', 'settle'], [{ name: 'release', summary: 'releases' }], [createReleaseSettleCommand({ scratchRoot })], w.project);
}

/** `rafa update current --yes` there, on a board that holds every label. */
function updateCurrent(w: World): ReturnType<typeof dispatchInProject> {
  const labels = BOARD_LABELS.map((label) => `${label.name}\n`).join('');
  const command = createUpdateCurrentCommand({
    installed: INSTALLED,
    openGh: () => () => Promise.resolve({ ok: true, stdout: labels, stderr: '' }),
    readRemote: () => 'https://github.com/open-tomato/demo.git',
    isTerminal: () => false,
    openPrompter: () => {
      throw new Error('--yes asks nothing');
    },
    lockRootOf: (root) => root,
  });
  return dispatchInProject(['update', 'current', '--yes'], [{ name: 'update', summary: 'updates' }], [command, self], w.project);
}

describe('a format 2 rafa.lock under release settle and then update current', () => {
  let w: World;
  let settled = { exitCode: null as number | null, lock: '' };
  let updated = { exitCode: null as number | null, lock: '' };

  beforeAll(async () => {
    w = world();
    const first = await settle(w);
    w.git(w.project.root, ['pull', '-q', '--ff-only', 'origin', 'main']);
    settled = { exitCode: first.exitCode, lock: readFileSync(join(w.project.root, 'rafa.lock'), 'utf8') };
    const second = await updateCurrent(w);
    updated = { exitCode: second.exitCode, lock: readFileSync(join(w.project.root, 'rafa.lock'), 'utf8') };
  });

  it('settles the release, moving rafa alone in the lock', () => {
    expect(settled.exitCode).toBe(0);
    expect(w.git(w.origin, ['log', '-1', '--format=%s', 'main'])).toBe(`chore: release ${SETTLED}`);
    expect(settled.lock).toBe(lockAt(SETTLED));
  });

  it('then updates the project, moving rafa alone again', () => {
    expect(updated.exitCode).toBe(0);
    expect(updated.lock).toBe(lockAt(INSTALLED));
  });

  it('leaves a valid format 2 lock with both hub sections unchanged', () => {
    expect(readProjectLock(w.project.root)).toEqual({ lockfileVersion: 2, rafa: INSTALLED, hub: HUB, project: PROJECT });
    expect(parseProjectLock(updated.lock).project?.digest).toBe(projectKeysDigest(KEYS));
    expect(updated.lock).toContain(HUB_MEMBER);
    expect(updated.lock).toContain(PROJECT_MEMBER);
  });

  it('leaves a lock the reader at the base refuses, saying a newer rafa wrote it', () => {
    expect(() => readAtBase(w.project.root)).toThrow(ProjectLockErrorAtBase);
    expect(() => readAtBase(w.project.root)).toThrow(NEWER_RAFA);
  });
});

describe('the lock reader at the base', () => {
  it('refuses a format 2 lock holding one section alone, as the writer in core makes it', () => {
    const hubOnly = withLockSection(null, 'hub', HUB);

    expect(() => parseAtBase(hubOnly)).toThrow(NEWER_RAFA);
  });

  it('control: reads the format 1 lock the writer in core makes', () => {
    expect(parseAtBase(withLockSection(null, 'rafa', COMMITTED))).toEqual({ lockfileVersion: 1, rafa: COMMITTED });
  });
});
