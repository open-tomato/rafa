/**
 * The `local` sync strategy, {@link selectProjectSync}, which hands a
 * caller the `Sync` port a project's `effort.sync` names over the hub that
 * project reaches, and {@link selectSync}, the same over the settings alone.
 *
 * ## The `local` strategy
 *
 * `local` is the default of `effort.sync`: the store stays on the device
 * that wrote it. {@link createLocalSync} answers a `Sync` whose push and
 * pull both answer `nothing-to-sync` and read nothing of their request,
 * so neither opens the store nor touches the disk. Core registers it as
 * `sync/local` in `CORE_ADAPTER_REGISTRY` through its composition root
 * (`src/adapter-registry.ts`), which calls {@link createLocalSync} from
 * the entry's `create`.
 *
 * ## Selecting
 *
 * {@link selectSync} takes the `config` field of a resolved config and
 * never reads a `.rafa/config.yaml` itself, for the reason
 * `selectEffortStore` gives (`packages/rafa/src/effort/store/index.ts`): resolution
 * has one owner, the config. It resolves `effortSync` as a `sync` kind
 * through the registry it is handed, `CORE_ADAPTER_REGISTRY` when none
 * is, and makes the adapter with the repository root and, when the
 * config carries one, its `store` backend, which the `file` strategy
 * (`packages/rafa-effort/src/effort/sync/file.ts`) is refused without. When the config
 * carries a `hub.url` the adapter is also handed `hub`: the url, the
 * token's secret name and the timeout in milliseconds, which a
 * module's `service` strategy reads (`hubContextOf` in
 * `packages/rafa/src/config-schema-hub.ts`). It is handed to whichever kind is
 * selected, since core's own strategies read nothing they do not use.
 * A caller
 * that loaded modules hands the registry `loadModules` answers
 * (`packages/rafa/src/modules/load.ts`), since only that one holds a module's `sync`
 * adapter.
 *
 * ## The project's hub
 *
 * {@link selectSync} takes `hub.url` and `hub.tokenSecret` as the config
 * has them, which is wrong for a checkout whose `rafa.lock` has a `hub`
 * section: there the person's hubs file names the hub. So a command never
 * calls it. {@link selectProjectSync} asks `resolveHubAddress`
 * (`hub-address.ts`) first, puts the address and the secret's name it
 * answers in the place of the config's two, and answers the address beside
 * the `Sync` for a caller whose lines name the hub. The adapter is looked
 * up before the address is, so a locked project with no `service` module is
 * told about the module first.
 *
 * ## A kind that is not held
 *
 * A kind the registry does not hold is refused in one of two ways:
 *
 *   - `git`, `service` and `p2p`, the strategies modules bring
 *     ({@link MODULE_SYNC_STRATEGIES}), throw {@link SyncModuleMissing}.
 *     Core has no module install, so its message names the kind and the
 *     `modules:` and `allowList:` lines of `.rafa/config.yaml` that load
 *     a module providing it, written as lines that parse as they stand.
 *     The `path` line gives the module by its directory. Under it, as a
 *     YAML comment, stands the `npm` line for a module the project
 *     installed, which takes the `path` line's place. The comment asks for
 *     quotes round a name opening with `@`, since YAML refuses it bare.
 *     The sentence above the lines also names `rafa.config.ts` and
 *     `rafa.config.mjs`, which take the same keys, for a project that
 *     commits one of them and has no `.rafa/config.yaml`.
 *     `select.test.ts` fills the placeholders in for both forms, loads the
 *     result through `loadModules`, and selects the fixture module's `git`,
 *     and does the same with the keys written in either module file.
 *   - Any other kind throws a `TypeError`. A name outside
 *     `SYNC_STRATEGIES` is refused by the config already, so reaching
 *     this means a caller built its config by hand, and it is never
 *     downgraded to `local`: a sync that silently moved no rows would
 *     leave two devices apart while reporting success. A core strategy
 *     the registry does not hold names the kinds it does.
 *
 * Every lookup goes through the registry's `find`, a `Map`, so a kind
 * such as `constructor` finds nothing rather than a prototype member.
 *
 * ## No import cycle
 *
 * This module imports `CORE_ADAPTER_REGISTRY` through the barrel over
 * the registry, `packages/rafa/src/core/adapters/index.ts`, and the registry imports
 * nothing back: {@link createLocalSync} is imported by the composition
 * root `src/adapter-registry.ts`, which `registry.ts` never imports. The
 * cycle `registry.ts` and this module once made is gone. This module
 * still reads the registry only inside {@link selectSync}, never while
 * it evaluates, so it loads before the root registers anything.
 * `select.test.ts` imports this module and the barrel each first in a
 * child `bun`, the root after them, and resolves `sync/local` there, and
 * `packages/rafa/src/core/adapters/index.test.ts` does the same with `registry.ts`
 * first.
 */
import type { HubAddress, HubAddressInput } from './hub-address.js';
import type { Adapter, AdapterContext, AdapterRegistry } from '@open-tomato/rafa/core/adapters';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { SyncStrategy } from '@open-tomato/rafa/core/config/sections';
import type { Sync, SyncPullResult, SyncPushResult } from '@open-tomato/rafa/ports';

import { hubContextOf } from '@open-tomato/rafa/config-schema-hub';
import { CORE_ADAPTER_REGISTRY } from '@open-tomato/rafa/core/adapters';
import { describeValue, SYNC_STRATEGIES } from '@open-tomato/rafa/core/config/sections';

import { resolveHubAddress } from './hub-address.js';

/** What every refusal opens with. */
const REFUSAL = 'effort sync';

/**
 * The strategies modules bring and core ships no adapter for, in the
 * order `SYNC_STRATEGIES` names them.
 */
export const MODULE_SYNC_STRATEGIES: readonly SyncStrategy[] = Object.freeze(['git', 'service', 'p2p']);

/** The placeholder a refusal writes for the module's directory. */
export const MODULE_DIRECTORY_PLACEHOLDER = '<module directory>';

/** The placeholder a refusal writes for the module's `package.json` name. */
export const MODULE_NAME_PLACEHOLDER = '<module name>';

/** What `local`'s push and pull both answer. */
const NOTHING_TO_SYNC: SyncPushResult & SyncPullResult = Object.freeze({ status: 'nothing-to-sync' });

/**
 * Makes the `local` strategy: a push and a pull that move no rows and
 * answer `nothing-to-sync`, whatever request they are handed. A new
 * frozen `Sync` on each call.
 */
export function createLocalSync(): Sync {
  return Object.freeze({
    kind: 'local',
    push: async () => NOTHING_TO_SYNC,
    pull: async () => NOTHING_TO_SYNC,
  });
}

/** The `sync` kinds a registry holds, as a refusal lists them. */
function listed(registered: readonly string[]): string {
  return registered.length === 0
    ? 'none'
    : registered.join(', ');
}

/** The refusal {@link SyncModuleMissing} carries for `kind`. */
function moduleMissingMessage(kind: SyncStrategy, registered: readonly string[]): string {
  return [
    `${REFUSAL}: effort.sync is "${kind}", and no module registers a sync adapter of that kind`
      + ` (registered: ${listed(registered)}). Core ships no ${kind} strategy; load a module that provides`
      + ' one with these lines in .rafa/config.yaml, or the same keys in rafa.config.ts or rafa.config.mjs:',
    'modules:',
    `  - path: ${MODULE_DIRECTORY_PLACEHOLDER}`,
    '  # for a module the project installed, this line in place of the path one (quote a name that opens with @):',
    `  # - npm: ${MODULE_NAME_PLACEHOLDER}`,
    'allowList:',
    `  - ${MODULE_NAME_PLACEHOLDER}`,
  ].join('\n');
}

/**
 * `effort.sync` names a strategy modules bring, and no loaded module
 * registers it. `kind` is the strategy; the message names it and the
 * `modules:` and `allowList:` lines that load a module providing it.
 */
export class SyncModuleMissing extends Error {
  override readonly name = 'SyncModuleMissing';
  readonly kind: SyncStrategy;

  constructor(kind: SyncStrategy, registered: readonly string[]) {
    super(moduleMissingMessage(kind, registered));
    this.kind = kind;
  }
}

/** Whether a value is one of the strategies modules bring. */
function isModuleStrategy(kind: unknown): kind is SyncStrategy {
  return (MODULE_SYNC_STRATEGIES as readonly unknown[]).includes(kind);
}

/**
 * The settings {@link selectSync} reads: `effortSync`, and each of the
 * rest when the caller has it.
 */
export type SyncSelection = Pick<RafaConfig, 'effortSync'>
  & Partial<Pick<RafaConfig, 'store' | 'hubUrl' | 'hubTokenSecret' | 'hubTimeout' | 'hubProject'>>;

/**
 * The context a `sync` adapter is made with: `repoRoot`, then `store`
 * and `hub` when the config carries them. See the module note.
 */
function contextOf(repoRoot: string, config: SyncSelection): AdapterContext {
  const hub = hubContextOf(config);
  return {
    repoRoot,
    ...(config.store === undefined
      ? {}
      : { store: config.store }),
    ...(hub === undefined
      ? {}
      : { hub }),
  };
}

/**
 * The `sync` adapter `registry` holds under `kind`; the refusals are
 * {@link selectSync}'s.
 */
function adapterOf(kind: unknown, registry: AdapterRegistry): Adapter<'sync'> {
  const adapter = typeof kind === 'string'
    ? registry.find('sync', kind)
    : undefined;
  if (adapter !== undefined) return adapter;

  const registered = registry.kinds('sync');
  if (isModuleStrategy(kind)) throw new SyncModuleMissing(kind, registered);
  const known = (SYNC_STRATEGIES as readonly unknown[]).includes(kind);
  const expected = known
    ? `registered: ${listed(registered)}`
    : `expected one of: ${SYNC_STRATEGIES.join(', ')}`;
  throw new TypeError(
    `${REFUSAL}: effort.sync is ${describeValue(kind)}, and no sync adapter is registered under it; ${expected}`,
  );
}

/**
 * Makes the `Sync` that `config.effortSync` names, under `repoRoot`,
 * through the `sync` adapter `registry` holds under that name, handing
 * it `config.store` when that is set and `hub` when `config.hubUrl` is.
 *
 * It reads no `rafa.lock`, so a command calls {@link selectProjectSync}
 * instead. Pass the `config` field of a resolved config, and the registry
 * `loadModules` answered when modules were loaded. Selecting touches
 * nothing on disk.
 *
 * Throws {@link SyncModuleMissing} when a module strategy is not held,
 * and a `TypeError` for any other kind not held. See the module note.
 */
export function selectSync(
  repoRoot: string,
  config: SyncSelection,
  registry: AdapterRegistry = CORE_ADAPTER_REGISTRY,
): Sync {
  return adapterOf(config.effortSync, registry).create(contextOf(repoRoot, config));
}

/** The project {@link selectProjectSync} selects for. */
export interface ProjectSyncInput extends HubAddressInput {
  /** The folder whose `.rafa/` holds the effort store the strategy is made under. `root` when left out. */
  readonly stateRoot?: string;
}

/** What {@link selectProjectSync} answers. */
export interface SelectedSync {
  readonly sync: Sync;
  /** The hub the strategy was made with, which may not be the config's `hub.url`. */
  readonly address: HubAddress;
}

/**
 * Makes the `Sync` a project's `effort.sync` names, as {@link selectSync}
 * does, over the hub `resolveHubAddress` answers for the project. Under
 * `effort.sync: service` it reads the checkout's `rafa.lock`, and the hubs
 * file when that locks the project; it writes nothing and asks no hub.
 *
 * Throws what {@link selectSync} throws, then `HubAddressError` for a
 * locked project whose hub this machine cannot name. See the module note.
 */
export function selectProjectSync(input: ProjectSyncInput, registry: AdapterRegistry = CORE_ADAPTER_REGISTRY): SelectedSync {
  const { config } = input.resolved;
  const adapter = adapterOf(config.effortSync, registry);
  const address = resolveHubAddress(input);
  const settings = { ...config, hubUrl: address.url, hubTokenSecret: address.tokenSecret };
  return { sync: adapter.create(contextOf(input.stateRoot ?? input.root, settings)), address };
}
