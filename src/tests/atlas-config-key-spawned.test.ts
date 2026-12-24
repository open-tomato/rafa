/**
 * This repository's own `rafa.config.ts` over a scratch project (#1765):
 * its `modules` and `allowList` entries load the Atlas add-on, whose
 * manifest provides the config key `atlas`, so no rafa line warns
 * `unknown key "atlas"` and `readAtlasLayers`, which Atlas's build stamps
 * the import flow card's columns from, still reads the file's layers.
 * Those layers hold every module the build's scan finds in this checkout
 * with a tracked file in it, so the card draws none of them `unassigned`;
 * a folder a checkout holds only untracked files in is not read.
 *
 * The scratch project holds a copy of the file and a link to `addons/`,
 * so no `.rafa/config.yaml` of a checkout changes the answer. The control
 * is a local layer that empties `modules` and `allowList`: the same line
 * then warns, so the reading without a warning could have failed.
 */
import type { AtlasLayer } from '../../addons/atlas/rafa-atlas/src/layers.js';

import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { loadConfig, setModuleConfigKeys } from '@open-tomato/rafa/core/config/load';
import { loadInvocationModules } from '@open-tomato/rafa/modules/load';
import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { discoverModules } from '../../addons/atlas/rafa-atlas/src/ingest/attribute.js';
import { readModuleTree } from '../../addons/atlas/rafa-atlas/src/ingest/modules.js';
import { layerOf, readAtlasLayers } from '../../addons/atlas/rafa-atlas/src/layers.js';
import rafaConfig from '../../rafa.config.js';

import { expectExit } from './cli-capture.js';

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The package name `allowList:` matches, and the word typed after `module exec`. */
const ATLAS = '@open-tomato/rafa-atlas';

/** What the core loader says of a key no section and no mounted module reads. */
const WARNING = 'unknown key "atlas"';

/** A local layer turning every module off, over the tracked file. */
const NO_MODULES = 'version: 1\nmodules: []\nallowList: []\n';

/** How long one case may take: a spawned run is under a second alone. */
const CASE_TIMEOUT_MS = 60_000;

/** This suite's own temporary directory, removed once every case has run. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-atlas-config-key-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** Where a run is placed: the project and an empty home. */
interface Place {
  readonly root: string;
  readonly home: string;
}

/** Plants a project holding this repository's `rafa.config.ts`, with `localLayer` as its YAML file when given. */
function plantProject(localLayer?: string): Place {
  const scope = mkdtempSync(join(tempBase, 'project-'));
  const root = join(scope, 'root');
  const home = join(scope, 'home');
  mkdirSync(join(root, '.rafa'), { recursive: true });
  mkdirSync(home);
  copyFileSync(join(ROOT, 'rafa.config.ts'), join(root, 'rafa.config.ts'));
  symlinkSync(join(ROOT, 'addons'), join(root, 'addons'));
  if (localLayer !== undefined) writeFileSync(join(root, '.rafa', 'config.yaml'), localLayer, 'utf8');
  return { root, home };
}

/** Runs `bun src/rafa.ts <words>` inside `place`, answering what both streams said; throws unless it exits 0. */
function saidIn(place: Place, words: readonly string[]): string {
  const run = Bun.spawnSync([process.execPath, join(ROOT, 'src', 'rafa.ts'), ...words], {
    cwd: place.root,
    env: { ...process.env, TMPDIR: tempBase, ...scratchHomeEnv(place.home) },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const captured = { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
  expectExit(captured, 0);
  return `${captured.stdout}\n${captured.stderr}`;
}

/** The checkout's modules, as the build's scan finds them, that hold a file git tracks. */
function trackedModules(): readonly string[] {
  const run = Bun.spawnSync(['git', 'ls-files', '-z'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' });
  expectExit({ exitCode: run.exitCode, stdout: '', stderr: run.stderr.toString() }, 0);
  const folders = new Set(run.stdout.toString().split('\0')
    .map((file) => file.split('/').slice(0, 2)
      .join('/')));
  return discoverModules(ROOT).filter((path) => folders.has(path));
}

/** The modules of `paths` that no layer of `layers` lists, by package or by folder. */
function unassigned(layers: readonly AtlasLayer[], paths: readonly string[]): readonly string[] {
  return paths.filter((path) => layerOf(layers, path, readModuleTree(ROOT, path, paths).package) === null);
}

describe('the atlas key of this repository\'s rafa.config.ts', () => {
  it('is unwarned on a rafa line, with the Atlas module mounted', () => {
    const said = saidIn(plantProject(), ['module', 'list']);

    expect(said).toContain(`${ATLAS} 0.0.0: loaded, enabled`);
    expect(said).toContain('(mounted)');
    expect(said).not.toContain(WARNING);
  }, CASE_TIMEOUT_MS);

  it('control: is warned about on the same line once a local layer turns the module off', () => {
    const said = saidIn(plantProject(NO_MODULES), ['module', 'list']);

    expect(said).toContain(WARNING);
  }, CASE_TIMEOUT_MS);

  it('reaches readAtlasLayers whole through the key the loaded module declares', async () => {
    const place = plantProject();
    const modules = await loadInvocationModules({ cwd: place.root, home: place.home });
    const keys = modules.commands.flatMap(({ configKey }) => configKey ?? []);
    const warnings: string[] = [];
    const held = setModuleConfigKeys(keys);
    try {
      const { moduleConfig } = await loadConfig(place, {}, (message) => warnings.push(message));

      expect(modules.warnings).toEqual([]);
      expect(keys).toEqual(['atlas']);
      expect(warnings).toEqual([]);
      expect(readAtlasLayers(moduleConfig.get('atlas')).map(({ name }) => name))
        .toEqual(['config', 'core', 'platform', 'feature', 'addon', 'app']);
    } finally {
      setModuleConfigKeys(held);
    }
  }, CASE_TIMEOUT_MS);

  it('places every tracked module of this checkout in a layer, and names the two of a dropped layer', () => {
    const atlas = rafaConfig.flatMap((block) => block.atlas ?? []);
    const layers = readAtlasLayers(atlas[0]);
    const modules = trackedModules();

    expect(atlas).toHaveLength(1);
    expect(modules).toContain('packages/rafa-hub-port');
    expect(modules).toContain('packages/rafa-hub-postgres');
    expect(unassigned(layers, modules)).toEqual([]);
    expect(unassigned(layers.filter(({ name }) => name !== 'config'), modules)).toEqual(['src/config', 'src/schema']);
  }, CASE_TIMEOUT_MS);
});
