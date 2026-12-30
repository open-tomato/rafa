/**
 * Tests for loading configured modules (`packages/rafa/src/modules/load.ts`).
 *
 * Every module is a real directory written under a temporary directory
 * of this file's own, outside the repository, holding a `package.json`
 * and the entry files its manifest names, and imported through the
 * loader's default importer. So a syntax error is Bun's own, and each
 * case holds its paths under that directory. The manifest is held to rafa
 * 0.1.0 and the port versions core serves through the manifest seams, so
 * a release moving the version turns no case red.
 *
 * Each refusal sits beside its control: the module it breaks, loaded
 * with that one thing put back.
 *
 * An `npm` source's package is planted in the `node_modules` of a scratch
 * project. The registration of the running rafa's entries lasts for the
 * whole process, so every such case hands the loader one that only notes
 * the call.
 *
 * The linked worktree cases run the real git over a scratch repository
 * under the same directory, its global and system config switched off.
 */
import type { ModuleSource } from '@open-tomato/rafa/core/config';
import type { ModuleLoadSeams, ModuleScope, ModuleSettings } from '@open-tomato/rafa/modules/load';

import '../../../config-registry.js';

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { CORE_ADAPTER_REGISTRY, PORT_VERSIONS } from '@open-tomato/rafa/core/adapters';
import { layTemplatesUnder, parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { disabledFeatures, importModuleEntry, loadInvocationModules, loadModules, moduleSettings } from '@open-tomato/rafa/modules/load';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-module-load-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** What every manifest is held to. */
const MANIFEST_SEAMS = { rafaVersion: '0.1.0', portVersions: PORT_VERSIONS };

/** An adapter entry: its default export is the adapter's create. */
const ADAPTER_SOURCE = 'export default (context) => ({ context });\n';

/** The manifest of a module providing a `demo` tracker and commands. */
function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    manifestVersion: 1,
    types: ['tracker', 'commands'],
    provides: {
      tracker: { kind: 'demo', entry: './tracker.ts' },
      commands: { entry: './commands.ts' },
    },
    requires: { rafa: '>=0.1 <1', ports: { tracker: 1 } },
    ...overrides,
  };
}

/** Writes a module directory of its own, answering it. `packageJson` is written as given when a string. */
function plantModule(packageJson: Record<string, unknown> | string, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tempBase, 'module-'));
  const text = typeof packageJson === 'string'
    ? packageJson
    : JSON.stringify(packageJson);
  writeFileSync(join(dir, 'package.json'), text);
  const planted = { 'tracker.ts': ADAPTER_SOURCE, 'commands.ts': 'export default [];\n', ...files };
  for (const [name, source] of Object.entries(planted)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), source);
  }
  return dir;
}

/** A module named `name` with the demo manifest, overridden. */
function demoModule(name = 'demo', overrides: Record<string, unknown> = {}, files: Record<string, string> = {}): string {
  return plantModule({ name, version: '0.3.0', rafa: manifest(overrides) }, files);
}

/** A `path` source naming `location`. */
function pathSource(location: string): ModuleSource {
  return { kind: 'path', location, ref: null };
}

/** Loads `sources` with `allowList`, against the temporary base. */
function load(sources: readonly ModuleSource[], allowList: readonly string[]) {
  const settings: ModuleSettings = { modules: sources, allowList, scope: 'project', base: tempBase };
  return loadModules(settings, { manifest: MANIFEST_SEAMS });
}

describe('importModuleEntry', () => {
  it('imports an entry by its absolute path and answers its module namespace', async () => {
    const dir = mkdtempSync(join(tempBase, 'entry-'));
    const entry = join(dir, 'commands.ts');
    writeFileSync(entry, 'export default [{ name: "issue next" }];\nexport const marker = 7;\n');

    const loaded = await importModuleEntry(entry) as { default: unknown; marker: unknown };

    expect(entry.startsWith(tempBase)).toBe(true);
    expect(loaded.default).toEqual([{ name: 'issue next' }]);
    expect(loaded.marker).toBe(7);
  });

  it('rejects for an absolute path no file is at, beside a planted file that imports', async () => {
    const dir = mkdtempSync(join(tempBase, 'entry-'));
    const planted = join(dir, 'commands.ts');
    writeFileSync(planted, 'export default [];\n');

    expect(await importModuleEntry(planted)).toHaveProperty('default', []);
    await expect(importModuleEntry(join(dir, 'missing.ts'))).rejects.toThrow();
  });

  it('rejects for an entry with a syntax error, its own file with the bracket put back importing', async () => {
    const dir = mkdtempSync(join(tempBase, 'entry-'));
    const broken = join(dir, 'broken.ts');
    const working = join(dir, 'working.ts');
    writeFileSync(broken, 'export default [\n');
    writeFileSync(working, 'export default [\n];\n');

    expect(await importModuleEntry(working)).toHaveProperty('default', []);
    await expect(importModuleEntry(broken)).rejects.toThrow();
  });
});

describe('a path source allowList names', () => {
  it('registers its adapters, hands on its command entry and warns about nothing', async () => {
    const dir = demoModule();

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.warnings).toEqual([]);
    expect(loaded.modules).toEqual([{
      at: 'modules[0]',
      source: pathSource(dir),
      name: 'demo',
      version: '0.3.0',
      directory: dir,
      types: ['tracker', 'commands'],
      enabled: true,
      state: 'loaded',
      adapters: ['tracker/demo'],
      commands: join(dir, 'commands.ts'),
      problems: [],
    }]);
    expect(loaded.commands).toEqual([{ name: 'demo', entry: join(dir, 'commands.ts') }]);
    const adapter = loaded.adapters.find('tracker', 'demo');
    expect(adapter?.portVersion).toBe(1);
    expect(adapter?.create({ repoRoot: '/repo' })).toEqual({ context: { repoRoot: '/repo' } } as never);
    expect(loaded.adapters.kinds('tracker')).toEqual([...CORE_ADAPTER_REGISTRY.kinds('tracker'), 'demo']);
    expect(CORE_ADAPTER_REGISTRY.find('tracker', 'demo')).toBeUndefined();
  });

  it('carries the config key its manifest declares on its command entry, and none for one declaring no key', async () => {
    const keyed = demoModule('keyed', {
      provides: {
        tracker: { kind: 'keyed', entry: './tracker.ts' },
        commands: { entry: './commands.ts' },
        config: { key: 'keyed' },
      },
    });
    const bare = demoModule('bare', {
      provides: { tracker: { kind: 'bare', entry: './tracker.ts' }, commands: { entry: './commands.ts' } },
    });

    const loaded = await load([pathSource(keyed), pathSource(bare)], ['keyed', 'bare']);

    expect(loaded.warnings).toEqual([]);
    expect(loaded.commands).toStrictEqual([
      { name: 'keyed', entry: join(keyed, 'commands.ts'), configKey: 'keyed' },
      { name: 'bare', entry: join(bare, 'commands.ts') },
    ]);
  });

  it('resolves a relative path against the base, and a scoped package name is its name', async () => {
    const dir = plantModule({ name: '@scope/demo', rafa: manifest() });
    const relativePath = dir.slice(tempBase.length + 1);

    const loaded = await load([pathSource(relativePath)], ['@scope/demo']);

    expect(loaded.modules.map((module) => [module.directory, module.state, module.version])).toEqual([[dir, 'loaded', null]]);
    expect(loaded.commands).toEqual([{ name: '@scope/demo', entry: join(dir, 'commands.ts') }]);
  });

  it('registers an output and a store beside a tracker, each at the version its manifest states', async () => {
    const dir = demoModule('many', {
      types: ['tracker', 'store', 'output'],
      provides: {
        tracker: { kind: 'demo', entry: './tracker.ts' },
        store: { kind: 'selfhosted', entry: './adapters/store.ts' },
        output: { kind: 'mqtt', entry: './adapters/output.ts', channels: ['socket'] },
      },
      requires: { rafa: '>=0.1', ports: { tracker: 1, store: 1, output: 1 } },
    }, { 'adapters/store.ts': ADAPTER_SOURCE, 'adapters/output.ts': ADAPTER_SOURCE });

    const loaded = await load([pathSource(dir)], ['many']);

    expect(loaded.warnings).toEqual([]);
    expect(loaded.modules[0]?.adapters).toEqual(['tracker/demo', 'store/selfhosted', 'output/mqtt']);
    expect(loaded.commands).toEqual([]);
    expect(loaded.adapters.find('store', 'selfhosted')).toBeDefined();
    expect(loaded.adapters.find('output', 'mqtt')).toBeDefined();
  });
});

describe('the sync-fixture module under testdata', () => {
  const dir = join(import.meta.dir, '..', '..', '..', '..', 'packages', 'rafa', 'src', 'modules', 'testdata', 'sync-fixture');

  it('registers its sync adapter under the sync port and its kind, answering the Sync its entry makes', async () => {
    const loaded = await load([pathSource(dir)], ['sync-fixture']);

    expect(loaded.warnings).toEqual([]);
    expect(loaded.modules.map((module) => [module.name, module.state, module.types, module.adapters, module.commands]))
      .toEqual([['sync-fixture', 'loaded', ['sync'], ['sync/git'], null]]);
    const adapter = loaded.adapters.find('sync', 'git');
    expect(adapter?.portVersion).toBe(1);
    const sync = adapter?.create({ repoRoot: '/repo' });
    expect(sync?.kind).toBe('git');
    expect(await sync?.push({ to: null })).toEqual({ status: 'pushed', path: null });
    expect(await sync?.pull({ from: null, dryRun: true })).toEqual({ status: 'nothing-to-sync' });
    expect(loaded.adapters.kinds('sync')).toEqual([...CORE_ADAPTER_REGISTRY.kinds('sync'), 'git']);
    expect(CORE_ADAPTER_REGISTRY.find('sync', 'git')).toBeUndefined();
  });

  it('registers nothing when allowList does not name it', async () => {
    const loaded = await load([pathSource(dir)], []);

    expect(loaded.modules.map((module) => [module.state, module.types, module.adapters, module.problems]))
      .toEqual([['disabled', ['sync'], [], []]]);
    expect(loaded.adapters).toBe(CORE_ADAPTER_REGISTRY);
    expect(loaded.adapters.find('sync', 'git')).toBeUndefined();
  });
});

describe('a module\'s sync adapter', () => {
  it('is refused as a core kind when it registers sync/local, which core holds', async () => {
    const dir = demoModule('demo', {
      types: ['sync'],
      provides: { sync: { kind: 'local', entry: './tracker.ts' } },
      requires: { rafa: '>=0.1', ports: { sync: 1 } },
    });

    const settings: ModuleSettings = { modules: [pathSource(dir)], allowList: ['demo'], scope: 'project', base: tempBase };
    const loaded = await loadModules(settings, { manifest: MANIFEST_SEAMS });

    expect(CORE_ADAPTER_REGISTRY.kinds('sync')).toContain('local');
    expect(loaded.warnings).toEqual(['module "demo": adapter registry: sync/local is already registered']);
    expect(loaded.modules[0]?.state).toBe('refused');
    expect(loaded.adapters).toBe(CORE_ADAPTER_REGISTRY);
  });

  it('names both port numbers when core does not serve the sync version its manifest states', async () => {
    const dir = demoModule('demo', {
      types: ['sync'],
      provides: { sync: { kind: 'demo-sync', entry: './tracker.ts' } },
      requires: { rafa: '>=0.1', ports: { sync: 2 } },
    });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.warnings).toEqual([`module "demo": ${join(dir, 'package.json')}: rafa.requires.ports.sync is 2, but core serves sync port version 1`]);
    expect(loaded.modules[0]?.state).toBe('refused');
    expect(loaded.adapters.find('sync', 'demo-sync')).toBeUndefined();
    expect(loaded.commands).toEqual([]);
  });
});

describe('a module allowList does not name', () => {
  it('is read and validated, and loads nothing and warns about nothing', async () => {
    const dir = demoModule();
    const broken = demoModule('broken', { requires: { rafa: '>=0.1', ports: { tracker: 2 } } });

    const loaded = await load([pathSource(dir), pathSource(broken)], []);

    expect(loaded.modules.map((module) => [module.name, module.enabled, module.state, module.types, module.adapters, module.commands]))
      .toEqual([
        ['demo', false, 'disabled', ['tracker', 'commands'], [], null],
        ['broken', false, 'disabled', [], [], null],
      ]);
    expect(loaded.modules[1]?.problems).toEqual([`${join(broken, 'package.json')}: rafa.requires.ports.tracker is 2, but core serves tracker port version 1`]);
    expect(loaded.warnings).toEqual([]);
    expect(loaded.commands).toEqual([]);
    expect(loaded.adapters).toBe(CORE_ADAPTER_REGISTRY);
  });
});

describe('a github source', () => {
  const github: ModuleSource = { kind: 'github', location: 'someone/rafa-obsidian', ref: 'v0.3.0' };
  const problem = 'github source "someone/rafa-obsidian" is refused: phase 1 loads path sources alone, and installing a package or a repository is phase 7\'s';

  it('is refused by name, warning when allowList names it', async () => {
    const loaded = await load([github], ['someone/rafa-obsidian']);

    expect(loaded.modules.map((module) => [module.name, module.state, module.problems])).toEqual([['someone/rafa-obsidian', 'refused', [problem]]]);
    expect(loaded.warnings).toEqual([`module "someone/rafa-obsidian": ${problem}`]);
    expect(loaded.commands).toEqual([]);
  });

  it('is listed disabled with the same problem and no warning when allowList does not name it', async () => {
    const loaded = await load([github], []);

    expect(loaded.modules.map((module) => [module.state, module.problems])).toEqual([['disabled', [problem]]]);
    expect(loaded.warnings).toEqual([]);
  });
});

describe('an npm source', () => {
  const NAME = '@rafa-fixture/npm-demo';
  const demoPackage = { name: NAME, version: '0.3.0', rafa: manifest() };

  /** An `npm` source naming `location`. */
  function npmSource(location: string = NAME): ModuleSource {
    return { kind: 'npm', location, ref: null };
  }

  /** A scratch project of its own: `<scratch>/work/project`. */
  function plantProject(): string {
    const root = join(mkdtempSync(join(tempBase, 'npm-')), 'work', 'project');
    mkdirSync(root, { recursive: true });
    return root;
  }

  /** Writes a package under `<folder>/node_modules/<NAME>`, answering its directory. */
  function plantPackage(folder: string, packageJson: unknown = demoPackage): string {
    const directory = join(folder, 'node_modules', NAME);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'package.json'), JSON.stringify(packageJson));
    writeFileSync(join(directory, 'tracker.ts'), ADAPTER_SOURCE);
    writeFileSync(join(directory, 'commands.ts'), 'export default [];\n');
    return directory;
  }

  /** What a load of `sources` in the project at `base` came to, and what it did in order: `register`, then each path imported. */
  async function loadNoting(
    base: string,
    { sources = [npmSource()], allowList = [NAME], scope = 'project' }: {
      readonly sources?: readonly ModuleSource[];
      readonly allowList?: readonly string[];
      readonly scope?: ModuleScope;
    } = {},
  ) {
    const did: string[] = [];
    const seams: ModuleLoadSeams = {
      manifest: MANIFEST_SEAMS,
      registerEntries: () => {
        did.push('register');
      },
      importModule: (entry) => {
        did.push(entry);
        return importModuleEntry(entry);
      },
    };
    const loaded = await loadModules({ modules: sources, allowList, scope, base }, seams);
    return { loaded, did };
  }

  it('loads the package the project installed, registering the running entries before its entry is imported', async () => {
    const root = plantProject();
    const directory = plantPackage(root);

    const { loaded, did } = await loadNoting(root);

    expect(loaded.warnings).toEqual([]);
    expect(loaded.modules).toEqual([{
      at: 'modules[0]',
      source: npmSource(),
      name: NAME,
      version: '0.3.0',
      directory,
      types: ['tracker', 'commands'],
      enabled: true,
      state: 'loaded',
      adapters: ['tracker/demo'],
      commands: join(directory, 'commands.ts'),
      problems: [],
    }]);
    expect(loaded.commands).toEqual([{ name: NAME, entry: join(directory, 'commands.ts') }]);
    expect(loaded.adapters.find('tracker', 'demo')?.create({ repoRoot: '/repo' })).toEqual({ context: { repoRoot: '/repo' } } as never);
    expect(did).toEqual(['register', join(directory, 'tracker.ts')]);
  });

  it('registers them for a module of commands alone, whose entry the dispatcher imports later', async () => {
    const root = plantProject();
    plantPackage(root, {
      name: NAME,
      rafa: manifest({ types: ['commands'], provides: { commands: { entry: './commands.ts' } }, requires: { rafa: '>=0.1' } }),
    });

    const { loaded, did } = await loadNoting(root);

    expect(loaded.modules.map((module) => module.state)).toEqual(['loaded']);
    expect(did).toEqual(['register']);
  });

  it('registers nothing for a path module, nor before one listed ahead of the npm module is imported', async () => {
    const root = plantProject();
    const directory = plantPackage(root);
    const beside = demoModule('beside', {
      provides: { tracker: { kind: 'beside', entry: './tracker.ts' }, commands: { entry: './commands.ts' } },
    });
    const sources = [pathSource(beside), npmSource()];

    const alone = await loadNoting(root, { sources: [pathSource(beside)], allowList: ['beside'] });
    const both = await loadNoting(root, { sources, allowList: ['beside', NAME] });

    expect(alone.did).toEqual([join(beside, 'tracker.ts')]);
    expect(both.did).toEqual([join(beside, 'tracker.ts'), 'register', join(directory, 'tracker.ts')]);
  });

  it('reads and validates a disabled one, importing and registering nothing', async () => {
    const root = plantProject();
    const directory = plantPackage(root);

    const { loaded, did } = await loadNoting(root, { allowList: [] });

    expect(loaded.modules.map((module) => [module.state, module.directory, module.types, module.problems]))
      .toEqual([['disabled', directory, ['tracker', 'commands'], []]]);
    expect(loaded.warnings).toEqual([]);
    expect(did).toEqual([]);
  });

  /** Loads the source in the project and holds it refused for `problem`, with nothing imported or registered. */
  async function expectRefused(root: string, problem: string, { name = NAME, scope = 'project' }: { readonly name?: string; readonly scope?: ModuleScope } = {}) {
    const enabled = await loadNoting(root, { sources: [npmSource(name)], allowList: [name], scope });
    const disabled = await loadNoting(root, { sources: [npmSource(name)], allowList: [], scope });

    expect(enabled.loaded.modules.map((module) => [module.name, module.state, module.problems])).toEqual([[name, 'refused', [problem]]]);
    expect(enabled.loaded.warnings).toEqual([`module "${name}": ${problem}`]);
    expect(enabled.loaded.commands).toEqual([]);
    expect(enabled.loaded.adapters).toBe(CORE_ADAPTER_REGISTRY);
    expect(disabled.loaded.modules.map((module) => [module.name, module.state, module.problems])).toEqual([[name, 'disabled', [problem]]]);
    expect(disabled.loaded.warnings).toEqual([]);
    expect([...enabled.did, ...disabled.did]).toEqual([]);
  }

  it.each(['../x', '/etc/x'])('is refused for %p, which is no package name', async (name) => {
    await expectRefused(plantProject(), `npm source "${name}" is refused: it is not a valid npm package name`, { name });
  });

  it('is refused when the project has not installed the package', async () => {
    const root = plantProject();

    await expectRefused(root, `npm source "${NAME}" is refused: it is not installed in the project ${root}, and rafa installs no module itself`);
  });

  it('is refused when the package found is outside the project, naming the path', async () => {
    const root = plantProject();
    const above = plantPackage(dirname(root));

    await expectRefused(root, `npm source "${NAME}" is refused: it was found at ${above}, outside the project ${root}`);
    expect((await loadNoting(dirname(root))).loaded.modules[0]?.state).toBe('loaded');
  });

  it('is refused when the user scope gave it, where the same source of the project loads', async () => {
    const root = plantProject();
    plantPackage(root);

    await expectRefused(
      root,
      `npm source "${NAME}" is refused: the user scope's config gives it, and only a project's own config can name a module installed in that project`,
      { scope: 'user' },
    );
    expect((await loadNoting(root)).loaded.modules[0]?.state).toBe('loaded');
  });

  it('is refused when its package.json holds another name, naming both, or none', async () => {
    const other = plantProject();
    const unnamed = plantProject();
    const otherFile = join(plantPackage(other, { ...demoPackage, name: '@rafa-fixture/other' }), 'package.json');
    const unnamedFile = join(plantPackage(unnamed, { rafa: manifest() }), 'package.json');

    await expectRefused(other, `${otherFile}: name is "@rafa-fixture/other", expected "${NAME}", the name the npm source gives`);
    await expectRefused(unnamed, `${unnamedFile}: name is undefined, expected "${NAME}", the name the npm source gives`);
  });

  it('is refused when the running rafa does not meet its requires.rafa, naming both versions', async () => {
    const root = plantProject();
    const file = join(plantPackage(root, { ...demoPackage, rafa: manifest({ requires: { rafa: '>=0.2 <1', ports: { tracker: 1 } } }) }), 'package.json');

    await expectRefused(root, `${file}: rafa.requires.rafa is ">=0.2 <1", which the running rafa 0.1.0 does not satisfy`);
  });

  it('keeps the name the source gives when its package.json is no JSON object or carries no manifest', async () => {
    const list = plantProject();
    const bare = plantProject();
    const listFile = join(plantPackage(list, []), 'package.json');
    const bareFile = join(plantPackage(bare, { name: NAME }), 'package.json');

    await expectRefused(list, `${listFile} is a list, expected a mapping`);
    await expectRefused(bare, `${bareFile} carries no rafa manifest`);
  });

  it('loads through a link to a folder inside the project, as pnpm installs one', async () => {
    const root = plantProject();
    const installed = plantPackage(join(root, 'node_modules', '.pnpm', 'npm-demo@0.3.0'));
    const link = join(root, 'node_modules', NAME);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(installed, link);

    const { loaded } = await loadNoting(root);

    expect(loaded.modules.map((module) => [module.state, module.directory])).toEqual([['loaded', link]]);
  });

  it('is refused as the second source giving a name a path source gave', async () => {
    const root = plantProject();
    const directory = plantPackage(root);

    const { loaded } = await loadNoting(root, { sources: [pathSource(directory), npmSource()] });

    expect(loaded.modules.map((module) => module.state)).toEqual(['loaded', 'refused']);
    expect(loaded.warnings).toEqual([`module "${NAME}": modules[1] gives the module "${NAME}", which modules[0] gives already`]);
  });
});

describe('an enabled module that is refused', () => {
  it('names both port numbers when core does not serve the version its manifest states', async () => {
    const dir = demoModule('demo', { requires: { rafa: '>=0.1', ports: { tracker: 2 } } });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.warnings).toEqual([`module "demo": ${join(dir, 'package.json')}: rafa.requires.ports.tracker is 2, but core serves tracker port version 1`]);
    expect(loaded.modules[0]?.state).toBe('refused');
    expect(loaded.adapters.find('tracker', 'demo')).toBeUndefined();
    expect(loaded.commands).toEqual([]);
  });

  it('refuses a module providing a learning source', async () => {
    const dir = demoModule('demo', {
      types: ['learning'],
      provides: { learning: { kind: 'remote', entry: './tracker.ts' } },
      requires: { rafa: '>=0.1', ports: { learning: 1 } },
    });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.modules[0]?.state).toBe('refused');
    expect(loaded.warnings.join('\n')).toContain('rafa.types[0] is "learning", which core closes to third parties');
    expect(loaded.adapters.find('learning', 'remote')).toBeUndefined();
  });

  it('registers none of its adapters when one kind is already held, and hands on no command entry', async () => {
    const dir = demoModule('demo', {
      types: ['tracker', 'store', 'commands'],
      provides: {
        tracker: { kind: 'github', entry: './tracker.ts' },
        store: { kind: 'selfhosted', entry: './tracker.ts' },
        commands: { entry: './commands.ts' },
      },
      requires: { rafa: '>=0.1', ports: { tracker: 1, store: 1 } },
    });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.warnings).toEqual(['module "demo": adapter registry: tracker/github is already registered']);
    expect(loaded.modules[0]?.adapters).toEqual([]);
    expect(loaded.adapters.find('store', 'selfhosted')).toBeUndefined();
    expect(loaded.adapters).toBe(CORE_ADAPTER_REGISTRY);
    expect(loaded.commands).toEqual([]);
  });

  it('refuses an adapter entry whose default export is no function', async () => {
    const dir = demoModule('demo', {}, { 'tracker.ts': 'export default { kind: "demo" };\n' });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.warnings).toEqual([`module "demo": provides.tracker.entry ${join(dir, 'tracker.ts')} has default export a mapping, expected the adapter's create function`]);
  });

  it('refuses an adapter entry that fails to import, naming its path', async () => {
    const dir = demoModule('demo', {}, { 'tracker.ts': 'export default (context) => ({ context };\n' });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.modules[0]?.state).toBe('refused');
    expect(loaded.warnings).toHaveLength(1);
    expect(loaded.warnings[0]).toStartWith(`module "demo": provides.tracker.entry ${join(dir, 'tracker.ts')} failed to import: `);
  });

  it('refuses an entry resolving outside the module directory', async () => {
    const dir = demoModule('demo', {
      provides: { tracker: { kind: 'demo', entry: '../elsewhere/tracker.ts' }, commands: { entry: '/etc/commands.ts' } },
    });

    const loaded = await load([pathSource(dir)], ['demo']);

    expect(loaded.warnings).toEqual([
      `module "demo": provides.tracker.entry is "../elsewhere/tracker.ts", which resolves outside the module directory ${dir}`,
      `module "demo": provides.commands.entry is "/etc/commands.ts", which resolves outside the module directory ${dir}`,
    ]);
  });

  it('refuses a directory with no package.json, one that is no JSON, and one with no name', async () => {
    const missing = join(tempBase, 'no-such-module');
    const notJson = plantModule('{ "name": ');
    const unnamed = plantModule({ rafa: manifest() });

    const loaded = await load([pathSource(missing), pathSource(notJson), pathSource(unnamed)], ['demo']);

    expect(loaded.modules.map((module) => [module.name, module.state])).toEqual([[null, 'disabled'], [null, 'disabled'], [null, 'disabled']]);
    expect(loaded.modules[0]?.problems[0]).toStartWith(`${join(missing, 'package.json')} cannot be read as JSON: `);
    expect(loaded.modules[1]?.problems[0]).toStartWith(`${join(notJson, 'package.json')} cannot be read as JSON: `);
    expect(loaded.modules[2]?.problems).toEqual([`${join(unnamed, 'package.json')}: name is undefined, expected a package name with no space and no leading dash`]);
    expect(loaded.warnings).toEqual(['allowList names the module "demo", which no modules: source gives']);
  });

  it('reads a rafa manifest under __proto__ as no manifest, where the same manifest under rafa loads', async () => {
    const hidden = plantModule(`{ "name": "hidden", "__proto__": { "rafa": ${JSON.stringify(manifest())} } }`);
    const control = plantModule({ name: 'control', rafa: manifest() });

    const loaded = await load([pathSource(hidden), pathSource(control)], ['hidden', 'control']);

    expect(loaded.modules.map((module) => [module.name, module.state, module.problems])).toEqual([
      ['hidden', 'refused', [`${join(hidden, 'package.json')} carries no rafa manifest`]],
      ['control', 'loaded', []],
    ]);
    expect(({} as Record<string, unknown>)['rafa']).toBeUndefined();
  });

  it('refuses the second source giving a name, keeping the first loaded', async () => {
    const first = demoModule('demo');
    const second = demoModule('demo');

    const loaded = await load([pathSource(first), pathSource(second)], ['demo']);

    expect(loaded.modules.map((module) => module.state)).toEqual(['loaded', 'refused']);
    expect(loaded.warnings).toEqual(['module "demo": modules[1] gives the module "demo", which modules[0] gives already']);
    expect(loaded.commands).toEqual([{ name: 'demo', entry: join(first, 'commands.ts') }]);
  });
});

describe('moduleSettings', () => {
  it('resolves a relative path against the project root, or against the home when the user scope gave modules', () => {
    const place = { root: '/project', home: '/home/someone' };
    const fromFile = resolveConfig({ cli: {}, file: parseConfigText('modules:\n  - path: ../x\n', '/project/.rafa/config.yaml'), user: null });
    const fromUser = resolveConfig({ cli: {}, file: null, user: parseConfigText('modules:\n  - path: ../x\nallowList: [x]\n', '/home/someone/.rafa/config.yaml') });

    expect(moduleSettings(fromFile, place)).toEqual({ modules: [pathSource('../x')], allowList: [], scope: 'project', base: '/project', disabledFeatures: [] });
    expect(moduleSettings(fromUser, place)).toEqual({ modules: [pathSource('../x')], allowList: ['x'], scope: 'user', base: '/home/someone', disabledFeatures: [] });
  });

  it('answers the project scope for a config giving no modules, and the user scope for either of its files', () => {
    const place = { root: '/project', home: '/home/someone' };
    const text = 'modules:\n  - npm: x\n';
    const scopes = [
      resolveConfig({ cli: {}, file: null, user: null }),
      resolveConfig({ local: parseConfigText(text, '/project/.rafa/config.yaml') }),
      resolveConfig({ userLocal: parseConfigText(text, '/home/someone/.rafa/config.yaml') }),
      resolveConfig({ user: parseConfigText(text, '/home/someone/.rafa/rafa.config.ts') }),
    ].map((resolved) => moduleSettings(resolved, place).scope);

    expect(scopes).toEqual(['project', 'project', 'user', 'user']);
  });

  it('counts modules a template gave as the scope\'s whose file names the template', () => {
    const place = { root: '/project', home: '/home/someone' };
    const template = { name: 'hub', values: parseConfigText('modules:\n  - npm: x\n', 'template hub').values };
    const naming = (path: string) => layTemplatesUnder(parseConfigText('version: 1\n', path), [template]);
    const fromFile = resolveConfig({ file: naming('/project/rafa.config.ts'), user: null });
    const fromUser = resolveConfig({ file: null, user: naming('/home/someone/.rafa/rafa.config.ts') });

    expect([fromFile.sources.modules, fromUser.sources.modules]).toEqual(['template', 'template']);
    expect(moduleSettings(fromFile, place)).toMatchObject({ scope: 'project', base: '/project' });
    expect(moduleSettings(fromUser, place)).toMatchObject({ scope: 'user', base: '/home/someone' });
  });
});

describe('disabledFeatures', () => {
  it('names each feature whose key resolved false, in FEATURES_SETTINGS order, and none for the defaults', () => {
    const off = resolveConfig({ cli: {}, file: parseConfigText('features:\n  release: false\n  board: false\n  pr: true\n', '/project/.rafa/config.yaml'), user: null });
    const defaults = resolveConfig({ cli: {}, file: null, user: null });

    expect(disabledFeatures(off.config)).toEqual(['board', 'release']);
    expect(disabledFeatures(defaults.config)).toEqual([]);
  });
});

describe('loadModules and disabledFeatures', () => {
  it('hands on the features its settings carry, and answers none when they carry none', async () => {
    const carried = await loadModules({ modules: [], allowList: [], scope: 'project', base: tempBase, disabledFeatures: ['pr'] });
    const left = await loadModules({ modules: [], allowList: [], scope: 'project', base: tempBase });

    expect(carried.disabledFeatures).toEqual(['pr']);
    expect(left.disabledFeatures).toEqual([]);
  });
});

describe('loadInvocationModules', () => {
  /** A project root holding `configText` as its config, beside a home of its own. */
  function plantProject(configText: string): { root: string; home: string } {
    const scope = mkdtempSync(join(tempBase, 'project-'));
    const root = join(scope, 'root');
    const home = join(scope, 'home');
    mkdirSync(join(root, '.rafa'), { recursive: true });
    mkdirSync(join(root, 'sub'));
    mkdirSync(home);
    writeFileSync(join(root, '.rafa', 'config.yaml'), configText);
    return { root, home };
  }

  it('loads the modules of the project the working directory is in, its unknown keys warned about by nobody', async () => {
    const dir = plantModule({ name: 'demo', rafa: manifest() });
    const { root, home } = plantProject(`version: 1\nnonesuch: 1\nmodules:\n  - path: ${dir}\nallowList: [demo]\n`);

    const loaded = await loadInvocationModules({ cwd: join(root, 'sub'), home }, { manifest: MANIFEST_SEAMS });

    expect(loaded.warnings).toEqual([]);
    expect(loaded.commands).toEqual([{ name: 'demo', entry: join(dir, 'commands.ts') }]);
  });

  /** `plantProject` with `userText` written as the user scope's config under its home. */
  function plantWithUser(configText: string, userText: string): { root: string; home: string } {
    const project = plantProject(configText);
    mkdirSync(join(project.home, '.rafa'));
    writeFileSync(join(project.home, '.rafa', 'config.yaml'), userText);
    return project;
  }

  it('answers pr disabled for a project config setting features.pr to false, and none for the same project without it', async () => {
    const off = plantProject('version: 1\nfeatures:\n  pr: false\n');
    const control = plantProject('version: 1\n');

    const disabled = await loadInvocationModules({ cwd: off.root, home: off.home });
    const enabled = await loadInvocationModules({ cwd: control.root, home: control.home });

    expect(disabled.disabledFeatures).toEqual(['pr']);
    expect(enabled.disabledFeatures).toEqual([]);
  });

  it('reads a user-scope features.pr: false that the project leaves unset, and lets the project outrank it', async () => {
    const userOnly = plantWithUser('version: 1\n', 'features:\n  pr: false\n');
    const outranked = plantWithUser('version: 1\nfeatures:\n  pr: true\n', 'features:\n  pr: false\n');

    const fromUser = await loadInvocationModules({ cwd: userOnly.root, home: userOnly.home });
    const fromProject = await loadInvocationModules({ cwd: outranked.root, home: outranked.home });

    expect(fromUser.disabledFeatures).toEqual(['pr']);
    expect(fromProject.disabledFeatures).toEqual([]);
  });

  it('answers no disabled feature outside a project, even with a user-scope file turning pr off', async () => {
    const outside = mkdtempSync(join(tempBase, 'outside-'));
    const home = join(outside, 'home');
    mkdirSync(join(home, '.rafa'), { recursive: true });
    writeFileSync(join(home, '.rafa', 'config.yaml'), 'features:\n  pr: false\n');

    const loaded = await loadInvocationModules({ cwd: outside, home });

    expect(loaded.disabledFeatures).toEqual([]);
  });

  it('loads none outside a project, warning about nothing', async () => {
    const outside = mkdtempSync(join(tempBase, 'outside-'));

    const loaded = await loadInvocationModules({ cwd: outside, home: join(outside, 'home') });

    expect(loaded).toEqual({ adapters: CORE_ADAPTER_REGISTRY, commands: [], modules: [], warnings: [], disabledFeatures: [] });
  });

  it('loads none and warns nothing for a config that cannot be used and for a relative working directory, where the same project with a usable config loads', async () => {
    const dir = plantModule({ name: 'demo', rafa: manifest() });
    const refusedProject = plantProject(`version: 1\nstore: postgres\nmodules:\n  - path: ${dir}\nallowList: [demo]\n`);
    const control = plantProject(`version: 1\nmodules:\n  - path: ${dir}\nallowList: [demo]\n`);
    const none = { adapters: CORE_ADAPTER_REGISTRY, commands: [], modules: [], warnings: [], disabledFeatures: [] };

    const refused = await loadInvocationModules({ cwd: refusedProject.root, home: refusedProject.home }, { manifest: MANIFEST_SEAMS });
    const relativeCwd = await loadInvocationModules({ cwd: 'relative/dir', home: control.home }, { manifest: MANIFEST_SEAMS });
    const loaded = await loadInvocationModules({ cwd: control.root, home: control.home }, { manifest: MANIFEST_SEAMS });

    expect(refused).toEqual(none);
    expect(relativeCwd).toEqual(none);
    expect(loaded.commands).toEqual([{ name: 'demo', entry: join(dir, 'commands.ts') }]);
  });
});

describe('loadInvocationModules in a linked worktree', () => {
  /** Runs git in `cwd` under no config but its own, throwing with what it said when it fails. */
  function git(cwd: string, ...args: readonly string[]): void {
    const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
    const env = {
      ...Object.fromEntries(inherited),
      HOME: tempBase,
      XDG_CONFIG_HOME: tempBase,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      ...gitIdentityEnv(),
    };
    const run = spawnSync('git', [...args], { cwd, encoding: 'utf8', env });
    if (run.error !== undefined) throw run.error;
    if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  }

  /** Writes `text` at `name` under `dir`, creating its folder. */
  function plantFile(dir: string, name: string, text: string): void {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }

  /** The keys naming the module at `./tools/<name>`, a relative path, so the root it resolves against picks the copy. */
  function namingModule(name: string): Record<string, unknown> {
    return { modules: [{ path: `./tools/${name}` }], allowList: [name] };
  }

  /** The command entry of the module `name` as the checkout `dir` holds it. */
  function entryIn(dir: string, name: string): { name: string; entry: string } {
    return { name, entry: join(dir, 'tools', name, 'commands.ts') };
  }

  /**
   * A main checkout committing the modules `one` and `two` under `tools/`
   * and an empty `rafa.config.ts`, its untracked `.rafa/config.yaml`
   * holding `mainKeys`, and a linked worktree beside it with no `.rafa/`,
   * its `rafa.config.ts` holding `branchKeys`.
   */
  function plantRepository(mainKeys: object, branchKeys: object = {}): { main: string; beside: string; home: string } {
    const base = mkdtempSync(join(tempBase, 'repository-'));
    const [main, beside, home] = [join(base, 'main'), join(base, 'beside'), join(base, 'home')];
    mkdirSync(main);
    mkdirSync(home);
    for (const name of ['one', 'two']) {
      plantFile(main, `tools/${name}/package.json`, JSON.stringify({ name, rafa: manifest() }));
      plantFile(main, `tools/${name}/tracker.ts`, ADAPTER_SOURCE);
      plantFile(main, `tools/${name}/commands.ts`, 'export default [];\n');
    }
    plantFile(main, 'rafa.config.ts', 'export default {};\n');
    git(main, 'init', '-q');
    git(main, 'add', '.');
    git(main, 'commit', '-q', '-m', 'init');
    git(main, 'worktree', 'add', '-q', '-b', 'beside', beside);
    plantFile(main, '.rafa/config.yaml', JSON.stringify(mainKeys));
    plantFile(beside, 'rafa.config.ts', `export default ${JSON.stringify(branchKeys)};\n`);
    return { main, beside, home };
  }

  /** What an invocation run in `cwd` loads. */
  function loadFrom(cwd: string, home: string) {
    return loadInvocationModules({ cwd, home }, { manifest: MANIFEST_SEAMS });
  }

  it('loads the worktree\'s copy of a module only the main checkout\'s .rafa/config.yaml names, with the features that file turns off', async () => {
    const { main, beside, home } = plantRepository({ ...namingModule('one'), features: { pr: false } });

    const fromWorktree = await loadFrom(beside, home);
    const fromMain = await loadFrom(main, home);

    expect(fromWorktree.warnings).toEqual([]);
    expect(fromWorktree.commands).toEqual([entryIn(beside, 'one')]);
    expect(fromWorktree.disabledFeatures).toEqual(['pr']);
    expect(fromMain.commands).toEqual([entryIn(main, 'one')]);
  });

  it('loads a module only the branch\'s rafa.config.ts names, which the main checkout does not', async () => {
    const { main, beside, home } = plantRepository({ version: 1 }, namingModule('two'));

    const fromWorktree = await loadFrom(beside, home);
    const fromMain = await loadFrom(main, home);

    expect(fromWorktree.warnings).toEqual([]);
    expect(fromWorktree.commands).toEqual([entryIn(beside, 'two')]);
    expect(fromMain.commands).toEqual([]);
  });

  it('loads the worktree\'s own install of an npm module, and never the main checkout\'s', async () => {
    const { main, beside, home } = plantRepository({ modules: [{ npm: 'npm-demo' }], allowList: ['npm-demo'] });
    const plantInstall = (dir: string) => {
      plantFile(dir, 'node_modules/npm-demo/package.json', JSON.stringify({ name: 'npm-demo', rafa: manifest() }));
      plantFile(dir, 'node_modules/npm-demo/tracker.ts', ADAPTER_SOURCE);
      plantFile(dir, 'node_modules/npm-demo/commands.ts', 'export default [];\n');
    };
    const seams: ModuleLoadSeams = { manifest: MANIFEST_SEAMS, registerEntries: () => {} };
    plantInstall(main);

    const without = await loadInvocationModules({ cwd: beside, home }, seams);
    plantInstall(beside);
    const installed = await loadInvocationModules({ cwd: beside, home }, seams);

    expect(without.modules.map((module) => module.problems)).toEqual([
      [`npm source "npm-demo" is refused: it is not installed in the project ${beside}, and rafa installs no module itself`],
    ]);
    expect(installed.commands).toEqual([{ name: 'npm-demo', entry: join(beside, 'node_modules', 'npm-demo', 'commands.ts') }]);
  });

  it('loads in an island what its own .rafa/config.yaml names, and nothing the main checkout\'s does', async () => {
    const { beside, home } = plantRepository({ ...namingModule('one'), features: { pr: false } });
    plantFile(beside, '.rafa/config.yaml', JSON.stringify(namingModule('two')));

    const fromIsland = await loadFrom(beside, home);

    expect(fromIsland.warnings).toEqual([]);
    expect(fromIsland.commands).toEqual([entryIn(beside, 'two')]);
    expect(fromIsland.disabledFeatures).toEqual([]);
  });
});
