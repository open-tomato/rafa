/**
 * Tests for the commit lookup (`move-commit.ts`), over scratch
 * repositories with the host's git config and any `GIT_DIR` of a calling
 * hook kept out. Every null is paired with a lookup that names a commit in
 * the same repository, or in the one it was cloned from, so none of them
 * can come from a git that never worked.
 */
import type { MoveEntry } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { findMoveCommit } from './move-commit.js';

/** Stands in for gpg: signs anything, and says so when it is asked to check. */
const SIGNER = `#!/bin/sh
case "$*" in *--verify*) echo 'signer: checked' >&2; echo '[GNUPG:] GOODSIG A a'; exit 0;; esac
cat > /dev/null
echo '[GNUPG:] SIG_CREATED D' >&2
printf -- '-----BEGIN PGP SIGNATURE-----\\n\\nx\\n-----END PGP SIGNATURE-----\\n'
`;

let scratch: string;
let repo: string;
let clock: number;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'rafa-move-commit-'));
  repo = join(scratch, 'repo');
  clock = 1_700_000_000;
  mkdirSync(repo);
  git('init', '--quiet', '--initial-branch=main');
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A git that runs in `cwd`, each commit a minute after the last. */
function gitIn(cwd: string): GitRunner {
  return (args) => {
    clock += 60;
    const { status, stdout, stderr } = spawnSync('git', [...args], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...gitIdentityEnv(),
        GIT_AUTHOR_DATE: `${String(clock)} +0000`,
        GIT_COMMITTER_DATE: `${String(clock)} +0000`,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CEILING_DIRECTORIES: tmpdir(),
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_INDEX_FILE: undefined,
      },
    });
    return { ok: status === 0, stdout, stderr };
  };
}

/** Runs git in the repository and answers what it printed, or throws what it said. */
function git(...args: readonly string[]): string {
  const { ok, stdout, stderr } = gitIn(repo)(args);
  if (!ok) throw new Error(`git ${args.join(' ')}: ${stderr}`);
  return stdout.trim();
}

/** Commits everything in the working tree and answers the sha. */
function commit(): string {
  git('add', '--all');
  git('commit', '--quiet', '--allow-empty', '-m', 'a commit');
  return git('rev-parse', 'HEAD');
}

/** Writes each file, with its own path as content, and commits them. */
function commitFiles(...paths: readonly string[]): string {
  for (const path of paths) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), path);
  }
  return commit();
}

/** Moves `from` to `to` in a commit of its own. */
function commitMove(from: string, to: string): string {
  git('mv', '--', from, to);
  return commit();
}

function moveOf(from: string, kind: MoveEntry['kind'] = 'path'): MoveEntry {
  return {
    old: from,
    new: 'anywhere',
    kind,
    validFrom: '0.1.0',
    validTo: '0.2.0',
    owner: '@acme/docs',
    expires: '1.0.0',
    stage: null,
  };
}

/** What the lookup answers for the old path `from`, run in `cwd`. */
function found(from: string, cwd: string = repo): string | null {
  return findMoveCommit(moveOf(from), gitIn(cwd));
}

describe('the commit that made the move', () => {
  it('is found for a file and for a folder, under later commits', () => {
    commitFiles('a.md', 'docs/old/a.md', 'docs/old/deep/b.md');
    const file = commitMove('a.md', 'b.md');
    const folder = commitMove('docs/old', 'docs/new');
    commitFiles('later.md');

    expect(found('a.md')).toBe(file);
    expect(found('docs/old')).toBe(folder);
    expect(found('./docs/old/')).toBe(folder);
  });

  it('is the newest of two', () => {
    commitFiles('old.md');
    const first = commitMove('old.md', 'new.md');
    expect(found('old.md')).toBe(first);

    commitFiles('old.md');
    git('rm', '--quiet', 'old.md');
    const second = commit();

    expect(found('old.md')).toBe(second);
  });

  it('is the one that emptied the folder, not one that took a file out of it', () => {
    commitFiles('old/a.md', 'old/b.md');
    commitMove('old/a.md', 'a.md');
    expect(found('old')).toBeNull();

    const emptied = commitMove('old/b.md', 'b.md');
    expect(found('old')).toBe(emptied);

    commitFiles('old/c.md', 'old/d.md');
    commitMove('old/c.md', 'c.md');
    expect(found('old')).toBe(emptied);
  });

  it('is found across a merge into a branch the path was never on', () => {
    commitFiles('a.md');
    git('branch', 'side');
    commitFiles('old.md');
    const moved = commitMove('old.md', 'new.md');
    git('switch', '--quiet', 'side');
    commitFiles('side.md');
    git('merge', '--quiet', '--no-edit', 'main');

    expect(found('old.md')).toBe(moved);
  });

  it('is found for a name with a space, a line break, a pattern or a leading colon', () => {
    const names = ['my old', 'a\nb', 'o*d', ':(top)x', 'é'];
    commitFiles('old', ...names);
    const moves = names.map((name, at) => commitMove(name, `new-${String(at)}`));
    commitMove('old', 'new');

    expect(names.map((name) => found(name))).toEqual(moves);
  });

  it('is found from a project that is a folder of the repository', () => {
    commitFiles('old.md', 'app/old.md', 'app/other.md');
    const inApp = commitMove('app/old.md', 'app/new.md');
    const atRoot = commitMove('old.md', 'new.md');

    expect(found('old.md', join(repo, 'app'))).toBe(inApp);
    expect(found('old.md')).toBe(atRoot);
  });

  it('is found under log.follow, for an old name another file took since', () => {
    // Followed, the name leads to the history of the other file, which holds no removal.
    commitFiles('old.md', 'other.md');
    const moved = commitMove('old.md', 'new.md');
    commitMove('other.md', 'old.md');
    git('config', 'log.follow', 'true');

    expect(found('old.md')).toBe(moved);
  });

  it('is found under log.showSignature, for a signed commit', () => {
    const signer = join(scratch, 'signer');
    writeFileSync(signer, SIGNER, { mode: 0o755 });
    commitFiles('old.md');
    git('mv', 'old.md', 'new.md');
    git('-c', `gpg.program=${signer}`, 'commit', '--quiet', '--gpg-sign', '-m', 'a signed move');
    git('config', 'gpg.program', signer);
    git('config', 'log.showSignature', 'true');
    // The control: git does print the check, before the sha.
    expect(git('log', '-1', '--format=%H')).toStartWith('signer: checked\n');

    expect(found('old.md')).toBe(git('log', '-1', '--no-show-signature', '--format=%H'));
  });
});

describe('no commit', () => {
  it('is known for a config key, and git is not run', () => {
    const unasked: GitRunner = (args) => {
      throw new Error(`git ${args.join(' ')} was run`);
    };

    expect(findMoveCommit(moveOf('plan.folder', 'config-key'), unasked)).toBeNull();
    expect(() => findMoveCommit(moveOf('plan.folder'), unasked)).toThrow('was run');
  });

  it('is known for a path never tracked, and for one never removed', () => {
    commitFiles('old.md', 'here.md');
    const moved = commitMove('old.md', 'new.md');

    expect(found('never.md')).toBeNull();
    expect(found('here.md')).toBeNull();
    expect(found('old.md')).toBe(moved);
  });

  it('is known in a shallow clone that ends after it', () => {
    commitFiles('old.md');
    const moved = commitMove('old.md', 'new.md');
    commitFiles('later.md');
    for (const depth of ['1', '2', '3']) git('clone', '--quiet', `--depth=${depth}`, `file://${repo}`, join(scratch, depth));

    expect(found('old.md', join(scratch, '1'))).toBeNull();
    // Here the commit is the oldest one held, with nothing before it to compare with.
    expect(found('old.md', join(scratch, '2'))).toBeNull();
    expect(found('old.md', join(scratch, '3'))).toBe(moved);
  });

  it('is known when a merge commit made the move itself', () => {
    commitFiles('old.md', 'other.md');
    git('switch', '--quiet', '-c', 'side');
    const onSide = commitMove('other.md', 'another.md');
    git('switch', '--quiet', 'main');
    commitFiles('main.md');
    git('merge', '--quiet', '--no-commit', 'side');
    commitMove('old.md', 'new.md');
    expect(git('rev-list', '--parents', '-1', 'HEAD').split(' ')).toHaveLength(3);

    expect(found('old.md')).toBeNull();
    expect(found('other.md')).toBe(onSide);
  });

  it('is known when git fails: a repository with no commit, a folder outside one, and what a failed git printed', () => {
    expect(found('old.md')).toBeNull();
    expect(found('old.md', scratch)).toBeNull();

    const printed = `${'a'.repeat(40)}\0\nD\0old.md\0`;
    expect(findMoveCommit(moveOf('old.md'), () => ({ ok: false, stdout: printed, stderr: 'fatal: cut off' }))).toBeNull();
    expect(findMoveCommit(moveOf('old.md'), () => ({ ok: true, stdout: printed, stderr: '' }))).toBe('a'.repeat(40));
  });
});
