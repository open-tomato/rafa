/**
 * `rafa stretch base --merge` (`./base.ts`, #1770) read by a real git over
 * planted repositories: a bare `origin`, a teammate's clone that moves
 * `integration`, and a main checkout on `stretch/4` that is also the
 * project. Git and the main-checkout reading are the command's own; the
 * gates are a fake answering an exit code, and the directory the line runs
 * in is the case's. `./base.test.ts` holds the command's other cases over a
 * fake git.
 *
 * Controls: the clean merge moves the branch and origin through the same
 * plant the other cases read as unmoved, and its green gate sees the merge
 * the red one undoes. The conflict's checkout has fetched the moved branch
 * before the run, so every ref, the `origin/` ones included, must read the
 * same afterwards; the clean and red cases have not, so their merge shows
 * that the command fetches.
 */
import type { StretchBaseSeams } from './base.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { dispatchInProject, expectExit, plantProjectConfig } from '../../tests/cli-capture.js';

import { createStretchBaseCommand, defaultStretchBaseSeams } from './base.js';
import { stretchRecordPath } from './start.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-stretch-base-planted-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const STRETCH = 4;
const BRANCH = 'stretch/4';
const BEFORE_START = '2026-10-01T08:00:00Z';
const STARTED_AT = '2026-10-01T09:00:00.000Z';
const AFTER_START = '2026-10-01T10:00:00Z';

/** Runs a fixture's git step, committing at `date`, and answers its trimmed stdout; throws when it fails. */
function step(cwd: string, date: string, ...args: readonly string[]): string {
  const env = { ...process.env, ...gitIdentityEnv(), LC_ALL: 'C', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Writes `text` to `path` under `root`, making its folder. */
function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, 'utf8');
}

/** Commits `text` as `path` on the branch checked out in `cwd`, at `date`, and answers its sha. */
function commitFile(cwd: string, date: string, path: string, text: string): string {
  put(cwd, path, text);
  step(cwd, date, 'add', '--all');
  step(cwd, date, 'commit', '--quiet', '-m', `write ${path}`);
  return step(cwd, date, 'rev-parse', 'HEAD');
}

/** One planted stretch whose main checkout is the project. */
interface Planted {
  readonly project: PlantedProject;
  readonly origin: string;
  /** The commit `stretch/4` is at, pushed. */
  readonly before: string;
  /** The commit `integration` moved to. */
  readonly moved: string;
}

/**
 * Plants the stretch: `stretch/4` pushed one commit past `integration`,
 * changing `shared.txt`, then `integration` moved by one commit writing
 * `path`, which the checkout has not fetched. The checkout is clean.
 */
function plant(path: string): Planted {
  const caseDir = mkdtempSync(join(scope, 'case-'));
  const origin = join(caseDir, 'origin.git');
  const teammate = join(caseDir, 'teammate');
  const root = join(caseDir, 'checkout');
  const home = join(caseDir, 'home');
  mkdirSync(home);
  step(caseDir, BEFORE_START, 'init', '--quiet', '--bare', '--initial-branch=integration', origin);
  step(caseDir, BEFORE_START, 'clone', '--quiet', origin, teammate);
  step(teammate, BEFORE_START, 'switch', '--quiet', '-C', 'integration');
  put(teammate, '.gitignore', '.rafa/\n');
  commitFile(teammate, BEFORE_START, 'shared.txt', 'one\ntwo\nthree\n');
  step(teammate, BEFORE_START, 'push', '--quiet', 'origin', 'integration');

  step(caseDir, BEFORE_START, 'clone', '--quiet', origin, root);
  // The command's own merge commits here, under whatever configuration the machine holds.
  const settings = [
    ['user.name', 'rafa test'],
    ['user.email', 'rafa@example.test'],
    ['commit.gpgsign', 'false'],
    ['core.hooksPath', '/dev/null'],
    ['merge.ff', 'true'],
  ] as const;
  for (const [key, value] of settings) step(root, BEFORE_START, 'config', key, value);
  step(root, AFTER_START, 'switch', '--quiet', '-c', BRANCH);
  const before = commitFile(root, AFTER_START, 'shared.txt', 'one\nSTRETCH\nthree\n');
  step(root, AFTER_START, 'push', '--quiet', 'origin', BRANCH);
  const moved = commitFile(teammate, AFTER_START, path, 'one\nTEAMMATE\nthree\n');
  step(teammate, AFTER_START, 'push', '--quiet', 'origin', 'integration');

  plantProjectConfig(root, `version: 1\npr:\n  provider: gh\n  base: ${BRANCH}\n`);
  put(root, relative(root, stretchRecordPath(root, STRETCH)), JSON.stringify({
    stretch: STRETCH, branch: BRANCH, defaultBranch: 'integration', prBase: 'integration', startedAt: STARTED_AT,
  }));
  return { project: { root, home }, origin, before, moved };
}

/** What one run's fake gate was asked. */
interface GateCall {
  readonly line: string;
  readonly cwd: string;
  /** The commit checked out while the gate ran. */
  readonly head: string;
}

/** Runs the line as from `from`, every gate answering `gateExit`. */
async function merge(from: PlantedProject, gateExit = 0): Promise<{ run: CapturedRun; gates: readonly GateCall[] }> {
  const gates: GateCall[] = [];
  const seams: StretchBaseSeams = {
    ...defaultStretchBaseSeams(),
    cwd: () => from.root,
    runGate: async (argv, cwd) => {
      gates.push({ line: argv.join(' '), cwd, head: step(cwd, AFTER_START, 'rev-parse', 'HEAD') });
      return Promise.resolve(gateExit);
    },
  };
  const subject = { name: 'stretch', summary: 'stretches' };
  const run = await dispatchInProject(['stretch', 'base', '--merge'], [subject], [createStretchBaseCommand(seams)], from);
  return { run, gates };
}

/** Every file of `root` outside `.git`, by its path from `root`, with its text. */
function filesOf(root: string): Record<string, string> {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return Object.fromEntries(entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('.git/') && !path.endsWith('/.git'))
    .map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

/** Every ref of the repository at `dir`, with the commit it names. */
function refsOf(dir: string): string {
  return step(dir, AFTER_START, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)');
}

/** The checkout's every ref, its `HEAD`, its staged entries and its files, and origin's refs. */
function stateOf({ project, origin }: Planted) {
  const { root } = project;
  return {
    refs: refsOf(root),
    head: readFileSync(join(root, '.git', 'HEAD'), 'utf8'),
    index: step(root, AFTER_START, 'ls-files', '--stage'),
    files: filesOf(root),
    origin: refsOf(origin),
  };
}

/** The commit `stretch/4` of the repository at `dir` is at. */
function tipOf(dir: string): string {
  return step(dir, AFTER_START, 'rev-parse', `refs/heads/${BRANCH}`);
}

describe('rafa stretch base --merge over a planted repository (#1770)', () => {
  it('names the file of a conflict, exits 1 and leaves every ref, the index and the worktree unchanged', async () => {
    const planted = plant('shared.txt');
    const { root } = planted.project;
    step(root, AFTER_START, 'fetch', '--quiet', 'origin');
    const before = stateOf(planted);

    const { run, gates } = await merge(planted.project);

    expectExit(run, 1);
    expect(run.stderr).toContain(`origin/integration and ${BRANCH} conflict in:\n  shared.txt\n`);
    expect(gates).toEqual([]);
    expect(stateOf(planted)).toEqual(before);
    expect(existsSync(join(root, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(step(root, AFTER_START, 'status', '--porcelain')).toBe('');
  });

  it('is refused from a linked worktree, naming the main checkout, with nothing changed', async () => {
    const planted = plant('src/teammate.ts');
    const { root, home } = planted.project;
    const linked = join(root, '.rafa', 'worktrees', 'item');
    step(root, AFTER_START, 'worktree', 'add', '--quiet', '-b', 'feat/item', linked);
    const before = stateOf(planted);

    const { run, gates } = await merge({ root: linked, home });

    expectExit(run, 1);
    expect(run.stderr).toContain(`run it in the main checkout, ${root}:`);
    expect(run.stderr).toContain(`${linked} is another checkout. Nothing was run.`);
    expect(gates).toEqual([]);
    expect(stateOf(planted)).toEqual(before);
  });

  it('merges a moved default branch and pushes the stretch branch to origin once the gates are green', async () => {
    const planted = plant('src/teammate.ts');
    const { root } = planted.project;

    const { run, gates } = await merge(planted.project);

    expectExit(run, 0);
    const tip = tipOf(root);
    expect(step(root, AFTER_START, 'rev-list', '--parents', '-n', '1', tip)).toBe(`${tip} ${planted.before} ${planted.moved}`);
    expect(tipOf(planted.origin)).toBe(tip);
    expect(gates).toEqual([
      `bun test --changed=${planted.before}`,
      'bunx tsc --noEmit',
      'bunx eslint src/teammate.ts',
    ].map((line) => ({ line, cwd: root, head: tip })));
    expect(step(root, AFTER_START, 'status', '--porcelain')).toBe('');
  });

  it('puts the stretch branch back at its commit and leaves origin unchanged when a gate is red', async () => {
    const planted = plant('src/teammate.ts');
    const { root } = planted.project;
    const before = stateOf(planted);

    const { run, gates } = await merge(planted.project, 1);

    expectExit(run, 1);
    expect(run.stderr).toContain(`The merge was undone: ${BRANCH} is back at ${planted.before.slice(0, 7)} and nothing was pushed.`);
    // The gate ran over the merge, so there was one to undo.
    expect(gates.map((gate) => gate.line)).toEqual([`bun test --changed=${planted.before}`]);
    expect(gates[0]?.head).not.toBe(planted.before);
    expect(tipOf(root)).toBe(planted.before);
    const after = stateOf(planted);
    expect(after.origin).toBe(before.origin);
    expect({ head: after.head, index: after.index, files: after.files }).toEqual({
      head: before.head,
      index: before.index,
      files: before.files,
    });
    expect(step(root, AFTER_START, 'status', '--porcelain')).toBe('');
  });
});
