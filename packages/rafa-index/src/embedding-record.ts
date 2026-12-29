/**
 * The embedding record: the four fields an index's vectors are made
 * under, `model`, `hash`, `dimension` and `precision`. An
 * {@link IndexEmbedder} answers its `dimension` alone, so a connector is
 * handed the record beside it, and {@link checkEmbeddingRecord} holds the
 * two to one dimension.
 *
 * Vectors of two records are not one space, so whoever holds two records
 * compares all four fields ({@link sameEmbeddingRecord}) and names both in
 * a refusal ({@link describeEmbeddingRecord}). Where a record is kept is
 * each connector's own.
 */
import type { IndexEmbedder } from './rebuild.js';

/** How a build stores its vectors: 2-byte floats under `half`, 4-byte floats under `full`. */
export type EmbeddingPrecision = 'half' | 'full';

/** Every {@link EmbeddingPrecision}. */
export const EMBEDDING_PRECISIONS: readonly EmbeddingPrecision[] = Object.freeze(['half', 'full']);

/** The four fields an index's vectors are made under. */
export interface EmbeddingRecord {
  /** The model the hub embeds text with: `hub.index.embedding.model`. */
  readonly model: string;
  /** The hash of the model's weights, an install fact. */
  readonly hash: string;
  /** The length of every vector the model answers, an install fact. */
  readonly dimension: number;
  /** How the build stores each vector: `hub.index.embedding.precision`. */
  readonly precision: EmbeddingPrecision;
}

/** The record as a refusal names it: `model <m>, hash <h>, dimension <d>, precision <p>`. */
export function describeEmbeddingRecord(record: EmbeddingRecord): string {
  return `model ${record.model}, hash ${record.hash}, dimension ${String(record.dimension)}, precision ${record.precision}`;
}

/** Whether `a` and `b` hold the same four fields. */
export function sameEmbeddingRecord(a: EmbeddingRecord, b: EmbeddingRecord): boolean {
  return a.model === b.model && a.hash === b.hash && a.dimension === b.dimension && a.precision === b.precision;
}

/** Whether `value` is text with something in it and no white space at either end. */
function isName(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.trim() === value;
}

/**
 * `record`, frozen, refused with a `TypeError` naming the field when one
 * is not what the record holds, when it is missing while `embedder` is
 * given, and when its dimension is not the embedder's.
 */
export function checkEmbeddingRecord(record: EmbeddingRecord | undefined, embedder: IndexEmbedder): EmbeddingRecord {
  if (record === undefined) {
    throw new TypeError('hub index: an embedder is given with no embedding record (model, hash, dimension, precision); give the record its vectors are made under');
  }
  const { model, hash, dimension, precision } = record;
  if (!isName(model)) throw new TypeError(`hub index: the embedding record's model ${JSON.stringify(model)} is no model name`);
  if (!isName(hash)) throw new TypeError(`hub index: the embedding record's hash ${JSON.stringify(hash)} is no hash`);
  if (!Number.isInteger(dimension) || dimension < 1) {
    throw new TypeError(`hub index: the embedding record's dimension ${String(dimension)} is no whole number above 0`);
  }
  if (!EMBEDDING_PRECISIONS.includes(precision)) {
    throw new TypeError(`hub index: the embedding record's precision ${String(precision)} is neither half nor full`);
  }
  if (dimension !== embedder.dimension) {
    throw new TypeError(`hub index: the embedding record's dimension is ${String(dimension)}, its embedder's ${String(embedder.dimension)}`);
  }
  return Object.freeze({ model, hash, dimension, precision });
}
