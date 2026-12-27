/**
 * How a push finds the ref each merged row was recorded on: the registry
 * every merged table of `MERGE_RULES` (`merge-rules.ts`) has an entry in.
 *
 * A row is public when the ref it was recorded on has been seen on
 * `origin`, and only a public row may be pushed. No table holds a ref
 * column, so an entry declares what of a row leads to its ref, and never
 * whether that ref is public. This module reads no store and asks no git.
 *
 * ## The five ways
 *
 * | `by` | Tables | Public when |
 * | --- | --- | --- |
 * | {@link BranchesScope} | `sessions` | every branch the row's map names is public; an empty map is held |
 * | {@link CommitScope} | `commits` | the sha is a public tip or reachable from one |
 * | {@link SessionScope} | the ten a session's report or log fills | their session's row is; held when the store has no such row |
 * | {@link ReadingScope} | `reading_supersedes` | the superseded reading is; held when it is not found |
 * | {@link FixedScope} | `plan_ci`, `preflight`, `calibrations` | `always` or `never`, whatever the row holds |
 *
 * `plan_ci` is always public: a row is a reading of a pull request's
 * checks, which the provider already shows. `preflight` never is: a row
 * names a run, and no table ties a run to a ref. `calibrations` never is
 * either: a row names commits inside a JSON column, which no way here
 * reads.
 *
 * The rule is the same for a row another store wrote.
 *
 * ## When in doubt, hold
 *
 * A held row costs a delay, and a pushed private row cannot be taken
 * back. So a table with no entry here is to be held whole, as is a row
 * whose declared column leads to nothing.
 *
 * ## What holds the registry to the schema
 *
 * `row-scope.sweep.test.ts` reads a store brought through every migration
 * and fails on a merged table with no entry, an entry naming no merged
 * table, and an entry naming a column its table lacks. A migration that
 * adds a merged table therefore adds its entry in the same commit.
 */

/** The row names its branches itself, in a map inside a JSON column. */
export interface BranchesScope {
  readonly by: 'branches';
  /** The column holding the row's JSON object. */
  readonly column: string;
  /** The object's field whose keys are the branch names. */
  readonly field: string;
}

/** The row is a commit, tied to a ref by being reachable from its tip. */
export interface CommitScope {
  readonly by: 'commit';
  /** The column holding the commit's sha. */
  readonly column: string;
}

/** The row belongs to a session and has the scope of its `sessions` row. */
export interface SessionScope {
  readonly by: 'session';
  /** The column holding the `session_id` of that row. */
  readonly column: string;
}

/** The row names a reading of another table and has that reading's scope. */
export interface ReadingScope {
  readonly by: 'reading';
  /** The column holding the name of the reading's table. */
  readonly tableColumn: string;
  /** The column holding the reading's key, as `readingKey` (`repository-facts.ts`) spells one. */
  readonly keyColumn: string;
}

/** Every row of the table has one scope, and no column is read. */
export interface FixedScope {
  readonly by: 'always' | 'never';
}

/** One table's entry in {@link ROW_SCOPE}. */
export type RowScope = BranchesScope | CommitScope | SessionScope | ReadingScope | FixedScope;

/** The entry of a table whose rows follow the session they name. */
const OF_SESSION: SessionScope = { by: 'session', column: 'session_id' };

/** Every merged table of the SQLite store, by name, and how a row's ref is found. */
export const ROW_SCOPE: Readonly<Record<string, RowScope>> = {
  sessions: { by: 'branches', column: 'row_json', field: 'gitBranchCounts' },
  commits: { by: 'commit', column: 'sha' },
  findings: OF_SESSION,
  blockers: OF_SESSION,
  out_of_scope_bugs: OF_SESSION,
  report_absences: OF_SESSION,
  task_reports: OF_SESSION,
  dispatches: OF_SESSION,
  changes: OF_SESSION,
  skill_invocations: OF_SESSION,
  stale_docs: OF_SESSION,
  bug_routes: OF_SESSION,
  plan_ci: { by: 'always' },
  preflight: { by: 'never' },
  reading_supersedes: { by: 'reading', tableColumn: 'table_name', keyColumn: 'superseded_key' },
  calibrations: { by: 'never' },
};
