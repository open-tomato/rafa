/**
 * The calibration writer and its readers: one row in the store's
 * `calibrations` table per regime of a measurement, saying how often a
 * backfill method was right over an epoch rafa observed, every row read
 * back, and the one live record a backfill may trust.
 *
 * {@link writeCalibrations} stores the counts its caller measured. It
 * measures nothing itself: the method, its gold and the scoring are the
 * caller's. {@link liveCalibration} answers the record a backfill copies
 * its confidence from, or null when none is live.
 *
 * ## The rows
 *
 * | Column | Field | From |
 * | --- | --- | --- |
 * | `id` | `id` | {@link calibrationId}, unique in the table |
 * | `method`, `method_version` | `method`, `methodVersion` | the caller |
 * | `fact_kind`, `regime` | `factKind`, `regime` | the caller |
 * | `epoch_from`, `epoch_to` | `epochFrom`, `epochTo` | the caller, both ends inside the epoch |
 * | `measured_at` | `measuredAt` | the write's time |
 * | `true_positives`, `false_positives`, `false_negatives` | `truePositives`, `falsePositives`, `falseNegatives` | the caller, links counted |
 * | `sample_size` | `sampleSize` | the caller, commits counted |
 * | `precision`, `recall` | `precision`, `recall` | {@link calibrationMeasures} of the three counts |
 * | `worst_mismatches` | `worstMismatches` | the caller, as a JSON array |
 * | `origin_store`, `origin_seq` | none | the store's origin and the row's own `seq`, NULL in both when unminted (`origins.ts`) |
 *
 * `seq` comes first, the append order, as in every table of the store.
 *
 * ## Measured, never declared
 *
 * {@link CalibrationMeasurement} has no precision and no recall, so no
 * caller can hand one in. {@link calibrationMeasures} is the one place
 * the two are computed, for a stored row and for a scorer that prints
 * them without storing. With nothing to divide by the measure is null,
 * never 0 or 1: a method that found no link has no precision, and an
 * epoch whose gold names no link has no recall.
 *
 * ## The id
 *
 * {@link calibrationId} is the sha256 of the method, its version, the
 * fact kind, the regime, the epoch and the origin of the store that
 * measured, as a JSON array in that order. A backfill copies the id into
 * its own run's origin, so it never changes: `measured_at` and the
 * numbers are left out, and the bytes hashed are part of the format.
 *
 * So one epoch measured twice in one store is one record, and measured
 * in two stores is two, which a merge keeps side by side. The epoch is
 * hashed as text, which is why only the one spelling `toISOString`
 * answers is taken: two spellings of one time would be two records. The
 * origin is read in the insert's own transaction, so the store the id
 * names is the store the row is stamped with. A store with no origin,
 * as one outside any repository with commits is left, hashes null for it.
 *
 * ## The first record stays
 *
 * The insert's conflict target is `id`, and a row is never edited after
 * it. A measurement the store already holds adds nothing, whatever
 * numbers it brings, and is answered in
 * {@link CalibrationsWriteResult.held} as the row stored, so a caller can
 * name the numbers that stand. Only that conflict is absorbed: any other
 * constraint throws and rolls the whole write back.
 *
 * ## What is refused
 *
 * A measurement is computed by rafa and not written by a session, so one
 * the table cannot hold is a fault of the caller: it throws a `TypeError`
 * naming the measurement by its place and the field, before the store is
 * opened, and nothing of the write is stored.
 *
 *   - `method` or `factKind` that is no text, is blank, or holds a lone
 *     UTF-16 surrogate;
 *   - `methodVersion` that is no positive integer, and a `regime` outside
 *     {@link CALIBRATION_REGIMES};
 *   - an end of the epoch not spelled as `toISOString` spells it, and an
 *     epoch that starts after it ends;
 *   - a count that is no non-negative integer;
 *   - a mismatch whose `sha` is no full commit hash, which the push would
 *     hold for good (`row-scope-resolve.ts`), or whose `found` or
 *     `expected` is no list of positive issue numbers.
 *
 * A mismatch is stored as its three fields and nothing else, whatever
 * more the caller's object carries, so no subject and no branch name
 * reaches a row that is pushed.
 *
 * ## Which record is live
 *
 * {@link liveCalibration} answers, among the records of one method,
 * version, fact kind and regime, the newest by `measured_at` whose
 * precision is not null and whose epoch lies inside no recalled window.
 * A record with no precision holds nothing to copy, so an older one that
 * has it wins over it.
 *
 * A window is the epoch of a backfill run that was taken back. The store
 * keeps no such runs, so the caller names them. An epoch is inside a
 * window when both its ends are, an end on the window's own end counting
 * as inside; one that only overlaps a window is not. Each window is
 * read alone, so an epoch across two that touch is inside neither. A
 * window that names no time throws, since comparing with it would find
 * every epoch outside and answer a recalled record as live.
 *
 * ## Reading
 *
 * Rows come back by `measured_at`, then the origin pair, then `seq`, so
 * every store holding the same rows answers them in one order, as
 * `ACROSS_STORES_ORDER` (`origins.ts`) does for a table with
 * `collected_at`. A reader opens and creates nothing when the store file
 * does not exist, and answers none. A store that exists is opened through
 * `withSqliteStore` for a read, so it is brought forward, or refused, as
 * `sqlite.ts` says a read's is.
 *
 * ## Where the table lives, and in a merge
 *
 * In the SQLite store's file, created by the migration `calibrations` of
 * `SQLITE_MIGRATIONS`, whichever backend the `store` setting selects. It
 * is no kind of the port. It is `merged` in `MERGE_RULES`, append-only
 * and matched by `id`, and one of the `ORIGIN_TABLES`. A write left with
 * nothing to insert still meets the schema check of a store that exists,
 * through `writeSqliteStore`.
 */
import type { Database } from 'bun:sqlite';

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';

import { describeValue, textProblem } from './findings.js';
import { STAMPED_COLUMNS, stampedValues } from './origins.js';
import { sqliteStorePath, withSqliteStore, writeSqliteStore } from './sqlite.js';
import { readStoreMeta } from './store-meta.js';

/** The two regimes a history is measured under: made by a loop, or by hand. */
export const CALIBRATION_REGIMES = ['loop', 'hand'] as const;

/** One of the {@link CALIBRATION_REGIMES}. */
export type CalibrationRegime = (typeof CALIBRATION_REGIMES)[number];

/** A commit a method got wrong, and nothing else about the commit. */
export interface CalibrationMismatch {
  /** The commit's full hash. */
  readonly sha: string;
  /** The issue numbers the method found. */
  readonly found: readonly number[];
  /** The issue numbers its gold names. */
  readonly expected: readonly number[];
}

/** The links counted over an epoch, one link being a commit and an issue number. */
export interface CalibrationCounts {
  /** Links the method found that the gold names. */
  readonly truePositives: number;
  /** Links the method found that the gold does not name. */
  readonly falsePositives: number;
  /** Links the gold names that the method did not find. */
  readonly falseNegatives: number;
}

/** What the three counts say, each null when there is nothing to divide by. */
export interface CalibrationMeasures {
  /** The share of the links found that are right. */
  readonly precision: number | null;
  /** The share of the true links that were found. */
  readonly recall: number | null;
}

/** What a record is about: one version of a method, for one fact kind, in one regime. */
export interface CalibrationSubject {
  /** The method's name, without its version. */
  readonly method: string;
  readonly methodVersion: number;
  /** The kind of fact the method reconstructs. */
  readonly factKind: string;
  readonly regime: CalibrationRegime;
}

/** One measurement, as the caller hands it to the writer. */
export interface CalibrationMeasurement extends CalibrationSubject, CalibrationCounts {
  /** The epoch's first instant, as `toISOString` spells it. */
  readonly epochFrom: string;
  /** The epoch's last instant, as `toISOString` spells it. */
  readonly epochTo: string;
  /** Commits measured, those linking to nothing included. */
  readonly sampleSize: number;
  /** The commits the method got most wrong, worst first. */
  readonly worstMismatches: readonly CalibrationMismatch[];
}

/** One `calibrations` row, as a reader answers it. */
export interface CalibrationRow extends CalibrationMeasurement, CalibrationMeasures {
  /** The record's id, see {@link calibrationId}. */
  readonly id: string;
  /** When the record was written, ISO 8601 in UTC. */
  readonly measuredAt: string;
}

/** What {@link calibrationId} hashes: a measurement's subject and epoch. */
export type CalibrationIdentity = CalibrationSubject & Pick<CalibrationMeasurement, 'epochFrom' | 'epochTo'>;

/** A stretch of time, both ends inside it. */
export interface CalibrationWindow {
  /** The first instant, ISO 8601. */
  readonly from: string;
  /** The last instant, ISO 8601. */
  readonly to: string;
}

/** The writer's seam: the clock a row's `measured_at` is read from. */
export interface CalibrationsWriterSeams {
  readonly now?: () => Date;
}

/**
 * What one write did. Both lists hold rows as the store holds them after
 * it, in the order the measurements were handed in, and together one per
 * measurement.
 */
export interface CalibrationsWriteResult {
  /** The store's file, whether or not anything was written to it. */
  readonly path: string;
  /** The records this write added. */
  readonly written: readonly CalibrationRow[];
  /** The stored record of each measurement whose id was held already, on disk or earlier in the write. */
  readonly held: readonly CalibrationRow[];
}

/** A column value, as it is bound. */
type Bound = string | number | null;

/** A `calibrations` row, as a read's query answers it. */
interface StoredCalibration {
  readonly id: string;
  readonly method: string;
  readonly method_version: number;
  readonly fact_kind: string;
  readonly regime: CalibrationRegime;
  readonly epoch_from: string;
  readonly epoch_to: string;
  readonly measured_at: string;
  readonly true_positives: number;
  readonly false_positives: number;
  readonly false_negatives: number;
  readonly sample_size: number;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly worst_mismatches: string;
}

/** The row's own columns, in the order the insert binds and the reads name them. */
const COLUMNS = `
    id, method, method_version, fact_kind, regime,
    epoch_from, epoch_to, measured_at,
    true_positives, false_positives, false_negatives, sample_size,
    precision, recall, worst_mismatches`;

/** The insert. Its conflict target is `id` alone. */
const INSERT_CALIBRATION = `
  INSERT INTO calibrations (${COLUMNS},
    ${STAMPED_COLUMNS}
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${stampedValues('calibrations')})
  ON CONFLICT (id) DO NOTHING
`;

/** One record by its id. */
const SELECT_BY_ID = `SELECT ${COLUMNS} FROM calibrations WHERE id = ?`;

/** Every record, in the order every store holding them reads. */
const SELECT_ALL = `
  SELECT ${COLUMNS}
  FROM calibrations
  ORDER BY measured_at, origin_store, origin_seq, seq
`;

/** A full commit hash, SHA-1 or SHA-256. */
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** `part` of `whole`, or null when there is nothing to divide by. */
function shareOf(part: number, whole: number): number | null {
  return whole === 0
    ? null
    : part / whole;
}

/**
 * The precision and recall three counts say, the one place either is
 * computed. Each is null when its links are none: precision when the
 * method found nothing, recall when the gold names nothing.
 */
export function calibrationMeasures(counts: CalibrationCounts): CalibrationMeasures {
  const { truePositives, falsePositives, falseNegatives } = counts;
  return {
    precision: shareOf(truePositives, truePositives + falsePositives),
    recall: shareOf(truePositives, truePositives + falseNegatives),
  };
}

/**
 * The id of the record `identity` names when the store `originStore`
 * measured it, as lower-case hex; null for a store with no origin. See
 * the module note for what is hashed and why it never changes.
 */
export function calibrationId(identity: CalibrationIdentity, originStore: string | null): string {
  const { method, methodVersion, factKind, regime, epochFrom, epochTo } = identity;
  const hashed = JSON.stringify([method, methodVersion, factKind, regime, epochFrom, epochTo, originStore]);
  return createHash('sha256').update(hashed)
    .digest('hex');
}

/** A field's check: its problem, worded to follow the field's name, or null. */
type FieldCheck = (value: unknown) => string | null;

/** A name that has to be there. Exported for the receipt writer, `consultations.ts`, as the two below are. */
export function nameProblem(value: unknown): string | null {
  return value === null
    ? 'is missing'
    : textProblem(value);
}

/** A whole number of `least` or more. */
export function wholeCheck(least: number): (value: unknown) => string | null {
  return (value) => (Number.isSafeInteger(value) && (value as number) >= least
    ? null
    : `is ${describeValue(value)}, not an integer of ${String(least)} or more`);
}

/** One of the {@link CALIBRATION_REGIMES}. */
function regimeProblem(value: unknown): string | null {
  return (CALIBRATION_REGIMES as readonly unknown[]).includes(value)
    ? null
    : `is ${describeValue(value)}, not one of ${CALIBRATION_REGIMES.join(', ')}`;
}

/** A time spelled as `toISOString` spells it. */
export function timeProblem(value: unknown): string | null {
  const at = typeof value === 'string'
    ? Date.parse(value)
    : Number.NaN;
  return !Number.isNaN(at) && new Date(at).toISOString() === value
    ? null
    : `is ${describeValue(value)}, not a UTC time spelled like 2026-01-31T00:00:00.000Z`;
}

/** Whether `value` is a list of positive issue numbers. */
function isIssueList(value: unknown): boolean {
  return Array.isArray(value) && value.every((number) => Number.isSafeInteger(number) && (number as number) > 0);
}

/** A list of {@link CalibrationMismatch}. */
function mismatchesProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return `is ${describeValue(value)}, not a list`;
  for (const [index, entry] of (value as readonly unknown[]).entries()) {
    if (typeof entry !== 'object' || entry === null) return `holds ${describeValue(entry)} at ${String(index)}, not a mismatch`;
    const { sha, found, expected } = entry as Partial<Record<keyof CalibrationMismatch, unknown>>;
    if (typeof sha !== 'string' || !FULL_SHA.test(sha)) return `names the commit ${describeValue(sha)} at ${String(index)}, not a full hash`;
    if (!isIssueList(found)) return `holds a found at ${String(index)} that is no list of issue numbers`;
    if (!isIssueList(expected)) return `holds an expected at ${String(index)} that is no list of issue numbers`;
  }
  return null;
}

/** Each field's check, in the order a row lists its columns. */
const FIELD_CHECKS: readonly (readonly [keyof CalibrationMeasurement, FieldCheck])[] = [
  ['method', nameProblem],
  ['methodVersion', wholeCheck(1)],
  ['factKind', nameProblem],
  ['regime', regimeProblem],
  ['epochFrom', timeProblem],
  ['epochTo', timeProblem],
  ['truePositives', wholeCheck(0)],
  ['falsePositives', wholeCheck(0)],
  ['falseNegatives', wholeCheck(0)],
  ['sampleSize', wholeCheck(0)],
  ['worstMismatches', mismatchesProblem],
];

/** Throws unless the table can hold the measurement at `index` of a write. */
function checkMeasurement(measurement: CalibrationMeasurement, index: number): void {
  const refuse = (field: keyof CalibrationMeasurement, problem: string): never => {
    throw new TypeError(`effort store: calibrations[${String(index)}].${field} ${problem}; nothing written`);
  };
  for (const [field, problemOf] of FIELD_CHECKS) {
    const problem = problemOf(measurement[field]);
    if (problem !== null) refuse(field, problem);
  }
  const { epochFrom, epochTo } = measurement;
  if (Date.parse(epochFrom) > Date.parse(epochTo)) refuse('epochFrom', `is ${epochFrom}, after the epoch's end ${epochTo}`);
}

/** One measurement's column values, in the insert's order. */
function rowValues(measurement: CalibrationMeasurement, id: string, measuredAt: string): Bound[] {
  const { precision, recall } = calibrationMeasures(measurement);
  const mismatches = measurement.worstMismatches.map(({ sha, found, expected }) => ({ sha, found, expected }));
  return [
    id, measurement.method, measurement.methodVersion, measurement.factKind, measurement.regime,
    measurement.epochFrom, measurement.epochTo, measuredAt,
    measurement.truePositives, measurement.falsePositives, measurement.falseNegatives, measurement.sampleSize,
    precision, recall, JSON.stringify(mismatches),
  ];
}

/** One stored row as a {@link CalibrationRow}. The table admits only a JSON array of mismatches. */
function rowOf(stored: StoredCalibration): CalibrationRow {
  return {
    id: stored.id,
    method: stored.method,
    methodVersion: stored.method_version,
    factKind: stored.fact_kind,
    regime: stored.regime,
    epochFrom: stored.epoch_from,
    epochTo: stored.epoch_to,
    measuredAt: stored.measured_at,
    truePositives: stored.true_positives,
    falsePositives: stored.false_positives,
    falseNegatives: stored.false_negatives,
    sampleSize: stored.sample_size,
    precision: stored.precision,
    recall: stored.recall,
    worstMismatches: JSON.parse(stored.worst_mismatches) as CalibrationMismatch[],
  };
}

/** The rows a write added, and those it found held. */
type InsertedRows = Pick<CalibrationsWriteResult, 'written' | 'held'>;

/** What a write with nothing to insert answers. */
const NOTHING: InsertedRows = { written: [], held: [] };

/**
 * Inserts every measurement in one transaction, its id hashed over the
 * origin read in that transaction, and answers each one's stored row.
 */
function insertRows(db: Database, measurements: readonly CalibrationMeasurement[], measuredAt: string): InsertedRows {
  const insert = db.query<unknown, Bound[]>(INSERT_CALIBRATION);
  const select = db.query<StoredCalibration, [string]>(SELECT_BY_ID);
  const insertAll = db.transaction(() => {
    const originStore = readStoreMeta(db)?.storeId ?? null;
    return measurements.map((measurement) => {
      const id = calibrationId(measurement, originStore);
      const added = insert.run(...rowValues(measurement, id, measuredAt)).changes > 0;
      const stored = select.get(id);
      if (stored === null) throw new Error(`effort store: calibration ${id} is not in the store it was just written to`);
      return { added, row: rowOf(stored) };
    });
  });
  const outcomes = insertAll.immediate();
  return {
    written: outcomes.filter(({ added }) => added).map(({ row }) => row),
    held: outcomes.filter(({ added }) => !added).map(({ row }) => row),
  };
}

/**
 * Writes one record per measurement the store does not hold yet, all
 * stamped with one time, and answers which were written and which were
 * already held, the held ones with the numbers stored first.
 *
 * Throws a `TypeError`, having opened nothing, when the table cannot
 * hold one of the measurements. Throws the store's own refusal of a
 * schema past this rafa's version whenever the store exists, even with
 * nothing to insert. See the module note for the id and each refusal.
 */
export function writeCalibrations(
  repoRoot: string,
  measurements: readonly CalibrationMeasurement[],
  seams: CalibrationsWriterSeams = {},
): CalibrationsWriteResult {
  for (const [index, measurement] of measurements.entries()) checkMeasurement(measurement, index);
  const path = sqliteStorePath(repoRoot);
  const measuredAt = (seams.now ?? (() => new Date()))().toISOString();

  const rows = writeSqliteStore(path, measurements.length, NOTHING, (db) => insertRows(db, measurements, measuredAt));
  return { path, ...rows };
}

/**
 * Every record the store holds, oldest first. Answers none, opening
 * nothing, when the store file does not exist, and throws when it exists
 * and cannot be read. See the module note for the order.
 */
export function readCalibrations(repoRoot: string): CalibrationRow[] {
  const path = sqliteStorePath(repoRoot);
  if (!existsSync(path)) return [];
  const rows = withSqliteStore(path, 'read', false, (db) => db.query<StoredCalibration, []>(SELECT_ALL).all());
  return rows.map(rowOf);
}

/** A window's two ends as times, or a refusal of one that names no span. */
function windowSpan(window: CalibrationWindow): { from: number; to: number } {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if (from <= to) return { from, to };
  throw new TypeError(
    `effort store: a recalled window from ${describeValue(window.from)} to ${describeValue(window.to)}`
      + ' names no span of time; no calibration read',
  );
}

/** Whether `row` is a record of `subject`. */
function isAbout(row: CalibrationRow, subject: CalibrationSubject): boolean {
  return row.method === subject.method
    && row.methodVersion === subject.methodVersion
    && row.factKind === subject.factKind
    && row.regime === subject.regime;
}

/**
 * The live record of `subject`, or null when none is: the newest whose
 * precision is not null and whose epoch lies inside none of `recalled`,
 * the epochs of the backfill runs taken back.
 *
 * Answers null, opening nothing, when the store file does not exist.
 * Throws a `TypeError`, having opened nothing, for a window that names no
 * span of time. See the module note for what counts as inside.
 */
export function liveCalibration(
  repoRoot: string,
  subject: CalibrationSubject,
  recalled: readonly CalibrationWindow[] = [],
): CalibrationRow | null {
  const spans = recalled.map(windowSpan);
  const isRecalled = ({ epochFrom, epochTo }: CalibrationRow): boolean => spans
    .some(({ from, to }) => from <= Date.parse(epochFrom) && Date.parse(epochTo) <= to);
  const live = readCalibrations(repoRoot)
    .filter((row) => isAbout(row, subject) && row.precision !== null && !isRecalled(row));
  return live.at(-1) ?? null;
}
