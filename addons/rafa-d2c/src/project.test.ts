import type { RafaContext } from '@open-tomato/rafa-core/core/command';

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'bun:test';

import { D2C_CONFIG_FILE, loadD2cConfig } from './config/load.js';
import { spawnProcess } from './process.js';
import { projectRootsOf, workRootOf } from './project.js';

const D2C_CONFIG = `visual:
  suite: { kind: storybook-jest, package: packages/ui, command: bun run test:visual }
  runner: { kind: host }
  store: { kind: same-repo, set: packages-ui }
`;

const made: string[] = [];

afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Runs git in `cwd`, failing the test on a non-zero exit. */
function git(cwd: string, ...args: string[]): void {
  const result = Bun.spawnSync(['git', ...args], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`);
}

/** A context with no project, as `module exec` hands one, and `home` as HOME. */
function contextAt(home: string): RafaContext {
  return { project: null, env: { HOME: home } } as unknown as RafaContext;
}

describe('projectRootsOf', () => {
  it('answers the context project when the dispatcher resolved one', () => {
    const context = { project: { root: '/srv/linked', stateRoot: '/srv/main' }, env: {} } as unknown as RafaContext;

    expect(projectRootsOf(context, '/elsewhere')).toEqual({ root: '/srv/linked', stateRoot: '/srv/main' });
  });

  it('a linked worktree resolves to the main checkout', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'd2c-scope-')));
    made.push(base);
    const main = join(base, 'main');
    const home = join(base, 'home');
    await mkdir(join(main, '.rafa'), { recursive: true });
    await mkdir(home);
    await writeFile(join(main, '.gitignore'), '.rafa/\n');
    await writeFile(join(main, '.rafa', 'config.yaml'), 'schemaVersion: 1\n');
    await writeFile(join(main, '.rafa', 'd2c.yaml'), 'visual: {}\n');
    git(main, 'init', '-q', '-b', 'main');
    git(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.gitignore');
    git(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
    git(main, 'worktree', 'add', '-q', join(base, 'linked'));
    await mkdir(join(base, 'linked', 'packages'));

    expect(projectRootsOf(contextAt(home), join(base, 'linked'))).toEqual({ root: main, stateRoot: main });
    expect(await workRootOf(main, join(base, 'linked', 'packages'), spawnProcess)).toBe(join(base, 'linked'));
    expect(await workRootOf(main, main, spawnProcess)).toBe(main);
  });

  it('a linked worktree tracking rafa.config.ts reads the main checkout state and runs the suite in itself', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'd2c-scope-')));
    made.push(base);
    const main = join(base, 'main');
    const linked = join(base, 'linked');
    const home = join(base, 'home');
    await mkdir(join(main, '.rafa'), { recursive: true });
    await mkdir(home);
    await writeFile(join(main, '.gitignore'), '.rafa/\n');
    await writeFile(join(main, 'rafa.config.ts'), 'export default {};\n');
    await writeFile(join(main, '.rafa', 'config.yaml'), 'schemaVersion: 1\n');
    await writeFile(join(main, D2C_CONFIG_FILE), D2C_CONFIG);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'add', '.gitignore', 'rafa.config.ts');
    git(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
    git(main, 'worktree', 'add', '-q', linked);
    await mkdir(join(linked, 'packages'));

    const roots = projectRootsOf(contextAt(home), join(linked, 'packages'));
    const workRoot = await workRootOf(roots.root, join(linked, 'packages'), spawnProcess);
    const loaded = await loadD2cConfig(roots.root, spawnProcess, workRoot, roots.stateRoot);

    expect(roots).toEqual({ root: linked, stateRoot: main });
    expect(workRoot).toBe(linked);
    expect(loaded.file).toBe(join(main, D2C_CONFIG_FILE));
    expect(loaded.root).toBe(linked);
    expect(loaded.config.visual.suite).toMatchObject({ package: 'packages/ui' });
    // Control: the worktree's own root holds no d2c config, so a read there refuses.
    expect(loadD2cConfig(roots.root, spawnProcess, workRoot)).rejects.toThrow(join(linked, D2C_CONFIG_FILE));
  });

  it('the work root outside any repository is the project root', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'd2c-scope-')));
    made.push(base);

    expect(await workRootOf(base, base, spawnProcess)).toBe(base);
  });

  it('refuses outside any project with the init hint', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'd2c-scope-')));
    made.push(base);

    expect(() => projectRootsOf(contextAt(join(base, 'home')), base)).toThrow('rafa init');
  });
});
