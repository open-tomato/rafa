/**
 * Tests for the island reader (`islands.ts`).
 *
 * Each case plants a worktree root and a state root in a directory of
 * its own under one temporary base, and hands the reader a found
 * project built over them, so no case runs git. Each answer of no
 * island sits beside a case answering one over the same plant, so a
 * reader that always answered none would fail a case.
 */
import type { ListDirectory } from './islands.js';
import type { ProjectFound, ScopeResolution } from './scope.js';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { ISLAND_IGNORED, islandEntriesIn, islandWarning, islandWarningsAt, readIsland } from './islands.js';
import { scopeAt, ScopeError } from './scope.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-islands-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let caseCount = 0;

/** A worktree root and a state root for one case, both made, neither holding a `.rafa/`. */
function freshRoots(): { readonly root: string; readonly stateRoot: string } {
  caseCount += 1;
  const base = join(tempBase, `case-${String(caseCount)}`);
  const root = join(base, 'worktree');
  const stateRoot = join(base, 'main');
  mkdirSync(root, { recursive: true });
  mkdirSync(stateRoot, { recursive: true });
  return { root, stateRoot };
}

/** Plants each of `files` under `<root>/.rafa/`, a name ending in `/` as a directory. */
function plant(root: string, files: readonly string[]): void {
  const dir = join(root, '.rafa');
  mkdirSync(dir, { recursive: true });
  for (const file of files) {
    if (file.endsWith('/')) mkdirSync(join(dir, file), { recursive: true });
    else writeFileSync(join(dir, file), '{}');
  }
}

/** A found project over `root` and `stateRoot`, as `resolveScope` answers one. */
function foundOver(root: string, stateRoot: string): ProjectFound {
  return {
    found: true,
    root,
    stateRoot,
    home: tempBase,
    project: scopeAt(stateRoot, join(root, 'rafa.config.ts')),
    user: scopeAt(tempBase),
  };
}

describe('islandEntriesIn', () => {
  it('lists every entry but the seen snapshot, sorted, a directory with a trailing slash', () => {
    const { root } = freshRoots();
    plant(root, ['plans/', ISLAND_IGNORED, 'effort/', 'config.local.json']);

    expect(islandEntriesIn(join(root, '.rafa'))).toEqual(['config.local.json', 'effort/', 'plans/']);
  });

  it('answers none for a missing folder and for one holding the seen snapshot alone', () => {
    const { root, stateRoot } = freshRoots();
    plant(stateRoot, [ISLAND_IGNORED]);

    expect(islandEntriesIn(join(root, '.rafa'))).toEqual([]);
    expect(islandEntriesIn(join(stateRoot, '.rafa'))).toEqual([]);
  });

  it('throws a listing failure other than absence', () => {
    const denied: ListDirectory = () => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    };

    expect(() => islandEntriesIn('/nowhere/.rafa', denied)).toThrow('EACCES');
  });
});

describe('readIsland', () => {
  it('reads the root\'s own folder as an island when the state root is elsewhere', () => {
    const { root, stateRoot } = freshRoots();
    plant(root, ['effort/', ISLAND_IGNORED]);

    expect(readIsland(foundOver(root, stateRoot))).toEqual({
      dir: join(root, '.rafa'),
      target: join(stateRoot, '.rafa'),
      entries: ['effort/'],
    });
  });

  it('answers none when the state root is the root, over the same plant', () => {
    const { root } = freshRoots();
    plant(root, ['effort/', ISLAND_IGNORED]);

    expect(readIsland(foundOver(root, root))).toBeNull();
  });

  it('answers none for a folder holding the seen snapshot alone', () => {
    const { root, stateRoot } = freshRoots();
    plant(root, [ISLAND_IGNORED]);

    expect(readIsland(foundOver(root, stateRoot))).toBeNull();
  });
});

describe('islandWarning', () => {
  it('names the folder, its entries, the target and both steps', () => {
    const line = islandWarning({ dir: '/w/.rafa', target: '/m/.rafa', entries: ['effort/', 'plans/'] });

    expect(line).toBe('this worktree keeps state rafa no longer reads in /w/.rafa: effort/, plans/; '
      + 'the project\'s state is in /m/.rafa. To keep it, move plans/ into /m/.rafa/, '
      + 'and run `rafa effort import /w/.rafa/effort/effort.sqlite` to merge effort/ into the project\'s store, '
      + 'then remove /w/.rafa.');
  });

  it('leaves out the import step without effort/, and the move step with effort/ alone', () => {
    const plans = islandWarning({ dir: '/w/.rafa', target: '/m/.rafa', entries: ['plans/'] });
    const effort = islandWarning({ dir: '/w/.rafa', target: '/m/.rafa', entries: ['effort/'] });

    expect(plans).not.toContain('rafa effort import');
    expect(plans).toContain('move plans/ into /m/.rafa/');
    expect(effort).not.toContain('move effort/');
    expect(effort).toContain('rafa effort import /w/.rafa/effort/effort.sqlite');
  });
});

describe('islandWarningsAt', () => {
  it('answers the warning of the project the walk finds', () => {
    const { root, stateRoot } = freshRoots();
    plant(root, ['plans/']);
    const resolve = (): ScopeResolution => foundOver(root, stateRoot);

    const lines = islandWarningsAt(root, { home: tempBase, resolve });

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`in ${join(root, '.rafa')}: plans/`);
  });

  it('answers none when no project holds the start or the walk refuses it', () => {
    const { root, stateRoot } = freshRoots();
    plant(root, ['plans/']);
    const none = (): ScopeResolution => ({ found: false, start: root, home: tempBase, user: scopeAt(tempBase), hint: '' });
    const refused = (): ScopeResolution => {
      throw new ScopeError({ code: 'input:invalid-value', message: 'relative start' });
    };

    expect(islandWarningsAt(root, { home: tempBase, resolve: none })).toEqual([]);
    expect(islandWarningsAt(root, { home: tempBase, resolve: refused })).toEqual([]);
    expect(islandWarningsAt(root, { home: tempBase, resolve: () => foundOver(root, stateRoot) })).toHaveLength(1);
  });

  it('answers a line naming a listing failure rather than throw', () => {
    const { root, stateRoot } = freshRoots();
    const denied: ListDirectory = () => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    };

    const lines = islandWarningsAt(root, { home: tempBase, resolve: () => foundOver(root, stateRoot), list: denied });

    expect(lines).toEqual([`cannot list ${join(root, '.rafa')} for state rafa no longer reads: EACCES: permission denied`]);
  });

  it('throws a walk failure that is not a scope refusal', () => {
    const broken = (): ScopeResolution => {
      throw new TypeError('walk broke');
    };

    expect(() => islandWarningsAt('/x', { home: tempBase, resolve: broken })).toThrow('walk broke');
  });
});
