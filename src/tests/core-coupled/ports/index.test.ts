/**
 * Tests for the ports entry: that it holds types and nothing else, that
 * `./ports` resolves to it from `src/`, and that each port refuses what
 * its module note says it refuses.
 *
 * `check-types` skips this file, and bun runs a test without checking
 * a type, so no case written in TypeScript alone can hold a type-level
 * claim. The type cases compile probe files with the TypeScript
 * compiler API instead, under the options the root tsconfig gives
 * `check-types`, and read each probe's diagnostics. The probes are
 * written to a temporary directory outside the repository and import the
 * entry by absolute path, so no gate ever reads one.
 *
 * One probe implements all seven ports, its tracker under a kind an
 * add-on brings, its `file` sync over `copyEffortStore` and `mergeStore`,
 * assigns both store backends to `Store`, states every port version, and
 * compiles clean. Every other probe changes one thing
 * against one port and is held to exactly one diagnostic: its code, and
 * message text naming what the probe changed, so a probe failing for
 * some other reason does not pass as the refusal it is there to show.
 * The clean probe keeps the refusals from passing vacuously, and each
 * refusal is the control that the compile can fail.
 *
 * The export names are read off the compiler's symbol for the entry and
 * held to the list spelled here, so a name added to the entry or
 * dropped from it reds a case instead of agreeing with itself.
 *
 * The resolution cases pin that `./ports` and `./ports/index.js` both
 * reach the entry from core's `src/`. Measured on bun 1.3.14 before the entry
 * existed, both threw `Cannot find module`, the control that the case
 * can fail.
 *
 * Measured once outside the suite, because it reads another repository:
 * open-tomato's own `Tracker`, at the source commit the module note
 * records, and the `github`, `linear` and `local` adapters built against
 * it were each assignable to the copy, and the copy to the source's
 * `Tracker`, with no diagnostic, while the copy's `TrackerKind` was
 * still closed. A `Tracker` assigned to `Planner` in the same program
 * failed with TS2322. A `transition` taking only `done` compiled against
 * the source's method signatures and failed with TS2322 against the
 * copy's property signatures, which is the module note's claim.
 *
 * Re-measured on 2026-09-14 once `TrackerKind` was opened, the source
 * still at that commit: each `Tracker` assigned to the other now fails
 * with TS2322 on `kind`. The copy's is refused by the source's at `kind`
 * itself. The source's is refused by the copy's through `get`, whose
 * `ref` may carry a kind the source's `IssueRef` does not admit. An
 * adapter typed against the source is retyped against the copy when it
 * is ported.
 *
 * Twelve mutations of the entry were driven against this file while
 * `TrackerKind` was closed and before the port versions existed, one run
 * each, with the unmutated entry green before them and restored
 * byte-identical after, and every one reddened at least one case.
 * `Planner` left unexported reddened the name list, the clean probe and
 * the planner refusal; a runtime value exported reddened the runtime case
 * and the name list; `Store` aliasing `EffortKeyProjections` reddened the
 * clean probe and the store refusal; a `LedgerEntry` exported reddened
 * the name list and its refusal. Eight reddened their own refusal alone:
 * `transition` made optional, `transition` spelled as a method,
 * `TrackerKind`, `signal` and `MergeRule` each widened to `string`, `push`
 * allowed to answer synchronously, `CliEvent` opened to any `type`, and
 * `prerequisitesPath` made optional. The `TrackerKind` refusal then was
 * of `obsidian`, which the entry now accepts.
 *
 * Five more were driven the same way on 2026-09-14, once the versions
 * were added and `TrackerKind` opened, with the suite at 20 pass before
 * and after. `TrackerKind` closed again reddened the clean probe and the
 * named-kinds case. `TrackerKind` opened with a plain `| string`
 * reddened the named-kinds case and the non-string kind refusal.
 * `PortType` widened to `string` reddened its own refusal alone.
 * `TrackerPortVersion` widened to `number` reddened the drifted version
 * refusal, and `PortVersions` without `planner` the clean probe; each
 * also reddened the registry suite's literal case.
 *
 * `GeneratedPlan.review` arrived on 2026-09-19 with the conforming
 * probe's second planner, which carries a reading `parseSpecReview`
 * built, and the refusal of a `review` that is a string. Two mutations
 * of the entry were driven that day against this file, restored from a
 * scratch copy and verified with `shasum -c`, at 21 pass and 0 fail
 * either side. `review` made REQUIRED reddened the clean probe, whose
 * first planner carries none, which is the one thing the field's
 * optionality buys: a planner that reads no session output still
 * satisfies the port. `review` widened to `unknown` reddened 2 — its
 * own refusal, which then compiles clean, and the entry's own
 * diagnostics, since the type import it no longer names is an unused
 * local under the root tsconfig.
 *
 * The learning records moved to `packages/rafa-inventory/src/learning/types.ts` on 2026-09-25,
 * and the entry re-exports them. Each of the six is held to resolve to
 * its declaration there, through the export's alias, and the entry is
 * held to declare none of their names itself, so a copy that matches
 * the library's structurally still reds. Measured that day at 28 pass:
 * `MergeRule` declared in the entry in place of its re-export reddened
 * its own name's case and the no-copy case, and nothing else.
 *
 * On 2026-10-15 core took its own declaration of the six, in
 * `packages/rafa/src/ports/learning.ts`, so the ports entry stops importing
 * `src/learning/`; the entry re-exports them from there, and that leaf
 * is the declaration each is held to. `src/tests/learning-contract.test.ts`
 * holds it to the library's. Measured that day at 43 pass: the held
 * path left at `packages/rafa-inventory/src/learning/types.ts` reddened the six cases and
 * nothing else.
 *
 * On 2026-11-07 `SameActionGroup` joined them as the seventh, declared
 * in the same leaf and held to it by the same cases.
 *
 * The `Sync` port arrived on 2026-09-29 with its four refusals. Six
 * mutations of the entry were driven that day against this file,
 * `packages/rafa/src/core/adapters/registry.test.ts`,
 * `src/tests/adapter-registry.test.ts`
 * and `src/modules/`, each restored from a scratch copy and verified
 * with `sha256sum -c`, and every one reddened a case. `kind` widened
 * to `string`, `push` allowed to answer synchronously, and the pulled
 * result's `merge` made optional each reddened its own refusal alone.
 * `merge` typed as the learning library's `MergeResult` reddened the
 * clean probe, the entry's own diagnostics and the refusal of a
 * learning merge. `PortVersions` without `sync` reddened the clean
 * probe and the registry's literal case, and `SyncPortVersion` widened
 * to `number` the literal case alone.
 *
 * The optional `openIssues` reading arrived on 2026-10-02 with
 * `OpenIssue`'s name, a second tracker in the conforming probe that
 * implements it beside the first that leaves it out, and four refusals.
 * Five mutations of the entry were driven that day against this file,
 * restored from a scratch copy and verified with `sha256sum -c`, at 36
 * pass unmutated. `openIssues` made required reddened the clean probe,
 * whose first tracker has none, and the refusals of a tracker with no
 * `transition` and of a synchronous `openIssues`, whose readings it
 * changed. `body` made optional and a synchronous answer
 * allowed each reddened its own refusal alone. The parameter widened
 * to `string` reddened the unknown-type call alone; before that
 * refusal was written it reddened nothing, since a narrower parameter
 * is refused either way. `OpenIssue` left unexported reddened the name
 * list and the unknown-type call, which names it.
 *
 * `createdAt` arrived on `OpenIssue` on 2026-10-12 with one refusal, of
 * a tracker whose open issues carry none, and a null one in the
 * conforming probe's reader. One mutation of the entry was driven that
 * day against this file, at 40 pass unmutated, restored from a scratch
 * copy and verified with `sha256sum -c`: `createdAt` made optional
 * reddened that refusal alone.
 *
 * The optional `filedIssues` reading arrived on 2026-10-15 with
 * `FiledIssue`'s name, a fifth tracker in the conforming probe that
 * implements it, a call reading its rows' times as strings, and three
 * refusals. Five mutations of the entry were driven that day against
 * this file, restored from a scratch copy and verified with
 * `sha256sum -c`, at 46 pass unmutated. `createdAt` made nullable
 * reddened the clean probe, whose call reads it as a string, and the
 * refusal of a null one. `since` widened to a string reddened the
 * clean probe and the refusal of a string `since`. A synchronous
 * answer allowed reddened its own refusal alone. `filedIssues` made
 * required reddened the clean probe and the refusals of a tracker with
 * no `transition` and of a synchronous `filedIssues`, whose readings it
 * changed. `FiledIssue` left unexported reddened the name list, the
 * clean probe and the string-`since` call, which name it.
 *
 * The optional `editable` and `edit` pair arrived on 2026-10-06 with
 * the names `EditableIssue` and `IssueEdit`, a third tracker in the
 * conforming probe that implements the pair, a call writing a body, a
 * title and both, and three refusals. Five mutations of the entry were
 * driven that day against this file, restored from a scratch copy and
 * verified with `shasum -a 256 -c`, at 39 pass unmutated. `IssueEdit`
 * opened to an edit naming neither field, `author` made optional and a
 * synchronous `edit` allowed each reddened its own refusal alone.
 * `editable` made required reddened the clean probe and the refusal of
 * a tracker with no `transition`, whose readings it changed.
 * `EditableIssue` left unexported reddened the name list alone.
 *
 * A priority arrived on the pair on 2026-10-13: an optional `priority`
 * on `EditableIssue` and a third member of the `IssueEdit` union. The
 * conforming probe gained a fourth tracker, whose `editable` answers a
 * priority, and a call writing a priority alone, beside a title and
 * beside both, and two refusals arrived: an edit naming a priority the
 * port does not hold, and an `editable` answering one.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import ts from 'typescript';

import * as ports from '@open-tomato/rafa/ports';

import * as planEntry from '../../../plan/index.js';

/** The repository root, whose tsconfig the probes compile under. */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Core's source directory, `packages/rafa/src/`, which `./ports` is resolved from. */
const SRC_DIR = join(REPO_ROOT, 'packages', 'rafa', 'src');

/** Board's `src/` since pass 4c, for the one probe import above core. */
const BOARD_SRC_DIR = join(REPO_ROOT, 'packages', 'rafa-board', 'src');

/** The entry under test, as the compiler holds it. */
const ENTRY_FILE = join(SRC_DIR, 'ports', 'index.ts');

/** The type names the entry exports, sorted as `sort` sorts them. */
const TYPE_EXPORTS = [
  'AnswerEffect',
  'AnswerValue',
  'Answers',
  'ApiExchange',
  'AppendResult',
  'AskOutcome',
  'BlessedBundle',
  'Choice',
  'CliEvent',
  'CliEventLog',
  'CliEventNamed',
  'CliEventResult',
  'CliEventStart',
  'CliEventStep',
  'CommitEffortRow',
  'Dependency',
  'EditableIssue',
  'EffortKeyProjections',
  'EffortRow',
  'EffortRowByKind',
  'EffortRowKind',
  'FiledIssue',
  'GeneratedPlan',
  'InstinctRecord',
  'Issue',
  'IssueDraft',
  'IssueEdit',
  'IssuePriority',
  'IssueQuery',
  'IssueRef',
  'IssueState',
  'IssueType',
  'Learning',
  'LearningPortVersion',
  'Line',
  'LineMark',
  'LinePart',
  'LineTone',
  'LogBindings',
  'LogEntry',
  'LogLevel',
  'Logger',
  'LoggerPortVersion',
  'MergeDecision',
  'MergeResult',
  'MergeRule',
  'Message',
  'OpenIssue',
  'Output',
  'OutputPortVersion',
  'PlanRequest',
  'Planner',
  'PlannerPortVersion',
  'PortType',
  'PortVersions',
  'PreflightResult',
  'Question',
  'Questionnaire',
  'SameActionGroup',
  'SessionEffortRow',
  'SessionMode',
  'Store',
  'StorePortVersion',
  'Sync',
  'SyncPayload',
  'SyncPortVersion',
  'SyncPullRequest',
  'SyncPullResult',
  'SyncPushRequest',
  'SyncPushResult',
  'Tracker',
  'TrackerCapabilities',
  'TrackerKind',
  'TrackerPortVersion',
  'TransitionResult',
  'UnansweredQuestion',
];

/** Core's leaf that declares the learning records the entry re-exports. */
const LEARNING_TYPES_FILE = join(SRC_DIR, 'ports', 'learning.ts');

/** The leaf that declares `LogLevel`, which the entry re-exports. */
const LOG_LEVEL_FILE = join(SRC_DIR, 'ports', 'log-level.ts');

/** The names the entry takes from `./learning.ts`, sorted. */
const LEARNING_EXPORTS = [
  'BlessedBundle',
  'InstinctRecord',
  'MergeDecision',
  'MergeResult',
  'MergeRule',
  'SameActionGroup',
  'SyncPayload',
];

/** The members of `TrackerKind`, as the checker prints each, sorted. */
const TRACKER_KIND_MEMBERS = ['"github"', '"linear"', '"local"', 'string & {}'];

/** A module a probe imports, as a quoted absolute specifier. */
function specifierOf(...segments: string[]): string {
  return JSON.stringify(join(SRC_DIR, ...segments));
}

/** A probe's source: the entry imported as `P`, then the lines given. */
function probeSource(...lines: string[]): string {
  return [
    `import type * as P from ${specifierOf('ports', 'index.js')};`,
    ...lines,
    '',
  ].join('\n');
}

/**
 * A tracker literal: `kind` and `transition` as given, the rest
 * conforming, and `openIssues` when one is given, left out when not.
 */
function trackerLiteral(kind: string, transition: string | null, openIssues: string | null = null, name = 'tracker'): string[] {
  return [
    `export const ${name}: P.Tracker = {`,
    `  kind: ${kind},`,
    '  capabilities: () => ({ projects: false, customFields: false, issueTypes: false }),',
    '  preflight: async () => ({ ok: true }),',
    '  find: async () => [],',
    '  get: async () => { throw new Error("unused"); },',
    '  create: async () => { throw new Error("unused"); },',
    '  comment: async () => {},',
    ...transition === null
      ? []
      : [`  transition: ${transition},`],
    ...openIssues === null
      ? []
      : [`  openIssues: ${openIssues},`],
    '};',
  ];
}

/** An `openIssues` answering one open issue of the type it is handed. */
const OPEN_ISSUES = 'async (type) => [{ ref: { opt: 0, kind: "local", externalId: type, url: null }, title: "t", body: "b", createdAt: null }]';

/** A row of a `filedIssues` answer, created at the time given. */
function filedRow(createdAt: string): string {
  return `{ ref: { opt: 0, kind: "local", externalId: "1", url: null }, title: "t", body: "b", createdAt: ${createdAt} }`;
}

/**
 * A tracker literal as {@link trackerLiteral} writes it, under `name`,
 * with `filedIssues` as given.
 */
function filingTrackerLiteral(filedIssues: string, name = 'tracker'): string[] {
  return [
    ...trackerLiteral('"local"', 'async () => ({})', null, name).slice(0, -1),
    `  filedIssues: ${filedIssues},`,
    '};',
  ];
}

/** A `filedIssues` answering one issue filed after the time it is handed. */
const FILED_ISSUES = 'async (_type, since) => [' + filedRow('new Date(since.getTime() + 1).toISOString()') + ']';

/**
 * A tracker literal as {@link trackerLiteral} writes it, under `name`,
 * with `editable` and `edit` as given.
 */
function editingTrackerLiteral(editable: string, edit: string, name = 'tracker'): string[] {
  return [
    ...trackerLiteral('"local"', 'async () => ({})', null, name).slice(0, -1),
    `  editable: ${editable},`,
    `  edit: ${edit},`,
    '};',
  ];
}

/** An `editable` answering every field the port names. */
const EDITABLE = 'async (ref) => ({ ref, title: "t", body: "b", open: true, labels: ["spec:ready"], author: "" })';

/** An `editable` answering a priority beside every field the port names. */
const EDITABLE_WITH_PRIORITY = 'async (ref) => ({ ref, title: "t", body: "b", open: true, labels: [], author: "", priority: null })';

/** An `edit` that writes nothing. */
const EDIT = 'async () => {}';

/** An instinct literal carrying the signal given. */
function instinctLiteral(signal: string): string {
  return [
    '{ id: "i", trigger: "t", action: "a", action_hash: "h",',
    `confidence: 0.5, usage_count: 1, signal: ${signal}, status: "active",`,
    'created_at: "", updated_at: "" }',
  ].join(' ');
}

/** The probe implementing every port, which must compile clean. */
const CONFORMING_PROBE = probeSource(
  `import { openNdjsonStore } from ${specifierOf('effort', 'store', 'ndjson.js')};`,
  `import { openSqliteStore } from ${specifierOf('effort', 'store', 'sqlite.js')};`,
  `import { parseSpecReview } from ${JSON.stringify(join(BOARD_SRC_DIR, 'board', 'spec-review.js'))};`,
  `import { copyEffortStore } from ${specifierOf('effort', 'store', 'copy.js')};`,
  `import { mergeStore } from ${specifierOf('effort', 'store', 'merge-store.js')};`,
  ...trackerLiteral('"obsidian"', 'async () => ({})'),
  ...trackerLiteral('"local"', 'async () => ({})', OPEN_ISSUES, 'reader'),
  ...filingTrackerLiteral(FILED_ISSUES, 'filer'),
  'export async function filedSince(tracker: P.Tracker): Promise<string[]> {',
  '  const filed = await tracker.filedIssues?.("bug", new Date("2026-10-14T01:29:39Z"));',
  '  return (filed ?? []).map((issue: P.FiledIssue): string => issue.createdAt);',
  '}',
  ...editingTrackerLiteral(EDITABLE, EDIT, 'editor'),
  ...editingTrackerLiteral(EDITABLE_WITH_PRIORITY, EDIT, 'prioritiser'),
  'export async function rewrite(tracker: P.Tracker, ref: P.IssueRef): Promise<void> {',
  '  await tracker.edit?.(ref, { body: "b" });',
  '  await tracker.edit?.(ref, { title: "t" });',
  '  await tracker.edit?.(ref, { body: "b", title: "t" });',
  '  await tracker.edit?.(ref, { priority: "high" });',
  '  await tracker.edit?.(ref, { title: "t", priority: "low" });',
  '  await tracker.edit?.(ref, { body: "b", title: "t", priority: "urgent" });',
  '  const held: P.IssuePriority | null | undefined = (await tracker.editable?.(ref))?.priority;',
  '  void held;',
  '}',
  'export const ndjson: P.Store = openNdjsonStore("/nonexistent");',
  'export const sqlite: P.Store = openSqliteStore("/nonexistent");',
  `export const instinct: P.InstinctRecord = ${instinctLiteral('"silent"')};`,
  'export const learning: P.Learning = {',
  '  push: async (payload) => ({',
  '    decisions: payload.instincts.map((incoming): P.MergeDecision => ({',
  '      incoming, rule: "new-trigger", produced: [incoming],',
  '    })),',
  '    discarded: [],',
  '  }),',
  '  pullBlessed: async () => ({ version: "0", instincts: [instinct] }),',
  '  flag: async () => {},',
  '};',
  'export const output: P.Output = {',
  '  info: () => {}, warn: () => {}, error: () => {}, debug: () => {},',
  '  emit: () => {}, result: () => {},',
  '};',
  'export function fail(out: P.Output): void {',
  '  out.emit({ type: "result", ok: false, error: { code: "E", message: "m" }, ts: "" });',
  '}',
  'export const planner: P.Planner = {',
  '  create: async (request) => ({',
  '    planPath: ".plans/PLAN-" + request.stub + ".md",',
  '    prerequisitesPath: null,',
  '  }),',
  '};',
  'export const reviewed: P.Planner = {',
  '  create: async (request) => ({',
  '    planPath: ".plans/PLAN-" + request.stub + ".md",',
  '    prerequisitesPath: null,',
  '    review: parseSpecReview("nothing to read"),',
  '  }),',
  '};',
  'export const localSync: P.Sync = {',
  '  kind: "local",',
  '  push: async () => ({ status: "nothing-to-sync" }),',
  '  pull: async () => ({ status: "nothing-to-sync" }),',
  '};',
  'export const fileSync: P.Sync = {',
  '  kind: "file",',
  '  push: async (request) => {',
  '    if (request.to === null) throw new Error("no directory");',
  '    const copy = copyEffortStore({ source: ".rafa/effort", target: request.to });',
  '    return { status: "pushed", path: copy.directory + "/effort.sqlite" };',
  '  },',
  '  pull: async (request) => {',
  '    if (request.from === null) throw new Error("no file");',
  '    return {',
  '      status: "pulled",',
  '      merge: mergeStore({',
  '        path: ".rafa/effort/effort.sqlite", otherPath: request.from,',
  '        backend: "sqlite", dryRun: request.dryRun, stamp: "probe",',
  '      }),',
  '    };',
  '  },',
  '};',
  'export const logger: P.Logger = {',
  '  log: (entry: P.LogEntry) => { void entry.api?.url; },',
  '  child: (bindings: P.LogBindings) => { void bindings.module; return logger; },',
  '  enabled: (level: P.LogLevel) => level !== "api",',
  '};',
  'export const versions: P.PortVersions = {',
  '  tracker: 1, store: 1, learning: 1, output: 1, planner: 1, sync: 1, logger: 1,',
  '};',
  'export const port: P.PortType = "logger";',
);

/** A sync literal: `kind`, `push` and `pull` as given. */
function syncLiteral(kind: string, push: string, pull: string): string[] {
  return [
    'export const sync: P.Sync = {',
    `  kind: ${kind},`,
    `  push: ${push},`,
    `  pull: ${pull},`,
    '};',
  ];
}

/** A push or pull answering that there is nothing to sync, as `local` does. */
const NOTHING_TO_SYNC = 'async () => ({ status: "nothing-to-sync" })';

/** One probe changing one thing, and the one diagnostic it must draw. */
interface Refusal {
  /** What the probe changed, as the case title reads it. */
  title: string;
  /** The probe's file name, unique among the probes. */
  file: string;
  source: string;
  /** The diagnostic's code. */
  code: number;
  /** Text the diagnostic's message must hold, naming the change. */
  names: string;
}

const REFUSALS: readonly Refusal[] = [
  {
    title: 'a name the Tracker copy leaves out',
    file: 'left-out-ledger.ts',
    source: probeSource('export type Ledger = P.LedgerEntry;'),
    code: 2694,
    names: 'LedgerEntry',
  },
  {
    title: 'a tracker with no transition',
    file: 'tracker-missing-transition.ts',
    source: probeSource(...trackerLiteral('"local"', null)),
    code: 2741,
    names: '\'transition\'',
  },
  {
    title: 'a tracker whose transition accepts less than the port hands it',
    file: 'tracker-narrow-transition.ts',
    source: probeSource(
      ...trackerLiteral('"local"', 'async (_ref: P.IssueRef, _state: "done") => ({})'),
    ),
    code: 2322,
    names: '_state: "done"',
  },
  {
    title: 'a tracker whose open issues carry no body',
    file: 'tracker-open-issues-no-body.ts',
    source: probeSource(...trackerLiteral(
      '"local"',
      'async () => ({})',
      'async () => [{ ref: { opt: 0, kind: "local", externalId: "1", url: null }, title: "t", createdAt: null }]',
    )),
    code: 2322,
    names: 'Property \'body\' is missing',
  },
  {
    title: 'a tracker whose open issues carry no createdAt',
    file: 'tracker-open-issues-no-created-at.ts',
    source: probeSource(...trackerLiteral(
      '"local"',
      'async () => ({})',
      'async () => [{ ref: { opt: 0, kind: "local", externalId: "1", url: null }, title: "t", body: "b" }]',
    )),
    code: 2322,
    names: 'Property \'createdAt\' is missing',
  },
  {
    title: 'a tracker whose openIssues accepts less than the port hands it',
    file: 'tracker-narrow-open-issues.ts',
    source: probeSource(...trackerLiteral('"local"', 'async () => ({})', 'async (_type: "bug") => []')),
    code: 2322,
    names: '_type: "bug"',
  },
  {
    title: 'a tracker whose openIssues answers without a promise',
    file: 'tracker-sync-open-issues.ts',
    source: probeSource(...trackerLiteral('"local"', 'async () => ({})', '() => []')),
    code: 2322,
    names: 'Promise<OpenIssue[]>',
  },
  {
    title: 'an openIssues call for a type the port does not name',
    file: 'tracker-open-issues-unknown-type.ts',
    source: probeSource(
      'export async function features(tracker: P.Tracker): Promise<P.OpenIssue[] | undefined> {',
      '  return tracker.openIssues?.("feature");',
      '}',
    ),
    code: 2345,
    names: '"feature"',
  },
  {
    title: 'a tracker whose filed issues carry a null createdAt',
    file: 'tracker-filed-issues-null-created-at.ts',
    source: probeSource(...filingTrackerLiteral(`async () => [${filedRow('null')}]`)),
    code: 2322,
    names: 'Type \'null\' is not assignable to type \'string\'',
  },
  {
    title: 'a tracker whose filedIssues answers without a promise',
    file: 'tracker-sync-filed-issues.ts',
    source: probeSource(...filingTrackerLiteral('() => []')),
    code: 2322,
    names: 'Promise<FiledIssue[]>',
  },
  {
    title: 'a filedIssues call whose since is not a Date',
    file: 'tracker-filed-issues-string-since.ts',
    source: probeSource(
      'export async function since(tracker: P.Tracker): Promise<P.FiledIssue[] | undefined> {',
      '  return tracker.filedIssues?.("bug", "2026-10-14T01:29:39Z");',
      '}',
    ),
    code: 2345,
    names: '\'Date\'',
  },
  {
    title: 'a tracker whose editable answers no author',
    file: 'tracker-editable-no-author.ts',
    source: probeSource(...editingTrackerLiteral(
      'async (ref) => ({ ref, title: "t", body: "b", open: true, labels: [] })',
      EDIT,
    )),
    code: 2322,
    names: 'Property \'author\' is missing',
  },
  {
    title: 'a tracker whose edit answers without a promise',
    file: 'tracker-sync-edit.ts',
    source: probeSource(...editingTrackerLiteral(EDITABLE, '() => undefined')),
    code: 2322,
    names: 'Promise<void>',
  },
  {
    title: 'an edit naming neither a body nor a title',
    file: 'tracker-empty-edit.ts',
    source: probeSource(
      'export async function blank(tracker: P.Tracker, ref: P.IssueRef): Promise<void> {',
      '  await tracker.edit?.(ref, {});',
      '}',
    ),
    code: 2345,
    names: 'IssueEdit',
  },
  {
    title: 'an edit naming a priority the port does not hold',
    file: 'tracker-unknown-priority-edit.ts',
    source: probeSource(
      'export async function escalate(tracker: P.Tracker, ref: P.IssueRef): Promise<void> {',
      '  await tracker.edit?.(ref, { priority: "p0" });',
      '}',
    ),
    code: 2322,
    names: '"p0"',
  },
  {
    title: 'a tracker whose editable answers a priority the port does not hold',
    file: 'tracker-editable-unknown-priority.ts',
    source: probeSource(...editingTrackerLiteral(
      'async (ref) => ({ ref, title: "t", body: "b", open: true, labels: [], author: "", priority: "p0" })',
      EDIT,
    )),
    code: 2322,
    names: 'Types of property \'priority\' are incompatible',
  },
  {
    title: 'a tracker kind that is not a string',
    file: 'tracker-number-kind.ts',
    source: probeSource(...trackerLiteral('42', 'async () => ({})')),
    code: 2322,
    names: 'Type \'number\' is not assignable to type \'TrackerKind\'',
  },
  {
    title: 'a store whose keys accepts one kind only',
    file: 'store-one-kind-keys.ts',
    source: probeSource(
      'export const store: P.Store = {',
      '  append: () => ({ path: "", appended: 0, skipped: 0 }),',
      '  keys: (_kind: "sessions") => new Set<string>(),',
      '  read: () => [],',
      '};',
    ),
    code: 2322,
    names: '_kind: "sessions"',
  },
  {
    title: 'a learning push that answers without a promise',
    file: 'learning-sync-push.ts',
    source: probeSource(
      'export const learning: P.Learning = {',
      '  push: () => ({ decisions: [], discarded: [] }),',
      '  pullBlessed: async () => ({ version: "0", instincts: [] }),',
      '  flag: async () => {},',
      '};',
    ),
    code: 2739,
    names: 'Promise<MergeResult>',
  },
  {
    title: 'a merge rule the port does not name',
    file: 'merge-unnamed-rule.ts',
    source: probeSource(
      'export function decide(incoming: P.InstinctRecord): P.MergeDecision {',
      '  return { incoming, rule: "replaced", produced: [] };',
      '}',
    ),
    code: 2322,
    names: '"replaced"',
  },
  {
    title: 'an instinct signal outside loud and silent',
    file: 'instinct-quiet-signal.ts',
    source: probeSource(`export const instinct: P.InstinctRecord = ${instinctLiteral('"quiet"')};`),
    code: 2322,
    names: '"quiet"',
  },
  {
    title: 'an output event of a kind the union does not hold',
    file: 'output-unknown-event.ts',
    source: probeSource(
      'export function progress(out: P.Output): void {',
      '  out.emit({ type: "progress", ts: "" });',
      '}',
    ),
    code: 2322,
    names: '"progress"',
  },
  {
    title: 'a generated plan with no prerequisites path',
    file: 'planner-no-prerequisites.ts',
    source: probeSource(
      'export const planner: P.Planner = {',
      '  create: async (request) => ({ planPath: request.stub }),',
      '};',
    ),
    code: 2322,
    names: 'prerequisitesPath',
  },
  {
    title: 'a generated plan whose review is not a review reading',
    file: 'planner-string-review.ts',
    source: probeSource(
      'export const planner: P.Planner = {',
      '  create: async (request) => ({',
      '    planPath: request.stub, prerequisitesPath: null, review: "ready",',
      '  }),',
      '};',
    ),
    code: 2322,
    names: 'review',
  },
  {
    title: 'a sync kind outside the five strategies',
    file: 'sync-unknown-kind.ts',
    source: probeSource(...syncLiteral('"rsync"', NOTHING_TO_SYNC, NOTHING_TO_SYNC)),
    code: 2322,
    names: '"rsync"',
  },
  {
    title: 'a sync push that answers without a promise',
    file: 'sync-sync-push.ts',
    source: probeSource(
      ...syncLiteral('"local"', '() => ({ status: "nothing-to-sync" })', NOTHING_TO_SYNC),
    ),
    code: 2739,
    names: 'Promise<SyncPushResult>',
  },
  {
    title: 'a sync pull that says it pulled and carries no merge',
    file: 'sync-pulled-no-merge.ts',
    source: probeSource(
      ...syncLiteral('"file"', NOTHING_TO_SYNC, 'async () => ({ status: "pulled" })'),
    ),
    code: 2322,
    names: 'Property \'merge\' is missing',
  },
  {
    title: 'a sync pull whose merge is not the store merge\'s result',
    file: 'sync-learning-merge.ts',
    source: probeSource(
      ...syncLiteral(
        '"file"',
        NOTHING_TO_SYNC,
        'async () => ({ status: "pulled", merge: { decisions: [], discarded: [] } })',
      ),
    ),
    code: 2322,
    names: 'missing the following properties from type \'MergeResult\': path, otherPath',
  },
  {
    title: 'a port version other than the one its port declares',
    file: 'port-version-drifted.ts',
    source: probeSource(
      'export const versions: P.PortVersions = {',
      '  tracker: 2, store: 1, learning: 1, output: 1, planner: 1, sync: 1, logger: 1,',
      '};',
    ),
    code: 2322,
    names: 'Type \'2\' is not assignable to type \'1\'',
  },
  {
    title: 'a port type the entry does not declare',
    file: 'port-type-unknown.ts',
    source: probeSource('export const port: P.PortType = "storage";'),
    code: 2820,
    names: '"storage"',
  },
];

/** One diagnostic, as a case reads it. */
interface Reading {
  code: number;
  message: string;
}

/** What compiling the probes answered. */
interface Compiled {
  program: ts.Program;
  configErrors: readonly ts.Diagnostic[];
}

let tempDir = '';
let compiled: Compiled | null = null;

/** The compile, once `beforeAll` has made it. */
function compiledProbes(): Compiled {
  if (compiled === null) throw new Error('the probes were never compiled');
  return compiled;
}

/** The diagnostics the compiler holds for one file. */
function readingsOf(file: string): Reading[] {
  const { program } = compiledProbes();
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error(`the program holds no ${file}`);
  return ts.getPreEmitDiagnostics(program, source).map((diagnostic) => ({
    code: diagnostic.code,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  }));
}

/** The symbols the entry exports, as the compiler holds them. */
function entryExports(): ts.Symbol[] {
  const { program } = compiledProbes();
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(ENTRY_FILE);
  const symbol = source === undefined
    ? undefined
    : checker.getSymbolAtLocation(source);
  if (symbol === undefined) throw new Error('the compiler holds no symbol for the entry');
  return checker.getExportsOfModule(symbol);
}

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rafa-ports-'));

  const probes: [string, string][] = [
    ['every-port.ts', CONFORMING_PROBE],
    ...REFUSALS.map((refusal): [string, string] => [refusal.file, refusal.source]),
  ];
  for (const [file, source] of probes) writeFileSync(join(tempDir, file), source);

  const configPath = join(REPO_ROOT, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    REPO_ROOT,
    undefined,
    configPath,
  );

  compiled = {
    program: ts.createProgram({
      rootNames: probes.map(([file]) => join(tempDir, file)),
      options: parsed.options,
    }),
    configErrors: [...config.error === undefined
      ? []
      : [config.error], ...parsed.errors],
  };
}, 30_000);

afterAll(() => {
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('the ports entry at runtime', () => {
  it('exports no runtime value', () => {
    expect(Object.keys(ports)).toEqual([]);
  });

  it('is told apart from an entry that exports values', () => {
    expect(Object.keys(planEntry).length).toBeGreaterThan(0);
  });

  it.each(['./ports', './ports/index.js'])('resolves %s from core\'s src/ to the entry', (specifier) => {
    expect(Bun.resolveSync(specifier, SRC_DIR)).toBe(ENTRY_FILE);
  });
});

describe('the ports entry as the compiler reads it', () => {
  it('compiles under the root tsconfig, whose paths map reaches the entry', () => {
    const { program, configErrors } = compiledProbes();

    expect(configErrors).toEqual([]);
    expect(program.getSourceFile(ENTRY_FILE)).toBeDefined();
    expect(program.getOptionsDiagnostics()).toEqual([]);
    expect(program.getGlobalDiagnostics()).toEqual([]);
    expect(readingsOf(ENTRY_FILE)).toEqual([]);
  });

  it('exports exactly the type names it declares', () => {
    const names = entryExports()
      .map((exported) => exported.name)
      .sort();

    expect(names).toEqual(TYPE_EXPORTS);
  });

  it.each(LEARNING_EXPORTS)('exports %s as the ports learning leaf declares it, not a copy', (name) => {
    const checker = compiledProbes().program.getTypeChecker();
    const exported = entryExports().find((symbol) => symbol.name === name);
    if (exported === undefined) throw new Error(`the entry exports no ${name}`);
    const target = (exported.flags & ts.SymbolFlags.Alias) === 0
      ? exported
      : checker.getAliasedSymbol(exported);

    expect(target.name).toBe(name);
    expect((target.declarations ?? []).map((declaration) => declaration.getSourceFile().fileName))
      .toEqual([LEARNING_TYPES_FILE]);
  });

  it('exports LogLevel as the leaf declares it, not a copy', () => {
    const checker = compiledProbes().program.getTypeChecker();
    const exported = entryExports().find((symbol) => symbol.name === 'LogLevel');
    if (exported === undefined) throw new Error('the entry exports no LogLevel');
    const target = (exported.flags & ts.SymbolFlags.Alias) === 0
      ? exported
      : checker.getAliasedSymbol(exported);

    expect((target.declarations ?? []).map((declaration) => declaration.getSourceFile().fileName))
      .toEqual([LOG_LEVEL_FILE]);
  });

  it('declares nothing in the entry under a learning record name', () => {
    const { program } = compiledProbes();
    const entry = program.getSourceFile(ENTRY_FILE);
    if (entry === undefined) throw new Error('the program holds no entry');
    const declared = entry.statements.flatMap((statement) => (
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement))
        ? [statement.name.text]
        : []));

    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((name) => LEARNING_EXPORTS.includes(name))).toEqual([]);
  });

  it('keeps the three named tracker kinds in a union that admits any other', () => {
    const checker = compiledProbes().program.getTypeChecker();
    const kind = entryExports().find((exported) => exported.name === 'TrackerKind');
    if (kind === undefined) throw new Error('the entry exports no TrackerKind');
    const type = checker.getDeclaredTypeOfSymbol(kind);
    const members = type.isUnion()
      ? type.types
      : [type];

    expect(members.map((member) => checker.typeToString(member)).sort())
      .toEqual(TRACKER_KIND_MEMBERS);
  });

  it('accepts an implementation of every port, and both store backends as Store', () => {
    expect(readingsOf(join(tempDir, 'every-port.ts'))).toEqual([]);
  });

  for (const refusal of REFUSALS) {
    it(`refuses ${refusal.title}`, () => {
      const readings = readingsOf(join(tempDir, refusal.file));

      expect(readings.map((reading) => reading.code)).toEqual([refusal.code]);
      expect(readings[0]?.message ?? '').toContain(refusal.names);
    });
  }
});
