/**
 * Loads the modules `allowList:` names from the sources `modules:` gives:
 * each manifest validated, each adapter registered, and each command
 * entry handed to the dispatcher to mount under `module/<name>`.
 *
 * `.rafa/specs/modules-and-addons.md` lists what core carries from phase 1 so
 * phase 7 adds modules without touching core's shape: an adapter registry
 * populated "from enabled modules", the `module/<name>` mount point, and
 * the `modules:` and `allowList:` keys. Phase 1 has no `module install`
 * or `module enable`, so a module reaches the dispatcher only when the
 * config gives its source under `modules:` and names it on `allowList:`.
 * This module is that reading, and the answer `rafa module list` prints.
 *
 * ## Sources
 *
 * A source names its module by what can be read of it:
 *
 *   - `path`: the directory, resolved against the project root, the
 *     checkout and never its state root, when the project's config gives
 *     `modules:`, and against the home when the user scope's does.
 *     Its `package.json` is read, and the module's name is that file's
 *     `name`, its manifest the `rafa` key.
 *   - `npm`: the package name, which is the module's name. The package is
 *     the one the project installed with its own package manager; rafa
 *     installs none. `npm-source.ts` finds its folder and says which are
 *     refused, and the folder's `package.json` is then read as a `path`
 *     source's is. One holding another `name` is refused naming both.
 *   - `github`: the `owner/repo` it names. Refused: installing a
 *     repository is phase 7's.
 *
 * An `npm` source the user scope's config gives is refused. The package
 * sits in one project's `node_modules`, so the project's own config is
 * the one to name it.
 *
 * `allowList:` is matched against those names, so a scoped package is
 * enabled as `@scope/name`. A name two sources give is refused at the
 * second. A name `allowList:` holds that no source gives is warned about.
 *
 * ## What a module goes through
 *
 * The `package.json` of every `path` source and of every `npm` package
 * found is read and its manifest checked with `validateManifest`
 * (`manifest.ts`), whether or not the module is enabled, so
 * `rafa module list` can say why a disabled module would not load.
 * Only an enabled module goes further, and only with no problem so far:
 *
 *   1. Each `tracker`, `store`, `planner`, `output`, `sync` and
 *      `logger` entry is resolved against the module directory and
 *      imported. Its default export is the adapter's `create`, called
 *      with an `AdapterContext`
 *      and answering the port. It is registered under its port type and the
 *      `kind` the manifest names, at the port version `requires.ports`
 *      states, so the registry's own refusals apply: a kind core or an
 *      earlier module holds, and a port version core does not serve,
 *      naming both numbers.
 *   2. The `commands` entry, resolved the same way, becomes a
 *      {@link ModuleCommandEntry}. It is not imported here: the dispatcher's
 *      loader imports it (`src/cli/modules.ts`) and skips it with a
 *      warning naming the file when it fails, a syntax error included.
 *
 * An entry resolving outside its module directory is refused, as is one
 * whose import throws or whose default export is no function. A module is
 * loaded whole or refused whole: its adapters are registered only when
 * every one of them is, and a refused module hands no command entry on.
 *
 * ## The running rafa for an `npm` module
 *
 * An installed module's own import of `@open-tomato/rafa/store` would
 * reach the project's copy of rafa, or nothing. So before anything of an
 * enabled `npm` module is imported, `registerRunningEntries`
 * (`running-entries.ts`) makes those imports answer with the running
 * rafa. It is called once a module is about to load, which is ahead of
 * the dispatcher importing its command entry too. A disabled `npm`
 * module, one refused before that point, and a config with none leave
 * the process as it was.
 *
 * The registration covers the whole process, not that one module. A
 * `path` module imported after it gets the running rafa's entries too.
 *
 * `skills`, `agents`, `mcp` and `prerequisites` are validated with the
 * manifest and placed nowhere. Phase 7 installs the files, writes the MCP
 * declarations and folds the prerequisites into preflight.
 *
 * Validation runs in this process. The spec's subprocess with a timeout
 * is install and enable's, which are phase 7's.
 *
 * ## States and warnings
 *
 * Each source answers one {@link ConfiguredModule}: `loaded`, `refused`,
 * or `disabled` when `allowList:` does not name it, each with the
 * problems found. An enabled module that is refused gives one warning per
 * problem, `module "<name>": <problem>`, and a disabled one gives none:
 * a module an operator has not enabled is no reason to warn on every
 * command. Nothing is written here. The warnings are answered as data,
 * and the dispatcher writes them after its start event.
 *
 * ## Where the answer goes
 *
 * `src/rafa.ts` calls {@link loadInvocationModules} before it dispatches,
 * handing the dispatcher the command entries and the warnings, and hands
 * the adapter registry it answers to `activateModuleAdapters`
 * (`activate.ts`), which makes it the active registry. So
 * `resolveTracker`, `selectEffortStore` and `rafa plan`, resolving
 * through `CORE_ADAPTER_REGISTRY`, find a loaded module's kind for the
 * rest of the invocation.
 *
 * Handed no registry, {@link loadModules} registers on
 * `baseAdapterRegistry()`, the registry activation replaced, holding
 * core's adapters and no module's: a second load from the config, as
 * `rafa module list` makes, then finds no module's kind already held.
 *
 * ## Disabled features
 *
 * {@link moduleSettings} reads the `features` section off the resolved
 * config with {@link disabledFeatures}: the name of each bundled feature
 * whose `features.<name>` resolved `false`, the project's file
 * outranking the user scope's. {@link loadModules} hands that list on
 * untouched as `LoadedModules.disabledFeatures`, and answers it empty
 * when its settings carry none, as {@link noModules} does. Nothing here
 * acts on it: the list is what the invocation's composition root reads.
 *
 * ## Prototype keys
 *
 * `package.json` is parsed with `JSON.parse`, which keeps `__proto__` as
 * an own key. `name`, `version` and `rafa` are read with `Object.hasOwn`,
 * so none is answered by the prototype, and the manifest reads every key
 * as data (`manifest.ts`).
 */
import type { ManifestSeams, ModuleFeatureType, ModuleManifest } from './manifest.js';
import type { FeaturesSettings } from '../config-schema-features.js';
import type { AdapterRegistry, AnyAdapter } from '../core/adapters/index.js';
import type { ModuleSource, RafaConfig, ResolvedConfig } from '../core/config/index.js';

import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { FEATURES_SETTINGS } from '../config-schema-features.js';
import { CORE_ADAPTER_REGISTRY } from '../core/adapters/index.js';
import { ConfigError } from '../core/config/index.js';
import { loadConfig } from '../core/config/load.js';
import { describeValue, isMapping, messageOf } from '../core/config/sections.js';
import { resolveScope, ScopeError } from '../project/scope.js';

import { baseAdapterRegistry } from './activate.js';
import { RUNNING_MANIFEST_SEAMS, validateManifest } from './manifest.js';
import { findNpmSource } from './npm-source.js';
import { registerRunningEntries } from './running-entries.js';

/**
 * One module's command entry: the name its commands mount under, and the
 * file exporting them. The dispatcher's loader (`src/cli/modules.ts`)
 * imports and mounts it, and re-exports this type under the same name.
 */
export interface ModuleCommandEntry {
  /** The word typed after an `exec` action. */
  readonly name: string;
  /** The absolute path of the file whose default export is the module's commands. */
  readonly entry: string;
  /**
   * The top-level config key the module's manifest declares under
   * `provides.config`, or undefined when it declares none. The
   * dispatcher hands a command of the module that key's value as its
   * context's `moduleConfig`.
   */
  readonly configKey?: string;
}

/** Imports one entry file, answering its module namespace. */
export type ModuleImporter = (entry: string) => Promise<unknown>;

/** Imports an entry file by its absolute path, through a file URL. */
export const importModuleEntry: ModuleImporter = (entry) => import(pathToFileURL(entry).href);

/** What a configured module came to. */
export type ModuleState = 'loaded' | 'refused' | 'disabled';

/** One `modules:` source, as {@link loadModules} read it. */
export interface ConfiguredModule {
  /** Where the config gives it: `modules[0]`. */
  readonly at: string;
  readonly source: ModuleSource;
  /** The name `allowList:` matches, or null for a `path` source whose `package.json` gave none. */
  readonly name: string | null;
  /** The `version` of its `package.json`, or null. */
  readonly version: string | null;
  /** The directory a `path` source names or an `npm` source's package was found in, absolute, or null. */
  readonly directory: string | null;
  /** The types its manifest lists, or empty when the manifest was not read clean. */
  readonly types: readonly ModuleFeatureType[];
  /** Whether `allowList:` names it. */
  readonly enabled: boolean;
  readonly state: ModuleState;
  /** Each adapter registered, as `<port>/<kind>`. Empty unless loaded. */
  readonly adapters: readonly string[];
  /** The absolute command entry handed to the dispatcher, or null. */
  readonly commands: string | null;
  /** Why it was refused, or why it would be. Empty when nothing is wrong. */
  readonly problems: readonly string[];
}

/** What the loader answers. */
export interface LoadedModules {
  /** The base registry with every loaded module's adapters registered. */
  readonly adapters: AdapterRegistry;
  /** The command entries of the loaded modules, in `modules:` order. */
  readonly commands: readonly ModuleCommandEntry[];
  /** Every `modules:` source, in order. */
  readonly modules: readonly ConfiguredModule[];
  /** One sentence per problem of an enabled module, and per `allowList:` name no source gives. */
  readonly warnings: readonly string[];
  /** The bundled features whose `features.<name>` resolved `false`, by name, in `FEATURES_SETTINGS` order. */
  readonly disabledFeatures: readonly string[];
}

/** Which scope's config gave `modules:`. A config giving none counts as the project's. */
export type ModuleScope = 'project' | 'user';

/** What {@link loadModules} reads of a config. */
export interface ModuleSettings {
  readonly modules: readonly ModuleSource[];
  readonly allowList: readonly string[];
  /** The scope that gave `modules`. An `npm` source of the `user` one is refused. */
  readonly scope: ModuleScope;
  /**
   * The absolute directory a relative `path` source resolves against: the
   * home for the `user` scope, else the project root, which is also where
   * the search for an `npm` source's package starts.
   */
  readonly base: string;
  /** The bundled features turned off, handed on as `LoadedModules.disabledFeatures`. None when left out. */
  readonly disabledFeatures?: readonly string[];
}

/** What the loader reaches the system through. Each left out is the running one. */
export interface ModuleLoadSeams {
  /** Imports an adapter entry. A dynamic import of the file when left out. */
  readonly importModule?: ModuleImporter;
  /** Reads a file as text, throwing when it cannot. `readFileSync` when left out. */
  readonly readText?: (path: string) => string;
  /** The rafa and port versions a manifest is held to. The running ones when left out. */
  readonly manifest?: ManifestSeams;
  /** The registry adapters are registered on. `baseAdapterRegistry()` (`activate.ts`) when left out. */
  readonly adapters?: AdapterRegistry;
  /**
   * Makes a module's imports of `@open-tomato/rafa` answer with the
   * running rafa, called ahead of loading each enabled `npm` module, so a
   * second call must do no harm. `registerRunningEntries`
   * (`running-entries.ts`) when left out, which lasts for the whole
   * process: a test loading an `npm` module in its own process gives one.
   */
  readonly registerEntries?: () => void;
}

/** Where an invocation runs: the working directory and the home, both absolute. */
export interface InvocationPlace {
  readonly cwd: string;
  readonly home: string;
}

/** The port types a manifest can provide an adapter for, in the order they are registered. */
const ADAPTER_TYPES = ['tracker', 'store', 'planner', 'output', 'sync', 'logger'] as const;

/** Why a `github` source is refused. */
const PHASE_7 = 'phase 1 loads path sources alone, and installing a package or a repository is phase 7\'s';

/** What one module came to before `allowList:` is consulted. */
interface Read {
  readonly name: string | null;
  readonly version: string | null;
  readonly directory: string | null;
  readonly manifest: ModuleManifest | null;
  readonly problems: readonly string[];
}

/** What loading an enabled module came to. */
interface Loading {
  readonly adapters: AdapterRegistry;
  readonly registered: readonly string[];
  readonly commands: string | null;
  readonly problems: readonly string[];
}

/** The first line of what was thrown that holds anything. */
function firstLine(error: unknown): string {
  const text = messageOf(error);
  return text.split('\n').find((line) => line.trim() !== '') ?? describeValue(text);
}

/** An own string value of a mapping, or undefined. */
function ownString(record: Record<string, unknown>, key: string): string | undefined {
  const value = Object.hasOwn(record, key)
    ? record[key]
    : undefined;
  return typeof value === 'string'
    ? value
    : undefined;
}

/** A read with nothing but problems. */
function unread(name: string | null, directory: string | null, ...problems: string[]): Read {
  return { name, version: null, directory, manifest: null, problems };
}

/** The name a `package.json` gives its module, or null for one no module can go by. */
function packageName(parsed: Record<string, unknown>): string | null {
  const named = ownString(parsed, 'name');
  return named !== undefined && /^[^\s-]\S*$/.test(named)
    ? named
    : null;
}

/**
 * Reads the `package.json` of a module's directory and validates its
 * manifest. The module goes by `given`, the name an `npm` source gives,
 * which the file has to hold too; for null, by the name the file holds.
 */
function readModuleDirectory(directory: string, given: string | null, seams: ModuleLoadSeams): Read {
  const file = join(directory, 'package.json');
  let parsed: unknown;
  try {
    parsed = JSON.parse((seams.readText ?? ((path) => readFileSync(path, 'utf8')))(file));
  } catch (error) {
    return unread(given, directory, `${file} cannot be read as JSON: ${firstLine(error)}`);
  }
  if (!isMapping(parsed)) return unread(given, directory, `${file} is ${describeValue(parsed)}, expected a mapping`);

  const problems: string[] = [];
  const held = packageName(parsed);
  const name = given ?? held;
  if (name === null) problems.push(`${file}: name is ${describeValue(parsed['name'])}, expected a package name with no space and no leading dash`);
  else if (held !== name) problems.push(`${file}: name is ${describeValue(parsed['name'])}, expected ${describeValue(name)}, the name the npm source gives`);
  if (!Object.hasOwn(parsed, 'rafa')) {
    return { name, version: ownString(parsed, 'version') ?? null, directory, manifest: null, problems: [...problems, `${file} carries no rafa manifest`] };
  }
  const validation = validateManifest(parsed['rafa'], `${file}: rafa`, seams.manifest ?? RUNNING_MANIFEST_SEAMS);
  if (!validation.ok) problems.push(...validation.problems);
  return {
    name,
    version: ownString(parsed, 'version') ?? null,
    directory,
    manifest: validation.ok
      ? validation.manifest
      : null,
    problems,
  };
}

/** Reads an `npm` source: the package the project installed under its name, or why it is refused. */
function readNpmSource(name: string, settings: ModuleSettings, seams: ModuleLoadSeams): Read {
  if (settings.scope === 'user') {
    return unread(name, null, `npm source ${describeValue(name)} is refused: the user scope's config gives it, and only a project's own config can name a module installed in that project`);
  }
  const found = findNpmSource(name, settings.base);
  return 'problem' in found
    ? unread(name, null, found.problem)
    : readModuleDirectory(found.directory, name, seams);
}

/** Reads one source; see the module note. */
function readSource(source: ModuleSource, settings: ModuleSettings, seams: ModuleLoadSeams): Read {
  if (source.kind === 'path') return readModuleDirectory(resolve(settings.base, source.location), null, seams);
  if (source.kind === 'npm') return readNpmSource(source.location, settings, seams);
  return unread(source.location, null, `${source.kind} source ${describeValue(source.location)} is refused: ${PHASE_7}`);
}

/** An entry resolved against its module directory, or the problem keeping it out. */
function resolveEntry(directory: string, entry: string, label: string): { path: string } | { problem: string } {
  const path = resolve(directory, entry);
  const inside = relative(directory, path);
  return inside === '' || inside.startsWith('..') || isAbsolute(inside)
    ? { problem: `${label} is ${describeValue(entry)}, which resolves outside the module directory ${directory}` }
    : { path };
}

/** Imports and registers each adapter entry, then resolves the command entry; see the module note. */
async function loadEnabled(
  read: Read & { readonly manifest: ModuleManifest; readonly directory: string },
  adapters: AdapterRegistry,
  importModule: ModuleImporter,
): Promise<Loading> {
  const { manifest, directory } = read;
  let registry = adapters;
  const registered: string[] = [];
  const problems: string[] = [];

  for (const port of ADAPTER_TYPES) {
    const provision = manifest.provides[port];
    if (provision === undefined) continue;
    const label = `provides.${port}.entry`;
    const entry = resolveEntry(directory, provision.entry, label);
    if ('problem' in entry) {
      problems.push(entry.problem);
      continue;
    }
    let loaded: unknown;
    try {
      loaded = await importModule(entry.path);
    } catch (error) {
      problems.push(`${label} ${entry.path} failed to import: ${firstLine(error)}`);
      continue;
    }
    const create = isMapping(loaded) && Object.hasOwn(loaded, 'default')
      ? loaded['default']
      : undefined;
    if (typeof create !== 'function') {
      problems.push(`${label} ${entry.path} has default export ${describeValue(create)}, expected the adapter's create function`);
      continue;
    }
    try {
      // The registry checks the port, the kind, `create` and the version before holding it.
      registry = registry.register({ port, kind: provision.kind, portVersion: manifest.requires.ports[port], create } as AnyAdapter);
      registered.push(`${port}/${provision.kind}`);
    } catch (error) {
      problems.push(firstLine(error));
    }
  }

  const commandsEntry = manifest.provides.commands === undefined
    ? null
    : resolveEntry(directory, manifest.provides.commands.entry, 'provides.commands.entry');
  if (commandsEntry !== null && 'problem' in commandsEntry) problems.push(commandsEntry.problem);
  const commands = commandsEntry !== null && 'path' in commandsEntry
    ? commandsEntry.path
    : null;

  // The caller keeps the registry and the entry only when no problem was found.
  return { adapters: registry, registered, commands, problems };
}

/** The name a later source repeats, as a problem, or null. */
function repeatedName(name: string | null, at: string, seen: ReadonlyMap<string, string>): string | null {
  const first = name === null
    ? undefined
    : seen.get(name);
  return first === undefined
    ? null
    : `${at} gives the module ${describeValue(name)}, which ${first} gives already`;
}

/**
 * Reads every `modules:` source and loads the ones `allowList:` names,
 * answering the registry, the command entries, each source's state and
 * the warnings. Never throws for a module; see the module note.
 */
export async function loadModules(settings: ModuleSettings, seams: ModuleLoadSeams = {}): Promise<LoadedModules> {
  const importModule = seams.importModule ?? importModuleEntry;
  const registerEntries = seams.registerEntries ?? registerRunningEntries;
  const allowed = new Set(settings.allowList);
  let adapters = seams.adapters ?? baseAdapterRegistry();
  const seen = new Map<string, string>();
  const modules: ConfiguredModule[] = [];
  const commands: ModuleCommandEntry[] = [];
  const warnings: string[] = [];

  for (const [index, source] of settings.modules.entries()) {
    const at = `modules[${index}]`;
    const read = readSource(source, settings, seams);
    const repeated = repeatedName(read.name, at, seen);
    if (read.name !== null && repeated === null) seen.set(read.name, at);
    const problems = repeated === null
      ? [...read.problems]
      : [...read.problems, repeated];
    const enabled = read.name !== null && allowed.has(read.name);

    let state: ModuleState = 'disabled';
    let loading: Loading | null = null;
    if (enabled && problems.length === 0 && read.manifest !== null && read.directory !== null) {
      if (source.kind === 'npm') registerEntries();
      loading = await loadEnabled({ ...read, manifest: read.manifest, directory: read.directory }, adapters, importModule);
      problems.push(...loading.problems);
    }
    if (enabled) {
      state = problems.length === 0
        ? 'loaded'
        : 'refused';
    }
    if (state === 'loaded' && loading !== null && read.name !== null) {
      adapters = loading.adapters;
      const configKey = read.manifest?.provides.config?.key;
      if (loading.commands !== null) {
        commands.push(Object.freeze(configKey === undefined
          ? { name: read.name, entry: loading.commands }
          : { name: read.name, entry: loading.commands, configKey }));
      }
    }
    if (state === 'refused') warnings.push(...problems.map((problem) => `module ${describeValue(read.name)}: ${problem}`));

    modules.push(Object.freeze({
      at,
      source,
      name: read.name,
      version: read.version,
      directory: read.directory,
      types: read.manifest?.types ?? Object.freeze([]),
      enabled,
      state,
      adapters: Object.freeze(state === 'loaded'
        ? [...(loading?.registered ?? [])]
        : []),
      commands: state === 'loaded'
        ? loading?.commands ?? null
        : null,
      problems: Object.freeze(problems),
    }));
  }

  for (const name of allowed) {
    if (!seen.has(name)) warnings.push(`allowList names the module ${describeValue(name)}, which no modules: source gives`);
  }
  return Object.freeze({
    adapters,
    commands: Object.freeze(commands),
    modules: Object.freeze(modules),
    warnings: Object.freeze(warnings),
    disabledFeatures: Object.freeze([...(settings.disabledFeatures ?? [])]),
  });
}

/** The prefix every `features` key opens with, cut to leave the feature's name. */
const FEATURE_KEY_PREFIX = 'features.';

/**
 * The bundled features a resolved config turns off: the name each
 * `features.<name>` key that resolved `false` gives, in the order
 * `FEATURES_SETTINGS` (`packages/rafa/src/config-schema-features.ts`) lists them.
 */
export function disabledFeatures(config: RafaConfig): readonly string[] {
  const settings = Object.keys(FEATURES_SETTINGS) as (keyof FeaturesSettings)[];
  return Object.freeze(settings
    .filter((setting) => config[setting] === false)
    .map((setting) => FEATURES_SETTINGS[setting].key.slice(FEATURE_KEY_PREFIX.length)));
}

/**
 * The scope whose file gave `modules:`, read off the setting's origin: a
 * template's setting names the file that named the template, so a
 * template the user scope's file names counts as the user scope's.
 */
function scopeOfModules(resolved: ResolvedConfig): ModuleScope {
  const file = resolved.provenance.modules?.file;
  return file !== undefined && (file === resolved.userPath || file === resolved.userLocalPath)
    ? 'user'
    : 'project';
}

/** What {@link loadModules} reads of a resolved config, relative `path` sources resolving against the scope that gave them. */
export function moduleSettings(resolved: ResolvedConfig, place: { readonly root: string; readonly home: string }): ModuleSettings {
  const scope = scopeOfModules(resolved);
  return {
    modules: resolved.config.modules,
    allowList: resolved.config.allowList,
    scope,
    base: scope === 'user'
      ? place.home
      : place.root,
    disabledFeatures: disabledFeatures(resolved.config),
  };
}

/** An answer holding no module and no warning. */
function noModules(): LoadedModules {
  return Object.freeze({
    adapters: CORE_ADAPTER_REGISTRY,
    commands: Object.freeze([]),
    modules: Object.freeze([]),
    warnings: Object.freeze([]),
    disabledFeatures: Object.freeze([]),
  });
}

/**
 * The modules of the project an invocation runs in, read before the line
 * is routed so a module's actions route, render help and are described.
 *
 * `rafa.config.ts` is read from the checkout the walk found and
 * `.rafa/config.yaml` from the project's state root, so
 * a linked worktree with no YAML file of its own loads the modules, and
 * turns off the features, the main checkout's file names. A relative
 * `path` of either file resolves against the checkout, so the worktree
 * loads its own branch's copy of the module, and an `npm` package is
 * searched for from the checkout, so the worktree loads its own install.
 *
 * Outside a project there are none and nothing is warned. A config
 * `loadConfig` refuses, and a working directory or home the walk refuses,
 * load none and warn nothing either: every command reading the config
 * refuses it, `rafa module list` included, and the dispatcher refuses a
 * command needing a project with the walk's message, so a warning here
 * would say it twice. Measured when this landed, it did: the spawned
 * refusals of `effort collect`, `effort report` and `loop start` gained a
 * `warn: modules not loaded` line ahead of their own. The cost is that a
 * command reading neither, `rafa describe` or a help request, lists no
 * module action under such a config and says nothing of why. The config's
 * unknown keys are not warned about here either: a command reading the
 * config warns about them once.
 */
export async function loadInvocationModules(place: InvocationPlace, seams: ModuleLoadSeams = {}): Promise<LoadedModules> {
  try {
    const scope = resolveScope(place.cwd, { home: place.home });
    if (!scope.found) return noModules();
    const resolved = await loadConfig({ root: scope.root, stateRoot: scope.stateRoot, home: scope.home }, {}, () => {});
    return await loadModules(moduleSettings(resolved, scope), seams);
  } catch (error) {
    if (error instanceof ConfigError || error instanceof ScopeError) return noModules();
    throw error;
  }
}
