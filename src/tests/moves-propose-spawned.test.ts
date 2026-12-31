/**
 * `rafa moves propose` as a person runs it: `bun src/rafa.ts` spawned over
 * a scratch repository under a scratch HOME, its config read by the real
 * loader. What counts as a rename and as one entry is held in
 * `src/moves/propose.test.ts`, and the command's words and refusals in
 * `src/commands/moves/propose.test.ts`; these cases hold what only the
 * whole program answers: that a run changes nothing in the tree or in any
 * config file, and that a printed entry is one the project's config takes
 * once its `owner` is filled in.
 *
 * Each repository holds the `.gitignore` block `rafa init` writes, so what
 * the dispatcher itself leaves under `.rafa/` is ignored as it is in a
 * project of a person's.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { writeTrackingGitignore } from '../project/gitignore.js';
import { projectConfigText } from '../project/scaffold.js';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

/** How long one case may take: a spawned run is under a second alone. */
const CASE_TIMEOUT_MS = 60_000;

/** This suite's own temporary directory, removed once every case has run. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-moves-propose-spawned-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** Runs git in the repository and answers what it printed. */
function git(scratch: ScratchRepo, ...args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd: scratch.repo,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: scratch.home,
      GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
    },
  });
}

/** Writes `text` at `path`, making its folders. */
function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Ten lines no other path of a repository shares, so git pairs a renamed file with itself. */
function textOf(path: string): string {
  return Array.from({ length: 10 }, (_, at) => `${path} line ${String(at)}\n`).join('');
}

/** Commits the whole tree and answers the sha. */
function commit(scratch: ScratchRepo): string {
  git(scratch, 'add', '--all');
  git(scratch, 'commit', '--quiet', '-m', 'a commit');
  return git(scratch, 'rev-parse', 'HEAD').trim();
}

/** A scratch project at version 1.4.2 whose `main` holds `paths`, with `work` checked out from it. Answers it and the sha. */
function plantRepository(...paths: readonly string[]): { readonly scratch: ScratchRepo; readonly base: string } {
  const scratch = plantScratchRepo(tempBase);
  git(scratch, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  writeTrackingGitignore(scratch.repo, { trackingSpecs: false, trackingPlans: false, trackingAll: false });
  write(join(scratch.repo, 'package.json'), '{ "name": "acme", "version": "1.4.2" }\n');
  for (const path of paths) write(join(scratch.repo, path), textOf(path));
  const base = commit(scratch);
  git(scratch, 'switch', '--quiet', '--create', 'work');
  return { scratch, base };
}

/** Renames `from` to `to`, making the folder it goes into, and commits it. */
function rename(scratch: ScratchRepo, from: string, to: string): void {
  mkdirSync(dirname(join(scratch.repo, to)), { recursive: true });
  git(scratch, 'mv', '--', from, to);
  commit(scratch);
}

/** Runs `rafa moves propose` in the repository, expecting exit code `code`. */
function propose(scratch: ScratchRepo, words: readonly string[], code = 0): CapturedRun {
  const run = runRafa(scratch, scratch.repo, ['moves', 'propose', ...words]);
  expectExit(run, code, scratch);
  return run;
}

/** The lines of a text run that are printed entries. */
function entryLines({ stdout }: CapturedRun): readonly string[] {
  return stdout.split('\n').filter((line) => line.startsWith('{'));
}

/** The entries of a text run, each read back from its line. */
function printed(run: CapturedRun): readonly unknown[] {
  return entryLines(run).map((line) => JSON.parse(line) as unknown);
}

/** The entry suggested for a move of `from` to `to` in the project of {@link plantRepository}. */
function entry(from: string, to: string): Readonly<Record<string, string>> {
  return { old: from, new: to, kind: 'path', validFrom: '0.0.0', validTo: '1.5.0', owner: '', expires: '2.0.0' };
}

/** Every config file of the project and of the home, and the manifest, by path, with its text. */
function configFiles(scratch: ScratchRepo): Readonly<Record<string, string>> {
  const found = [scratch.repo, scratch.home].flatMap((root) => (
    [...new Bun.Glob('**/{*config*,package.json}').scanSync({ cwd: root, dot: true })]
      .filter((path) => !path.startsWith('.git/'))
      .map((path) => join(root, path))
  ));
  return Object.fromEntries(found.sort().map((path) => [path, readFileSync(path, 'utf8')]));
}

describe('rafa moves propose, spawned', () => {
  test('one renamed folder is one entry, and neither git status nor a config file changes', () => {
    const { scratch } = plantRepository('docs/a.md', 'docs/b.md', 'other.md');
    rename(scratch, 'docs', 'guide');
    write(join(scratch.repo, '.rafa', 'config.local.yaml'), 'device:\n  name: scratch\n');
    write(join(scratch.home, '.rafa', 'config.yaml'), 'version: 1\n');
    // Uncommitted work, so the status compared is not an empty one.
    write(join(scratch.repo, 'other.md'), 'edited\n');
    write(join(scratch.repo, 'untracked.md'), 'new\n');
    const status = git(scratch, 'status', '--porcelain');
    const configs = configFiles(scratch);

    const run = propose(scratch, ['main']);

    expect(printed(run)).toEqual([entry('docs', 'guide')]);
    expect(status).toContain('untracked.md');
    expect(git(scratch, 'status', '--porcelain')).toBe(status);
    expect(Object.keys(configs)).toEqual(expect.arrayContaining([
      join(scratch.repo, '.rafa', 'config.yaml'),
      join(scratch.repo, '.rafa', 'config.local.yaml'),
      join(scratch.home, '.rafa', 'config.yaml'),
      join(scratch.repo, 'package.json'),
    ]));
    expect(configFiles(scratch)).toEqual(configs);
  }, CASE_TIMEOUT_MS);

  test('beside a copy and an unrelated deleted and added pair, only the rename is printed', () => {
    const { scratch } = plantRepository('renamed.md', 'copied.md', 'dropped.md');
    git(scratch, 'mv', 'renamed.md', 'moved.md');
    copyFileSync(join(scratch.repo, 'copied.md'), join(scratch.repo, 'copy.md'));
    git(scratch, 'rm', '--quiet', 'dropped.md');
    write(join(scratch.repo, 'added.md'), textOf('added.md'));
    commit(scratch);

    const run = propose(scratch, ['main']);

    expect(printed(run)).toEqual([entry('renamed.md', 'moved.md')]);
  }, CASE_TIMEOUT_MS);

  test('pr.base is the base when none is given', () => {
    const { scratch } = plantRepository('a.md', 'b.md');
    rename(scratch, 'a.md', 'one.md');
    git(scratch, 'branch', 'trunk');
    rename(scratch, 'b.md', 'two.md');
    plantProjectConfig(scratch.repo, `${projectConfigText()}pr:\n  base: trunk\n`);

    const run = propose(scratch, []);

    expect(run.stdout).toContain('the last commit shared with trunk:');
    // Against `main`, where the branch started, both renames would be printed.
    expect(printed(run)).toEqual([entry('b.md', 'two.md')]);
  }, CASE_TIMEOUT_MS);

  test('json mode ends on one result', () => {
    const { scratch, base } = plantRepository('a.md');
    rename(scratch, 'a.md', 'b.md');

    const events = eventsOf(propose(scratch, ['main', '--output=json']).stdout);

    expect(events.filter((event) => event.type === 'result')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: 'result',
      ok: true,
      data: { base: 'main', mergeBase: base, entries: [entry('a.md', 'b.md')] },
    });
  }, CASE_TIMEOUT_MS);

  test('a printed entry pasted into moves is refused until owner is filled in, and loads after it', () => {
    const { scratch } = plantRepository('a.md');
    rename(scratch, 'a.md', 'b.md');
    const [line = ''] = entryLines(propose(scratch, ['main']));
    const paste = (pasted: string): void => {
      plantProjectConfig(scratch.repo, `${projectConfigText()}moves:\n  - ${pasted}\n`);
    };

    paste(line);
    const refused = propose(scratch, ['main'], 1);

    expect(refused.stdout).toBe('');
    expect(refused.stderr).toContain('moves[0].owner');

    const owned = line.replace('"owner": ""', '"owner": "docs"');
    expect(owned).not.toBe(line);
    paste(owned);
    const loaded = propose(scratch, ['main']);

    // The config is read, and the move it now holds is left out.
    expect(loaded.stdout).toStartWith('Nothing to propose.');
  }, CASE_TIMEOUT_MS);
});
