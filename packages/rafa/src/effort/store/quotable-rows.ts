/**
 * Which rows of the store a reader may quote, and the text it quotes: the
 * registry every merged table of `MERGE_RULES` (`merge-rules.ts`) has an
 * entry in, and the one function that applies an entry to a row.
 *
 * A search index holds the quoted text of the quotable tables and nothing
 * else. This module reads no store: a caller selects an entry's columns
 * and hands each row over as a plain record.
 *
 * ## The entries
 *
 * A {@link QuotableTable} names the columns whose text is quoted, the kind
 * a reader labels the quote with, the column holding its date, and at most
 * one skip rule. An {@link UnquotableTable} says in words why its text is
 * never quoted. The entry of a new merged table is a decision: a table
 * with no entry is not quoted, and no default stands in for one. A `local`
 * table has no entry, since its rows never leave the machine.
 *
 * ## The row rules
 *
 * {@link quoteOf} is the only place they are written. A connector or an
 * index build calls it for each row and restates none of them, in SQL or
 * in code, so two backends cannot quote one row in two ways.
 */

/** Rows left out of a quotable table: those whose `column` holds `value`. */
export interface SkipRule {
  readonly column: string;
  /** Compared as text, since a backend may answer a whole number as text. */
  readonly value: string | number;
}

/** A table whose rows are quoted. */
export interface QuotableTable {
  readonly quotable: true;
  /** The columns whose text is quoted, in the order they are joined. */
  readonly columns: readonly string[];
  /** What a reader calls one row of the table, such as `finding`. */
  readonly kind: string;
  /** The column holding the date a quote is shown with. */
  readonly dateColumn: string;
  /** The rows never quoted, whatever their text. Absent when every row may be. */
  readonly skip?: SkipRule;
}

/** A table whose rows are never quoted. */
export interface UnquotableTable {
  readonly quotable: false;
  /** Why, in words. */
  readonly reason: string;
}

/** One table's entry in {@link QUOTABLE_ROWS}. */
export type QuotableEntry = QuotableTable | UnquotableTable;

/** The date column of every quotable table. */
const COLLECTED_AT = 'collected_at';

/** A table whose rows are never quoted, for `reason`. */
function unquotable(reason: string): UnquotableTable {
  return { quotable: false, reason };
}

/** Every merged table of the store, by name, and whether its rows are quoted. */
export const QUOTABLE_ROWS: Readonly<Record<string, QuotableEntry>> = {
  sessions: unquotable('Its text is metadata, a copy of the task line, and file paths.'),
  commits: unquotable('The subject sits in a JSON field, and git holds it.'),
  /** The symptom, its cause and what fixed it: `what` alone is half a fact. */
  findings: {
    quotable: true,
    columns: ['what', 'cause', 'resolution'],
    kind: 'finding',
    dateColumn: COLLECTED_AT,
  },
  blockers: { quotable: true, columns: ['what'], kind: 'blocker', dateColumn: COLLECTED_AT },
  /** A security bug's text is never quoted. */
  out_of_scope_bugs: {
    quotable: true,
    columns: ['what'],
    kind: 'bug',
    dateColumn: COLLECTED_AT,
    skip: { column: 'security', value: 1 },
  },
  report_absences: unquotable('It holds no prose.'),
  task_reports: unquotable('The task line is an instruction; `changes` records what the task did.'),
  preflight: unquotable('It holds no prose.'),
  dispatches: unquotable('It holds no prose.'),
  changes: { quotable: true, columns: ['summary'], kind: 'change', dateColumn: COLLECTED_AT },
  skill_invocations: unquotable('It holds no prose.'),
  plan_ci: unquotable('CI readings are never quoted.'),
  stale_docs: unquotable('A sighting has no record of its repair.'),
  bug_routes: unquotable('Every `what` is a copy of the `what` of a bug.'),
  reading_supersedes: unquotable('It is a correction of a reading, not a statement.'),
  calibrations: unquotable('A record holds counts and commit names, and no statement.'),
  consultations: unquotable('A receipt records a reading of the ledger; quoting it would hand the door its own past answers.'),
  devices: unquotable('A row holds a machine\'s id and name, and a name answers no search.'),
  store_devices: unquotable('It holds a store\'s id and a machine\'s id, and no prose.'),
};

/** True when the column holds nothing: SQL's NULL, or a column the record lacks. */
function isNull(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

/** True when the rule leaves `record` out, both values compared as text. A NULL matches no rule. */
function isSkipped(skip: SkipRule, record: Readonly<Record<string, unknown>>): boolean {
  const value = record[skip.column];
  return !isNull(value) && String(value) === String(skip.value);
}

/**
 * The text a reader may quote from one row, or `null` when it may quote
 * nothing.
 *
 * The entry's columns are joined in its order by a newline, a NULL or
 * empty one left out, and the text is answered as stored, untrimmed. The
 * answer is `null` for a row of an unquotable table, for a row the skip
 * rule names, and for a text that is blank once trimmed.
 *
 * `security` is `1` as SQLite answers it and `"1"` as Postgres answers a
 * `bigint` read through raw SQL, so the skip rule compares text.
 *
 * @param entry - The table's entry in {@link QUOTABLE_ROWS}.
 * @param record - The row by column name. It must hold every quoted
 *   column and the skip rule's: one that is missing reads as NULL, so a
 *   caller that does not select the skip column quotes the rows it skips.
 */
export function quoteOf(entry: QuotableEntry, record: Readonly<Record<string, unknown>>): string | null {
  if (!entry.quotable) return null;
  if (entry.skip !== undefined && isSkipped(entry.skip, record)) return null;
  const text = entry.columns
    .map((column) => record[column])
    .filter((value) => !isNull(value) && value !== '')
    .join('\n');
  return text.trim() === ''
    ? null
    : text;
}
