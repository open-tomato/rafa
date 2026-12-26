/**
 * The sync-strategy check of the preflight `loop start` runs
 * (`start/preflight.ts`): a run whose `effort.sync` names a kind no
 * adapter serves is refused before any probe and any session.
 *
 * ## What it reads
 *
 * The same reading as the `effort sync` row of `rafa doctor`, taken
 * through `readDoctorEffortSync` (`effort/sync/doctor-reading.ts`) so the
 * two can never disagree: the resolved config's `effortSync` selected
 * through `selectSync` over `CORE_ADAPTER_REGISTRY` for a kind core
 * holds (`local`, `file`), and over the registry `loadModules` answers
 * for any other. Selecting makes the adapter and touches nothing on disk,
 * so a passing reading prints nothing and stores no row.
 *
 * ## The refusal
 *
 * A failing reading throws `CommandExit` with exit code 1, the problem
 * `selectSync` worded indented under one opening line. For a module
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
 */
import type { ResolvedConfig } from '@open-tomato/rafa/core/config';
import type { DoctorEffortSyncReading, DoctorEffortSyncSeams } from '@open-tomato/rafa-effort';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { readDoctorEffortSync } from '@open-tomato/rafa-effort';

/** What the sync-strategy check reads, and the seams it loads modules through. */
export interface StartPreflightSync {
  /** The config as the run resolved it; its `effortSync`, `modules` and `allowList` are read. */
  readonly resolved: ResolvedConfig;
  /** The home a user-scope `modules:` source resolves against. */
  readonly home: string;
  /** How modules are loaded for a kind core does not serve. Each left out is the loader's own. */
  readonly seams?: DoctorEffortSyncSeams;
}

/** The refusal for a failing reading; see the module note. */
export function syncRefusal(reading: DoctorEffortSyncReading): string {
  const problem = String(reading.problem)
    .split('\n')
    .map((line) => `   ${line}`);
  return [
    '❌ Refusing to start: effort.sync names a strategy no adapter serves.',
    ...problem,
    '   Nothing was checked and nothing was dispatched.',
  ].join('\n');
}

/**
 * Refuses the run when the project's `effort.sync` names a kind no
 * adapter serves, throwing `CommandExit` with exit code 1; answers the
 * passing reading otherwise. The store is read under `stateRoot`, the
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
