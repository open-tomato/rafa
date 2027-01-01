/**
 * `origin-refs.ts` over real repositories under `tmpdir()`: first the
 * readings that answer nothing, then what must be left out of a reading
 * that worked, then the branches and commits answered. Where the module
 * keeps a private commit out, the case runs the plain git command beside
 * it as a control, which lets that commit in.
 */
import type { GitRunner } from '../../core/git/index.js';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '../../core/git/index.js';

import { readOriginRefs, readReachableCommits } from './origin-refs.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-origin-refs-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** A full object id no scratch repository holds. */
const ABSENT = 'd'.repeat(40);

/** A scratch repository with its runner. */
interface Repo {
  readonly path: string;
  readonly git: GitRunner;
}

/** Runs a fixture step, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A fresh directory under the suite's own. */
function freshDir(): string {
  return realpathSync(mkdtempSync(join(scope, 'dir-')));
}

/** Gives the repository at `path` an identity of its own. */
function identified(path: string): Repo {
  const git = createGitRunner(path);
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  return { path, git };
}

/** A new repository on `main` with no commit and no `origin`. */
function plantRepo(): Repo {
  const path = freshDir();
  must(createGitRunner(path), 'init', '--quiet', '--initial-branch=main');
  return identified(path);
}

/** Adds one empty commit to the current branch and answers its sha. */
function commit({ git }: Repo, message: string): string {
  must(git, 'commit', '--quiet', '--allow-empty', '-m', message);
  return must(git, 'rev-parse', 'HEAD');
}

/** Adds a commit on a branch of its own that shares no history, and answers its sha. */
function privateCommit(repo: Repo): string {
  must(repo.git, 'checkout', '--quiet', '--orphan', 'private');
  return commit(repo, 'private');
}

/** Removes one loose object, as a clone that never fetched it lacks it. */
function dropObject({ path }: Repo, sha: string): void {
  rmSync(join(path, '.git', 'objects', sha.slice(0, 2), sha.slice(2)));
}

/** The commits plain git answers for `lines` on its standard input. */
function plainRevList({ path }: Repo, ...lines: readonly string[]): readonly string[] {
  const args = ['rev-list', '--ignore-missing', '--missing=allow-any', '--stdin'];
  const result = spawnSync('git', args, { cwd: path, input: `${lines.join('\n')}\n`, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`rev-list: ${result.stderr}`);
  return result.stdout.trim().split('\n');
}

/** A clone of a bare `origin` holding `main` and `feat/pushed`, with one branch never pushed. */
function plantClone(): { readonly repo: Repo; readonly main: string; readonly pushed: string } {
  const root = freshDir();
  const bare = join(root, 'origin.git');
  must(createGitRunner(root), 'init', '--quiet', '--bare', '--initial-branch=main', bare);
  const seed = plantRepo();
  const main = commit(seed, 'root');
  must(seed.git, 'push', '--quiet', bare, 'main');
  must(createGitRunner(root), 'clone', '--quiet', bare, 'clone');

  const repo = identified(join(root, 'clone'));
  must(repo.git, 'checkout', '--quiet', '-b', 'feat/pushed');
  const pushed = commit(repo, 'pushed');
  must(repo.git, 'push', '--quiet', 'origin', 'feat/pushed');
  must(repo.git, 'checkout', '--quiet', '-b', 'spike/local');
  commit(repo, 'local');
  return { repo, main, pushed };
}

describe('readOriginRefs', () => {
  it('answers no ref and the reason for a folder that is no repository', () => {
    const { refs, problem } = readOriginRefs(freshDir());

    expect(refs).toEqual([]);
    expect(problem).toStartWith('git for-each-ref failed: ');
    expect(problem).toContain('not a git repository');
  });

  it('answers no ref and the reason for a folder that does not exist', () => {
    const missing = join(scope, 'nowhere');
    const { refs, problem } = readOriginRefs(missing);

    expect(refs).toEqual([]);
    expect(problem).toContain(`could not run git in ${missing}`);
  });

  it('answers no ref and no problem for a repository with no origin', () => {
    const repo = plantRepo();
    commit(repo, 'root');

    expect(readOriginRefs(repo.path)).toEqual({ refs: [], problem: null });
  });

  it('leaves out the symbolic refs and every branch origin does not hold', () => {
    const { repo, main, pushed } = plantClone();
    must(repo.git, 'remote', 'set-head', 'origin', 'main');
    must(repo.git, 'symbolic-ref', 'refs/remotes/origin/alias', 'refs/remotes/origin/main');
    must(repo.git, 'update-ref', 'refs/remotes/fork/theirs', main);
    const held = must(repo.git, 'for-each-ref', '--format=%(refname)');
    expect(held).toContain('refs/remotes/origin/HEAD');
    expect(held).toContain('refs/remotes/origin/alias');

    expect(readOriginRefs(repo.path)).toEqual({
      refs: [{ ref: 'feat/pushed', tipOid: pushed }, { ref: 'main', tipOid: main }],
      problem: null,
    });
  });

  it('leaves out a HEAD that is not symbolic', () => {
    const repo = plantRepo();
    const tipOid = commit(repo, 'root');
    must(repo.git, 'update-ref', 'refs/remotes/origin/HEAD', tipOid);
    must(repo.git, 'update-ref', 'refs/remotes/origin/feat/HEAD', tipOid);

    expect(readOriginRefs(repo.path).refs).toEqual([{ ref: 'feat/HEAD', tipOid }]);
  });

  it('answers a branch whose tip object the clone lacks', () => {
    const repo = plantRepo();
    const tipOid = commit(repo, 'root');
    must(repo.git, 'update-ref', 'refs/remotes/origin/main', tipOid);
    dropObject(repo, tipOid);

    expect(readOriginRefs(repo.path)).toEqual({ refs: [{ ref: 'main', tipOid }], problem: null });
  });
});

describe('readReachableCommits', () => {
  it('answers no commit, not even the tip, and the reason for a folder that is no repository', () => {
    const { commits, problem } = readReachableCommits(freshDir(), [ABSENT]);

    expect([...commits]).toEqual([]);
    expect(problem).toStartWith('git rev-list failed: ');
    expect(problem).toContain('not a git repository');
  });

  it('answers no commit and the reason for a folder that does not exist', () => {
    const { commits, problem } = readReachableCommits(join(scope, 'nowhere'), [ABSENT]);

    expect([...commits]).toEqual([]);
    expect(problem).toContain('could not run git in ');
  });

  it('drops what git printed before it failed', () => {
    const repo = plantRepo();
    commit(repo, 'root');
    const parent = commit(repo, 'parent');
    const tip = commit(repo, 'tip');
    const object = join(repo.path, '.git', 'objects', parent.slice(0, 2), parent.slice(2));
    rmSync(object);
    writeFileSync(object, 'not an object');

    const { commits, problem } = readReachableCommits(repo.path, [tip]);

    expect([...commits]).toEqual([]);
    expect(problem).toStartWith('git rev-list failed: ');
  });

  it('answers none and runs no git for no tip', () => {
    expect(readReachableCommits(join(scope, 'nowhere'), [])).toEqual({ commits: new Set(), problem: null });
  });

  it('drops a tip that is no object id, which git would read as an option', () => {
    const repo = plantRepo();
    const tip = commit(repo, 'root');
    const hidden = privateCommit(repo);
    expect(plainRevList(repo, tip, '--all')).toContain(hidden);

    expect([...readReachableCommits(repo.path, [tip, '--all', 'private', '']).commits]).toEqual([tip]);
  });

  it('follows no replace ref to a private commit', () => {
    const repo = plantRepo();
    const tip = commit(repo, 'root');
    const hidden = privateCommit(repo);
    must(repo.git, 'replace', '--graft', tip, hidden);
    expect(plainRevList(repo, tip)).toContain(hidden);

    expect([...readReachableCommits(repo.path, [tip]).commits]).toEqual([tip]);
  });

  it('follows no grafts file to a private commit', () => {
    const repo = plantRepo();
    const tip = commit(repo, 'root');
    const hidden = privateCommit(repo);
    mkdirSync(join(repo.path, '.git', 'info'), { recursive: true });
    writeFileSync(join(repo.path, '.git', 'info', 'grafts'), `${tip} ${hidden}\n`);
    expect(plainRevList(repo, tip)).toContain(hidden);

    expect([...readReachableCommits(repo.path, [tip]).commits]).toEqual([tip]);
  });

  it('answers what it can reach from a tip whose parent object is missing', () => {
    const repo = plantRepo();
    const root = commit(repo, 'root');
    const parent = commit(repo, 'parent');
    const tip = commit(repo, 'tip');
    expect(readReachableCommits(repo.path, [tip]).commits).toEqual(new Set([tip, parent, root]));
    dropObject(repo, parent);

    expect(readReachableCommits(repo.path, [tip])).toEqual({ commits: new Set([tip]), problem: null });
  });

  it('answers a tip absent from the clone beside the commits of the others', () => {
    const repo = plantRepo();
    const root = commit(repo, 'root');
    const tip = commit(repo, 'tip');

    expect(readReachableCommits(repo.path, [ABSENT, tip])).toEqual({
      commits: new Set([ABSENT, tip, root]),
      problem: null,
    });
  });

  it('answers the commits of every pushed tip, and none of the branch never pushed', () => {
    const { repo, main, pushed } = plantClone();
    const tips = readOriginRefs(repo.path).refs.map(({ tipOid }) => tipOid);
    const local = must(repo.git, 'rev-parse', 'spike/local');

    const { commits, problem } = readReachableCommits(repo.path, tips);

    expect(problem).toBeNull();
    expect(commits).toEqual(new Set([main, pushed]));
    expect(commits.has(local)).toBe(false);
  });
});
