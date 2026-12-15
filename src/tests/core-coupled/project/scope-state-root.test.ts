/**
 * Tests for the state-root step of scope resolution: a root the walk
 * found in a linked worktree, holding a module config file and no
 * `.rafa/config.yaml` of its own, keeps its `root` and answers the same
 * relative folder of the main checkout as its `stateRoot`, the folder
 * whose `.rafa/` is the project scope.
 *
 * Cases on DISK run the real git in scratch repositories under this
 * file's temporary root: a main checkout that COMMITS a `rafa.config.ts`,
 * so every worktree checked out from it holds the file, with one
 * worktree beside it and one under its `.rafa/worktrees`. Every git here
 * runs with its global and system config switched off and its home in
 * the temporary root, the `mainCheckout` seam included, so no case reads
 * the operator's repository or config. Cases whose answer turns on the
 * home or on a git that fails use an in-memory tree and a `mainCheckout`
 * of their own.
 *
 * Each rule is paired with the reading that makes it one: the state
 * root answered from a worktree beside the same start with a seam
 * answering no repository, which leaves it the worktree; the explicit
 * island beside the other worktree of the same repository, which still
 * answers the main checkout; the same relative folder beside a main
 * checkout whose top level holds a config too, which the step does not
 * take; the main checkout running no git beside a worktree of it running
 * git once; the home refused as a state root beside a home pointed
 * elsewhere taking the same folder; the git refusal beside the same tree
 * with a git that answers.
 *
 * Seven mutations of `scope.ts` were driven against this folder's
 * tests one at a time, each an exact string found once, with `scope.ts`
 * restored sha256-identical after each, and every one reddened at least
 * one case here: the step dropped (11 red); the same relative folder
 * replaced by the main checkout's top level (2); the home check dropped
 * (1); the probe of the root's own YAML file dropped (4); the `.git/HEAD`
 * probe dropped, so a main checkout runs git (1); the project scope's
 * `dir` put back under the root (3); and the git refusal left unwrapped
 * (1).
 */
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { ProjectFound, ScopeFileSystem, ScopeResolution } from '@open-tomato/rafa/project/scope';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { resolveScope, ScopeError } from '@open-tomato/rafa/project/scope';
import { mainCheckoutOf, WorktreeRootError } from '@open-tomato/rafa/project/worktree-root';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-scope-state-root-')));
const gitHome = join(tempRoot, 'git-home');
mkdirSync(gitHome);
/** A home no case plants a config under, beside every repository. */
const home = join(tempRoot, 'home');

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/** The environment every git here runs with; see the module note. */
function gitEnv(): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
  return {
    ...Object.fromEntries(inherited),
    HOME: gitHome,
    XDG_CONFIG_HOME: gitHome,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    ...gitIdentityEnv(),
    LC_ALL: 'C',
  };
}

/** A runner spawning the real git in `cwd` under {@link gitEnv}. */
function isolatedGit(cwd: string): GitRunner {
  return (args) => {
    const run = spawnSync('git', [...args], { cwd, encoding: 'utf8', env: gitEnv() });
    if (run.error !== undefined) throw run.error;
    return { ok: run.status === 0, stdout: run.stdout, stderr: run.stderr };
  };
}

/** Runs git in `cwd`, throwing with what it said when it fails. */
function git(cwd: string, args: readonly string[]): void {
  const result = isolatedGit(cwd)(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

/** A `mainCheckout` seam over the isolated git, recording each directory it is asked about. */
function recordingMainCheckout(): { calls: string[]; seam: (dir: string) => string | null } {
  const calls: string[] = [];
  return {
    calls,
    seam: (dir) => {
      calls.push(dir);
      return mainCheckoutOf(dir, { openGit: isolatedGit });
    },
  };
}

let planted = 0;

/** A fresh directory under the temporary root, as a real path. */
function freshDir(): string {
  planted += 1;
  const dir = join(tempRoot, `case-${String(planted)}`);
  mkdirSync(dir);
  return dir;
}

/** Plants `text` at `name`, a path relative to `dir`, and answers its path. */
function plantFile(dir: string, name: string, text = 'export default [];\n'): string {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** Plants an untracked `.rafa/config.yaml` under `dir`, as `rafa init` writes it. */
function plantLocalConfig(dir: string): void {
  plantFile(dir, join('.rafa', 'config.yaml'), 'version: 1\n');
}

/**
 * A main checkout committing `rafa.config.ts` at `projectDir`, a path
 * relative to its top level, with a worktree beside it and one under
 * its `.rafa/worktrees` checked out after the commit, so both hold it.
 */
function plantRepository(projectDir = ''): { main: string; beside: string; nested: string } {
  const base = freshDir();
  const main = join(base, 'main');
  mkdirSync(main);
  git(main, ['init', '-q']);
  plantFile(main, join(projectDir, 'rafa.config.ts'));
  git(main, ['add', '.']);
  git(main, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init']);
  const beside = join(base, 'beside');
  const nested = join(main, '.rafa', 'worktrees', 'task');
  git(main, ['worktree', 'add', '-q', '-b', 'beside', beside]);
  git(main, ['worktree', 'add', '-q', '-b', 'nested', nested]);
  return { main, beside, nested };
}

/** The project a resolution found, failing the case when it found none. */
function foundOf(resolution: ScopeResolution): ProjectFound {
  if (!resolution.found) throw new Error(`expected a project, got the hint: ${resolution.hint}`);
  return resolution;
}

/** The root and state root of a resolution, failing the case when it found no project. */
function rootsOf(resolution: ScopeResolution): { root: string; stateRoot: string } {
  const { root, stateRoot } = foundOf(resolution);
  return { root, stateRoot };
}

/** An in-memory filesystem over `dirs` and `files`. */
function memoryFs(dirs: readonly string[], files: readonly string[]): ScopeFileSystem {
  const present = new Set([...dirs, ...files]);
  return {
    exists: (path) => present.has(path),
    realpath: (path) => {
      if (!present.has(path)) throw new Error(`ENOENT: no such file or directory, realpath '${path}'`);
      return path;
    },
  };
}

describe('resolveScope state root from a linked worktree of a repository tracking rafa.config.ts', () => {
  it('answers the worktree beside the main checkout as the root and the main checkout as the state root', () => {
    const { main, beside } = plantRepository();
    const { calls, seam } = recordingMainCheckout();

    const resolution = foundOf(resolveScope(beside, { home, mainCheckout: seam }));
    const withoutRepository = resolveScope(beside, { home, mainCheckout: () => null });

    expect(resolution).toEqual({
      found: true,
      root: beside,
      stateRoot: main,
      home,
      project: { dir: join(main, '.rafa'), configFile: join(beside, 'rafa.config.ts') },
      user: { dir: join(home, '.rafa'), configFile: join(home, '.rafa', 'config.yaml') },
    });
    expect(calls).toEqual([beside]);
    expect(rootsOf(withoutRepository)).toEqual({ root: beside, stateRoot: beside });
  });

  it('answers the same from a directory nested in the worktree beside it', () => {
    const { main, beside } = plantRepository();
    const start = join(beside, 'src', 'deep');
    mkdirSync(start, { recursive: true });

    expect(rootsOf(resolveScope(start, { home, mainCheckout: recordingMainCheckout().seam }))).toEqual({ root: beside, stateRoot: main });
  });

  it('answers the worktree under .rafa/worktrees as the root and the main checkout as the state root', () => {
    const { main, nested } = plantRepository();
    const { calls, seam } = recordingMainCheckout();

    const resolution = foundOf(resolveScope(nested, { home, mainCheckout: seam }));

    expect(rootsOf(resolution)).toEqual({ root: nested, stateRoot: main });
    expect(resolution.project).toEqual({ dir: join(main, '.rafa'), configFile: join(nested, 'rafa.config.ts') });
    expect(calls).toEqual([nested]);
  });

  it('reaches git through the default seam when none is handed in', () => {
    const { main, beside } = plantRepository();

    expect(rootsOf(resolveScope(beside, { home }))).toEqual({ root: beside, stateRoot: main });
  });
});

describe('resolveScope state root of a worktree holding its own .rafa/config.yaml', () => {
  it('answers the worktree as both, running no git, while the other worktree still answers the main checkout', () => {
    const { main, beside, nested } = plantRepository();
    plantLocalConfig(beside);
    const { calls, seam } = recordingMainCheckout();

    const island = foundOf(resolveScope(beside, { home, mainCheckout: seam }));
    const callsForIsland = [...calls];
    const other = resolveScope(nested, { home, mainCheckout: seam });

    expect(rootsOf(island)).toEqual({ root: beside, stateRoot: beside });
    expect(island.project).toEqual({ dir: join(beside, '.rafa'), configFile: join(beside, 'rafa.config.ts') });
    expect(callsForIsland).toEqual([]);
    expect(rootsOf(other)).toEqual({ root: nested, stateRoot: main });
  });
});

describe('resolveScope state root of a project below the repository top level', () => {
  it('answers the same relative folder of the main checkout, not its top level holding a config too', () => {
    const { main, beside, nested } = plantRepository(join('packages', 'app'));
    plantLocalConfig(main);
    const start = join(beside, 'packages', 'app', 'src');
    mkdirSync(start);
    const seam = recordingMainCheckout().seam;

    const fromBeside = foundOf(resolveScope(start, { home, mainCheckout: seam }));
    const fromNested = resolveScope(join(nested, 'packages', 'app'), { home, mainCheckout: seam });

    expect(rootsOf(fromBeside)).toEqual({ root: join(beside, 'packages', 'app'), stateRoot: join(main, 'packages', 'app') });
    expect(fromBeside.project.dir).toBe(join(main, 'packages', 'app', '.rafa'));
    expect(rootsOf(fromNested)).toEqual({ root: join(nested, 'packages', 'app'), stateRoot: join(main, 'packages', 'app') });
  });

  it('leaves the state root on the worktree when the main checkout\'s same folder holds no config', () => {
    const { beside } = plantRepository();
    const app = join(beside, 'packages', 'app');
    plantFile(app, 'rafa.config.mjs');

    expect(rootsOf(resolveScope(app, { home, mainCheckout: recordingMainCheckout().seam }))).toEqual({ root: app, stateRoot: app });
  });
});

describe('resolveScope state root in the main checkout', () => {
  it('answers the main checkout as both, running no git, from itself and from a folder under it', () => {
    const { main } = plantRepository();
    const start = join(main, 'src');
    mkdirSync(start);
    const { calls, seam } = recordingMainCheckout();

    const fromMain = foundOf(resolveScope(main, { home, mainCheckout: seam }));
    const fromSrc = resolveScope(start, { home, mainCheckout: seam });

    expect(rootsOf(fromMain)).toEqual({ root: main, stateRoot: main });
    expect(fromMain.project).toEqual({ dir: join(main, '.rafa'), configFile: join(main, 'rafa.config.ts') });
    expect(rootsOf(fromSrc)).toEqual({ root: main, stateRoot: main });
    expect(calls).toEqual([]);
  });
});

describe('resolveScope state-root rules over an in-memory tree', () => {
  const dirs = ['/', '/p', '/p/main', '/p/wt', '/home', '/home/op'];
  const files = ['/p/main/.git', '/p/main/.git/HEAD', '/p/wt/.git', '/p/wt/rafa.config.ts', '/p/main/rafa.config.ts'];

  it('does not take the home as the state root, and takes the same folder with the home elsewhere', () => {
    const fs = memoryFs(dirs, files);

    const asHome = resolveScope('/p/wt', { home: '/p/main', fs, mainCheckout: () => '/p/main' });
    const elsewhere = resolveScope('/p/wt', { home: '/home/op', fs, mainCheckout: () => '/p/main' });

    expect(rootsOf(asHome)).toEqual({ root: '/p/wt', stateRoot: '/p/wt' });
    expect(rootsOf(elsewhere)).toEqual({ root: '/p/wt', stateRoot: '/p/main' });
  });

  it('refuses a git that cannot answer as a ScopeError carrying its error, and answers once git does', () => {
    const fs = memoryFs(dirs, files);
    const failure = new WorktreeRootError('git worktree list failed in /p/wt: boom');

    let refusal: unknown = null;
    try {
      resolveScope('/p/wt', {
        home: '/home/op',
        fs,
        mainCheckout: () => {
          throw failure;
        },
      });
    } catch (error) {
      refusal = error;
    }
    const answered = resolveScope('/p/wt', { home: '/home/op', fs, mainCheckout: () => '/p/main' });

    expect(refusal).toBeInstanceOf(ScopeError);
    const { message, cause } = refusal as ScopeError;
    expect(message).toBe(`rafa scope: cannot read the main checkout of /p/wt (${failure.message})`);
    expect(cause).toBe(failure);
    expect(refusal).toMatchObject({ code: 'git:new-context', module: 'project', hint: null });
    expect(rootsOf(answered)).toEqual({ root: '/p/wt', stateRoot: '/p/main' });
  });
});
