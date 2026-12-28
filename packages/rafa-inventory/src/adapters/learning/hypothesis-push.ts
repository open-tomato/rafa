/**
 * What the `local` adapter's push does about hypotheses, beside
 * `./local.ts`: what it hands `merge` to convert and retract one, and the
 * log lines a retraction leaves.
 *
 * ## Converting
 *
 * `merge` converts a hypothesis on a live task report alone, and the
 * port's record does not say where it came from: a payload record's
 * `description.source` does. {@link hypothesisOptions} names the ids of
 * those whose source is `task-report`.
 *
 * ## Retracting
 *
 * An unmatched hypothesis is retracted once enough loop runs went by, and
 * the adapter counts none itself: {@link HypothesisSettings} carries the
 * limit and a reader answering the counts. The reader is called only when
 * both settings are given, the limit is not `disabled`, and the held set
 * holds a hypothesis not yet retracted, so an ordinary push never opens
 * the store behind it. It is asked once, for every such hypothesis. A
 * reader that throws, or that does not answer one whole number from 0 per
 * instant, throws the push's refusal, before anything is written.
 *
 * ## The log
 *
 * No incoming record causes a retraction, so {@link retractionLines}
 * writes a line for each, after the payload's: the push's `source_id`, the
 * rule `hypothesis-retracted`, the record as it was held in `incoming`, its
 * id in `produced`, and nothing in `discarded`.
 *
 * Nothing here opens a file or changes a value passed in.
 */
import type { DescribedInstinctRecord } from './held.js';
import type { MergeOptions } from '../../learning/index.js';
import type { InstinctRecord, MergeResult } from '@open-tomato/rafa/ports';

import { describeValue, messageOf } from '@open-tomato/rafa/core/config/sections';

/** When a hypothesis nothing matched is retracted. With either field left out, none is. */
export interface HypothesisSettings {
  /** How many loop runs a hypothesis may wait, 1 or more, or `disabled`: `learning.hypothesis.retractAfter`. */
  readonly retractAfter?: MergeOptions['retractAfter'];
  /** How many loop runs went by since each ISO 8601 instant, in the order handed. See the module note. */
  readonly elapsedSince?: (instants: readonly string[]) => readonly number[];
}

/** One push-log line a retraction leaves. */
export interface RetractionLine {
  readonly source_id: string;
  readonly rule: 'hypothesis-retracted';
  /** The record as it was held before the push. */
  readonly incoming: InstinctRecord;
  readonly produced: readonly string[];
  readonly discarded: readonly string[];
}

/** Whether `record` is a hypothesis that may still be retracted. */
function isWaiting(record: InstinctRecord): boolean {
  return record.hypothesis !== undefined && record.status !== 'retracted';
}

/** The count of each of `waiting`, by id. Throws when the reader does, or answers no count for one. */
function countsById(
  waiting: readonly InstinctRecord[],
  elapsedSince: NonNullable<HypothesisSettings['elapsedSince']>,
): ReadonlyMap<string, number> {
  const counts = elapsedSince(waiting.map((record) => record.created_at));
  if (counts.length !== waiting.length) {
    throw new Error(`${counts.length} counts were answered for ${waiting.length} hypotheses`);
  }
  const bad = counts.findIndex((count) => !Number.isSafeInteger(count) || count < 0);
  if (bad !== -1) {
    throw new Error(`${describeValue(counts[bad])} was answered, expected a whole number from 0`);
  }
  return new Map(waiting.map((record, index) => [record.id, counts[index]!]));
}

/**
 * What a push hands `merge` about hypotheses. See the module note.
 *
 * @param held - the held set, as the library reads it.
 * @param pushed - the payload's records, each `description` as pushed.
 * @param settings - the limit and the reader.
 * @param refusal - what a push refusal opens with.
 */
export function hypothesisOptions(
  held: readonly InstinctRecord[],
  pushed: readonly DescribedInstinctRecord[],
  settings: HypothesisSettings,
  refusal: string,
): MergeOptions {
  const taskReports = new Set(pushed
    .filter((record) => record.description?.source === 'task-report')
    .map((record) => record.id));
  const { retractAfter, elapsedSince } = settings;
  const waiting = held.filter(isWaiting);
  if (retractAfter === undefined || retractAfter === 'disabled' || elapsedSince === undefined || waiting.length === 0) {
    return { taskReports };
  }
  try {
    return { taskReports, retractAfter, elapsed: countsById(waiting, elapsedSince) };
  } catch (error) {
    throw new Error(
      `${refusal}: the loop runs since each held hypothesis could not be counted: ${messageOf(error)}`,
      { cause: error },
    );
  }
}

/**
 * One line per hypothesis `result` retracted, in its order; none when it
 * retracted none. See the module note.
 *
 * @param sourceId - the push's `source_id`.
 * @param before - the held set the push merged against.
 * @param result - what the merge answered.
 */
export function retractionLines(
  sourceId: string,
  before: readonly InstinctRecord[],
  result: MergeResult,
): RetractionLine[] {
  const waiting = new Map(before.filter(isWaiting).map((record) => [record.id, record]));
  return (result.retracted ?? []).map((record) => ({
    source_id: sourceId,
    rule: 'hypothesis-retracted',
    // Only a waiting record of the held set is ever retracted.
    incoming: waiting.get(record.id)!,
    produced: [record.id],
    discarded: [],
  }));
}
