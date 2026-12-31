/**
 * The nested file shape: {@link ConfigShape}, every key a config file
 * writes, nested as the file nests it (`plan: { inject: 'stage' }` for
 * `plan.inject`), each leaf typed as the file spells it. It is the type a
 * `rafa.config.ts` entry is a deep partial of (`entry.ts`), and the
 * `./config` subpath (`index.ts`) publishes it.
 *
 * ## The file's spelling, not the resolved value
 *
 * A leaf holds what the setting's reader accepts, which is not always
 * what `RafaConfig` resolves it to. A map (`routing`, `tiers.skills`,
 * `tiers.agents`, `logger.modules`) is a plain object here and a
 * `ReadonlyMap` there; `loop.settingSources` is the comma-separated
 * string the file writes (`project,local`) and a list there; an item of
 * `prerequisites.required` or `modules` names its kind by its key
 * (`{ tool: 'bun' }`, `{ npm: 'rafa-board' }`) where the resolved item
 * carries `kind` and `name`; and a setting whose default is null
 * (`pr.base`, `hub.url`) takes no null, since no reader accepts one.
 *
 * One leaf is wider than its reader: {@link MoveFileItem} spells `kind`
 * and `stage` as `string`. A project may keep its `moves` in a JSON file
 * and import it, and TypeScript reads every text of an imported JSON file
 * as `string`, so the closed list would refuse a record rafa reads. The
 * reader refuses a wrong word when the config is loaded.
 *
 * ## Who declares what
 *
 * This module declares core's own top-level keys, the keys of
 * `packages/rafa/src/core/config/core-section.ts`, and composes {@link ConfigShape}
 * from them and the interface each of the nineteen section files
 * (`packages/rafa/src/config-schema-*.ts`) exports for the keys it
 * writes: `HubShape` for `hub`, `ReleaseShape` for `pr` and `release`,
 * and so on, each extended by {@link ConfigShape}. A namespace two packages share is a
 * named interface here holding core's keys and extending the part each
 * section exports as an interface of its own: {@link LoopShape} extends
 * `LoopRetriesShape`, `LoopContinueShape` and `WrapUpShape`,
 * {@link BoardProjectShape} extends `BoardProjectLimitsShape`, and
 * {@link DangerousShape} extends `ReleaseDangerousShape`.
 *
 * The composition is written out, not merged into this file by a
 * section's `declare module`, so the declaration emitted for this file
 * imports each section's emitted declaration and a reader of the
 * `./config` subpath's `.d.ts` files alone sees every key.
 * `shape.test.ts` emits the declarations in memory over
 * `src/config/index.ts` and reads `ConfigShape['hub']['url']` as
 * `string` from them.
 *
 * `shape.test.ts` reads every leaf back as a setting's key and every
 * setting's key as a leaf, so a key added to a section without its leaf
 * here, or the other way round, fails there.
 *
 * ## A module's own key
 *
 * {@link ModuleSections} is the one interface here meant to be merged
 * into. It is empty, and {@link ConfigShape} extends it, so a module
 * that reads a top-level key of its own (the key its manifest names
 * under `provides.config`) declares that key's file shape by declaration
 * merging on the `./config` subpath, and a `rafa.config.ts` setting the
 * key type-checks wherever the module's declaration is loaded:
 *
 * ```ts
 * declare module '@open-tomato/rafa/config' {
 *   interface ModuleSections {
 *     readonly atlas: { readonly layers: readonly string[] };
 *   }
 * }
 * ```
 *
 * The example is what a published consumer writes. Inside this repository
 * the `./config` subpath lands on no file, so a module there merges into
 * the file that declares `ModuleSections` by its path, as
 * `addons/atlas/rafa-atlas/src/config-section.d.ts` does.
 *
 * Core never names a module's key: a top-level key no section and no
 * merged {@link ModuleSections} declares is still refused.
 * `shape.test.ts` checks both, in a program holding such a merge and in
 * one without it.
 *
 * Every type is `import type`, so this module loads nothing.
 */
import type { BoardProjectLimitsShape } from '@open-tomato/rafa/config-schema-board-project';
import type { BugsShape } from '@open-tomato/rafa/config-schema-bugs';
import type { ChecksShape } from '@open-tomato/rafa/config-schema-checks';
import type { CiShape } from '@open-tomato/rafa/config-schema-ci';
import type { CollaborateShape } from '@open-tomato/rafa/config-schema-collaborate';
import type { DeviceShape } from '@open-tomato/rafa/config-schema-device';
import type { ErrorsShape } from '@open-tomato/rafa/config-schema-errors';
import type { FeaturesShape } from '@open-tomato/rafa/config-schema-features';
import type { HintsShape } from '@open-tomato/rafa/config-schema-hints';
import type { HubShape } from '@open-tomato/rafa/config-schema-hub';
import type { IssuesShape } from '@open-tomato/rafa/config-schema-issues';
import type { LoggerShape } from '@open-tomato/rafa/config-schema-logger';
import type { LoopContinueShape } from '@open-tomato/rafa/config-schema-loop-continue';
import type { LoopRetriesShape } from '@open-tomato/rafa/config-schema-loop-retries';
import type { ReleaseDangerousShape, ReleaseShape } from '@open-tomato/rafa/config-schema-release';
import type { StretchShape } from '@open-tomato/rafa/config-schema-stretch';
import type { TestsShape } from '@open-tomato/rafa/config-schema-tests';
import type { TriageShape } from '@open-tomato/rafa/config-schema-triage';
import type { WrapUpShape } from '@open-tomato/rafa/config-schema-wrap-up';
import type {
  ModuleSourceKind,
  MoveEntry,
  PrerequisiteKind,
} from '@open-tomato/rafa/core/config';
import type {
  BoardRelationshipMode,
  ClaimsAhead,
  ClaimsStaleAfter,
  ConfigVersion,
  DuplicatesLevel,
  InjectMode,
  LessonSwitch,
  OutputMode,
  OutputMotion,
  OutputRenderer,
  OutputTimestamps,
  RetractAfter,
  RetractUnit,
  RouteTarget,
  SkillResolverName,
  StoreBackend,
  SyncMergeMode,
  SyncRefsMode,
  SyncSkewMode,
  SyncStrategy,
  TierPin,
  TierSwitch,
} from '@open-tomato/rafa/core/config/sections';

/**
 * An item keyed by its kind: one of `K` as its key, naming the item.
 * `KindKeyed<'tool' | 'env'>` is `{ tool: string } | { env: string }`.
 */
type KindKeyed<K extends string> = { readonly [P in K]: { readonly [Q in P]: string } }[K];

/** One `prerequisites.required` item as a file writes it: `{ tool: 'bun', probe: 'bun --version' }`. */
export type PrerequisiteFileItem = KindKeyed<PrerequisiteKind> & {
  /** The command that proves the item; left out or null to check presence alone. */
  readonly probe?: string | null;
};

/** One `prerequisites.optional` item as a file writes it: a required item's keys and `reason`. */
export type OptionalPrerequisiteFileItem = PrerequisiteFileItem & {
  /** Why the item helps, for the line naming it missing. */
  readonly reason?: string | null;
};

/**
 * One `modules` entry as a file writes it: `{ npm: 'rafa-board' }`,
 * `{ path: '../board' }`, or `{ github: 'owner/repo', ref: 'v1' }`.
 */
export type ModuleFileItem =
  | KindKeyed<Exclude<ModuleSourceKind, 'github'>>
  | {
    /** The `owner/repo` the module is cloned from. */
    readonly github: string;
    /** The git ref to check out; left out or null for the default branch. */
    readonly ref?: string | null;
  };

/** One `moves` entry as a file writes it, `stage` left out or null for none; see the module note on `string`. */
export type MoveFileItem = Omit<MoveEntry, 'kind' | 'stage'> & {
  /** What was renamed: `path` or `config-key`. */
  readonly kind: string;
  /** The stage written by hand, `warn` or `refuse`, for a project with no version. */
  readonly stage?: string | null;
};

/**
 * The `loop` namespace: core's three keys, and the keys the
 * `loop-retries`, `loop-continue` and `wrap-up` sections write.
 */
export interface LoopShape extends LoopRetriesShape, LoopContinueShape, WrapUpShape {
  /** `loop.settingSources`: a comma-separated subset of `user`, `project`, `local`. */
  readonly settingSources: string;
  /** `loop.worktreeDir`: where the loop's worktrees are made. */
  readonly worktreeDir: string;
  /** `loop.worktreeSetup`: the shell command run in a new or reused `--as-worktree` worktree, or null for none. */
  readonly worktreeSetup: string | null;
}

/** The `board.project` namespace: core's two keys and the `board-project` section's limits. */
export interface BoardProjectShape extends BoardProjectLimitsShape {
  /** `board.project.template`: the project board copied for a new board. */
  readonly template: string;
  /** `board.project.number`: the project board this repository's issues go on. */
  readonly number: number;
}

/**
 * The `trust.linkHosts` namespace, core's: the hosts whose links in board
 * text reach an agent, each an exact host or a `*.` wildcard over one.
 */
export interface TrustLinkHostsShape {
  /** `trust.linkHosts.own`: the hosts the project runs. */
  readonly own: readonly string[];
  /** `trust.linkHosts.wellKnown`: documentation hosts; a list here replaces the default whole. */
  readonly wellKnown: readonly string[];
  /** `trust.linkHosts.private`: hosts no tracked file names, read from `.rafa/config.local.yaml` and the user scope alone. */
  readonly private: readonly string[];
}

/** The `trust` namespace, core's: who and what board text is trusted from. */
export interface TrustShape {
  /** `trust.authors`: the GitHub logins whose board items are read without a prompt. */
  readonly authors: readonly string[];
  /** The `trust.linkHosts` keys. */
  readonly linkHosts: TrustLinkHostsShape;
}

/** The `board` namespace, core's, with the shared {@link BoardProjectShape} under `project`. */
export interface BoardShape {
  /** `board.relationships`: how a parent and its children are linked. */
  readonly relationships: BoardRelationshipMode;
  /** The `board.project` keys. */
  readonly project: BoardProjectShape;
}

/**
 * The `dangerous` namespace: each key a person's consent to a step rafa
 * otherwise refuses. Core's three, and the one the `release` section writes.
 */
export interface DangerousShape extends ReleaseDangerousShape {
  /** `dangerous.acceptStaleRefs`. */
  readonly acceptStaleRefs: boolean;
  /** `dangerous.selfUpdateDuringLoop`. */
  readonly selfUpdateDuringLoop: boolean;
  /** `dangerous.movesWarnOnly`. */
  readonly movesWarnOnly: boolean;
}

/**
 * The top-level keys mounted modules read, each its file shape: empty
 * here, widened by a module's declaration merging; see the module note.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- empty until a module merges its key in
export interface ModuleSections {}

/** The nested file shape: core's keys, each section's, and each module's; see the module note. */
export interface ConfigShape extends
  ModuleSections,
  BugsShape,
  ChecksShape,
  CiShape,
  CollaborateShape,
  DeviceShape,
  ErrorsShape,
  FeaturesShape,
  HintsShape,
  HubShape,
  IssuesShape,
  LoggerShape,
  ReleaseShape,
  StretchShape,
  TestsShape,
  TriageShape {
  /** `version`: the config format's version. */
  readonly version: ConfigVersion;
  /** `store`: the effort store's backend. */
  readonly store: StoreBackend;
  /** The `effort` keys. */
  readonly effort: {
    readonly busyTimeoutMs: number;
    readonly sync: SyncStrategy;
    readonly syncSkew: SyncSkewMode;
    readonly syncMerge: SyncMergeMode;
    readonly syncRefs: SyncRefsMode;
  };
  /** The `plan` keys. */
  readonly plan: {
    readonly inject: InjectMode;
    readonly dir: string;
  };
  /** The `specs` keys. */
  readonly specs: {
    readonly dir: string;
  };
  /** The `tracker` keys. */
  readonly tracker: {
    readonly default: string;
    readonly fallback: readonly string[];
  };
  /** The `learning` keys. */
  readonly learning: {
    readonly adapter: string;
    readonly bless: {
      readonly minConfidence: number;
    };
    readonly promote: {
      readonly after: number;
      readonly minConfidence: number;
    };
    readonly hypothesis: {
      readonly retractAfter: RetractAfter;
      readonly retractUnit: RetractUnit;
    };
  };
  /** The `output` keys. */
  readonly output: {
    readonly mode: OutputMode;
    readonly renderer: OutputRenderer;
    readonly motion: OutputMotion;
    /** `output.timestamps`: how the time on a loop's milestones is spelled. */
    readonly timestamps: OutputTimestamps;
    /** `output.language`: a language code, such as `en`. */
    readonly language: string;
  };
  /** The `prerequisites` keys. */
  readonly prerequisites: {
    readonly required: readonly PrerequisiteFileItem[];
    readonly optional: readonly OptionalPrerequisiteFileItem[];
  };
  /** The `tracking` keys. */
  readonly tracking: {
    readonly specs: boolean;
    readonly plans: boolean;
    readonly all: boolean;
  };
  /** `modules`: where each module is installed from. */
  readonly modules: readonly ModuleFileItem[];
  /** `allowList`. */
  readonly allowList: readonly string[];
  /** The `loop` keys. */
  readonly loop: LoopShape;
  /** The `trust` keys. */
  readonly trust: TrustShape;
  /** The `board` keys. */
  readonly board: BoardShape;
  /** The `roadmap` keys. */
  readonly roadmap: {
    readonly issue: number;
  };
  /** The `claims` keys. */
  readonly claims: {
    readonly staleAfter: ClaimsStaleAfter;
    readonly ahead: ClaimsAhead;
  };
  /** The `cleanup` keys. */
  readonly cleanup: {
    readonly staleDays: number;
    readonly worktreeIdleDays: number;
    readonly keep: readonly string[];
  };
  /** The `dangerous` keys. */
  readonly dangerous: DangerousShape;
  /** The `status` keys. */
  readonly status: {
    readonly notice: boolean;
  };
  /** The `tiers` keys, each map a name to `false` or a tier. */
  readonly tiers: {
    readonly rafa: TierSwitch;
    readonly skills: Readonly<Record<string, TierPin>>;
    readonly agents: Readonly<Record<string, TierPin>>;
  };
  /** `routing`: a task shape to an agent, or `false`. */
  readonly routing: Readonly<Record<string, RouteTarget>>;
  /** The `task` keys. */
  readonly task: {
    readonly skills: SkillResolverName;
    readonly lessons: LessonSwitch;
  };
  /** The `merge` keys. */
  readonly merge: {
    /** `merge.duplicates`: how two entries of one file setting one key are reported. */
    readonly duplicates: DuplicatesLevel;
  };
  /** The `naming` keys. */
  readonly naming: {
    /** `naming.branch`: the template the branch `loop start` creates is named from, holding `{stub}` once. */
    readonly branch: string;
  };
  /** `templates`: the config templates this file adopts, by name. */
  readonly templates: readonly string[];
  /** `moves`: the renames this project made, one entry each. */
  readonly moves: readonly MoveFileItem[];
  /** `writtenFor`: the rafa version this project was written for, such as `0.60.0`. */
  readonly writtenFor: string;
}
