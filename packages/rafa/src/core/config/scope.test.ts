/**
 * Tests for the scope shapes (`scope.ts`): {@link scopeAt}, which builds
 * a scope from its state base with its config file apart, and
 * {@link projectPath}, which places a configured path under the root or
 * the state root.
 *
 * Every case uses a root and a state root that differ, as in a linked
 * worktree whose state sits in the main checkout, so a path answered
 * under the wrong base fails; one case holds the two equal, as in a main
 * checkout, where both rules answer the same path.
 */
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { projectPath, scopeAt } from './scope.js';

const ROOT = '/work/trees/feature/app';
const STATE_ROOT = '/work/main/app';
const FOUND = { root: ROOT, stateRoot: STATE_ROOT };

describe('scopeAt', () => {
  it('puts dir under the state base and keeps a config file given under another folder', () => {
    const file = join(ROOT, 'rafa.config.ts');

    expect(scopeAt(STATE_ROOT, file)).toEqual({ dir: join(STATE_ROOT, '.rafa'), configFile: file });
  });

  it('names <base>/.rafa/config.yaml when no file is given and the base holds no lookup name', () => {
    expect(scopeAt(STATE_ROOT)).toEqual({
      dir: join(STATE_ROOT, '.rafa'),
      configFile: join(STATE_ROOT, '.rafa', 'config.yaml'),
    });
  });
});

describe('projectPath, the .rafa/ prefix rule', () => {
  it.each([
    ['a file under .rafa/', '.rafa/effort/store.db', join(STATE_ROOT, '.rafa', 'effort', 'store.db')],
    ['.rafa alone', '.rafa', join(STATE_ROOT, '.rafa')],
    ['.rafa/ spelled with a leading ./', './.rafa/plans', join(STATE_ROOT, '.rafa', 'plans')],
  ])('resolves %s against stateRoot', (_case, configured, expected) => {
    expect(projectPath(FOUND, configured)).toBe(expected);
  });
});

describe('projectPath, other relative paths', () => {
  it.each([
    ['a tracked folder', '.changes', join(ROOT, '.changes')],
    ['a tracked file', 'CHANGELOG.md', join(ROOT, 'CHANGELOG.md')],
    ['a name that only starts with .rafa', '.rafaignore', join(ROOT, '.rafaignore')],
    ['a .rafa folder below the top', 'docs/.rafa/x', join(ROOT, 'docs', '.rafa', 'x')],
    ['a path leaving .rafa/ again', '.rafa/../notes', join(ROOT, 'notes')],
  ])('resolves %s against root', (_case, configured, expected) => {
    expect(projectPath(FOUND, configured)).toBe(expected);
  });
});

describe('projectPath, absolute paths', () => {
  it.each([
    ['under neither base', '/var/rafa/store.db'],
    ['a .rafa/ folder of another tree', '/elsewhere/.rafa/effort'],
  ])('answers an absolute path %s as written', (_case, configured) => {
    expect(projectPath(FOUND, configured)).toBe(configured);
  });
});

describe('projectPath in a main checkout', () => {
  it('answers both kinds of relative path under the one folder when stateRoot is root', () => {
    const main = { root: STATE_ROOT, stateRoot: STATE_ROOT };

    expect([projectPath(main, '.rafa/plans'), projectPath(main, '.changes')]).toEqual([
      join(STATE_ROOT, '.rafa', 'plans'),
      join(STATE_ROOT, '.changes'),
    ]);
  });
});
