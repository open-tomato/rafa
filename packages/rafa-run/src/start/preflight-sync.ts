/**
 * What the preflight `loop start` runs (`start/preflight.ts`) does for
 * the effort store's sync. {@link refuseUnservedSync} opens it: a run
 * whose `effort.sync` names a kind no adapter serves, or one that cannot
 * be set up for this project, is refused before any probe and any session. {@link recordRunPublicRefs} closes it: a
 * run nothing refused records the refs seen public.
 *
 * ## What it reads
 *
 * The same reading as the `effort sync` row of `rafa doctor`, taken
 * through `readDoctorEffortSync` (`effort/sync/doctor-reading.ts`) so the
 * two can never disagree: the resolved config's `effortSync` selected
 * through `selectProjectSync` over `CORE_ADAPTER_REGISTRY` for a kind core
 * holds (`local`, `file`), and over the registry `loadModules` answers
 * for any other. Selecting makes the adapter, writes nothing and asks no
 * hub, so a passing reading prints nothing and stores no row.
 *
 * ## The refusal
 *
 * A failing reading throws `CommandExit` with exit code 1, the problem
 * the selection worded indented under one opening line, which
 * {@link syncRefusal} picks by the reading's `missingModule`. For a module
 * strategy no loaded module serves, that problem is
 * `SyncModuleMissing`'s, so the refusal names the kind and the
 * `modules:` and `allowList:` lines that load a module providing it:
 *
 *     ❌ Refusing to start: effort.sync names a strategy no adapter serves.
 *        effort.sync is "git", and no module registers a sync adapter of
 *        that kind (registered: local, file). Core ships no git strategy;
 *        load a module that provides one with these lines in
 *        .rafa/config.yaml, or the same keys in rafa.config.ts or
 *        rafa.config.mjs:
 *        modules:
 *          - path: <module directory>
 *          # for a module the project installed, this line in place of the
 *          path one (quote a name that opens with @):
 *          # - npm: <module name>
 *        allowList:
 *          - <module name>
 *        Nothing was checked and nothing was dispatched.
 *
 * That is `preflight-sync.test.ts`'s reading, its two long lines wrapped here.
 *
 * Any other failure is not about a missing adapter, so its opening line
 * claims none and the problem under it gives the reason. A project whose
 * `rafa.lock` names a hub this machine has not logged in to reads, its
 * long line wrapped here:
 *
 *     ❌ Refusing to start: the strategy effort.sync names cannot be set up.
 *        rafa.lock requires the hub <hub id>, and this machine has not
 *        logged in to it. Next step: rafa hub login <url>
 *        Nothing was checked and nothing was dispatched.
 *
 * ## The refs seen public
 *
 * `recordPublicRefs` (`effort/sync/record-public-refs.ts`) decides what is
 * recorded and whether the pull requests are asked for. This module hands
 * it their heads, since `rafa-effort` cannot import `rafa-pr`. The
 * provider is resolved only once the heads are asked for, so a run that
 * needs none reads no remote and calls no `gh`. A provider of `none`
 * answers no head, which records nothing and warns about nothing.
 *
 * A failure is one warning and never stops the run: the rows it leaves
 * unshared are held on this machine.
 */
import type { ResolvedConfig } from '@open-tomato/rafa/core/config';
import type { PullRequestHead, PullRequests } from '@open-tomato/rafa/pr/types';
import type { DoctorEffortSyncReading, DoctorEffortSyncSeams } from '@open-tomato/rafa-effort';
import type { ResolvePrProviderOptions } from '@open-tomato/rafa-pr';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { activeOutput } from '@open-tomato/rafa/core/output';
import { readDoctorEffortSync, recordPublicRefs } from '@open-tomato/rafa-effort';
import { ghPullRequestsIn, resolvePrProvider } from '@open-tomato/rafa-pr';

/** What a test puts in place of the provider the pull requests' heads are read through. */
export interface PublicRefsSeams {
  /** The `origin` probe `resolvePrProvider` takes. `gitRemoteUrl` when left out. */
  readonly readRemote?: ResolvePrProviderOptions['readRemote'];
  /** The provider for a checkout that resolves to `gh`. `ghPullRequestsIn` when left out. */
  readonly pullRequests?: (dir: string) => Pick<PullRequests, 'listHeads'>;
}

/** What the sync-strategy check reads, and the seams it loads modules through. */
export interface StartPreflightSync {
  /** The config as the run resolved it; its `effortSync`, `modules` and `allowList` are read. */
  readonly resolved: ResolvedConfig;
  /** The home a user-scope `modules:` source resolves against. */
  readonly home: string;
  /** How modules are loaded for a kind core does not serve. Each left out is the loader's own. */
  readonly seams?: DoctorEffortSyncSeams;
  /** How the pull requests' heads are read. Each left out is the real provider's own. */
  readonly refs?: PublicRefsSeams;
}

/** The opening line for a module strategy no loaded module serves. */
const UNSERVED = '❌ Refusing to start: effort.sync names a strategy no adapter serves.';

/** The opening line for every other failure, whose reason is the problem under it. */
const NOT_SET_UP = '❌ Refusing to start: the strategy effort.sync names cannot be set up.';

/** The refusal for a failing reading; see the module note. */
export function syncRefusal(reading: DoctorEffortSyncReading): string {
  const problem = String(reading.problem)
    .split('\n')
    .map((line) => `   ${line}`);
  return [
    reading.missingModule
      ? UNSERVED
      : NOT_SET_UP,
    ...problem,
    '   Nothing was checked and nothing was dispatched.',
  ].join('\n');
}

/**
 * Refuses the run when the project's `effort.sync` names a kind no
 * adapter serves or one that cannot be set up, throwing `CommandExit`
 * with exit code 1; answers the passing reading otherwise. The store is read under `stateRoot`, the
 * folder whose `.rafa/` is the project scope, `repoRoot` when left out.
 * See the module note.
 */
export async function refuseUnservedSync(
  repoRoot: string,
  sync: StartPreflightSync,
  stateRoot: string = repoRoot,
): Promise<DoctorEffortSyncReading> {
  const reading = await readDoctorEffortSync({ root: repoRoot, stateRoot, home: sync.home, resolved: sync.resolved }, sync.seams);
  if (reading.outcome === 'fail') throw new CommandExit(1, syncRefusal(reading));
  return reading;
}

/** The heads of the pull requests of the repository at `repoRoot`; none when its provider is `none`. */
async function readHeads(repoRoot: string, sync: StartPreflightSync): Promise<readonly PullRequestHead[]> {
  const { readRemote, pullRequests = ghPullRequestsIn } = sync.refs ?? {};
  const configured = sync.resolved.config.prProvider;
  const { provider } = resolvePrProvider({ configured, dir: repoRoot, readRemote });
  return provider === 'gh'
    ? pullRequests(repoRoot).listHeads()
    : [];
}

/**
 * Records the refs seen public for a run whose preflight refused
 * nothing. Git and the provider run in `repoRoot`, and the store is the
 * one under `stateRoot`, `repoRoot` when left out. It never rejects: a
 * failure is one warning on the active output. See the module note.
 */
export async function recordRunPublicRefs(
  repoRoot: string,
  sync: StartPreflightSync,
  stateRoot: string = repoRoot,
): Promise<void> {
  await recordPublicRefs({
    stateRoot,
    checkout: repoRoot,
    config: sync.resolved.config,
    listHeads: () => readHeads(repoRoot, sync),
    warn: (message) => activeOutput().warn(message),
  });
}
