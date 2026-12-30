/**
 * What `rafa loop start` does under a `rafa.lock` that requires a hub,
 * spawned as `bun src/rafa.ts loop start` through `runRafa` in clones of a
 * bare `origin` under this file's temporary directory.
 *
 * Every clone stands on `main` and holds a plan and the claim on the plan's
 * issue, committed on the local `feat/<stub>` and not yet pushed. A run
 * that gets past the refusal under `--as-worktree` therefore pushes the
 * claim, adds the worktree, makes the tracker and calls the stand-in
 * `claude`. That is what an adopted clone and a clone with no lock are
 * each held to, and it is the control of the refused runs, which are held
 * to leaving none of it. The same goes for the device record under the
 * clone's HOME: a run that went through left one, linked to the store of
 * the main checkout and not to one in its worktree. The lock's own reading is tested beside its
 * module, `packages/rafa-run/src/start/adoption-refusal.ts`.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { branchName, planStub } from '@open-tomato/rafa/board/naming';
import { formatClaimMessage } from '@open-tomato/rafa/claims/record';
import { deviceRecordPath, readDeviceRecord } from '@open-tomato/rafa/device/record';
import { writeLockSection } from '@open-tomato/rafa/project/lock';
import { recordHubAdoption } from '@open-tomato/rafa/store';
import { readStoreDevices } from '@open-tomato/rafa/store/devices';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { createGitRunner } from '@open-tomato/rafa-pr/pr/index';

import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { expectExit, plantProjectConfig, runRafa } from './cli-capture.js';
import { hostToolDirs } from './stand-in-gh.js';

const CASE_TIMEOUT = { timeout: 90_000 };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-loop-start-adoption-')));
afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The issue the plan is for, its stub, and the branch its claim lives on. */
const ISSUE = 882;
const TITLE = 'Adopt before the loop';
const STUB = planStub(ISSUE, TITLE);
const BRANCH = branchName(ISSUE, TITLE);
const PLAN = `.rafa/plans/PLAN-${STUB}.md`;
const TRACKER = `.rafa/plans/PLAN_TRACKER-${STUB}.md`;
const START = ['loop', 'start', `--plan=${PLAN}`, '--as-worktree', '--no-ci-wait'];

const HUB_ID = '11111111-0000-4000-8000-000000000001';
const HUB_PROJECT = 'a'.repeat(40);
const STORE = 'store-adoption-5d20';

/** A session's whole answer: done, with nothing held back. */
const REPORT = [
  '```rafa:report',
  'status: done',
  'feedback: "the stand-in answered"',
  'findings: []',
  'skills_used: []',
  'blockers: []',
  'out_of_scope_bugs: []',
  '```',
  '',
].join('\n');

/** A clone, and the bare repository it pushes to. */
interface Clone extends ScratchRepo {
  readonly origin: string;
}

/** Runs git in `dir`, throwing what it said when it failed. */
function git(dir: string, ...args: string[]): string {
  const result = createGitRunner(dir)(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')} in a fixture step: ${result.stderr}`);
  return result.stdout.trim();
}

/** Gives the repository at `dir` an identity of its own. */
function identify(dir: string): void {
  git(dir, 'config', 'user.name', 'adoption');
  git(dir, 'config', 'user.email', 'adoption@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

/** Writes the stand-in `claude`: it logs its call and answers {@link REPORT}. */
function plantClaude(clone: ScratchRepo): void {
  const report = join(clone.bin, 'report.txt');
  writeFileSync(report, REPORT, 'utf8');
  const claude = join(clone.bin, 'claude');
  writeFileSync(claude, [
    '#!/bin/sh',
    'while read -r _line; do :; done',
    `echo called >> '${clone.callLog}'`,
    `cat '${report}'`,
    'exit 0',
    '',
  ].join('\n'), 'utf8');
  chmodSync(claude, 0o755);
}

/**
 * A clone on `main` with the plan, the stand-in `claude` and the claim
 * waiting on its local `feat/<stub>`, under a lock committed on `main`
 * that requires {@link HUB_ID} when `locked` says so. It holds no store.
 */
function plantClone(locked: boolean): Clone {
  const root = realpathSync(mkdtempSync(join(tempBase, 'clone-')));
  const origin = join(root, 'origin.git');
  const repo = join(root, 'repo');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  for (const dir of [home, bin]) mkdirSync(dir);

  git(root, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(root, 'clone', '--quiet', origin, repo);
  identify(repo);
  git(repo, 'checkout', '--quiet', '-B', 'main');
  writeFileSync(join(repo, '.gitignore'), '.rafa/\nprogress.txt\n', 'utf8');
  if (locked) writeLockSection(repo, 'hub', { id: HUB_ID, project: HUB_PROJECT, adoption: 'required' });
  git(repo, 'add', '--all');
  git(repo, 'commit', '--quiet', '-m', 'root');
  git(repo, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main');

  git(repo, 'checkout', '--quiet', '-b', BRANCH);
  git(repo, 'commit', '--quiet', '--allow-empty', '-m', formatClaimMessage({ action: 'claim', issue: ISSUE, store: STORE }));
  git(repo, 'checkout', '--quiet', 'main');

  plantProjectConfig(repo, 'pr:\n  provider: none\n');
  mkdirSync(join(repo, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(repo, PLAN), `# Plan: ${STUB}\n\n- [ ] Do the thing\n`, 'utf8');
  writeDismissed(home, NOTICE_IDS);

  const clone = { repo, home, bin, origin, callLog: join(root, 'calls.log'), path: [bin, ...hostToolDirs()].join(delimiter) };
  plantClaude(clone);
  return clone;
}

/** Mints the clone's store under {@link STORE}, the store that holds the waiting claim. */
function mintStore(clone: Clone): void {
  withSqliteStore(sqliteStorePath(clone.repo), 'write', true, () => undefined, {
    newStoreId: () => STORE,
    now: () => new Date('2026-12-30T08:00:00.000Z'),
  });
}

/** Joins the clone's store to {@link HUB_ID}. */
function adopt(clone: Clone): void {
  recordHubAdoption(sqliteStorePath(clone.repo), {
    hubId: HUB_ID,
    project: HUB_PROJECT,
    keyName: null,
    adoptedAt: new Date('2026-12-30T08:30:00.000Z'),
  });
}

/**
 * Everything a run could have left: each path of the clone outside `.git`
 * but the notice state a text run of any command writes, the refs of the
 * clone and of `origin`, the worktrees, and the store's bytes.
 */
function stateOf(clone: Clone): Readonly<Record<string, unknown>> {
  const store = sqliteStorePath(clone.repo);
  return {
    paths: (readdirSync(clone.repo, { recursive: true }) as string[])
      .filter((path) => path !== '.git' && !path.startsWith('.git/') && path !== '.rafa/status-seen.json')
      .sort(),
    refs: git(clone.repo, 'for-each-ref', '--format=%(refname) %(objectname)'),
    originRefs: git(clone.origin, 'for-each-ref', '--format=%(refname) %(objectname)'),
    worktrees: git(clone.repo, 'worktree', 'list', '--porcelain'),
    store: existsSync(store)
      ? Bun.hash(readFileSync(store)).toString()
      : null,
  };
}

/** Holds `run` to the one line of the refusal, and the clone to `before`. */
function expectRefused(run: CapturedRun, clone: Clone, before: Readonly<Record<string, unknown>>): void {
  expectExit(run, 1, clone);
  expect(run.stdout).toBe('');
  expect(run.stderr.trimEnd().split('\n')).toEqual([
    expect.stringMatching(/^❌ rafa\.lock requires the hub .*; no task was run\. .*rafa hub login <url>.*rafa hub adopt$/),
  ]);
  expect(stateOf(clone)).toEqual(before);
  expect(existsSync(clone.callLog)).toBe(false);
  expect(existsSync(deviceRecordPath(clone.home))).toBe(false);
}

/** Holds `run` to a run that went all the way: claim, worktree, tracker, session and device. */
function expectRan(run: CapturedRun, clone: Clone): void {
  const { stdout, stderr } = run;
  expectExit(run, 0, clone);
  expect(`${stdout}${stderr}`).not.toContain('requires the hub');
  expect(`${stdout}${stderr}`).toContain(`Pushed the claim on #${String(ISSUE)}`);
  expect(git(clone.origin, 'for-each-ref', '--format=%(refname)')).toContain(`refs/heads/${BRANCH}`);
  expect(existsSync(join(clone.repo, '.rafa', 'worktrees', STUB))).toBe(true);
  expect(readFileSync(join(clone.repo, TRACKER), 'utf8')).toContain('- [x] Do the thing');
  expect(existsSync(clone.callLog)).toBe(true);
  const deviceId = readDeviceRecord(clone.home)?.deviceId ?? 'none';
  expect([...readStoreDevices(clone.repo).values()]).toEqual([expect.objectContaining({ deviceId })]);
  expect(existsSync(join(clone.repo, '.rafa', 'worktrees', STUB, '.rafa', 'effort'))).toBe(false);
}

/** `HH:MM` two hours from now, so a run that waits for it outlives the spawn's own limit. */
function farOff(): string {
  const at = new Date(Date.now() + 2 * 60 * 60 * 1000);
  return [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':');
}

describe('loop start on a store not joined to the hub its lock requires', () => {
  it('refuses a clone with no store in one line, before the wait, and leaves no claim, worktree, tracker or store', () => {
    const clone = plantClone(true);
    const before = stateOf(clone);

    const run = runRafa(clone, clone.repo, [...START, `--start-at=${farOff()}`]);

    expectRefused(run, clone, before);
    expect(before['store']).toBeNull();
  }, CASE_TIMEOUT);

  it('refuses before a runtime is handed the run', () => {
    const clone = plantClone(true);
    const marker = join(clone.home, 'handed-over');
    const runtime = join(clone.home, 'cli.js');
    writeFileSync(runtime, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '');\n`, 'utf8');
    const words = [...START, `--runtime=${runtime}`];

    expectRefused(runRafa(clone, clone.repo, words), clone, stateOf(clone));
    expect(existsSync(marker)).toBe(false);

    // The control: the same words once the store is joined reach that runtime.
    adopt(clone);
    expectExit(runRafa(clone, clone.repo, words), 0, clone);
    expect(existsSync(marker)).toBe(true);
  }, CASE_TIMEOUT);

  it('leaves the claim its own store holds unpushed, and starts as usual once that store is joined', () => {
    const clone = plantClone(true);
    mintStore(clone);

    const before = stateOf(clone);
    expectRefused(runRafa(clone, clone.repo, START), clone, before);

    adopt(clone);
    expectRan(runRafa(clone, clone.repo, START), clone);
  }, CASE_TIMEOUT);
});

describe('loop start with no lock', () => {
  it('starts on a store joined to no hub', () => {
    const clone = plantClone(false);
    mintStore(clone);

    expectRan(runRafa(clone, clone.repo, START), clone);
  }, CASE_TIMEOUT);
});
