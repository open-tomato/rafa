/**
 * Tests for `rafa moves propose [<base>]` (`src/commands/moves/propose.ts`),
 * dispatched over a registry holding that command alone, inside a scratch
 * repository with a scratch home. What counts as a rename and as one entry
 * is held in `src/moves/propose.test.ts`; these cases hold the words, the
 * base, the version, the record, the result and the exit codes.
 *
 * The runner is the command's own, over the environment of the suite, so
 * the git config of the host is read. Each case writes text no two files
 * share, which pairs a renamed file with itself under any of them.
 */
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { configFilePath, moveEntries } from '@open-tomato/rafa/core/config';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { dispatchInProject, eventsOf, plantProject, plantProjectConfig } from '../../tests/cli-capture.js';

import command, { createMovesProposeCommand, MOVES_PROPOSE_USAGE } from './propose.js';

/** The subject the command is dispatched under. */
const SUBJECTS = [{ name: 'moves', summary: 'the moves' }];

let scope = '';
let project: PlantedProject = { root: '', home: '' };

beforeEach(() => {
  scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-moves-propose-')));
  project = plantProject(scope, '');
});

afterEach(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** Runs git in the project and answers what it printed. */
function git(...args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd: project.root,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', HOME: project.home, GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
  }).trim();
}

/** Writes `text` at `path` of the project. */
function write(path: string, text: string): void {
  mkdirSync(dirname(join(project.root, path)), { recursive: true });
  writeFileSync(join(project.root, path), text);
}

/** Commits the whole tree and answers the sha. */
function commit(): string {
  git('add', '--all');
  git('commit', '--quiet', '--allow-empty', '-m', 'a commit');
  return git('rev-parse', 'HEAD');
}

/** Makes the project a repository at version 1.4.2, `branch` holding `paths`, with `work` checked out from it. Answers its sha. */
function plantRepository(branch: string, ...paths: readonly string[]): string {
  git('init', '--quiet', `--initial-branch=${branch}`);
  write('package.json', '{ "name": "acme", "version": "1.4.2" }\n');
  for (const path of paths) write(path, Array.from({ length: 10 }, (_, at) => `${path} line ${String(at)}\n`).join(''));
  const sha = commit();
  git('switch', '--quiet', '--create', 'work');
  return sha;
}

/** Renames `from` to `to` and commits it. */
function rename(from: string, to: string): void {
  mkdirSync(dirname(join(project.root, to)), { recursive: true });
  git('mv', '--', from, to);
  commit();
}

/** Runs `rafa moves propose` in the project. */
async function propose(...words: readonly string[]): Promise<CapturedRun> {
  return dispatchInProject(['moves', 'propose', ...words], SUBJECTS, [command], project);
}

/** The entry suggested for a move of `from` to `to` in the project of {@link plantRepository}. */
function entry(from: string, to: string): Readonly<Record<string, string>> {
  return { old: from, new: to, kind: 'path', validFrom: '0.0.0', validTo: '1.5.0', owner: '', expires: '2.0.0' };
}

/** The entries printed in text, each read back from its line. */
function printed({ stdout }: CapturedRun): readonly unknown[] {
  return stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as unknown);
}

/** The data of the terminal result, and the exit code. */
function resultOf({ exitCode, stdout }: CapturedRun): { readonly exitCode: number | null; readonly data: unknown } {
  const results = eventsOf(stdout).filter((event) => event.type === 'result');
  expect(results).toHaveLength(1);
  const [result] = results;
  return { exitCode, data: result?.type === 'result'
    ? result.data
    : null };
}

describe('what moves propose prints', () => {
  test('one renamed folder and one renamed file, an entry on a line each, the words around them', async () => {
    const base = plantRepository('main', 'docs/a.md', 'docs/b.md', 'my notes.md');
    git('mv', 'docs', 'guide');
    rename('my notes.md', 'my "notes".md');

    const run = await propose('main');

    expect({ exitCode: run.exitCode, stderr: run.stderr }).toEqual({ exitCode: 0, stderr: '' });
    expect(run.stdout).toBe([
      `2 moves since ${base}, the last commit shared with main:`,
      '{ "old": "docs", "new": "guide", "kind": "path", "validFrom": "0.0.0", "validTo": "1.5.0", "owner": "", "expires": "2.0.0" }',
      '{ "old": "my notes.md", "new": "my \\"notes\\".md", "kind": "path", "validFrom": "0.0.0", "validTo": "1.5.0", "owner": "", "expires": "2.0.0" }',
      'Fill in owner, who answers for the move. The config refuses an entry without one.',
      'The versions are suggestions: check validFrom, validTo and expires against the releases of this project.',
      'To keep an entry, paste it into the list of moves in the project\'s config: after "- " in YAML, with a comma between two in TypeScript.',
      'Nothing was written.',
      '',
    ].join('\n'));
    expect(printed(run)).toEqual([entry('docs', 'guide'), entry('my notes.md', 'my "notes".md')]);
  });

  test('one rename is one move, and a line break in a name stays inside its line', async () => {
    const base = plantRepository('main', 'a\nb.md');
    rename('a\nb.md', 'c.md');

    const run = await propose('main');

    expect(run.stdout).toStartWith(`1 move since ${base}, `);
    expect(printed(run)).toEqual([entry('a\nb.md', 'c.md')]);
  });

  test('no rename is an answer with exit code 0 in both modes', async () => {
    const base = plantRepository('main', 'a.md');
    write('new.md', 'new\n');
    commit();

    const text = await propose('main');
    const json = resultOf(await propose('main', '--output=json'));

    expect({ exitCode: text.exitCode, stderr: text.stderr }).toEqual({ exitCode: 0, stderr: '' });
    expect(text.stdout).toStartWith(`Nothing to propose. Since ${base}, the last commit shared with main, `);
    expect(text.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(json).toEqual({ exitCode: 0, data: { base: 'main', mergeBase: base, entries: [] } });
  });

  test('json mode ends on the base, the merge base and the entries, with none of the words', async () => {
    const mergeBase = plantRepository('main', 'a.md');
    rename('a.md', 'b.md');

    const run = await propose('main', '--output=json');

    expect(resultOf(run)).toEqual({ exitCode: 0, data: { base: 'main', mergeBase, entries: [entry('a.md', 'b.md')] } });
    expect(run.stdout).not.toContain('Nothing was written');
  });

  test('nothing in the project changes', async () => {
    plantRepository('main', 'a.md');
    rename('a.md', 'b.md');
    const config = readFileSync(configFilePath(project.root), 'utf8');

    await propose('main');

    expect(git('status', '--porcelain')).toBe('');
    expect(readFileSync(configFilePath(project.root), 'utf8')).toBe(config);
  });
});

describe('what moves propose reads', () => {
  test('pr.base when no base is typed, and the typed one over it', async () => {
    plantProjectConfig(project.root, 'pr:\n  base: trunk\n');
    const trunk = plantRepository('trunk', 'a.md', 'b.md');
    rename('a.md', 'one.md');
    git('branch', 'half');
    rename('b.md', 'two.md');

    expect(resultOf(await propose('--output=json')).data)
      .toEqual({ base: 'trunk', mergeBase: trunk, entries: [entry('a.md', 'one.md'), entry('b.md', 'two.md')] });
    expect(resultOf(await propose('half', '--output=json')).data)
      .toEqual({ base: 'half', mergeBase: git('rev-parse', 'half'), entries: [entry('b.md', 'two.md')] });
  });

  test('the branch origin/HEAD names when pr.base is not set, found on origin alone', async () => {
    const trunk = plantRepository('trunk', 'a.md');
    git('update-ref', 'refs/remotes/origin/trunk', trunk);
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    git('branch', '--delete', '--force', 'trunk');
    rename('a.md', 'b.md');

    expect(resultOf(await propose('--output=json')).data)
      .toEqual({ base: 'trunk', mergeBase: trunk, entries: [entry('a.md', 'b.md')] });
  });

  test('the project\'s moves, whose renames are left out', async () => {
    plantProjectConfig(project.root, 'moves:\n  - { "old": "a.md", "new": "b.md", "kind": "path", "validFrom": "0.1.0", "validTo": "1.5.0", "owner": "docs", "expires": "2.0.0" }\n');
    plantRepository('main', 'a.md', 'c.md');
    rename('a.md', 'b.md');

    expect((await propose('main')).stdout).toStartWith('Nothing to propose.');
    rename('c.md', 'd.md');
    expect(printed(await propose('main'))).toEqual([entry('c.md', 'd.md')]);
  });

  test('a printed entry is one the config refuses for its owner alone, and takes with one', async () => {
    plantRepository('main', 'a.md');
    rename('a.md', 'b.md');

    const [found] = printed(await propose('main'));
    const read = (owner: string): ReturnType<typeof moveEntries> => (
      moveEntries([{ ...found as object, owner }], { label: 'moves', key: 'moves' })
    );

    expect(read('').problems).toHaveLength(1);
    expect(read('').problems[0]).toContain('owner');
    expect(read('docs').problems).toEqual([]);
  });

  test('a project with no version is counted from 0.0.0, with no warning', async () => {
    plantProjectConfig(project.root, 'release:\n  versionFile: absent.json\n');
    plantRepository('main', 'a.md');
    rename('a.md', 'b.md');

    const run = await propose('main');

    expect(run.stdout).not.toContain('warn: ');
    expect(printed(run)).toEqual([{ ...entry('a.md', 'b.md'), validTo: '0.1.0', expires: '1.0.0' }]);
  });

  test('tags git cannot list, which is a warning beside the entries', async () => {
    plantProjectConfig(project.root, 'release:\n  versionFile: absent.json\n');
    plantRepository('main', 'a.md');
    rename('a.md', 'b.md');
    const untagged = createMovesProposeCommand((root) => (args) => args[0] === 'tag'
      ? { ok: false, stdout: '', stderr: 'fatal: planted\n' }
      : createGitRunner(root)(args));

    const run = await dispatchInProject(['moves', 'propose', 'main'], SUBJECTS, [untagged], project);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toStartWith('warn: the versions are counted from 0.0.0, since the tags could not be listed: fatal: planted');
    expect(printed(run)).toEqual([{ ...entry('a.md', 'b.md'), validTo: '0.1.0', expires: '1.0.0' }]);
  });
});

describe('what moves propose refuses, with exit code 1', () => {
  /** Expects `run` refused on one line holding each of `parts`, with nothing on stdout. */
  function expectRefusal({ exitCode, stdout, stderr }: CapturedRun, ...parts: readonly string[]): void {
    expect({ exitCode, stdout, lines: stderr.trimEnd().split('\n').length }).toEqual({ exitCode: 1, stdout: '', lines: 1 });
    expect(stderr).toStartWith('❌ rafa moves propose: ');
    for (const part of parts) expect(stderr).toContain(part);
  }

  test('a base nothing has the name of', async () => {
    plantRepository('main', 'a.md');
    expectRefusal(await propose('nowhere'), 'no branch, tag or commit is named "nowhere"', MOVES_PROPOSE_USAGE);
  });

  test('a base git would read as an option, typed after -- or set as pr.base', async () => {
    plantRepository('main', 'a.md');
    expectRefusal(await propose('--', '--all'), 'the base "--all" opens with "-"');
    plantProjectConfig(project.root, 'pr:\n  base: "-x"\n');
    expectRefusal(await propose(), 'the base "-x" opens with "-"');
  });

  test('a base that shares no commit with HEAD', async () => {
    plantRepository('main', 'a.md');
    git('switch', '--quiet', '--orphan', 'other');
    // The switch took the tracked config away, and with it the project.
    plantProjectConfig(project.root, '');
    commit();
    expectRefusal(await propose('main'), '"main" and HEAD share no commit');
  });

  test('a project outside git, with what git said and no second warning', async () => {
    expectRefusal(await propose('main'), 'git could not compare HEAD with "main": ', 'not a git repository');
  });

  test('two bases, naming the usage', async () => {
    plantRepository('main', 'a.md');
    const run = await propose('main', 'work');
    expect({ exitCode: run.exitCode, stdout: run.stdout }).toEqual({ exitCode: 1, stdout: '' });
    expect(run.stderr).toContain(`Expected at most one argument, got 2: main work\nUsage: ${MOVES_PROPOSE_USAGE}`);
  });

  test('in json mode too, as a failed result', async () => {
    plantRepository('main', 'a.md');
    const run = await propose('nowhere', '--output=json');
    expect(run.exitCode).toBe(1);
    expect(eventsOf(run.stdout).at(-1)).toMatchObject({ type: 'result', ok: false });
  });
});

describe('what moves propose declares', () => {
  test('one base that may be left out, text and json, and no spends', () => {
    expect(command.args.map((arg) => arg.name)).toEqual(['base']);
    expect(command.outputs).toEqual(['text', 'json']);
    expect(command.spends).toBeUndefined();
    expect(command.needsProject).not.toBe(false);
  });
});
