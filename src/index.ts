/**
 * The library's entry: the loop, the plan and report parsers, the
 * preflight, the effort store, the config resolver, scope resolution,
 * the adapter and service registries and the manifest validator, so a
 * service importing the package reaches everything the CLI reaches.
 *
 * The spec's `exports` map points the package root, `.`, at
 * `./dist/index.js`, which is this module built, and names what the root
 * is for: the library a service imports, where `./cli` is the binary a
 * terminal runs. The roadmap's rule for the two is that the CLI is a thin
 * caller adding no behaviour a service could not reach by import. This
 * entry is where that rule is kept.
 *
 * ## What the entry exports
 *
 *   - The CLI's commands, each under the name of the command line it
 *     answers: {@link startCommand} (`rafa loop start`, the loop),
 *     {@link planCommand} (`rafa plan create`),
 *     {@link effortCollectCommand} (`rafa effort collect`) and
 *     {@link effortReportCommand} (`rafa effort report`). These are
 *     the four functions the core commands in `src/commands/` wrap, each
 *     handed the words typed after its routing words and the root of the
 *     project the dispatcher resolved, and {@link planCommand} a third
 *     thing after them, the command roster its `--issue` and `--next`
 *     routes read a spec's references against (`src/plan.ts`). The entry
 *     re-exports them as they are, so a service calling one runs exactly
 *     what the terminal runs.
 *   - The whole `./plan` surface: the block reader, the plan parser, the
 *     report parser, the injection renderer, the preflight runner and the
 *     PREREQUISITES parser, with the models they answer.
 *   - The whole `./store` surface: the port, both backends and the
 *     selector, with what the workspace packages take from it: the
 *     sync wire codec, `mergeStore` with `readHeldMigrations`,
 *     `readConflictedRows`, `readStoreOrigin`, `readProjectIdentity`,
 *     `readHubAdoption`, `recordHubAdoption` and `TRUSTED_PERMISSIONS`.
 *   - The whole config, `config.ts` and `config-load.ts`:
 *     {@link loadConfig}, which reads the project's config under a root
 *     and the user scope's under a home and ranks the
 *     command line over both, the pure {@link parseConfigText} and
 *     {@link resolveConfig} it is built from, {@link readConfigFile},
 *     {@link readProjectScope}, which reads the project's two files
 *     alone, {@link ConfigError}, and the names and defaults every
 *     setting takes.
 *   - The whole scope module, `project/scope.ts`: {@link resolveScope},
 *     which walks up from a directory to the nearest one holding a
 *     project config, or else to the main checkout of the
 *     repository holding it when that checkout holds one, and answers
 *     the project root with both scopes,
 *     the `ConfigRoots` {@link loadConfig} reads, or the `rafa init` hint
 *     when no directory holds one, with {@link ScopeError},
 *     {@link scopeAt}, {@link initHint} and the filesystem seam the walk
 *     reads.
 *   - The whole adapter registry, `core/adapters/registry.ts`:
 *     {@link createAdapterRegistry}, {@link CORE_ADAPTER_REGISTRY}, which
 *     answers the adapters registered on it keyed by port type and kind,
 *     core's own once this entry is imported, {@link PORT_VERSIONS}, the
 *     version core serves of each port, and {@link registerAdapters},
 *     {@link restoreAdapters} and {@link activeAdapterRegistry}, which
 *     register on, put back and read the registry it answers.
 *   - The whole service registry barrel, `core/services/index.ts`:
 *     {@link SERVICE_REASONS}, why each of its four keys is a service,
 *     {@link registerServices}, {@link restoreServices} and
 *     {@link activeServices}, which register, put back and read the set
 *     of run's and pr's functions board's commands call, with
 *     `RafaServices` and the types its keys are written over.
 *   - The whole manifest module, `modules/manifest.ts`:
 *     {@link validateManifest}, which reads the `rafa` manifest of a
 *     module's `package.json` and names every failure, with the schema's
 *     closed lists and {@link RUNNING_MANIFEST_SEAMS}, the rafa version
 *     and port versions a manifest is held against. It is how a module
 *     author validates a manifest locally, as the modules spec asks.
 *
 * Every subpath's names are on the root too, the same bindings, so a
 * service that starts from the root never has to learn a subpath to
 * reach one more name. Nothing is defined here: the entry only
 * re-exports, and `index.test.ts` holds each value identical to its
 * module's own.
 *
 * ## The registries load first
 *
 * None of `config-registry.ts`, `adapter-registry.ts` and
 * `service-registry.ts` registers anything as it is imported. Once its
 * imports have loaded, the entry calls
 * {@link registerCoreConfigSections}, which hands the nineteen sections
 * of the config schema to core, so every setting is registered before a
 * caller of this entry loads or reads a config, then
 * {@link registerCoreAdapters}, which hands core's adapters to the
 * adapter registry, so {@link CORE_ADAPTER_REGISTRY} answers every core
 * kind before a caller resolves one, then {@link registerCoreServices},
 * which hands run's and pr's four services to the service registry, so
 * {@link activeServices} calls them before a board command does. A call
 * is what survives a bundler that drops an import kept for its effect
 * alone. The entry exports the three roots, {@link CONFIG_DEFAULTS}
 * (the registry's own), {@link CORE_ADAPTERS} and {@link CORE_SERVICES}
 * too; a second call of any of them registers nothing.
 *
 * ## Why the commands carry a `Command` suffix
 *
 * A command is the terminal's contract, not a library call. Each takes
 * the argument list the command line would get, then the root of the
 * project it acts on, which behind the terminal is the nearest directory
 * at or above the working directory holding a project config, and
 * prints what the command prints. Each writes through the active output
 * (`packages/rafa/src/core/output/active.ts`), the `text` adapter on
 * `process.stdout` until something sets another. None calls
 * `process.exit`: a refusal throws `CommandExit`
 * (`packages/rafa/src/core/command/command.ts`)
 * with the refusal as its message, which the command leaves to its caller
 * to print. `planCommand` also throws it with the exit code a `claude`
 * planner's rejection carries, and `startCommand` with exit code 0 once
 * an interrupted task is marked. The dispatcher behind the terminal turns
 * each into its exit code, and writes a refusal's message to stderr.
 * `startCommand` also adds a `SIGINT` listener once it runs. The
 * suffix keeps those names apart from the library's own: `planCommand`
 * generates a plan with a Claude session, which `parsePlan` does not, and
 * `effortReportCommand` rolls up effort rows, which `parseReport` does
 * not.
 *
 * ## What the entry leaves out
 *
 *   - `src/rafa.ts` itself. It dispatches on `process.argv` when it is
 *     imported, so an entry importing it would run the CLI inside every
 *     service that imports the package. Importing this entry runs
 *     nothing: no output, no signal listener, no exit code, nothing
 *     written. `index.test.ts` measures that in a fresh process, with
 *     `src/rafa.ts` as the control that prints.
 *   - The helpers behind the commands (the task dispatch, the commit and
 *     report writers, the effort collector's halves). The CLI reaches
 *     them only through a command, and an entry is a public surface: a
 *     name added later breaks nobody, and a name removed breaks every
 *     caller that imported it. `mergeStore`, behind `rafa effort merge`,
 *     its `readHeldMigrations`, `readConflictedRows`, `readStoreOrigin`,
 *     `readProjectIdentity`, `readHubAdoption`, `recordHubAdoption`,
 *     `selectPushRows` and `updatePushHeld` are the one exception, and
 *     only because `./store` exports them for the workspace packages and every
 *     subpath's names are on the root.
 *   - The rest of `src/project/` and `src/modules/`: the root candidates,
 *     prompt and scaffold behind `rafa init`, and the module loader
 *     behind `rafa module list` and the CLI's start-up. Each is reached
 *     through a command, for the same reason.
 *   - `./ports`. The spec declares it in phase 0 and fills it in phase 1,
 *     from its own entry.
 *   - `./learning`, the library that settles lessons, from its own entry
 *     at `packages/rafa-inventory/src/learning/index.ts`. It imports
 *     nothing from outside its own folder, and no name this entry exports
 *     comes from it.
 *
 * Importing the entry imports the SQLite backend, and `bun:sqlite` with
 * it, so the entry needs Bun.
 */
import { registerCoreAdapters } from './adapter-registry.js';
import { registerCoreConfigSections } from './config-registry.js';
import { registerCoreServices } from './service-registry.js';

export type {
  Adapter,
  AdapterContext,
  AdapterRegistry,
  AnyAdapter,
  PortImplementations,
} from '@open-tomato/rafa/core/adapters';
export type {
  AddStaleDocLineOptions,
  AddStaleDocLineService,
  EndingSeams,
  EndWithNextStepService,
  RafaServices,
  ReadStaleDocsVersionService,
  ServiceReason,
  StaleDocLineResult,
  StaleDocsTracker,
  StaleDocsVersionOptions,
  TriageReportService,
  TriagedAction,
  TriagedBug,
  TriagedChannel,
  TriageServiceOptions,
  TriageServiceResult,
} from '@open-tomato/rafa/core/services';
export type { ConfigRoots, LoadedConfig, ProjectScopeFiles } from '@open-tomato/rafa/core/config/load';
export type {
  CommandLineSetting,
  ConfigFile,
  ConfigLayer,
  ConfigLayers,
  ConfigOverrides,
  ConfigSetting,
  ConfigSource,
  ModuleSource,
  ModuleSourceKind,
  OptionalPrerequisiteItem,
  PrerequisiteItem,
  PrerequisiteKind,
  PrerequisiteScope,
  RafaConfig,
  ResolvedConfig,
} from '@open-tomato/rafa/core/config';
export type {
  BoardRelationshipMode,
  ClaudeSettingSource,
  ConfigExtra,
  ConfigVersion,
  InjectMode,
  OutputMode,
  PrProvider,
  ReleaseEnabled,
  StoreBackend,
  SyncStrategy,
} from '@open-tomato/rafa/core/config/sections';
export type {
  AppendResult,
  CommitEffortRow,
  EffortKeyProjections,
  EffortRow,
  EffortRowByKind,
  EffortRowKind,
  EffortStore,
  HeldRow,
  HubAdoption,
  HubAdoptionWrite,
  MaterialisedWire,
  MaterialiseOptions,
  MergeOptions,
  NdjsonAppendResult,
  NdjsonEffortStore,
  PushHeldOrigin,
  PushHeldWrite,
  PushRows,
  PushSelection,
  PushSelectionOptions,
  RowAddress,
  SelectedEffortStore,
  SessionEffortRow,
  SessionMode,
  SqliteEffortStore,
  StoreMergeResult,
  StoreReadResult,
  TrustedPermission,
  WireCursor,
  WireExportOptions,
  WirePayload,
  WireRow,
  WireValue,
} from '@open-tomato/rafa/store';
export type {
  AdapterProvision,
  CommandsProvision,
  FeatureType,
  ManifestProvides,
  ManifestSeams,
  ManifestValidation,
  McpServer,
  ModuleFeatureType,
  ModuleManifest,
  OutputChannel,
  OutputProvision,
} from '@open-tomato/rafa/modules/manifest';
export type {
  MalformedPrerequisite,
  MarkdownPrerequisite,
  PlanPrerequisites,
  PreflightItems,
  PrerequisiteReminder,
  PrerequisiteSettings,
  PrerequisiteTag,
} from '@open-tomato/rafa/preflight/prerequisites-md';
export type {
  CheckOutcome,
  PreflightCheck,
  PreflightEnv,
  PreflightOptions,
  PreflightReport,
  PreflightTier,
  PreflightTiers,
  ProbeOptions,
  ProbeRun,
  ProbeRunner,
  ServiceRequestInit,
  ServiceRequester,
} from '@open-tomato/rafa/preflight/run';
export type {
  FindingKind,
  FindingSignal,
  ReportAbsenceReason,
  ReportAbsent,
  ReportBlocker,
  ReportBug,
  ReportExtra,
  ReportFinding,
  ReportIssue,
  ReportIssueReason,
  ReportPresent,
  ReportReading,
  ReportStatus,
  TaskReport,
} from '@open-tomato/rafa/report/parse';
export type { LineSpan, RafaBlock, RafaBlockKind } from '@open-tomato/rafa/core/plan/block-reader';
export type {
  InjectionFallback,
  InjectionFallbackReason,
  InjectionRequest,
  InjectionTask,
  PlanInjection,
} from '@open-tomato/rafa/plan/inject';
export type {
  PlanBlockKind,
  PlanHeader,
  PlanHeaderExtra,
  PlanHeaderField,
  PlanIssue,
  PlanIssueReason,
  PlanModel,
  PlanStage,
  PlanTask,
  PlanTaskStatus,
} from '@open-tomato/rafa/core/plan';
export {
  loadPlanPrerequisites,
  mergePlanPrerequisites,
  parsePrerequisites,
  planPrerequisites,
  prerequisitesPathForPlan,
} from '@open-tomato/rafa/preflight/prerequisites-md';
export { PROBE_TIMEOUT_MS, runPreflight, runShellProbe } from '@open-tomato/rafa/preflight/run';
export { FINDING_KINDS, FINDING_SIGNALS, parseReport, REPORT_STATUSES } from '@open-tomato/rafa/report/parse';
export { isRafaBlockKind, RAFA_BLOCK_KINDS, readRafaBlocks } from '@open-tomato/rafa/core/plan/block-reader';
export { renderInjection } from '@open-tomato/rafa/plan/inject';
export { parsePlan, PLAN_BLOCK_KINDS, PLAN_HEADER_FIELDS } from '@open-tomato/rafa/core/plan';
export type {
  NoProject,
  ProjectFound,
  Scope,
  ScopeFileSystem,
  ScopeResolution,
  ScopeSeams,
} from '@open-tomato/rafa/project/scope';

export {
  activeAdapterRegistry,
  CORE_ADAPTER_REGISTRY,
  createAdapterRegistry,
  PORT_VERSIONS,
  registerAdapters,
  restoreAdapters,
} from '@open-tomato/rafa/core/adapters';
export {
  activeServices,
  registerServices,
  restoreServices,
  SERVICE_REASONS,
} from '@open-tomato/rafa/core/services';
export {
  activeModuleConfigKeys,
  loadConfig,
  readConfigFile,
  readProjectScope,
  setModuleConfigKeys,
} from '@open-tomato/rafa/core/config/load';
export { CORE_ADAPTERS, registerCoreAdapters } from './adapter-registry.js';
export { CONFIG_DEFAULTS, registerCoreConfigSections } from './config-registry.js';
export { CORE_SERVICES, registerCoreServices } from './service-registry.js';
export {
  CONFIG_FILE,
  ConfigError,
  configFilePath,
  MODULE_SOURCE_KINDS,
  parseConfigText,
  PREREQUISITE_KINDS,
  resolveConfig,
} from '@open-tomato/rafa/core/config';
export {
  BOARD_PROJECT_TEMPLATE_DEFAULT,
  BOARD_RELATIONSHIP_MODES,
  CLAUDE_SETTING_SOURCES,
  CONFIG_VERSIONS,
  INJECT_MODES,
  OUTPUT_MODES,
  PR_PROVIDERS,
  RELEASE_AUTO,
  STORE_BACKENDS,
  SYNC_STRATEGIES,
} from '@open-tomato/rafa/core/config/sections';
export {
  collect as effortCollectCommand,
  report as effortReportCommand,
} from '@open-tomato/rafa-effort';
export {
  decodeWirePayload,
  EFFORT_KEY_PROJECTIONS,
  encodeWirePayload,
  exportWirePayload,
  materialiseWirePayload,
  mergeStore,
  openNdjsonStore,
  openSqliteStore,
  readConflictedRows,
  readHeldMigrations,
  readHubAdoption,
  readProjectIdentity,
  readStoreOrigin,
  recordHubAdoption,
  selectEffortStore,
  selectPushRows,
  TRUSTED_PERMISSIONS,
  updatePushHeld,
  WIRE_CONTRACT_VERSION,
  WIRE_FORMAT,
  WIRE_VERSION,
  WireExportRefusal,
  WireFormatError,
} from '@open-tomato/rafa/store';
export {
  FEATURE_TYPES,
  MANIFEST_VERSION,
  OUTPUT_CHANNELS,
  RUNNING_MANIFEST_SEAMS,
  validateManifest,
} from '@open-tomato/rafa/modules/manifest';
export { default as planCommand } from './plan.js';
export {
  DISK_FILE_SYSTEM,
  INIT_COMMAND,
  initHint,
  resolveScope,
  SCOPE_DIR,
  scopeAt,
  ScopeError,
  selfAndAncestors,
} from '@open-tomato/rafa/project/scope';
export { default as startCommand } from './start.js';

registerCoreConfigSections();
registerCoreAdapters();
registerCoreServices();
