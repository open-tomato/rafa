/**
 * The file-free helpers of the hub index contract suite
 * (`index-contract.ts`): a hit's key, a refusal's message, and the shape
 * a search answer is held to. None reads a file or a database, so a
 * connector with no files (Postgres) runs them as the SQLite one does;
 * what the suite reads of a connector's storage it reads through the
 * probe the run is handed.
 */
import type { IndexSearchHit, IndexSearchResult } from './port.js';
import type { WireRow } from '@open-tomato/rafa/store';

/** The keys a hit, its origin and a search answer hold, and nothing else. */
const HIT_KEYS: readonly string[] = ['date', 'kind', 'origin', 'score', 'table', 'text'];
const ORIGIN_KEYS: readonly string[] = ['originSeq', 'originStore'];
const RESULT_KEYS: readonly string[] = ['build', 'hits'];

/** What a hit's `kind` may be, one for each quotable table. */
const HIT_KINDS: readonly string[] = ['finding', 'bug', 'change', 'blocker'];

/** The columns of a pushed row a hit answers beside its quoted text: its origin and its date. */
const ANSWERED_COLUMNS: readonly string[] = ['origin_store', 'origin_seq', 'collected_at'];

/** A hit's key as one string: `table:store/seq`. */
export function keyOf(hit: IndexSearchHit): string {
  return `${hit.table}:${hit.origin.originStore}/${String(hit.origin.originSeq)}`;
}

/** The keys of `hits`, sorted. */
export function keysOf(hits: readonly IndexSearchHit[]): string[] {
  return hits.map(keyOf).sort();
}

/** What a rejected call rejected with, as a message. */
export async function refusal(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => null, (thrown: unknown) => thrown);
  if (!(error instanceof Error)) throw new Error('hub index contract: the call did not reject');
  return error.message;
}

/** Whether `value` is a plain record whose own keys are exactly `keys`, frozen. */
export function frozenWithKeys(value: object, keys: readonly string[]): boolean {
  return Object.isFrozen(value) && Object.keys(value).sort()
    .join() === [...keys].sort().join();
}

/**
 * Whether a search answer holds nothing but the name of the build it was
 * read from and frozen records of a hit's six
 * fields: the table, the origin pair, the score, the text, the kind and
 * the date. A date is a string here, since every row the suite pushes
 * holds one, and so is the build, since every index the suite searches is
 * one its connector made.
 */
export function holdsOnlyHitFields(answer: IndexSearchResult): boolean {
  return frozenWithKeys(answer, RESULT_KEYS)
    && typeof answer.build === 'string'
    && answer.build !== ''
    && Object.isFrozen(answer.hits)
    && answer.hits.every((hit) => frozenWithKeys(hit, HIT_KEYS)
      && frozenWithKeys(hit.origin, ORIGIN_KEYS)
      && typeof hit.table === 'string'
      && typeof hit.origin.originStore === 'string'
      && Number.isInteger(hit.origin.originSeq)
      && typeof hit.score === 'number'
      && Number.isFinite(hit.score)
      && typeof hit.text === 'string'
      && hit.text !== ''
      && HIT_KINDS.includes(hit.kind)
      && typeof hit.date === 'string');
}

/** The text of each column of `row` no hit may answer: every text column but `quoted`, the origin and the date. */
export function unquotedTexts(row: WireRow, quoted: readonly string[]): readonly string[] {
  return Object.entries(row)
    .filter(([column]) => !quoted.includes(column) && !ANSWERED_COLUMNS.includes(column))
    .flatMap(([, value]) => (typeof value === 'string'
      ? [value]
      : []));
}
