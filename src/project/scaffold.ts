/**
 * The files and directories `rafa init` writes for a project scope and a
 * user scope: step 4 of `rafa init` and the scope table under "Scope
 * resolution" in `.rafa/specs/phase-1-installable.md`.
 *
 * {@link writeProjectScope} writes `<root>/.rafa/`, its `config.yaml` and
 * the project tree, and {@link writeUserScope} writes `<home>/.rafa/`, its
 * `config.yaml` and `instincts/`. Each writes only what is missing and
 * answers one {@link ScopeWrite} per path, `created` or `unchanged`, so a
 * rerun over a scope already written changes no byte and says so.
 * {@link scaffoldConflicts} names every path either would fail on, for a
 * caller to refuse before it writes anything. The `.gitignore` entry is
 * `gitignore.ts`'s, and choosing the root is `roots.ts`'s and
 * `root-choice.ts`'s. This module prints nothing.
 *
 * ## The trees
 *
 * The project tree is the spec's table: `specs/`, `plans/`, `runs/`,
 * `effort/` and `instincts/` under `.rafa/`, each created empty. It is
 * that table and not `plan.dir` or `specs.dir` as the config resolves
 * them: the file written names neither, so both resolve to the
 * directories created here unless the user scope's file moves them, and
 * a directory a user scope names elsewhere is the command's to create
 * that writes into it. The user tree is `instincts/`; the shared skills
 * tier the table also lists arrives in phase 6.
 *
 * ## The config files
 *
 * Each file holds `version: 1` and every other setting commented out at
 * its default, {@link CONFIG_SETTINGS_LINES}, under a header naming what
 * outranks what. So a file `init` writes sets nothing but its version:
 * a project's file leaves every setting to the user scope's, and the
 * user scope's to the defaults, exactly as with no file at all. Written
 * out uncommented, the project file would pin every default and hide
 * each setting the user scope names. Uncommenting every setting line
 * parses to {@link CONFIG_DEFAULTS}, which the tests hold, so a setting
 * added to the schema without a line here is caught there.
 *
 * Ten lines carry their key and no value, `writtenFor`, `hub.url`, `hub.tokenSecret`,
 * `hub.project`, `loop.worktreeSetup`, `pr.provider`, `pr.base`, `board.project.number`,
 * `roadmap.issue` and `collaborate.rafa`, because each resolves to null
 * and null is what a key with no value parses to. Uncommented they are
 * silent, so those ten settings resolve from the defaults layer where
 * every other resolves from the file, and the tests name them. The line
 * is written anyway: it tells an operator the key exists and what it
 * takes, which is the whole point of a template of commented settings.
 *
 * `trust.linkHosts.private` and `device.name` are the two settings with
 * no line to uncomment: the line of each is a comment inside a comment,
 * `# private: []` under `linkHosts` and `# name: laptop` under `device`,
 * which uncommenting the file's lines leaves a comment. Both keys are
 * read from the gitignored `.rafa/config.local.yaml` and the user scope's
 * files alone, and refused in the project's `.rafa/config.yaml`
 * (`core/config/config-keys.ts`), and the project's file is written from
 * these same lines, so an uncommentable line would make the project's
 * file refuse itself. The tests name them beside the ten.
 *
 * The comment beside `moves` shows one whole entry, as a list of the names
 * of its keys would not say what each takes. Its names and versions are
 * made up, and the tests read it through the setting's reader.
 *
 * The `tiers`, `routing`, `task`, `tests` and `checks` sections close
 * the template. `tiers.skills` and `tiers.agents` are written as `{}`, their
 * empty default, and `routing` as one line per row of
 * `tiers/routing.ts`'s `DEFAULT_ROUTES`, so the template cannot drift
 * from the defaults the schema answers. `task.skills` and `task.lessons`
 * are written from `CONFIG_DEFAULTS`, at `planner` and `on`, and all three
 * `tests` lists from `CONFIG_DEFAULTS` too, each pattern double-quoted:
 * a flow-list entry opening with `*` would parse as a YAML alias. The
 * `fullSuiteTriggers`, `integration` and `contract` lines show their
 * empty default and name the `escalation` template, which holds the
 * values a project adopting it takes. The
 * seven `checks` lists are written from `CONFIG_DEFAULTS` as flow lists of
 * bare names, empty by default, and the first names the six check names
 * a list may hold.
 *
 * A file is written only when nothing is at its path, with the `wx` flag,
 * so a file that appears between the check and the write is refused by
 * the system rather than overwritten. An existing file is never read,
 * rewritten or judged here: `loadConfig` judges it.
 *
 * ## Conflicts
 *
 * A directory the tree needs whose path holds anything but a directory,
 * a link to nothing included, is a conflict, and so is a config path
 * holding a link to nothing: `existsSync` answers false for one, so the
 * write would be attempted and fail. A config path holding a directory
 * is `loadConfig`'s refusal, which a caller meets before writing.
 */
import { existsSync, lstatSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_ROUTES } from '@open-tomato/rafa-inventory';
import {
  DANGEROUS_VERSION_COLLISION_LINE,
  PR_VERSION_COLLISION_LINE,
  RELEASE_FRAGMENT_LINES,
} from '@open-tomato/rafa-release';

import { CHECK_NAMES } from '@open-tomato/rafa/config-schema-checks';
import { configFilePath } from '@open-tomato/rafa/core/config';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { scopeAt } from '@open-tomato/rafa/project/scope';

import { CONFIG_DEFAULTS } from '../config-registry.js';

/** The directories of a project tree, under `<root>/.rafa/`, in the order they are written. */
export const PROJECT_TREE: readonly ['specs', 'plans', 'runs', 'effort', 'instincts'] = Object.freeze(['specs', 'plans', 'runs', 'effort', 'instincts'] as const);

/** The directories of a user tree, under `<home>/.rafa/`. */
export const USER_TREE: readonly ['instincts'] = Object.freeze(['instincts'] as const);

/** `patterns` as a YAML flow list, each double-quoted. See the module note. */
function globsLine(patterns: readonly string[]): string {
  return `[${patterns.map((pattern) => JSON.stringify(pattern)).join(', ')}]`;
}

/** `hosts` as a YAML flow list of bare host names. */
function hostsLine(hosts: readonly string[]): string {
  return `[${hosts.join(', ')}]`;
}

/** `names` as a YAML flow list of bare check names. */
function checksLine(names: readonly string[]): string {
  return `[${names.join(', ')}]`;
}

/**
 * Every setting of the schema but `version`, commented out at its
 * default, in the order of the spec's block. See the module note.
 */
export const CONFIG_SETTINGS_LINES: readonly string[] = Object.freeze([
  `# templates: [${CONFIG_DEFAULTS.templates.join(', ')}]                # the config templates this file adopts, by name`,
  '# moves: []                    # renames this project made, one entry each: '
  + '{ old: docs/setup, new: docs/guides, kind: path, validFrom: 1.0.0, validTo: 1.4.0, owner: ada, expires: 2.0.0 }',
  '# writtenFor:                  # the rafa version this project was written for, such as 0.60.0; unset pins none',
  `# store: ${CONFIG_DEFAULTS.store}                  # sqlite | ndjson`,
  '# effort:',
  `#   busyTimeoutMs: ${String(CONFIG_DEFAULTS.effortBusyTimeoutMs)}          # 1..60000 ms; how long a store open waits for another process's lock`,
  `#   sync: ${CONFIG_DEFAULTS.effortSync}                  # local | file | git | service | p2p; how the store travels between devices`,
  `#   syncSkew: ${CONFIG_DEFAULTS.effortSyncSkew}             # refuse | pull-projected; what effort.sync: service does when this rafa and its hub hold different migrations`,
  `#   syncMerge: ${CONFIG_DEFAULTS.effortSyncMerge}           # ff-only | merge; whether effort.sync: service pulls first and holds back rows that differ from the hub's copy`,
  `#   syncRefs: ${CONFIG_DEFAULTS.effortSyncRefs}            # tracked | all; whether effort.sync: service holds back rows whose branch or commit was never seen on origin`,
  '# hub:',
  '#   url:                         # the hub effort.sync: service reaches, required with it',
  '#   tokenSecret:                 # the secret store name the hub token is kept under, never the token',
  `#   timeout: ${CONFIG_DEFAULTS.hubTimeout}                  # 1s..30s; how long one request to the hub may take`,
  '#   project:                     # the project synced on the hub; the repository\'s root commit when unset',
  '# plan:',
  `#   inject: ${CONFIG_DEFAULTS.inject}                # full | stage | task`,
  `#   dir: ${CONFIG_DEFAULTS.planDir}`,
  '# specs:',
  `#   dir: ${CONFIG_DEFAULTS.specsDir}`,
  '# tracker:',
  `#   default: ${CONFIG_DEFAULTS.trackerDefault}              # github | local, or a kind an add-on brings`,
  `#   fallback: [${CONFIG_DEFAULTS.trackerFallback.join(', ')}]`,
  '# learning:',
  `#   adapter: ${CONFIG_DEFAULTS.learningAdapter}`,
  '#   bless:',
  `#     minConfidence: ${String(CONFIG_DEFAULTS.learningBlessMinConfidence)}         # 0.3..0.9, the least confidence of a lesson tasks may use`,
  '#   promote:',
  `#     after: ${String(CONFIG_DEFAULTS.learningPromoteAfter)}                   # distinct sources a lesson needs before the wrap-up promotes it`,
  `#     minConfidence: ${String(CONFIG_DEFAULTS.learningPromoteMinConfidence)}         # 0.3..0.9, the least confidence of a lesson to promote`,
  '#   hypothesis:',
  `#     retractAfter: ${String(CONFIG_DEFAULTS.learningHypothesisRetractAfter)}            # 1 or more | disabled, how long a lesson a backfill made up may go unmatched before it is retracted`,
  `#     retractUnit: ${CONFIG_DEFAULTS.learningHypothesisRetractUnit}         # loops, what retractAfter counts`,
  '# output:',
  `#   mode: ${CONFIG_DEFAULTS.outputMode}                   # text | json`,
  `#   renderer: ${CONFIG_DEFAULTS.outputRenderer}               # auto | ink | plain; what draws on a terminal, plain drawing nothing`,
  `#   motion: ${CONFIG_DEFAULTS.outputMotion}                 # full | none; whether a drawn line may animate`,
  `#   timestamps: ${CONFIG_DEFAULTS.outputTimestamps}             # time | datetime; how the time on a loop's milestones is spelled`,
  `#   language: ${CONFIG_DEFAULTS.outputLanguage}                 # the code of the language messages are written in`,
  '# prerequisites:',
  '#   required: []',
  '#   optional: []',
  '# tracking:',
  `#   specs: ${String(CONFIG_DEFAULTS.trackingSpecs)}                 # true tracks .rafa/specs/ in git`,
  `#   plans: ${String(CONFIG_DEFAULTS.trackingPlans)}                 # true tracks .rafa/plans/ in git`,
  `#   all: ${String(CONFIG_DEFAULTS.trackingAll)}                   # true tracks .rafa/ but its private triage`,
  '# modules: []',
  '# features:',
  `#   board: ${String(CONFIG_DEFAULTS.featuresBoard)}                 # false drops the board feature's commands`,
  `#   pr: ${String(CONFIG_DEFAULTS.featuresPr)}                    # false drops the pull-request feature's commands`,
  `#   run: ${String(CONFIG_DEFAULTS.featuresRun)}                   # false drops the run feature's commands`,
  `#   release: ${String(CONFIG_DEFAULTS.featuresRelease)}               # false drops the release feature's commands`,
  '# collaborate:',
  '#   rafa:                        # owner/name of the rafa board --upstream=rafa reports on, of this board\'s owner',
  '# hints:',
  `#   skills: ${String(CONFIG_DEFAULTS.hintsSkills)}               # true follows a release step with the rafa-release skill case that explains it`,
  '# stretch:',
  `#   checksWait: ${CONFIG_DEFAULTS.stretchChecksWait}             # how long rafa stretch item waits for a pull request's checks, such as 90s, 20m or 1h`,
  `#   checksCeiling: ${CONFIG_DEFAULTS.stretchChecksCeiling}          # how long that wait goes on while any check is still running, such as 45m or 2h`,
  '# ci:',
  `#   waitTimeout: ${CONFIG_DEFAULTS.ciWaitTimeout}            # how long rafa ci status --wait waits for a branch's head commit's workflows, such as 90s, 20m or 1h`,
  '# device:',
  '#   # name: laptop               # this machine\'s name in the effort reports; set in .rafa/config.local.yaml or ~/.rafa/config.yaml, refused here',
  '# allowList: []',
  '# loop:',
  `#   settingSources: ${CONFIG_DEFAULTS.settingSources.join(',')}   # a comma-separated subset of user, project, local`,
  `#   worktreeDir: ${CONFIG_DEFAULTS.loopWorktreeDir}   # where a loop adds its worktrees, read from the project root`,
  '#   worktreeSetup:               # a shell command run in a new or reused --as-worktree worktree before the first session',
  `#   retries: ${String(CONFIG_DEFAULTS.loopRetries)}               # 1..3 | false, times in a row a run re-enters its loop after a retry-safe stop`,
  `#   retriesOnContinue: ${String(CONFIG_DEFAULTS.loopRetriesOnContinue)}         # 1..3 | false, the retries a --continue run opens when --retry is not typed`,
  '#   continue:',
  `#     criteria: ${CONFIG_DEFAULTS.loopContinueCriteria}   # the project's own criteria for a --continue decision`,
  `#     criteriaMode: ${CONFIG_DEFAULTS.loopContinueCriteriaMode}         # extend | replace, how the project criteria meet the bundled base`,
  '#   forceWrapUp:',
  `#     maxNewFailures: ${String(CONFIG_DEFAULTS.loopForceWrapUpMaxNewFailures)}       # 1..50 | false, new suite failures --force-wrap-up tolerates`,
  '#   wrapUp:',
  `#     retries: ${String(CONFIG_DEFAULTS.loopWrapUpRetries)}                 # 1..3 | false, wrap-up sessions rerun before rafa opens a missing PR itself`,
  '# pr:',
  '#   provider:                    # gh | none; unset reads it off the origin remote',
  `#   mergeMethod: ${CONFIG_DEFAULTS.prMergeMethod}          # squash | merge | rebase`,
  '#   base:                        # the branch a PR opens into; unset is the remote default',
  `#   resolveBudget: ${String(CONFIG_DEFAULTS.prResolveBudget)}             # US dollars per pr triage --resolve session`,
  PR_VERSION_COLLISION_LINE,
  '# merge:',
  `#   duplicates: ${CONFIG_DEFAULTS.mergeDuplicates}               # warn | error | allow, two entries of one file setting one key`,
  '# naming:',
  `#   branch: ${CONFIG_DEFAULTS.namingBranch}          # the branch loop start creates, {stub} once for the plan's stub`,
  '# trust:',
  '#   authors: []                  # logins trusted with board text besides the repo write-holders',
  '#   linkHosts:',
  `#     own: ${hostsLine(CONFIG_DEFAULTS.trustLinkHostsOwn)}  # hosts the project runs, whose links reach an agent`,
  `#     wellKnown: ${hostsLine(CONFIG_DEFAULTS.trustLinkHostsWellKnown)}  # documentation hosts; a list here replaces this one whole`,
  '#     # private: []              # hosts no tracked file names; set in .rafa/config.local.yaml or ~/.rafa/config.yaml, refused here',
  '# board:',
  `#   relationships: ${CONFIG_DEFAULTS.boardRelationships}        # labels | native, where epics and blockers are recorded`,
  '#   project:',
  `#     template: ${CONFIG_DEFAULTS.boardProjectTemplate}   # the project URL rafa init --board --project copies`,
  '#     number:                    # the project rafa mirrors the board to; unset until rafa init --board --project',
  `#     retries: ${String(CONFIG_DEFAULTS.boardProjectRetries)}                 # 1..10 | false, tries again after a failed project call`,
  `#     retryWaitSeconds: ${String(CONFIG_DEFAULTS.boardProjectRetryWaitSeconds)}        # 1..60, the first wait before a retry; each later one doubles`,
  `#     progressSeconds: ${String(CONFIG_DEFAULTS.boardProjectProgressSeconds)}        # 1..300 | false, the most seconds between two progress lines`,
  `#     writeBatchSize: ${String(CONFIG_DEFAULTS.boardProjectWriteBatchSize)}         # 1..100, field writes per request`,
  `#     writePauseMs: ${String(CONFIG_DEFAULTS.boardProjectWritePauseMs)}         # 0..60000, the pause between two write requests`,
  '# roadmap:',
  '#   issue:                       # the issue plan create --next reads; unset is the one titled Roadmap',
  '# claims:',
  `#   staleAfter: ${CONFIG_DEFAULTS.claimsStaleAfter}                # 36h | 3d | disabled; how long a rafa:claimed claim stands before a takeover`,
  `#   ahead: ${CONFIG_DEFAULTS.claimsAhead}                     # off | allow; whether a claim may reach one issue ahead`,
  '# triage:',
  '#   similarity:',
  `#     threshold: ${String(CONFIG_DEFAULTS.triageSimilarityThreshold)}             # above 0 and at most 1 | false; the least score at which triage comments on the nearest open bug`,
  `#     candidates: ${String(CONFIG_DEFAULTS.triageSimilarityCandidates)}              # 1..10, the nearest issues a new bug lists as Possible duplicates`,
  '#     weights:                   # 0..1 each, 0 turns it off; bonuses that rank Possible duplicates, never the comment-on-match decision',
  `#       causeLeaf: ${String(CONFIG_DEFAULTS.triageSimilarityWeightsCauseLeaf)}          # the same cause code`,
  `#       causeFamily: ${String(CONFIG_DEFAULTS.triageSimilarityWeightsCauseFamily)}        # the same cause family, another leaf`,
  `#       boundary: ${String(CONFIG_DEFAULTS.triageSimilarityWeightsBoundary)}            # the same module and action`,
  '# release:',
  `#   enabled: ${String(CONFIG_DEFAULTS.releaseEnabled)}               # true | false | auto, which is on when both files below exist`,
  `#   versionFile: ${CONFIG_DEFAULTS.releaseVersionFile}`,
  `#   changelog: ${CONFIG_DEFAULTS.releaseChangelog}`,
  `#   heading: "${CONFIG_DEFAULTS.releaseHeading}"`,
  ...RELEASE_FRAGMENT_LINES,
  `#   publishCommand: ${CONFIG_DEFAULTS.releasePublishCommand}      # the publish line release tag prints and never runs`,
  `#   publish: ${CONFIG_DEFAULTS.releasePublish}              # manual | ci, who publishes a tagged version; ci publishes from the pushed tag`,
  '# errors:',
  '#   codes: []                    # cause codes this project adds to rafa\'s list, each code/description/hint/level/since',
  '# bugs:',
  '#   recheck:',
  `#     runs: ${String(CONFIG_DEFAULTS.bugsRecheckRuns)}                    # 1..20, the further runs bug recheck makes after a first pass`,
  `#     timeoutSeconds: ${String(CONFIG_DEFAULTS.bugsRecheckTimeoutSeconds)}        # 1..3600, the deadline of one recheck run`,
  '# logger:',
  `#   level: ${CONFIG_DEFAULTS.loggerLevel}                  # error | warn | debug, the loudest diagnostics written`,
  `#   theme: ${CONFIG_DEFAULTS.loggerTheme}               # default | plain, which writes no colour`,
  '#   modules: {}                  # a level per module: board: { level: debug }',
  `#   callSite: ${String(CONFIG_DEFAULTS.loggerCallSite)}              # name the calling file on debug lines`,
  `#   api: ${String(CONFIG_DEFAULTS.loggerApi)}                   # write the metadata of each request to a service`,
  `#   kind: ${CONFIG_DEFAULTS.loggerKind}                # the logger adapter`,
  '# issues:',
  '#   titles:',
  `#     bug: "${CONFIG_DEFAULTS.issuesTitleBug}"   # the title a bug is rendered with and read back by`,
  `#     summaryMax: ${String(CONFIG_DEFAULTS.issuesSummaryMax)}             # 20..120, the most characters a bug's summary holds`,
  '#   environments: []             # places beside local, ci and prod: [staging]',
  '#   vocabulary:',
  '#     modules: []                # the module names a bug may carry; empty for any',
  '#     actions: []                # the actions a bug may carry; empty for any',
  '# cleanup:',
  `#   staleDays: ${String(CONFIG_DEFAULTS.cleanupStaleDays)}                # days before rafa cleanup lists a branch as Stale`,
  `#   worktreeIdleDays: ${String(CONFIG_DEFAULTS.cleanupWorktreeIdleDays)}          # days before rafa cleanup lists a worktree as idle`,
  '#   keep: []                     # glob patterns naming branches rafa cleanup never lists',
  '# dangerous:',
  `#   acceptStaleRefs: ${String(CONFIG_DEFAULTS.dangerousAcceptStaleRefs)}       # true plans past dangling and suspect spec references on every run`,
  DANGEROUS_VERSION_COLLISION_LINE,
  `#   selfUpdateDuringLoop: ${String(CONFIG_DEFAULTS.dangerousSelfUpdateDuringLoop)}  # true lets rafa self-update replace the install while a loop runs`,
  `#   movesWarnOnly: ${String(CONFIG_DEFAULTS.dangerousMovesWarnOnly)}         # true warns about an old name whose move has expired, where rafa otherwise refuses it`,
  '# status:',
  `#   notice: ${String(CONFIG_DEFAULTS.statusNotice)}                 # false drops the one-line notice of what is new since the last command`,
  '# tiers:',
  `#   rafa: ${CONFIG_DEFAULTS.tiersRafa}                     # on | off, whether the skills and agents rafa ships are served`,
  '#   skills: {}                   # name: false turns a skill off; name: project | rafa | user pins its tier',
  '#   agents: {}                   # name: false turns an agent off; name: project | rafa | user pins its tier',
  '# routing:',
  ...DEFAULT_ROUTES.map(([shape, agent]) => `#   ${shape}: ${agent}`),
  '# task:',
  `#   skills: ${CONFIG_DEFAULTS.taskSkills}                # planner | tag | none, the resolver that picks a task's skills`,
  `#   lessons: ${CONFIG_DEFAULTS.taskLessons}                    # on | off, whether blessed lessons join a task's prompt`,
  '# tests:',
  `#   fullSuiteTriggers: ${globsLine(CONFIG_DEFAULTS.testsFullSuiteTriggers)}  # a task whose diff matches one runs the full suite; empty, the escalation template names five`,
  `#   integration: ${globsLine(CONFIG_DEFAULTS.testsIntegration)}  # test files every stage step runs; empty, the escalation template names four`,
  `#   contract: ${globsLine(CONFIG_DEFAULTS.testsContract)}  # contract tests, each checking the promise a package makes to others; empty, the escalation template names one`,
  `#   alwaysRun: ${globsLine(CONFIG_DEFAULTS.testsAlwaysRun)}  # test files a task step runs beside its changed-file tests`,
  `#   retakeRedAlone: ${String(CONFIG_DEFAULTS.testsRetakeRedAlone)}  # whether a step reruns each newly red test file alone; false turns off that retake and nothing else`,
  '# checks:',
  `#   task: ${checksLine(CONFIG_DEFAULTS.checksTask)}                     # the checks a task step runs, each one of: ${CHECK_NAMES.join(', ')}`,
  `#   stage: ${checksLine(CONFIG_DEFAULTS.checksStage)}                    # the checks a stage step runs`,
  `#   loop: ${checksLine(CONFIG_DEFAULTS.checksLoop)}                     # the checks the loop runs before its wrap-up`,
  `#   pullRequest: ${checksLine(CONFIG_DEFAULTS.checksPullRequest)}              # the checks a pull request's CI runs`,
  `#   stretch: ${checksLine(CONFIG_DEFAULTS.checksStretch)}                  # the checks a stretch of work runs`,
  `#   releasePullRequest: ${checksLine(CONFIG_DEFAULTS.checksReleasePullRequest)}       # the checks a release pull request's CI runs`,
  `#   publish: ${checksLine(CONFIG_DEFAULTS.checksPublish)}                  # the checks a publish runs`,
]);

/** The line every file opens its settings with. */
const VERSION_LINE = `version: ${String(CONFIG_DEFAULTS.version)}`;

/** The header of the project scope's file. */
const PROJECT_HEADER = Object.freeze([
  '# rafa project config, written by rafa init and left as it is on a rerun.',
  '#',
  '# Every setting is commented out at its default. Uncomment one, with its',
  '# section line, to set it for this project. A setting set here outranks',
  '# the same one in the user scope, ~/.rafa/config.yaml, and a setting set',
  '# in neither takes the default shown.',
]);

/** The header of the user scope's file. */
const USER_HEADER = Object.freeze([
  '# rafa user config, read under every project on this machine, written by',
  '# rafa init when it was missing.',
  '#',
  '# Every setting is commented out at its default. Uncomment one, with its',
  '# section line, to set it for every project. A project\'s own',
  '# .rafa/config.yaml outranks it setting by setting.',
]);

/** A header, the version line and the settings, as one file's text. */
function configText(header: readonly string[]): string {
  return [...header, VERSION_LINE, ...CONFIG_SETTINGS_LINES, ''].join('\n');
}

/** The text `rafa init` writes to a project's `.rafa/config.yaml`. */
export function projectConfigText(): string {
  return configText(PROJECT_HEADER);
}

/** The text `rafa init` writes to `~/.rafa/config.yaml` when it is missing. */
export function userConfigText(): string {
  return configText(USER_HEADER);
}

/** What a path is. */
export type ScopeWriteKind = 'file' | 'directory';

/** How a write left its path. */
export type ScopeWriteChange = 'created' | 'updated' | 'unchanged';

/** One path a scope writer checked, and what it did there. */
export interface ScopeWrite {
  /** The path, absolute when the base was. */
  readonly path: string;
  readonly kind: ScopeWriteKind;
  readonly change: ScopeWriteChange;
}

/** A path the scope writer could not write. */
export class ScaffoldError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`rafa init: ${message}`, options);
    this.name = 'ScaffoldError';
  }
}

/** The directories and config file of the scope under `base`, directories in write order. */
interface ScopeLayout {
  readonly dirs: readonly string[];
  readonly configFile: string;
}

/** The layout of a scope under `base`, holding `tree` under its `.rafa/`. */
function layoutOf(base: string, tree: readonly string[]): ScopeLayout {
  const scope = scopeAt(base);
  return { dirs: [scope.dir, ...tree.map((name) => join(scope.dir, name))], configFile: configFilePath(base) };
}

/** True when anything is at `path`, a link to nothing included. */
function occupied(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** True when `path`, symlinks followed, is a directory. */
function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** The conflict at a directory path, or null when a directory is there or nothing is. */
function directoryConflict(dir: string): string | null {
  if (!occupied(dir) || isDirectory(dir)) return null;
  return existsSync(dir)
    ? `${dir} is not a directory`
    : `${dir} is a link to nothing`;
}

/**
 * The conflicts of one layout; see the module note. A scope directory in
 * conflict is the only one named, since nothing under a path that is no
 * directory can be read as a path of its own.
 */
function layoutConflicts(layout: ScopeLayout): readonly string[] {
  const [scopeDir, ...tree] = layout.dirs;
  const opening = scopeDir === undefined
    ? null
    : directoryConflict(scopeDir);
  if (opening !== null) return [opening];
  const dirs = tree.flatMap((dir) => directoryConflict(dir) ?? []);
  const file = occupied(layout.configFile) && !existsSync(layout.configFile)
    ? [`${layout.configFile} is a link to nothing`]
    : [];
  return [...dirs, ...file];
}

/**
 * One sentence per path the project scope under `root` or the user scope
 * under `home` could not be written at, or an empty list; see the module
 * note. A caller refuses on any before calling a writer.
 */
export function scaffoldConflicts(root: string, home: string): readonly string[] {
  return [...layoutConflicts(layoutOf(root, PROJECT_TREE)), ...layoutConflicts(layoutOf(home, USER_TREE))];
}

/** Runs `act`, turning what it throws into a {@link ScaffoldError} naming `path`. */
function attempt(path: string, failure: string, act: () => void): void {
  try {
    act();
  } catch (error) {
    throw new ScaffoldError(`${path} ${failure} (${messageOf(error)})`, { cause: error });
  }
}

/** Creates the directory at `path` when nothing is there. */
function ensureDirectory(path: string): ScopeWrite {
  if (existsSync(path)) return { path, kind: 'directory', change: 'unchanged' };
  attempt(path, 'cannot be created', () => {
    mkdirSync(path, { recursive: true });
  });
  return { path, kind: 'directory', change: 'created' };
}

/** Writes `text` to `path` when nothing is there, never over a file that appears meanwhile. */
function ensureFile(path: string, text: string): ScopeWrite {
  if (existsSync(path)) return { path, kind: 'file', change: 'unchanged' };
  attempt(path, 'cannot be written', () => {
    writeFileSync(path, text, { encoding: 'utf8', flag: 'wx' });
  });
  return { path, kind: 'file', change: 'created' };
}

/** Writes a layout: its scope directory, its config file, then the rest of its tree. */
function writeLayout(layout: ScopeLayout, text: string): readonly ScopeWrite[] {
  const [scopeDir, ...tree] = layout.dirs;
  const opened = scopeDir === undefined
    ? []
    : [ensureDirectory(scopeDir)];
  return [...opened, ensureFile(layout.configFile, text), ...tree.map(ensureDirectory)];
}

/**
 * Writes what is missing of the project scope under `root`: `.rafa/`,
 * `.rafa/config.yaml` holding {@link projectConfigText}, then each
 * directory of {@link PROJECT_TREE}. Answers one write per path, in that
 * order. Throws a {@link ScaffoldError} for a path it cannot write.
 */
export function writeProjectScope(root: string): readonly ScopeWrite[] {
  return writeLayout(layoutOf(root, PROJECT_TREE), projectConfigText());
}

/**
 * Writes what is missing of the user scope under `home`: `.rafa/`,
 * `.rafa/config.yaml` holding {@link userConfigText}, then `instincts/`.
 * Answers one write per path, in that order. Throws a
 * {@link ScaffoldError} for a path it cannot write.
 */
export function writeUserScope(home: string): readonly ScopeWrite[] {
  return writeLayout(layoutOf(home, USER_TREE), userConfigText());
}
