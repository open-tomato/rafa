/**
 * The embedding record: the four fields a project's vectors are made
 * under, `model`, `hash`, `dimension` and `precision`, kept in the
 * project's store metadata (`hub_store_meta`, `schema.ts`), all four set
 * or none.
 *
 * ## Where it comes from
 *
 * `rafa-index`'s embedder answers its `dimension` alone, so the connector
 * is handed the record beside it (`checkEmbeddingRecord` holds the two
 * to one dimension). The record's type and the functions that read it
 * alone are `rafa-index`'s, since both connectors need them, and are
 * re-exported here. `model` and `hash` name the model and its
 * weights, `dimension` the length of every vector, and `precision` how
 * the build stores them.
 *
 * ## The column it chooses
 *
 * {@link vectorColumnOf} reads the column from the record's precision:
 * `halfvec` (2-byte floats) under `half`, `vector` (4-byte floats) under
 * `full`, each with the HNSW operator class of its cosine distance. A
 * build makes its vector column and its HNSW index from it
 * (`index-build.ts`).
 *
 * ## One record per project
 *
 * Every vector the project's index holds was made under the record its
 * metadata holds, since vectors of two models, two widths or two
 * precisions are not one space and an HNSW index over them answers
 * nearest neighbours that are not. {@link claimEmbeddingRecord} runs
 * inside a rebuild's transaction before any vector is written: with no
 * record stored it writes the given one, under the stored one it lets
 * the write go, and under another it refuses with
 * {@link EmbeddingRecordMismatch}, naming both records, before anything
 * is touched. A rebuild with no embedder writes no vector, reads no
 * record and leaves the stored one as it is.
 *
 * ## Another record
 *
 * A hub opened under another record than the one a served project's
 * metadata holds re-embeds that project (`reembed-job.ts`), every served
 * project whose schema is there at open each in a job of its own, as it
 * does one whose serving build holds no vectors: its build is made under
 * the configured record and, in the transaction that swaps it in, writes
 * it over the stored one, or where none is stored, with
 * {@link replaceEmbeddingRecord}, so the record and the vectors the
 * serving build holds change in one commit. A rebuild of such a project
 * waits for its job, so it is not refused with
 * {@link EmbeddingRecordMismatch}; the refusal stays for a vector write
 * the open did not see coming, such as another hub's on the same
 * database under another record.
 *
 * The rebuild's `SHARE ROW EXCLUSIVE` lock on the serving pointer makes
 * two rebuilds of one project run one after the other, and a rebuild,
 * the re-embed's included, is the only writer of the record, so the read
 * and the write of the claim need no lock of their own.
 *
 * Nothing here is exported from the package's entry but the record's
 * type: the claim takes a Drizzle transaction, which the leak rule keeps
 * inside the connector.
 */
import type { HubTransaction } from './hub-tables.js';
import type { EmbeddingPrecision, EmbeddingRecord } from '@open-tomato/rafa-index';

import { describeEmbeddingRecord, IndexRebuildRefusal, sameEmbeddingRecord } from '@open-tomato/rafa-index';
import { eq } from 'drizzle-orm';

import { hubStoreMeta } from './schema.js';

export type { EmbeddingPrecision, EmbeddingRecord } from '@open-tomato/rafa-index';
export { checkEmbeddingRecord, describeEmbeddingRecord, EMBEDDING_PRECISIONS, sameEmbeddingRecord } from '@open-tomato/rafa-index';

/** The column type a precision's vectors take and the HNSW operator class of its cosine distance. */
export interface VectorColumn {
  /** pgvector's type, `halfvec` or `vector`. */
  readonly type: 'halfvec' | 'vector';
  /** The HNSW operator class of the type's cosine distance. */
  readonly ops: 'halfvec_cosine_ops' | 'vector_cosine_ops';
}

/** The column of each precision. */
export const VECTOR_COLUMNS: Readonly<Record<EmbeddingPrecision, VectorColumn>> = Object.freeze({
  half: Object.freeze({ type: 'halfvec', ops: 'halfvec_cosine_ops' }),
  full: Object.freeze({ type: 'vector', ops: 'vector_cosine_ops' }),
});

/** A vector write under another record than the one the project's store metadata holds. */
export class EmbeddingRecordMismatch extends IndexRebuildRefusal {
  /** The record the project's store metadata holds. */
  readonly stored: EmbeddingRecord;
  /** The record the refused write was made under. */
  readonly given: EmbeddingRecord;

  constructor(project: string, stored: EmbeddingRecord, given: EmbeddingRecord) {
    super(
      `hub postgres: a vector write under the embedding record (${describeEmbeddingRecord(given)}) is refused: `
      + `project ${project}'s store metadata records (${describeEmbeddingRecord(stored)}), and vectors of two records `
      + 'are no one space for one index. Nothing was written',
    );
    this.name = 'EmbeddingRecordMismatch';
    this.stored = stored;
    this.given = given;
  }
}

/** The column `record`'s precision chooses: `halfvec` under `half`, `vector` under `full`. */
export function vectorColumnOf(record: EmbeddingRecord): VectorColumn {
  return VECTOR_COLUMNS[record.precision];
}

/** The four embedding columns of a row, as `hub_store_meta` and `hub_index_builds` each hold them. */
export interface EmbeddingColumns {
  readonly model: string | null;
  readonly hash: string | null;
  readonly dimension: number | null;
  readonly precision: string | null;
}

/** The record `columns` hold, `null` when any is NULL; a precision neither half nor full is refused, naming `holder`. */
export function embeddingRecordOf(holder: string, columns: EmbeddingColumns): EmbeddingRecord | null {
  const { model, hash, dimension, precision } = columns;
  if (model === null || hash === null || dimension === null || precision === null) return null;
  if (precision !== 'half' && precision !== 'full') {
    throw new Error(`hub postgres: ${holder} records the precision ${precision}, neither half nor full`);
  }
  return Object.freeze({ model, hash, dimension: Number(dimension), precision });
}

/** The record the project's store metadata holds, `null` while it holds none; `tx` runs in the project's schema. */
export async function readEmbeddingRecord(tx: HubTransaction): Promise<EmbeddingRecord | null> {
  const [row] = await tx
    .select({
      model: hubStoreMeta.embeddingModel,
      hash: hubStoreMeta.embeddingHash,
      dimension: hubStoreMeta.embeddingDimension,
      precision: hubStoreMeta.embeddingPrecision,
    })
    .from(hubStoreMeta)
    .where(eq(hubStoreMeta.id, 1));
  return row === undefined
    ? null
    : embeddingRecordOf('the store metadata', row);
}

/** Writes `record` into the project's store metadata row, which the store wrote at open; `tx` runs in the project's schema. */
export async function writeEmbeddingRecord(tx: HubTransaction, record: EmbeddingRecord): Promise<void> {
  const written = await tx
    .update(hubStoreMeta)
    .set({
      embeddingModel: record.model,
      embeddingHash: record.hash,
      embeddingDimension: record.dimension,
      embeddingPrecision: record.precision,
    })
    .where(eq(hubStoreMeta.id, 1))
    .returning({ id: hubStoreMeta.id });
  if (written.length !== 1) {
    throw new Error('hub postgres: the project\'s schema holds no store metadata row to record the embedding record in');
  }
}

/**
 * Lets a vector write under `given` go: records it when the project's
 * metadata holds no record, passes under the same record, and refuses
 * under another with {@link EmbeddingRecordMismatch}; answers whether
 * it wrote. See the module note.
 */
export async function claimEmbeddingRecord(tx: HubTransaction, project: string, given: EmbeddingRecord): Promise<boolean> {
  const stored = await readEmbeddingRecord(tx);
  if (stored === null) {
    await writeEmbeddingRecord(tx, given);
    return true;
  }
  if (!sameEmbeddingRecord(stored, given)) throw new EmbeddingRecordMismatch(project, stored, given);
  return false;
}

/**
 * Writes `given` over the record the project's metadata holds, which a
 * re-embed's build does as it swaps in vectors made under `given`;
 * answers the record it replaced, `null` when none was stored.
 */
export async function replaceEmbeddingRecord(tx: HubTransaction, given: EmbeddingRecord): Promise<EmbeddingRecord | null> {
  const stored = await readEmbeddingRecord(tx);
  await writeEmbeddingRecord(tx, given);
  return stored;
}
