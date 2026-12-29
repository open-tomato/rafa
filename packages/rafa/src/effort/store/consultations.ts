/**
 * The receipt writer and its reader: one row in the store's
 * `consultations` table per consultation of the ledger, a refused one
 * included, and every row read back.
 *
 * {@link writeConsultation} stores what one reader asked and what it was
 * answered. It asks nothing itself: the question, the search and the
 * verdict are the caller's, which writes its receipt once the answer is
 * known. The reader core (#1459) is the first caller.
 *
 * ## The rows
 *
 * | Column | Field | Holds |
 * | --- | --- | --- |
 * | `reader` | `reader` | one of the {@link CONSULTATION_READERS} |
 * | `session_id` | `sessionId` | the session that asked, {@link NO_SESSION} for null |
 * | `task_line` | `taskLine` | the task the session ran, NULL for a person's question |
 * | `asked_at` | `askedAt` | when the question was asked |
 * | `question_hash` | `questionHash` | the sha256 of the question, whose text is not kept |
 * | `scope` | `scope` | the project id asked about, or `all` |
 * | `mode_asked`, `mode_answered` | `modeAsked`, `modeAnswered` | the search mode wanted, and the one that ran |
 * | `build` | `build` | the index build that answered |
 * | `degraded` | `degraded` | what the answer went without, joined by `, `, NULL for an empty list |
 * | `hits` | `hits` | the rows answered, as a JSON array of {@link ConsultationHit} |
 * | `withheld`, `flagged` | `withheld`, `flagged` | rows a cap kept out, and rows reading like an instruction |
 * | `outcome`, `refusal` | `outcome`, `refusal` | how it ended, and why when it was refused |
 * | `origin_store`, `origin_seq` | none | the store's origin and the row's own `seq`, NULL in both when unminted (`origins.ts`) |
 *
 * `seq` comes first, the append order, as in every table of the store.
 *
 * ## A refusal is a receipt
 *
 * The outcome is part of what is written, so a reader that refuses
 * writes its receipt as one that answers does. Every call that returns
 * has run the insert: nothing here decides that a consultation is not
 * worth a row. A receipt the writer cannot store throws instead.
 *
 * ## The first receipt stays
 *
 * One reader's question at one instant in one session of one store is
 * one receipt, which is what `consultations_by_question` is unique over.
 * Writing it again adds nothing, and the answer counts it as skipped. A
 * row is never edited, so when the repeat says something else, what was
 * stored first stands. Only that conflict is absorbed: any other
 * constraint throws. The index counts two NULL origins as equal, so the
 * same holds on a store with no origin.
 *
 * ## No session
 *
 * `session_id` is part of that key and cannot be NULL, so a question a
 * person asks outside a session is stored under {@link NO_SESSION} and
 * read back as null. A caller hands null and never the word, which is
 * refused, because it would come back as null.
 *
 * ## What is refused
 *
 * A receipt is made by rafa and not written by a session, so one the
 * store cannot hold is a fault of the caller: it throws a `TypeError`
 * naming the field, before the store is opened.
 *
 *   - a `questionHash` that is no sha256 in lower-case hex;
 *   - `refused` with no text in `refusal`, and any `refusal` beside
 *     another outcome;
 *   - a count that is no non-negative integer;
 *   - an `askedAt` not spelled as `toISOString` spells it, since two
 *     spellings of one time would be two receipts;
 *   - a reader, a mode or an outcome outside its closed set. The table
 *     takes any word as a reader or a mode, so a reader added later needs
 *     no migration;
 *   - a text that is blank or holds a lone UTF-16 surrogate;
 *   - a word of `degraded` holding a comma, which would read back as two;
 *   - a hit naming no merged table, half an origin pair, or signals that
 *     are no list of words.
 *
 * A hit is stored as its four fields and nothing else, whatever more the
 * caller's object carries, so no quoted text reaches a receipt. The
 * writer does not hold the hits and the counts to the outcome.
 *
 * ## Reading
 *
 * Rows come back by `asked_at`, then the origin pair, then `seq`, as
 * `ACROSS_STORES_ORDER` (`origins.ts`) orders a table with
 * `collected_at`, so two stores holding the same stamped rows answer
 * them in one order. A row a later runtime wrote may name a reader or a
 * mode its type here does not list; it is answered as stored. The reader
 * opens and creates nothing when the store file does not exist, and
 * answers none. A store that exists is opened through `withSqliteStore`
 * for a read, so it is brought forward, or refused, as `sqlite.ts` says
 * a read's is.
 *
 * ## Where the table lives, and in a merge
 *
 * In the SQLite store's file, created by the migration `consultations`
 * of `SQLITE_MIGRATIONS`, whichever backend the `store` setting selects.
 * It is no kind of the port. It is `merged` in `MERGE_RULES`,
 * append-only and matched by the five columns above, and one of the
 * `ORIGIN_TABLES`. Nothing deletes a receipt.
 */
import type { OriginTable } from './origins.js';

import { existsSync } from 'node:fs';

import { nameProblem, timeProblem, wholeCheck } from './calibrations.js';
import { describeValue, textProblem } from './findings.js';
import { ORIGIN_TABLES, STAMPED_COLUMNS, stampedValues } from './origins.js';
import { sqliteStorePath, withSqliteStore, writeSqliteStore } from './sqlite.js';

/** Who consults the ledger: a task's prompt, a typed question, and the triage follow-up. */
export const CONSULTATION_READERS = ['door', 'recall', 'triage'] as const;

/** One of the {@link CONSULTATION_READERS}. */
export type ConsultationReader = (typeof CONSULTATION_READERS)[number];

/** The ways the index is searched. */
export const CONSULTATION_MODES = ['hybrid', 'fts', 'vector'] as const;

/** One of the {@link CONSULTATION_MODES}. */
export type ConsultationMode = (typeof CONSULTATION_MODES)[number];

/** How a consultation ends, `empty` being an answer with no row. */
export const CONSULTATION_OUTCOMES = ['answered', 'empty', 'refused'] as const;

/** One of the {@link CONSULTATION_OUTCOMES}. */
export type ConsultationOutcome = (typeof CONSULTATION_OUTCOMES)[number];

/** What `session_id` holds for a question asked outside a session. No session has this id. */
export const NO_SESSION = 'none';

/**
 * One row an answer quoted. The table is named because `seq` counts per
 * table, so an origin pair alone names no row.
 */
export interface ConsultationHit {
  readonly table: OriginTable;
  /** The row's `origin_store`, null together with `originSeq` for a row with no origin. */
  readonly originStore: string | null;
  /** The row's `origin_seq`. */
  readonly originSeq: number | null;
  /** The signals of the search that found the row. */
  readonly matched: readonly string[];
}

/** One receipt, as a caller hands it to the writer and as the reader answers it. */
export interface ConsultationRow {
  /** Who asked. */
  readonly reader: ConsultationReader;
  /** The session that asked, or null for a person outside one. */
  readonly sessionId: string | null;
  /** The task the session ran, or null for a person's question. */
  readonly taskLine: string | null;
  /** When the question was asked, as `toISOString` spells it. */
  readonly askedAt: string;
  /** The sha256 of the question's text, in lower-case hex. */
  readonly questionHash: string;
  /** The id of the project asked about, or `all`. */
  readonly scope: string;
  /** The search mode the reader wanted. */
  readonly modeAsked: ConsultationMode;
  /** The search mode that ran, or null when none did. */
  readonly modeAnswered: ConsultationMode | null;
  /** The index build that answered, or null when none did. */
  readonly build: string | null;
  /** What the answer went without, in the reader's order; empty when nothing was missing. */
  readonly degraded: readonly string[];
  /** The rows answered, in the order they were answered. */
  readonly hits: readonly ConsultationHit[];
  /** Rows a cap kept out of the answer. */
  readonly withheld: number;
  /** Rows marked as reading like an instruction. */
  readonly flagged: number;
  readonly outcome: ConsultationOutcome;
  /** Why it was refused: text exactly when the outcome is `refused`, null otherwise. */
  readonly refusal: string | null;
}

/** What one write did. */
export interface ConsultationWriteResult {
  /** The store's file. */
  readonly path: string;
  /** 1 when the receipt was added, else 0. */
  readonly appended: number;
  /** 1 when the store already held this receipt, else 0. */
  readonly skipped: number;
}

/** A column value, as it is bound. */
type Bound = string | number | null;

/** A `consultations` row, as the read's query answers it. */
interface StoredConsultation {
  readonly reader: ConsultationReader;
  readonly session_id: string;
  readonly task_line: string | null;
  readonly asked_at: string;
  readonly question_hash: string;
  readonly scope: string;
  readonly mode_asked: ConsultationMode;
  readonly mode_answered: ConsultationMode | null;
  readonly build: string | null;
  readonly degraded: string | null;
  readonly hits: string;
  readonly withheld: number;
  readonly flagged: number;
  readonly outcome: ConsultationOutcome;
  readonly refusal: string | null;
}

/** Every write has exactly one row to insert. */
const ROWS_PER_WRITE = 1;

/** What the words of `degraded` are joined by. */
const DEGRADED_SEPARATOR = ', ';

/** The row's own columns, in the order the insert binds and the read names them. */
const COLUMNS = `
    reader, session_id, task_line, asked_at, question_hash,
    scope, mode_asked, mode_answered, build, degraded,
    hits, withheld, flagged, outcome, refusal`;

/** The insert. Its conflict target spells `consultations_by_question` as the index does, expression included. */
const INSERT_CONSULTATION = `
  INSERT INTO consultations (${COLUMNS},
    ${STAMPED_COLUMNS}
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${stampedValues('consultations')})
  ON CONFLICT (reader, session_id, asked_at, question_hash, ifnull(origin_store, '')) DO NOTHING
`;

/** Every receipt, by when it was asked, whichever store wrote it. */
const SELECT_ALL = `
  SELECT ${COLUMNS}
  FROM consultations
  ORDER BY asked_at, origin_store, origin_seq, seq
`;

/** A sha256 in lower-case hex. */
const SHA256 = /^[0-9a-f]{64}$/;

/** A field's check: its problem, worded to follow the field's name, or null. */
type FieldCheck = (value: unknown) => string | null;

/** One of a closed set of words. */
function choiceCheck(choices: readonly string[]): FieldCheck {
  return (value) => ((choices as readonly unknown[]).includes(value)
    ? null
    : `is ${describeValue(value)}, not one of ${choices.join(', ')}`);
}

const modeProblem = choiceCheck(CONSULTATION_MODES);

/** A session's id, or null for no session. */
function sessionProblem(value: unknown): string | null {
  return value === NO_SESSION
    ? `is ${describeValue(value)}, the word stored for no session; hand null`
    : textProblem(value);
}

/** The hash of a question. */
function hashProblem(value: unknown): string | null {
  return typeof value === 'string' && SHA256.test(value)
    ? null
    : `is ${describeValue(value)}, not a sha256 in lower-case hex`;
}

/** A list of words that survives being joined and split again. */
function degradedProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return `is ${describeValue(value)}, not a list`;
  const words = value as readonly unknown[];
  const bad = words.findIndex((word) => nameProblem(word) !== null || String(word).includes(','));
  return bad === -1
    ? null
    : `holds ${describeValue(words[bad])} at ${String(bad)}, not a word without a comma`;
}

/** What is wrong with the hit at `index`, or null. */
function hitProblem(hit: unknown, index: number): string | null {
  const at = String(index);
  if (typeof hit !== 'object' || hit === null) return `holds ${describeValue(hit)} at ${at}, not a hit`;
  const { table, originStore, originSeq, matched } = hit as Partial<Record<keyof ConsultationHit, unknown>>;
  if (!(ORIGIN_TABLES as readonly unknown[]).includes(table)) {
    return `names the table ${describeValue(table)} at ${at}, which no merge carries`;
  }
  if ((originStore === null) !== (originSeq === null)) return `holds half an origin pair at ${at}`;
  const storeProblem = textProblem(originStore);
  if (storeProblem !== null) return `holds an originStore at ${at} that ${storeProblem}`;
  const seqProblem = originSeq === null
    ? null
    : wholeCheck(1)(originSeq);
  if (seqProblem !== null) return `holds an originSeq at ${at} that ${seqProblem}`;
  return Array.isArray(matched) && matched.every((signal) => nameProblem(signal) === null)
    ? null
    : `holds a matched at ${at} that is no list of signals`;
}

/** A list of {@link ConsultationHit}. */
function hitsProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return `is ${describeValue(value)}, not a list`;
  for (const [index, hit] of (value as readonly unknown[]).entries()) {
    const problem = hitProblem(hit, index);
    if (problem !== null) return problem;
  }
  return null;
}

/** Each field's check, in the order a row lists its columns; {@link refusalProblem} is the last field's. */
const FIELD_CHECKS: readonly (readonly [keyof ConsultationRow, FieldCheck])[] = [
  ['reader', choiceCheck(CONSULTATION_READERS)],
  ['sessionId', sessionProblem],
  ['taskLine', textProblem],
  ['askedAt', timeProblem],
  ['questionHash', hashProblem],
  ['scope', nameProblem],
  ['modeAsked', modeProblem],
  ['modeAnswered', (value) => (value === null
    ? null
    : modeProblem(value))],
  ['build', textProblem],
  ['degraded', degradedProblem],
  ['hits', hitsProblem],
  ['withheld', wholeCheck(0)],
  ['flagged', wholeCheck(0)],
  ['outcome', choiceCheck(CONSULTATION_OUTCOMES)],
];

/** What is wrong with a receipt's `refusal` beside its outcome, or null. */
function refusalProblem({ outcome, refusal }: ConsultationRow): string | null {
  if (outcome !== 'refused') {
    return refusal === null
      ? null
      : `is ${describeValue(refusal)}, though the outcome is ${outcome}`;
  }
  return refusal === null
    ? 'is missing, though the outcome is refused'
    : textProblem(refusal);
}

/** Throws unless the store can hold `receipt`. */
function checkReceipt(receipt: ConsultationRow): void {
  const refuse = (field: keyof ConsultationRow, problem: string | null): void => {
    if (problem !== null) throw new TypeError(`effort store: consultation.${field} ${problem}; nothing written`);
  };
  for (const [field, problemOf] of FIELD_CHECKS) refuse(field, problemOf(receipt[field]));
  refuse('refusal', refusalProblem(receipt));
}

/** One receipt's column values, in the insert's order. */
function rowValues(receipt: ConsultationRow): Bound[] {
  const hits = receipt.hits.map(({ table, originStore, originSeq, matched }) => ({ table, originStore, originSeq, matched }));
  const degraded = receipt.degraded.length === 0
    ? null
    : receipt.degraded.join(DEGRADED_SEPARATOR);
  return [
    receipt.reader, receipt.sessionId ?? NO_SESSION, receipt.taskLine, receipt.askedAt, receipt.questionHash,
    receipt.scope, receipt.modeAsked, receipt.modeAnswered, receipt.build, degraded,
    JSON.stringify(hits), receipt.withheld, receipt.flagged, receipt.outcome, receipt.refusal,
  ];
}

/** One stored row as a {@link ConsultationRow}. The table admits only a JSON array of hits. */
function rowOf(stored: StoredConsultation): ConsultationRow {
  return {
    reader: stored.reader,
    sessionId: stored.session_id === NO_SESSION
      ? null
      : stored.session_id,
    taskLine: stored.task_line,
    askedAt: stored.asked_at,
    questionHash: stored.question_hash,
    scope: stored.scope,
    modeAsked: stored.mode_asked,
    modeAnswered: stored.mode_answered,
    build: stored.build,
    degraded: stored.degraded === null
      ? []
      : stored.degraded.split(DEGRADED_SEPARATOR),
    hits: JSON.parse(stored.hits) as ConsultationHit[],
    withheld: stored.withheld,
    flagged: stored.flagged,
    outcome: stored.outcome,
    refusal: stored.refusal,
  };
}

/**
 * Writes the receipt of one consultation, whatever its outcome, creating
 * the store when it does not exist. A receipt the store already holds
 * adds nothing and is counted as skipped; see the module note for what
 * makes two receipts one.
 *
 * Throws a `TypeError` naming the field, having opened nothing, for a
 * receipt the store cannot hold, and the store's own refusal of a schema
 * past this rafa's version.
 */
export function writeConsultation(repoRoot: string, receipt: ConsultationRow): ConsultationWriteResult {
  checkReceipt(receipt);
  const path = sqliteStorePath(repoRoot);
  const values = rowValues(receipt);

  const appended = writeSqliteStore(
    path,
    ROWS_PER_WRITE,
    0,
    (db) => db.query<unknown, Bound[]>(INSERT_CONSULTATION).run(...values).changes,
  );
  return { path, appended, skipped: ROWS_PER_WRITE - appended };
}

/**
 * Every receipt the store holds, the earliest asked first. Answers none,
 * opening nothing, when the store file does not exist, and throws when it
 * exists and cannot be read. See the module note for the order.
 */
export function readConsultations(repoRoot: string): ConsultationRow[] {
  const path = sqliteStorePath(repoRoot);
  if (!existsSync(path)) return [];
  const rows = withSqliteStore(path, 'read', false, (db) => db.query<StoredConsultation, []>(SELECT_ALL).all());
  return rows.map(rowOf);
}
