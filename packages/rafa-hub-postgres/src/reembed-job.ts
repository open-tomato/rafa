/**
 * The re-embed job beside the connector: when the hub opens with an
 * embedder over a served project whose serving build's vectors are no
 * space for the configured embedder's, the connector holds `vector` off
 * for that project, its why {@link reembeddingWhy}, and
 * {@link runReembedJob} builds the project's index again from its rows'
 * text. {@link reembedNeedOf} reads whether a project needs one: its
 * store metadata holds another embedding record than the configured one,
 * or its serving build holds no vectors, as one built while the hub had
 * no embedder holds none.
 *
 * ## What it does
 *
 * The job is one rebuild (`index-build.ts`) under the configured
 * embedder and record, with `replaceRecord`, which always starts from
 * zero: it copies nothing of the serving build, fills a new build schema
 * from the row tables, embeds every body and makes its HNSW index, all
 * inside the rebuild's transaction, while the serving build goes on
 * answering `fts` searches. Then, in that transaction, it writes the
 * configured record over the stored one, or where none is stored, and
 * swaps the new build in, so the record and the vectors change in one
 * commit. The build is named, recorded and pruned after as any other is
 * (`index-builds.ts`): the one it replaced is held until it is pruned,
 * and a rollback to it is refused once another record is stored. The connector then measures the project's vector answer again
 * with nothing held back, and `vector` turns `true` once no project's
 * job holds it.
 *
 * It is never part of a push: a push writes the row tables alone, and
 * the job reads them at one point of their history, as every rebuild
 * does. A `rebuild` of the project asked while it runs waits for it to
 * settle, then runs under what the connector measured after it.
 *
 * ## How it ends
 *
 * The job settles with a {@link ReembedOutcome} and never rejects:
 *
 *   - `swapped`: the new build serves and the configured record is
 *     stored;
 *   - `failed`: the build was refused or failed, so nothing changed: the
 *     old build serves `fts`, the stored record stays, and `vector` stays
 *     `false`, its why {@link reembedFailedWhy}, naming the failure, until
 *     the hub opens again;
 *   - `closed`: the connector was closed under it. Closing the client
 *     waits for the job's transaction rather than cutting it (measured,
 *     `reembed-job.test.ts`), so the job looks for the close itself,
 *     before each batch it hands the embedder and before the swap, and
 *     throws, which rolls the build back with nothing changed; the next
 *     open starts it again.
 *
 * The connector reads the need of every served project whose schema is
 * there at open, and starts one job for each project that needs one,
 * each settling with its own outcome. A project whose schema is made
 * later holds no record and no build, so its first rebuild claims the
 * configured record (`embedding-record.ts`).
 *
 * Nothing here is exported from the package's entry but the outcome's
 * type: the job takes the Drizzle database, which the leak rule keeps
 * inside the connector.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { ProjectSchema } from './hub-projects.js';
import type { HubDatabase, HubTransaction } from './hub-tables.js';
import type { IndexEmbedder } from '@open-tomato/rafa-index';

import { sql } from 'drizzle-orm';

import { describeEmbeddingRecord, readEmbeddingRecord, sameEmbeddingRecord } from './embedding-record.js';
import { inProjectSchema } from './hub-tables.js';
import { BUILD_META_TABLE, rebuildProjectIndex } from './index-build.js';
import { quoted, servingBuild } from './index-builds.js';

/** The fields every outcome of a re-embed carries. */
interface ReembedOutcomeOf<S extends string> {
  /** How the job ended. */
  readonly state: S;
  /** The project it re-embedded. */
  readonly project: string;
  /** The record the project's store metadata held when the hub opened, `null` when it held none. */
  readonly stored: EmbeddingRecord | null;
  /** The configured record the job embedded under. */
  readonly record: EmbeddingRecord;
}

/** How a re-embed ended; see the module note. */
export type ReembedOutcome =
  | ReembedOutcomeOf<'swapped'> & {
    /** The vectors the new serving build holds. */
    readonly vectors: number;
  }
  | ReembedOutcomeOf<'failed'> & {
    /** What refused or failed the build. */
    readonly error: Error;
  }
  | ReembedOutcomeOf<'closed'>;

/** What one re-embed is handed. */
export interface ReembedJobOptions {
  /** The connector's Drizzle database. */
  readonly db: HubDatabase;
  /** The project to re-embed. */
  readonly place: ProjectSchema;
  /** The clock the build's stamp is read from. */
  readonly now: () => Date;
  /** The configured embedder. */
  readonly embedder: IndexEmbedder;
  /** The configured record, which the job stores. */
  readonly record: EmbeddingRecord;
  /** The record the project's store metadata held when the hub opened, `null` when it held none. */
  readonly stored: EmbeddingRecord | null;
  /** How many named builds of the project to keep, the job's included; every one when `null` or left out. */
  readonly keepBuilds?: number | null;
  /** Whether the connector was closed, which makes a failure a `closed` outcome. */
  readonly isClosed: () => boolean;
}

/**
 * Why `vector` is off for the project while the job runs: naming both
 * records when the stored one is another than the configured one, else
 * the configured one and the serving build that holds no vectors.
 */
export function reembeddingWhy(stored: EmbeddingRecord | null, record: EmbeddingRecord): string {
  const configured = `re-embedding from text under the configured embedding record (${describeEmbeddingRecord(record)}), `;
  return stored !== null && !sameEmbeddingRecord(stored, record)
    ? `${configured}the stored one being (${describeEmbeddingRecord(stored)})`
    : `${configured}the serving build holding no vectors`;
}

/** Why `vector` stays off once the job failed, naming the configured record and the failure. */
export function reembedFailedWhy(record: EmbeddingRecord, error: Error): string {
  return `the re-embed under the configured embedding record (${describeEmbeddingRecord(record)}) failed: ${error.message}; `
    + 'the stored record and its build stay until the hub opens again';
}

/** What a project that needs a re-embed is re-embedded over: the record its store metadata holds, `null` when it holds none. */
export interface ReembedNeed {
  readonly stored: EmbeddingRecord | null;
}

/** Whether `build`'s metadata records the dimension of vectors it holds, which a build made with no embedder leaves null. */
async function holdsVectors(tx: HubTransaction, build: string): Promise<boolean> {
  const [meta] = await tx.execute<{ dimension: number | null }>(
    sql.raw(`SELECT dimension FROM ${quoted(build)}.${quoted(BUILD_META_TABLE)} WHERE id = 1`),
  );
  return meta !== undefined && meta.dimension !== null;
}

/**
 * What `place` is re-embedded over under `record`, read in one
 * transaction: needed when its store metadata holds another record, or
 * when its serving build holds no vectors; `null` when it holds `record`
 * or none and its serving build holds vectors, or when no build serves
 * it, which its first build embeds.
 */
export async function reembedNeedOf(db: HubDatabase, place: ProjectSchema, record: EmbeddingRecord): Promise<ReembedNeed | null> {
  return inProjectSchema(db, place.schema, async (tx) => {
    const stored = await readEmbeddingRecord(tx);
    if (stored !== null && !sameEmbeddingRecord(stored, record)) return Object.freeze({ stored });
    const build = await servingBuild(tx);
    if (build === null || await holdsVectors(tx, build.schema)) return null;
    return Object.freeze({ stored });
  });
}

/** Re-embeds `place`'s index under the configured record and swaps it in; settles with its outcome, never rejecting. */
export async function runReembedJob(options: ReembedJobOptions): Promise<ReembedOutcome> {
  const { db, embedder, isClosed, keepBuilds, now, place, record, stored } = options;
  const of = { project: place.id, stored, record };
  const stopIfClosed = (): void => {
    if (isClosed()) throw new Error('hub postgres: the connector was closed under the re-embed');
  };
  const stopping: IndexEmbedder = {
    dimension: embedder.dimension,
    embed: async (texts) => {
      stopIfClosed();
      return embedder.embed(texts);
    },
  };
  try {
    const { result } = await rebuildProjectIndex({
      db,
      place,
      request: { project: place.id },
      now,
      embedder: stopping,
      record,
      replaceRecord: true,
      keepBuilds,
      hooks: { beforeSwap: stopIfClosed },
    });
    return Object.freeze({ state: 'swapped', ...of, vectors: result.vectors });
  } catch (error) {
    if (isClosed()) return Object.freeze({ state: 'closed', ...of });
    const failure = error instanceof Error
      ? error
      : new Error(String(error));
    return Object.freeze({ state: 'failed', ...of, error: failure });
  }
}
