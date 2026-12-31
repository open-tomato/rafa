/**
 * Tests for the proposal reading (`propose.ts`), over scratch repositories
 * with the host's git config and any `GIT_DIR` of a calling hook kept out.
 * The base of every reading is the tag or branch `base`, and HEAD is on
 * `main`. Each empty proposal has a control beside it that is not empty.
 */
import type { ProposalOptions, ProposalReading } from './propose.js';
import type { MoveEntry } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { moveEntries } from '@open-tomato/rafa/core/config';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { readProposal } from './propose.js';

let scratch: string;
let repo: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'rafa-propose-'));
  repo = join(scratch, 'repo');
  mkdirSync(repo);
  git('init', '--quiet', '--initial-branch=main');
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A git that runs in `cwd`. */
function gitIn(cwd: string): GitRunner {
  return (args) => {
    const { status, stdout, stderr } = spawnSync('git', [...args], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...gitIdentityEnv(),
        LC_ALL: 'C',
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

/** Writes `content` at `path`. */
function write(path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

/** Text of ten lines no other name shares one with, so git pairs a file with itself alone. */
function textOf(name: string): string {
  return Array.from({ length: 10 }, (_, at) => `${name} line ${String(at)}\n`).join('');
}

/** Commits each file, its text made from its path, as the commit tagged `base`. */
function commitBase(...paths: readonly string[]): void {
  for (const path of paths) write(path, textOf(path));
  commit();
  git('tag', '--force', 'base');
}

/** `git mv`, with the parent folder of the new path made. */
function move(from: string, to: string): void {
  mkdirSync(dirname(join(repo, to)), { recursive: true });
  git('mv', '--', from, to);
}

/** The reading for the repository, with what a case changes. */
function read(options: Partial<ProposalOptions> = {}): ProposalReading {
  return readProposal({ base: 'base', recorded: [], version: '0.62.1', git: gitIn(repo), ...options });
}

/** The old and the new name of each suggested entry. Throws on a refusal. */
function pairs(options: Partial<ProposalOptions> = {}): readonly (readonly [string, string])[] {
  const reading = read(options);
  if (!reading.ok) throw new Error(`${reading.refusal}: ${reading.said}`);
  return reading.entries.map((entry) => [entry.old, entry.new]);
}

/** An entry of a project's record. */
function recorded(from: string, to: string, kind: MoveEntry['kind'] = 'path'): MoveEntry {
  return {
    old: from,
    new: to,
    kind,
    validFrom: '0.1.0',
    validTo: '0.2.0',
    owner: '@acme/docs',
    expires: '1.0.0',
    stage: null,
  };
}

describe('a refusal', () => {
  it('names a base that does not resolve', () => {
    commitBase('a.md');

    for (const base of ['nowhere', '', ' ', 'two words', 'base..HEAD', '^base', 'HEAD:a.md']) {
      expect(read({ base })).toMatchObject({ ok: false, base, refusal: 'base-not-found' });
    }
    expect(read()).toMatchObject({ ok: true });
  });

  it('names a base that opens with -, and git is not run', () => {
    const unasked: GitRunner = (args) => {
      throw new Error(`git ${args.join(' ')} was run`);
    };

    for (const base of ['-', '--all', '--output=x']) {
      expect(read({ base, git: unasked })).toEqual({ ok: false, base, refusal: 'base-reads-as-option', said: '' });
    }
    expect(() => read({ git: unasked })).toThrow('was run');
  });

  it('names unrelated histories', () => {
    commitBase('a.md');
    git('switch', '--quiet', '--orphan', 'other');
    commit();

    expect(read()).toEqual({ ok: false, base: 'base', refusal: 'unrelated-histories', said: '' });
    expect(read({ base: 'other' })).toMatchObject({ ok: true });
  });

  it('reads a shallow clone that ends before the merge base as unrelated', () => {
    commitBase('a.md');
    git('branch', 'side');
    write('main.md', 'on main');
    commit();
    git('switch', '--quiet', 'side');
    write('side.md', 'on side');
    commit();
    for (const depth of ['1', '2']) {
      git('clone', '--quiet', '--no-single-branch', `--depth=${depth}`, `file://${repo}`, join(scratch, depth));
    }

    expect(read({ base: 'main', git: gitIn(join(scratch, '1')) })).toMatchObject({ refusal: 'unrelated-histories' });
    expect(read({ base: 'main', git: gitIn(join(scratch, '2')) })).toMatchObject({ ok: true });
  });

  it('names a git failure with what git said: no repository, and each command failing', () => {
    expect(read({ git: gitIn(scratch) })).toMatchObject({
      ok: false,
      refusal: 'git-failed',
      said: expect.stringContaining('not a git repository'),
    });

    commitBase('a.md');
    for (const command of ['rev-parse', 'merge-base', 'diff', 'ls-tree']) {
      const failing: GitRunner = (args) => args[0] === command
        ? { ok: false, stdout: '', stderr: `fatal: ${command} broke\n` }
        : gitIn(repo)(args);
      expect(read({ git: failing })).toEqual({
        ok: false,
        base: 'base',
        refusal: 'git-failed',
        said: `fatal: ${command} broke`,
      });
    }
    expect(read()).toMatchObject({ ok: true });
  });

  it('is a git failure too when a silent diff or listing fails', () => {
    commitBase('a.md');
    for (const command of ['diff', 'ls-tree']) {
      const failing: GitRunner = (args) => args[0] === command
        ? { ok: false, stdout: '', stderr: '' }
        : gitIn(repo)(args);
      expect(read({ git: failing })).toMatchObject({ refusal: 'git-failed', said: '' });
    }
  });
});

describe('the base', () => {
  it('is where the branches parted, not the tip of the base', () => {
    commitBase('a.md', 'b.md');
    const parted = git('rev-parse', 'HEAD');
    git('switch', '--quiet', '-c', 'target');
    move('b.md', 'moved-on-target.md');
    commit();
    git('switch', '--quiet', 'main');
    move('a.md', 'moved-on-main.md');
    commit();

    expect(read({ base: 'target' })).toMatchObject({ ok: true, base: 'target', mergeBase: parted });
    expect(pairs({ base: 'target' })).toEqual([['a.md', 'moved-on-main.md']]);
  });

  it('is the local branch, else the one of origin, else whatever git can name', () => {
    commitBase('a.md');
    const first = git('rev-parse', 'HEAD');
    const second = commit();
    const third = commit();
    git('update-ref', 'refs/remotes/origin/target', second);
    git('tag', 'target', third);
    expect(read({ base: 'target' })).toMatchObject({ mergeBase: second });

    git('branch', 'target', first);
    expect(read({ base: 'target' })).toMatchObject({ mergeBase: first });

    expect(read({ base: 'origin/target' })).toMatchObject({ mergeBase: second });
    expect(read({ base: 'HEAD~1' })).toMatchObject({ mergeBase: second });
    expect(read({ base: first.slice(0, 12) })).toMatchObject({ mergeBase: first });
  });

  it('is compared with what is committed: a rename in the working tree suggests nothing', () => {
    commitBase('a.md', 'b.md');
    move('a.md', 'c.md');
    expect(read()).toMatchObject({ ok: true, entries: [] });

    commit();
    expect(pairs()).toEqual([['a.md', 'c.md']]);
  });
});

describe('one renamed file', () => {
  it('is one entry with the versions suggested, and its owner left to a person', () => {
    commitBase('docs/a.md', 'docs/b.md');
    move('docs/a.md', 'docs/c.md');
    commit();

    const reading = read();
    expect(reading).toEqual({
      ok: true,
      base: 'base',
      mergeBase: git('rev-parse', 'base'),
      entries: [{
        old: 'docs/a.md',
        new: 'docs/c.md',
        kind: 'path',
        validFrom: '0.0.0',
        validTo: '0.63.0',
        owner: '',
        expires: '1.0.0',
      }],
    });

    const entries = reading.ok
      ? reading.entries
      : [];
    const at = { label: 'moves', key: 'moves' };
    expect(moveEntries(entries, at).problems.join('\n')).toContain('moves[0].owner');
    expect(moveEntries(entries.map((entry) => ({ ...entry, owner: '@acme/docs' })), at).problems).toEqual([]);
  });

  it('is found when its text changed a little', () => {
    commitBase('docs/a.md', 'docs/b.md');
    move('docs/a.md', 'docs/c.md');
    write('docs/c.md', `${textOf('docs/a.md')}one more line\n`);
    commit();

    expect(pairs()).toEqual([['docs/a.md', 'docs/c.md']]);
  });

  it('keeps a space and a line break in its path', () => {
    commitBase('my docs/a file.md', 'my docs/b.md', 'line\nbreak.md', 'é.md');
    move('my docs/a file.md', 'my docs/the file.md');
    move('line\nbreak.md', 'line\nbroken.md');
    move('é.md', 'ü.md');
    commit();

    expect(pairs()).toEqual([
      ['line\nbreak.md', 'line\nbroken.md'],
      ['my docs/a file.md', 'my docs/the file.md'],
      ['é.md', 'ü.md'],
    ]);
  });
});

describe('a renamed folder', () => {
  it('is one entry', () => {
    commitBase('docs/old/a.md', 'docs/old/b.md', 'docs/keep.md');
    move('docs/old', 'docs/new');
    commit();

    expect(pairs()).toEqual([['docs/old', 'docs/new']]);
  });

  it('is one entry with the folders in it, a space and a line break in their names', () => {
    commitBase('my old/a.md', 'my old/deep/b.md', 'my old/deep/er\n/c.md', 'keep.md');
    move('my old', 'my\nnew');
    commit();

    expect(pairs()).toEqual([['my old', 'my\nnew']]);
  });

  it('is the topmost one: of nested folders that moved, the outer', () => {
    commitBase('one/two/a.md', 'one/two/three/b.md', 'keep.md');
    move('one', 'uno');
    commit();

    expect(pairs()).toEqual([['one', 'uno']]);
  });

  it('is the inner one when the outer holds a file that stayed', () => {
    commitBase('one/two/a.md', 'one/two/three/b.md', 'one/keep.md');
    move('one/two', 'far/away/dos');
    commit();

    expect(pairs()).toEqual([['one/two', 'far/away/dos']]);
  });

  it('is one entry too when the new folder already held files, or gained some', () => {
    commitBase('old/a.md', 'old/b.md', 'new/c.md');
    move('old/a.md', 'new/a.md');
    move('old/b.md', 'new/b.md');
    write('new/d.md', textOf('d'));
    commit();

    expect(pairs()).toEqual([['old', 'new']]);
  });

  it('split over two new ones is an entry for each file', () => {
    commitBase('old/a.md', 'old/b.md', 'keep.md');
    move('old/a.md', 'left/a.md');
    move('old/b.md', 'right/b.md');
    commit();

    expect(pairs()).toEqual([['old/a.md', 'left/a.md'], ['old/b.md', 'right/b.md']]);
  });

  it('split by its folders is an entry for each of them', () => {
    commitBase('old/a/1.md', 'old/a/2.md', 'old/b/3.md', 'old/b/4.md');
    move('old/a', 'left/a');
    move('old/b', 'right/b');
    commit();

    expect(pairs()).toEqual([['old/a', 'left/a'], ['old/b', 'right/b']]);
  });

  it('with one file left behind is an entry for each file that moved', () => {
    commitBase('old/a.md', 'old/b.md', 'old/stays.md');
    move('old/a.md', 'new/a.md');
    move('old/b.md', 'new/b.md');
    commit();

    expect(pairs()).toEqual([['old/a.md', 'new/a.md'], ['old/b.md', 'new/b.md']]);
  });

  it('with one file deleted, or renamed on the way, is an entry for each file', () => {
    commitBase('gone/a.md', 'gone/b.md', 'other/c.md', 'other/d.md');
    move('gone/a.md', 'new/a.md');
    git('rm', '--quiet', 'gone/b.md');
    move('other/c.md', 'another/c.md');
    move('other/d.md', 'another/e.md');
    commit();

    expect(pairs()).toEqual([
      ['gone/a.md', 'new/a.md'],
      ['other/c.md', 'another/c.md'],
      ['other/d.md', 'another/e.md'],
    ]);
  });

  it('is no entry while its old name is still in use', () => {
    commitBase('old/a.md', 'old/b.md', 'docs/c.md', 'docs/in/d.md');
    move('old', 'new');
    write('old/README.md', textOf('a new file'));
    move('docs/c.md', 'docs/guide/c.md');
    move('docs/in', 'docs/guide/in');
    commit();

    expect(pairs()).toEqual([
      ['docs/c.md', 'docs/guide/c.md'],
      ['docs/in', 'docs/guide/in'],
      ['old/a.md', 'new/a.md'],
      ['old/b.md', 'new/b.md'],
    ]);
  });

  it('is no entry when its files went to the root of the project', () => {
    commitBase('old/a.md', 'old/in/b.md', 'keep.md');
    move('old/a.md', 'a.md');
    move('old/in', 'in');
    commit();

    expect(pairs()).toEqual([['old/a.md', 'a.md'], ['old/in', 'in']]);
  });

  it('stays one entry with files of the same content in it', () => {
    commitBase('keep.md');
    for (const path of ['old/one/empty', 'old/two/empty']) write(path, '');
    commitBase();
    move('old', 'new');
    commit();

    expect(pairs()).toEqual([['old', 'new']]);
  });
});

describe('what is no rename', () => {
  it('is a copy, whatever diff.renames is set to', () => {
    commitBase('a.md', 'b.md');
    write('copy.md', textOf('a.md'));
    write('a.md', `${textOf('a.md')}one more line\n`);
    move('b.md', 'c.md');
    commit();

    for (const setting of ['copies', 'false', 'true']) {
      git('config', 'diff.renames', setting);
      expect(pairs()).toEqual([['b.md', 'c.md']]);
    }
  });

  it('is a copy git does report, and its new path keeps the folder it is in alive', () => {
    const listed = (listing: string): GitRunner => (args) => args[0] === 'diff'
      ? { ok: true, stdout: listing, stderr: '' }
      : gitIn(repo)(args);
    commitBase('old/a.md', 'keep.md');

    expect(pairs({ git: listed('C100\0keep.md\0copy.md\0') })).toEqual([]);
    expect(pairs({ git: listed('C100\0keep.md\0copy.md\0R100\0old/a.md\0new/a.md\0') })).toEqual([['old', 'new']]);
    expect(pairs({ git: listed('C100\0keep.md\0old/b.md\0R100\0old/a.md\0new/a.md\0') })).toEqual([['old/a.md', 'new/a.md']]);
  });

  it('is an unrelated deleted and added pair', () => {
    commitBase('a.md', 'b.md', 'c.md');
    git('rm', '--quiet', 'a.md');
    write('d.md', textOf('something else'));
    commit();
    expect(read()).toMatchObject({ ok: true, entries: [] });

    move('b.md', 'e.md');
    commit();
    expect(pairs()).toEqual([['b.md', 'e.md']]);
  });
});

describe('a move the record holds', () => {
  beforeEach(() => {
    commitBase('docs/old/a.md', 'docs/old/b.md', 'x.md', 'keep.md');
    move('docs/old', 'docs/new');
    move('x.md', 'y.md');
    commit();
  });

  it('is left out, its paths compared normalised', () => {
    expect(pairs({ recorded: [recorded('docs/old', 'docs/new')] })).toEqual([['x.md', 'y.md']]);
    expect(pairs({ recorded: [recorded('./docs/old/', 'docs//new'), recorded('x.md', './y.md')] })).toEqual([]);
  });

  it('is suggested when the entry has another new name, another kind, or a longer or shorter old one', () => {
    const others = [
      recorded('docs/old', 'docs/newer'),
      recorded('docs/old', 'docs/new', 'config-key'),
      recorded('docs/ol', 'docs/new'),
      recorded('docs/old/a.md', 'docs/new/a.md'),
      recorded('docs', 'guides'),
    ];

    expect(pairs({ recorded: others })).toEqual([['docs/old', 'docs/new'], ['x.md', 'y.md']]);
  });

  it('is left out when the entry is of a folder that takes the path there', () => {
    write('docs/old/late.md', textOf('late'));
    commit();
    // The control: with a file under the old name, the folder is an entry for each file.
    expect(pairs()).toEqual([['docs/old/a.md', 'docs/new/a.md'], ['docs/old/b.md', 'docs/new/b.md'], ['x.md', 'y.md']]);

    expect(pairs({ recorded: [recorded('docs/old', 'docs/new')] })).toEqual([['x.md', 'y.md']]);
  });
});

describe('the suggested versions', () => {
  it('are the minor and the major after the project\'s, or after 0.0.0 when it has none', () => {
    commitBase('a.md', 'b.md');
    move('a.md', 'c.md');
    commit();
    const versionsAt = (version: string | null): unknown => {
      const reading = read({ version });
      return reading.ok && reading.entries.map((entry) => [entry.validFrom, entry.validTo, entry.expires]);
    };

    expect(versionsAt(null)).toEqual([['0.0.0', '0.1.0', '1.0.0']]);
    expect(versionsAt('0.9.4')).toEqual([['0.0.0', '0.10.0', '1.0.0']]);
    expect(versionsAt('9.1.0')).toEqual([['0.0.0', '9.2.0', '10.0.0']]);
    expect(versionsAt('1.0.0-rc.1')).toEqual([['0.0.0', '1.1.0', '2.0.0']]);
  });

  it('throw on a version that is none', () => {
    expect(() => read({ version: 'latest' })).toThrow('"latest"');
  });
});

describe('a project that is a folder of the repository', () => {
  it('has its own paths, and a file that crossed its edge is no rename', () => {
    commitBase('app/old/a.md', 'app/leaves.md', 'app/keep.md', 'enters.md', 'root.md', 'keep.md');
    move('app/old', 'app/new');
    move('app/leaves.md', 'left.md');
    move('enters.md', 'app/entered.md');
    move('root.md', 'moved.md');
    commit();

    expect(pairs({ git: gitIn(join(repo, 'app')) })).toEqual([['old', 'new']]);
    expect(pairs()).toEqual([
      ['app/leaves.md', 'left.md'],
      ['app/old', 'app/new'],
      ['enters.md', 'app/entered.md'],
      ['root.md', 'moved.md'],
    ]);
  });
});
