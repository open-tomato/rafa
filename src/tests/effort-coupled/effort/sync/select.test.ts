/**
 * Tests for the `local` sync strategy and {@link selectSync}
 * (`packages/rafa-effort/src/effort/sync/select.ts`).
 *
 * Each refusal sits beside the selection it refuses made to succeed:
 * `git` refused on core's registry is answered by a registry holding a
 * fixture `git`, and the `modules:` and `allowList:` lines the refusal
 * names are filled in, parsed as a project's config, and loaded through
 * `loadModules` over the `sync-fixture` module under
 * `packages/rafa/src/modules/testdata/`, which then selects that module's `git`. The
 * same text without its `allowList:` line leaves `git` refused, so the
 * lines are what enabled it. The `npm` line is taken out of its comment
 * in place of the `path` line, and loaded from a copy of that module
 * planted in a scratch project's `node_modules`. The same keys are also
 * written as a `rafa.config.ts` and a `rafa.config.mjs`, in a project
 * holding no `.rafa/config.yaml`, and read through `loadConfig`.
 *
 * Every other root is a path under a temporary directory of this file's own
 * that is never made, and each case that selects holds it absent after,
 * so selecting and the `local` strategy are read as touching no disk.
 *
 * The load order of this module and `packages/rafa/src/core/adapters/registry.ts`,
 * which imported each other until the composition root
 * `src/adapter-registry.ts` took core's adapters out of the registry, is
 * read in a child `bun` per import order, since this file has already
 * imported both by the time a case runs. The registry's side is entered
 * through its barrel, `packages/rafa/src/core/adapters/index.ts`, as this module
 * enters it, and each child imports the root after both and calls its
 * `registerCoreAdapters`, since importing the root registers nothing.
 *
 * Three mutations were driven on 2026-09-29 over this file,
 * `packages/rafa/src/core/adapters/registry.test.ts`,
 * `src/tests/adapter-registry.test.ts`
 * and `src/modules/`, with `registry.ts` and `select.ts` restored and
 * verified with `sha256sum -c`. The `sync/local` entry removed reddened
 * sixteen cases, both import-order cases among them. The
 * `SyncModuleMissing` branch dropped, so a module strategy fell through
 * to the `TypeError`, reddened seven, the two config-line cases among
 * them. `select.ts` reading `CORE_ADAPTER_REGISTRY` at its top level
 * failed all five test files under those paths at load, no case passing.
 */
import type { AdapterContext, Adapter } from '@open-tomato/rafa/core/adapters';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { Sync } from '@open-tomato/rafa/ports';

import '../../../../config-registry.js';

import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { CORE_ADAPTER_REGISTRY, createAdapterRegistry, PORT_VERSIONS } from '@open-tomato/rafa/core/adapters';
import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { loadModules, moduleSettings } from '@open-tomato/rafa/modules/load';
import {
  createLocalSync,
  MODULE_DIRECTORY_PLACEHOLDER,
  MODULE_NAME_PLACEHOLDER,
  MODULE_SYNC_STRATEGIES,
  selectSync,
  SyncModuleMissing,
} from '@open-tomato/rafa-effort/effort/sync/select';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-sync-select-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A root under the temporary directory, never made. */
const ROOT = join(tempBase, 'repo');

/** The module whose `git` sync adapter the lines in a refusal load. */
const FIXTURE_MODULE = fileURLToPath(new URL('../../../../../packages/rafa/src/modules/testdata/sync-fixture', import.meta.url));

/** The manifest seams the fixture module is held to. */
const MANIFEST_SEAMS = { rafaVersion: '0.1.0', portVersions: PORT_VERSIONS };

/** A fixture `git` strategy, told apart by what its push answers. */
const FIXTURE_GIT: Sync = {
  kind: 'git',
  push: async () => ({ status: 'pushed', path: '/fixture' }),
  pull: async () => ({ status: 'nothing-to-sync' }),
};

/** A `sync` adapter of `kind` answering {@link FIXTURE_GIT}. */
function fixtureAdapter(kind: string): Adapter<'sync'> {
  return { port: 'sync', kind, portVersion: PORT_VERSIONS.sync, create: () => FIXTURE_GIT };
}

/** A config naming `effortSync`. The cast lets a case name a kind the config refuses. */
function naming(effortSync: unknown): Pick<RafaConfig, 'effortSync'> {
  return { effortSync } as Pick<RafaConfig, 'effortSync'>;
}

/** The refusal a module strategy is missing with, on core's registry. */
function missing(kind: string): string {
  return [
    `effort sync: effort.sync is "${kind}", and no module registers a sync adapter of that kind`
      + ` (registered: local, file). Core ships no ${kind} strategy; load a module that provides`
      + ' one with these lines in .rafa/config.yaml, or the same keys in rafa.config.ts or rafa.config.mjs:',
    'modules:',
    '  - path: <module directory>',
    '  # for a module the project installed, this line in place of the path one (quote a name that opens with @):',
    '  # - npm: <module name>',
    'allowList:',
    '  - <module name>',
  ].join('\n');
}

/** What `selectSync` threw, or undefined when it threw nothing. */
function thrownBy(attempt: () => unknown): unknown {
  try {
    attempt();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('the local sync strategy', () => {
  it('answers that there is nothing to sync, whichever direction and request', async () => {
    const sync = createLocalSync();

    expect(sync.kind).toBe('local');
    expect(await sync.push({ to: null })).toEqual({ status: 'nothing-to-sync' });
    expect(await sync.push({ to: join(ROOT, 'copy') })).toEqual({ status: 'nothing-to-sync' });
    expect(await sync.pull({ from: null, dryRun: false })).toEqual({ status: 'nothing-to-sync' });
    expect(await sync.pull({ from: join(ROOT, 'effort.sqlite'), dryRun: true }))
      .toEqual({ status: 'nothing-to-sync' });
    expect(existsSync(ROOT)).toBe(false);
  });

  it('is a new frozen strategy on each call', () => {
    const first = createLocalSync();

    expect(Object.isFrozen(first)).toBe(true);
    expect(createLocalSync()).not.toBe(first);
  });

  it('is core\'s sync/local', async () => {
    const sync = CORE_ADAPTER_REGISTRY.resolve('sync', 'local').create({ repoRoot: ROOT });

    expect(sync.kind).toBe('local');
    expect(await sync.pull({ from: null, dryRun: false })).toEqual({ status: 'nothing-to-sync' });
  });
});

describe('selectSync', () => {
  it('selects local on core\'s registry when the config names it, touching nothing', async () => {
    const sync = selectSync(ROOT, naming('local'));

    expect(sync.kind).toBe('local');
    expect(await sync.push({ to: null })).toEqual({ status: 'nothing-to-sync' });
    expect(existsSync(ROOT)).toBe(false);
  });

  it('resolves through the registry it is handed, and makes the adapter with the root', () => {
    const roots: string[] = [];
    const registry = CORE_ADAPTER_REGISTRY.register({
      ...fixtureAdapter('git'),
      create: ({ repoRoot }) => {
        roots.push(repoRoot);
        return FIXTURE_GIT;
      },
    });

    expect(selectSync(ROOT, naming('git'), registry)).toBe(FIXTURE_GIT);
    expect(roots).toEqual([ROOT]);
    // Control: core's registry, which the same config selects through by default, holds no git.
    expect(() => selectSync(ROOT, naming('git'))).toThrow(SyncModuleMissing);
  });

  describe('the hub it hands on', () => {
    /** A registry holding a fixture `service`, and the contexts it was made with. */
    const capturing = (): { registry: ReturnType<typeof createAdapterRegistry>; contexts: AdapterContext[] } => {
      const contexts: AdapterContext[] = [];
      const registry = CORE_ADAPTER_REGISTRY.register({
        ...fixtureAdapter('service'),
        create: (context) => {
          contexts.push(context);
          return FIXTURE_GIT;
        },
      });
      return { registry, contexts };
    };

    it('makes the adapter with the resolved hub.url, hub.tokenSecret and hub.timeout in milliseconds', () => {
      const text = 'store: ndjson\neffort:\n  sync: service\nhub:\n'
        + '  url: https://hub.example.org\n  tokenSecret: rafa-hub-token\n  timeout: 12s\n';
      const resolved = resolveConfig({ file: parseConfigText(text, join(ROOT, '.rafa', 'config.yaml')) });
      const { registry, contexts } = capturing();

      expect(selectSync(ROOT, resolved.config, registry)).toBe(FIXTURE_GIT);
      expect(contexts).toEqual([{
        repoRoot: ROOT,
        store: 'ndjson',
        hub: { url: 'https://hub.example.org', tokenSecret: 'rafa-hub-token', timeoutMs: 12_000, syncSkew: 'refuse', syncRefs: 'tracked', project: null },
      }]);
      expect(existsSync(ROOT)).toBe(false);
    });

    it('hands the default timeout and no secret name for a url alone', () => {
      const { registry, contexts } = capturing();
      selectSync(ROOT, { effortSync: 'service', hubUrl: 'http://localhost:7373' }, registry);

      expect(contexts[0]?.hub).toEqual({ url: 'http://localhost:7373', tokenSecret: null, timeoutMs: 3000, syncSkew: 'refuse', syncRefs: 'tracked', project: null });
    });

    it('hands the resolved effort.syncRefs, all when the config names it', () => {
      const text = 'effort:\n  sync: service\n  syncRefs: all\nhub:\n  url: https://hub.example.org\n';
      const resolved = resolveConfig({ file: parseConfigText(text, join(ROOT, '.rafa', 'config.yaml')) });
      const { registry, contexts } = capturing();
      selectSync(ROOT, resolved.config, registry);

      expect(contexts[0]?.hub?.syncRefs).toBe('all');
    });

    it('hands no hub when the config names no url, the control', () => {
      const { registry, contexts } = capturing();
      selectSync(ROOT, { effortSync: 'service', hubUrl: null, hubTokenSecret: 'rafa-hub-token', hubTimeout: '12s' }, registry);
      selectSync(ROOT, naming('service'), registry);

      expect(contexts).toEqual([{ repoRoot: ROOT }, { repoRoot: ROOT }]);
      expect(contexts.map((context) => 'hub' in context)).toEqual([false, false]);
    });
  });

  it('names git, service and p2p as the strategies modules bring', () => {
    expect(MODULE_SYNC_STRATEGIES).toEqual(['git', 'service', 'p2p']);
  });

  it.each(['git', 'service', 'p2p'])('refuses %s with no module, naming it and the lines that enable it', (kind) => {
    const error = thrownBy(() => selectSync(ROOT, naming(kind)));

    expect(error).toBeInstanceOf(SyncModuleMissing);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'SyncModuleMissing', kind, message: missing(kind) });
    expect(existsSync(ROOT)).toBe(false);
  });

  it('refuses a module strategy a loaded module does not register, beside one it does', () => {
    const registry = CORE_ADAPTER_REGISTRY.register(fixtureAdapter('git'));

    expect(selectSync(ROOT, naming('git'), registry)).toBe(FIXTURE_GIT);
    expect(thrownBy(() => selectSync(ROOT, naming('p2p'), registry))).toMatchObject({
      name: 'SyncModuleMissing',
      kind: 'p2p',
      message: missing('p2p').replace('(registered: local, file)', '(registered: local, file, git)'),
    });
  });

  it.each([
    ['a kind outside the five', 'rsync', '"rsync"'],
    ['a kind in another case', 'Local', '"Local"'],
    ['the name of Object.prototype.constructor', 'constructor', '"constructor"'],
    ['the prototype accessor', '__proto__', '"__proto__"'],
    ['a list naming a kind', ['local'], 'a list'],
    ['undefined', undefined, 'undefined'],
  ])('refuses %s with a TypeError, never downgrading it to local', (_label, kind, quoted) => {
    const error = thrownBy(() => selectSync(ROOT, naming(kind)));

    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(SyncModuleMissing);
    expect((error as Error).message).toBe(
      `effort sync: effort.sync is ${quoted}, and no sync adapter is registered under it;`
        + ' expected one of: local, file, git, service, p2p',
    );
  });

  it('refuses a core strategy the registry does not hold, naming the kinds it does', () => {
    const empty = createAdapterRegistry();
    const attempt = (): unknown => selectSync(ROOT, naming('local'), empty);

    expect(attempt).toThrow(TypeError);
    expect(attempt).toThrow(
      'effort sync: effort.sync is "local", and no sync adapter is registered under it; registered: none',
    );
    // Control: the same registry holding a local of its own selects it.
    const held = empty.register(fixtureAdapter('local'));
    expect(selectSync(ROOT, naming('local'), held)).toBe(FIXTURE_GIT);
  });
});

describe('the lines a SyncModuleMissing names', () => {
  /** The lines the refusal names, below its first, as a project config file's text. */
  const namedLines = (name = 'sync-fixture'): string => {
    const error = thrownBy(() => selectSync(ROOT, naming('git')));
    const [, ...lines] = (error as Error).message.split('\n');
    return lines.join('\n')
      .replace(MODULE_DIRECTORY_PLACEHOLDER, FIXTURE_MODULE)
      .replaceAll(MODULE_NAME_PLACEHOLDER, name);
  };

  /** The same lines with the `npm` line taken out of its comment and the `path` line gone. */
  const installedLines = (name: string): string => namedLines(name)
    .split('\n')
    .filter((line) => !line.startsWith('  - path: '))
    .join('\n')
    .replace('  # - npm: ', '  - npm: ');

  /** A scratch project holding a copy of the fixture module installed as `name`. */
  const plantInstalled = (name: string): string => {
    const root = mkdtempSync(join(tempBase, 'installed-'));
    const directory = join(root, 'node_modules', name);
    cpSync(FIXTURE_MODULE, directory, { recursive: true });
    const file = join(directory, 'package.json');
    const held = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...held, name }));
    return root;
  };

  /** Loads a project config's text, answering the sync its `effort.sync` selects through the modules it loads. */
  const selectFrom = async (text: string, root = ROOT): Promise<Sync> => {
    const file = parseConfigText(text, join(root, '.rafa', 'config.yaml'));
    const resolved = resolveConfig({ cli: {}, file, user: null });
    const settings = moduleSettings(resolved, { root, home: join(tempBase, 'home') });
    // The real registration of an npm module lasts for the whole process, so none is made here.
    const loaded = await loadModules(settings, { manifest: MANIFEST_SEAMS, registerEntries: () => {} });
    return selectSync(root, resolved.config, loaded.adapters);
  };

  it('load a module providing the kind once filled in, and the kind is selected', async () => {
    const sync = await selectFrom(`effort:\n  sync: git\n${namedLines()}\n`);

    expect(sync.kind).toBe('git');
    expect(await sync.push({ to: null })).toEqual({ status: 'pushed', path: null });
  });

  it.each([
    ['a plain name', 'sync-fixture', 'sync-fixture'],
    ['a scoped name in quotes', '@rafa-fixture/sync-fixture', '"@rafa-fixture/sync-fixture"'],
  ])('load an installed module through the npm line, given %s', async (_label, name, written) => {
    const text = `effort:\n  sync: git\n${installedLines(written)}\n`;
    const root = plantInstalled(name);

    expect(text).toContain(`\n  - npm: ${written}\n`);
    expect(text).not.toContain('- path:');
    const sync = await selectFrom(text, root);
    expect(sync.kind).toBe('git');
    expect(await sync.push({ to: null })).toEqual({ status: 'pushed', path: null });
    // Control: the same lines in a project that did not install the module leave the kind refused.
    await expect(selectFrom(text)).rejects.toThrow(SyncModuleMissing);
  });

  it.each(['rafa.config.ts', 'rafa.config.mjs'])('enable the module as the same keys of a %s, with no .rafa/config.yaml', async (file) => {
    const name = '@rafa-fixture/sync-fixture';
    const root = plantInstalled(name);
    const home = join(tempBase, 'home');
    const keys = Bun.YAML.parse(installedLines(`"${name}"`)) as Record<string, unknown>;
    const selectWith = async (entry: Record<string, unknown>): Promise<Sync> => {
      writeFileSync(join(root, file), `export default ${JSON.stringify([{ effort: { sync: 'git' }, ...entry }])};\n`);
      const resolved = await loadConfig({ root, home });
      const loaded = await loadModules(moduleSettings(resolved, { root, home }), { manifest: MANIFEST_SEAMS, registerEntries: () => {} });
      return selectSync(root, resolved.config, loaded.adapters);
    };

    expect(Object.keys(keys)).toEqual(['modules', 'allowList']);
    expect(existsSync(join(root, '.rafa'))).toBe(false);
    expect((await selectWith(keys)).kind).toBe('git');
    // Control: the same file without its allowList key leaves the kind refused.
    await expect(selectWith({ modules: keys['modules'] })).rejects.toThrow(SyncModuleMissing);
  });

  it('do not parse with a scoped name left bare, which is why they ask for quotes', () => {
    expect(() => parseConfigText(`${installedLines('@rafa-fixture/sync-fixture')}\n`, 'config.yaml')).toThrow('not valid YAML');
  });

  it('leave the kind refused without the allowList line', async () => {
    const text = `effort:\n  sync: git\n${namedLines().split('\nallowList:')[0] ?? ''}\n`;

    expect(text).toContain('modules:');
    expect(text).not.toContain('allowList');
    await expect(selectFrom(text)).rejects.toThrow(SyncModuleMissing);
  });
});

describe('the load order with the adapter registry', () => {
  const SELECT_ENTRY = fileURLToPath(new URL('../../../../../packages/rafa-effort/src/effort/sync/select.ts', import.meta.url));
  const BARREL_ENTRY = fileURLToPath(import.meta.resolve('@open-tomato/rafa/core/adapters'));
  const ROOT_ENTRY = fileURLToPath(new URL('../../../../adapter-registry.ts', import.meta.url));

  /** Runs a child `bun` importing `first` before the other module, answering its exit code and stdout. */
  const importing = (first: string, second: string): { exitCode: number; stdout: string } => {
    const script = [
      `const first = await import(${JSON.stringify(first)});`,
      `const second = await import(${JSON.stringify(second)});`,
      `(await import(${JSON.stringify(ROOT_ENTRY)})).registerCoreAdapters();`,
      'const { selectSync } = first.selectSync ? first : second;',
      'const { CORE_ADAPTER_REGISTRY } = first.CORE_ADAPTER_REGISTRY ? first : second;',
      'const sync = selectSync("/nonexistent", { effortSync: "local" });',
      'const pushed = await sync.push({ to: null });',
      'console.log(JSON.stringify([CORE_ADAPTER_REGISTRY.kinds("sync"), sync.kind, pushed.status]));',
    ].join('\n');
    const child = Bun.spawnSync([process.execPath, '-e', script]);
    return { exitCode: child.exitCode, stdout: child.stdout.toString() };
  };

  it.each([
    ['select.ts', SELECT_ENTRY, BARREL_ENTRY],
    ['the adapters barrel', BARREL_ENTRY, SELECT_ENTRY],
  ])('resolves sync/local when %s is imported first', (_label, first, second) => {
    expect(importing(first, second)).toEqual({
      exitCode: 0,
      stdout: '[["local","file"],"local","nothing-to-sync"]\n',
    });
  });
});
