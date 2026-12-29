/**
 * The connector's index rebuild: {@link rebuildProjectIndex} builds one
 * project's index as a build schema of its own and repoints the project
 * at it, dropping the build it served before.
 *
 * ## A build is a schema
 *
 * The index never sits on the row tables. `pg_search` allows one BM25
 * index per table ("a relation may only have one ParadeDB index"), so a
 * rebuild beside the serving index needs tables of its own, and an index
 * on the row tables would be one a later fold of the rows could not
 * apply. Each build is the schema `index_<project>_<build>`
 * ({@link buildSchemaName}): `<project>` the project's id lower-cased,
 * `default` on a single-project hub, and `<build>` a random tail of
 * {@link BUILD_ID_LENGTH} hex digits, so a 40-character project id still
 * makes a name within Postgres's 63. It holds:
 *
 *   - a table of quoted rows for each wire table core's registry,
 *     `QUOTABLE_ROWS`, holds a quotable entry for and the project's schema
 *     holds, by the same name, in `WIRE_TABLES` order; see below. An
 *     unquotable table makes none;
 *   - the BM25 index (`pg_search`) of each such table, `<table>_bm25`,
 *     over `seq`, its key field, and the body;
 *   - with an embedder, {@link EMBEDDING_COLUMN} on each such table, one
 *     vector per row embedded from its body, and its HNSW index (`pgvector`),
 *     `<table>_hnsw`, by cosine distance, the column chosen from the
 *     embedding record's precision (`embedding-record.ts`): `halfvec`
 *     under `half`, `vector` under `full`;
 *   - a copy of `ref_links` when the project's schema holds one, which
 *     `links` walks, with no index;
 *   - {@link BUILD_META_TABLE}, one row: the project the request named, the
 *     stamp, when it was built, and the dimension and precision of its
 *     vectors (both null with no embedder).
 *
 * ## The quoted rows
 *
 * Each row of a quotable table is read by its entry's columns and handed
 * to core's `quoteOf`, which holds every row rule: this module restates
 * none, in SQL or in code. A row it answers nothing for is left out, and
 * one with no origin pair, which no search could name, is never read. A
 * row kept is written as its `seq`, its origin pair, the text answered
 * ({@link BODY_COLUMN}), its entry's kind ({@link KIND_COLUMN}), its date
 * column as stored ({@link DATE_COLUMN}) and the key core's `strippedText`
 * answers for the text ({@link KEY_COLUMN}), and as no other column of the
 * row, {@link INSERT_BATCH} rows to a statement. A row table lacking a
 * column its entry names fails the rebuild with Postgres's own error,
 * which names it.
 *
 * ## The embedding record
 *
 * An embedder comes with the embedding record its vectors are made under
 * (`model`, `hash`, `dimension`, `precision`). Once the rebuild holds its
 * lock, and before it makes the build's schema, it claims the record in
 * the project's store metadata (`claimEmbeddingRecord`): the first
 * vector build writes it, a build under the same record goes on, and a
 * build under another is refused naming both records, with nothing
 * changed. A build with no embedder leaves the stored record as it is.
 *
 * A re-embed's build (`reembed-job.ts`, `replaceRecord`) claims nothing
 * at the start: it is made under the configured record while another is
 * stored, and writes the configured one over it once the build is filled
 * and indexed, just before the swap, in the same transaction, so the
 * record and the serving build's vectors change in one commit and a
 * failed build leaves both as they were.
 *
 * ## The serving build and the swap
 *
 * The project's schema holds the pointer, `hub_index_serving`
 * (`schema.ts`): one row naming the serving build, none before the first
 * rebuild. The rebuild runs in one repeatable-read transaction, so every
 * row table is read at one point of its history: it makes the build's
 * schema, quotes, embeds and indexes, then locks the pointer table `IN
 * EXCLUSIVE MODE`, repoints it at the new build and drops the old build's
 * schema.
 * Nothing of the build is seen before that transaction commits, so no
 * query reads its tables while their indexes are built, and a rebuild
 * that fails anywhere, or whose process dies, leaves the serving build
 * and the pointer as they were and no schema of its own behind.
 *
 * A reader reads the pointer with {@link servingBuild}, which locks the
 * row `FOR SHARE`, and so the table `IN ROW SHARE MODE`, and queries the
 * build in the same transaction. The swap's `EXCLUSIVE` lock waits for
 * every reader holding the old pointer, and a reader arriving once it
 * waits queues behind it, then reads the pointer the swap committed, so
 * the old build is never dropped under a reader. The transaction must be
 * read-write: Postgres refuses `FOR SHARE` in a read-only one.
 *
 * The swap takes a table lock because a row lock does not queue: a
 * reader's `FOR SHARE` joins the others holding the row ahead of a
 * waiting `FOR UPDATE`, so readers that keep overlapping hold a swap off
 * for as long as they do (measured, `index-rebuild-live.test.ts`).
 *
 * Two rebuilds of one project, from this hub or another on the same
 * database, run one after the other: each opens its transaction with
 * `LOCK TABLE hub_index_serving IN SHARE ROW EXCLUSIVE MODE`, which
 * conflicts with itself and not with a reader's `FOR SHARE`, so readers
 * go on while the build is made. A `LOCK` takes no snapshot, so the later
 * rebuild's snapshot is taken once the earlier one has committed, and it
 * reads the earlier one's swap.
 *
 * ## A build of the old shape
 *
 * A build made before its tables held a row's kind, date and collapse key
 * has a body column and lacks those three ({@link isOldBuild}). The open
 * builds the first project's again (`hub-connector.ts`), and a search
 * refuses another project's (`index-search.ts`). A build with no table of
 * quoted rows is not one: it holds no text a hit could be answered from.
 *
 * ## Refusals
 *
 * Refused with `rafa-index`'s `IndexRebuildRefusal` before anything is
 * touched: a `vector`-scoped rebuild with no embedder, naming `fts`, and
 * an embedder dimension the HNSW index cannot take
 * ({@link HNSW_MAX_DIMENSION}). Refused with a `TypeError` before
 * anything is touched: an embedder with no embedding record, or with one
 * whose dimension is not its own. Refused inside the build, so nothing
 * changes: a record other than the one the store metadata holds
 * (`EmbeddingRecordMismatch`, an `IndexRebuildRefusal`), an embedder
 * answering another count of vectors than bodies, or a vector of another
 * length than its dimension, and a row table holding a column named as
 * the build's own.
 *
 * Nothing here is exported from the package's entry: it takes the
 * `Bun.sql` client and the Drizzle database, which the leak rule keeps
 * inside the connector.
 */
import type { EmbeddingPrecision, EmbeddingRecord } from './embedding-record.js';
import type { ProjectSchema } from './hub-projects.js';
import type { HubDatabase, HubTransaction } from './hub-tables.js';
import type { QuotableTable } from '@open-tomato/rafa/store/quotable-rows';
import type { IndexRebuildRequest, IndexRebuildResult } from '@open-tomato/rafa-hub-port';
import type { IndexEmbedder } from '@open-tomato/rafa-index';

import { randomUUID } from 'node:crypto';

import { QUOTABLE_ROWS, quoteOf } from '@open-tomato/rafa/store/quotable-rows';
import { strippedText } from '@open-tomato/rafa/triage/bug-key';
import { IndexRebuildRefusal, NO_EMBEDDER } from '@open-tomato/rafa-index';
import { eq, sql } from 'drizzle-orm';

import {
  checkEmbeddingRecord,
  claimEmbeddingRecord,
  EMBEDDING_PRECISIONS,
  replaceEmbeddingRecord,
  VECTOR_COLUMNS,
  vectorColumnOf,
} from './embedding-record.js';
import { inProjectSchema } from './hub-tables.js';
import { SCHEMA_NAME } from './migrator.js';
import { hubIndexServing, WIRE_TABLES } from './schema.js';

export type { EmbeddingPrecision } from './embedding-record.js';
export { EMBEDDING_PRECISIONS } from './embedding-record.js';

/** The opening of every build schema's name. */
export const BUILD_SCHEMA_PREFIX = 'index_';

/** The hex digits of a build's random tail. */
export const BUILD_ID_LENGTH = 12;

/** The column each table of quoted rows holds its row's text in. */
export const BODY_COLUMN = 'index_body';

/** The column each table of quoted rows holds what a reader calls its row in, such as `finding`. */
export const KIND_COLUMN = 'index_kind';

/** The column each table of quoted rows holds its row's date in, as stored. */
export const DATE_COLUMN = 'index_date';

/** The column each table of quoted rows holds the key its row's text collapses on in. */
export const KEY_COLUMN = 'index_collapse_key';

/** The column each table of quoted rows holds its row's vector in, with an embedder. */
export const EMBEDDING_COLUMN = 'index_embedding';

/** The build's one-row metadata table. */
export const BUILD_META_TABLE = 'index_meta';

/** The link table a build copies when the project's schema holds it. */
export const LINKS_TABLE = 'ref_links';

/** How many quoted rows one `INSERT` of a build writes. */
export const INSERT_BATCH = 500;

/** How many bodies one call of the embedder is handed, as `rafa-index`'s rebuild hands them. */
export const EMBED_BATCH = 64;

/** The most dimensions pgvector's HNSW index takes on a column of each precision. */
export const HNSW_MAX_DIMENSION: Readonly<Record<EmbeddingPrecision, number>> = Object.freeze({ half: 4000, full: 2000 });

/** pgvector's name in `pg_extension`. */
const VECTOR_EXTENSION = 'vector';

/** The columns naming a row: the hub's cursor, the BM25 index's key field, and the origin pair. */
const ROW_KEY: readonly string[] = Object.freeze(['seq', 'origin_store', 'origin_seq']);

/** The columns a build adds to a row's key, which no row table may name. */
const OWN_COLUMNS: readonly string[] = Object.freeze([BODY_COLUMN, KIND_COLUMN, DATE_COLUMN, KEY_COLUMN, EMBEDDING_COLUMN]);

/** A table of quoted rows' columns and types, which each batch of rows is read back by too. */
const QUOTED_COLUMNS = `seq bigint, origin_store text, origin_seq bigint, ${BODY_COLUMN} text, ${KIND_COLUMN} text, ${DATE_COLUMN} text, ${KEY_COLUMN} text`;

/** The build a project's searches read: its schema and stamp. */
export interface ServingBuild {
  /** The build's schema, `index_<project>_<build>`. */
  readonly schema: string;
  /** The stamp its rebuild recorded. */
  readonly stamp: string;
}

/** A test's hook inside the rebuild's transaction. */
export interface IndexBuildHooks {
  /** Runs once the build is filled and indexed, before the pointer is locked against readers; a throw rolls the whole build back. */
  readonly beforeSwap?: (schema: string) => void | Promise<void>;
}

/** What one rebuild of a project's index is handed. */
export interface IndexBuildOptions {
  /** The connector's Drizzle database, the rebuild's transaction taken on it. */
  readonly db: HubDatabase;
  /** The project's schema, migrated and recorded by the store. */
  readonly place: ProjectSchema;
  /** The request: the project recorded in the build's metadata, and the scope. */
  readonly request: IndexRebuildRequest;
  /** The clock the stamp and the build time are read from. */
  readonly now: () => Date;
  /** The embedder; without one the build holds no vector and no HNSW index. */
  readonly embedder?: IndexEmbedder;
  /** The embedding record the embedder's vectors are made under, its precision choosing the column; required with an embedder, read only with one. */
  readonly record?: EmbeddingRecord;
  /** Writes `record` over the stored one as the build swaps in, in place of the claim; a re-embed's build. Read only with an embedder. */
  readonly replaceRecord?: boolean;
  /** Why vector search is off, which a build with no embedder answers and a `vector` rebuild is refused naming; `NO_EMBEDDER` when left out. */
  readonly vectorOff?: string;
  /** The test hooks. */
  readonly hooks?: IndexBuildHooks;
}

/** What a rebuild that swapped its build in answers: the port's result, and the build's schema for the connector. */
export interface IndexBuild {
  /** The new serving build's schema. */
  readonly schema: string;
  /** The port's answer, frozen. */
  readonly result: IndexRebuildResult;
}

/** An index table with the rows the build counted in it, as the port's result carries it. */
type IndexTableRows = IndexRebuildResult['tables'][number];

/** A column of a row table, as `information_schema.columns` answers it. */
interface ColumnRow extends Record<string, unknown> {
  readonly table_name: string;
  readonly column_name: string;
}

/** A row table whose rows are quoted, with its registry entry. */
interface CopiedTable {
  readonly table: string;
  readonly entry: QuotableTable;
}

/** A row read by its entry's columns; Postgres answers its `seq` and `origin_seq`, each a bigint, as text. */
type ReadRow = Readonly<Record<string, unknown>>;

/** What the project's schema holds that a build copies. */
interface Copied {
  readonly tables: readonly CopiedTable[];
  readonly links: boolean;
}

/** The vector half a build makes, or none. */
interface VectorPlan {
  readonly embedder: IndexEmbedder;
  readonly record: EmbeddingRecord;
}

/** A name quoted as an SQL identifier. */
export function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** The build schema of `project` for `build`, refused when it is no name the connector quotes safely. */
export function buildSchemaName(project: string, build: string): string {
  const name = `${BUILD_SCHEMA_PREFIX}${project.toLowerCase()}_${build}`;
  if (!SCHEMA_NAME.test(name)) {
    throw new TypeError(`hub postgres: project ${project} with build ${build} makes "${name}", which is no schema name (lower case letters, digits and _, at most 63)`);
  }
  return name;
}

/** A build schema read back from the pointer, refused unless it is one a rebuild names. */
function checkedBuild(schema: string): string {
  if (!SCHEMA_NAME.test(schema) || !schema.startsWith(BUILD_SCHEMA_PREFIX)) {
    throw new Error(`hub postgres: the serving build "${schema}" is no build schema name`);
  }
  return schema;
}

/** A rebuild stamp: the clock, compact, then a short random tail so two rebuilds never share one. */
function rebuildStamp(now: () => Date): string {
  const clock = now()
    .toISOString()
    .replace(/[-:.]/g, '');
  return `${clock}-${randomUUID().slice(0, 8)}`;
}

/** The vector half the request asks for, refused before anything is touched; see the module note. */
function vectorPlan(options: IndexBuildOptions): VectorPlan | null {
  const { embedder, request } = options;
  if (embedder === undefined) {
    if (request.scope === 'vector') {
      throw new IndexRebuildRefusal(`a vector rebuild needs vector search, which is off (${options.vectorOff ?? NO_EMBEDDER}); rebuild with scope 'fts'`);
    }
    return null;
  }
  const { dimension } = embedder;
  const precision = options.record?.precision;
  if (precision !== undefined && EMBEDDING_PRECISIONS.includes(precision)) {
    const cap = HNSW_MAX_DIMENSION[precision];
    if (!Number.isInteger(dimension) || dimension < 1 || dimension > cap) {
      throw new IndexRebuildRefusal(`the embedder's dimension ${String(dimension)} is no whole number from 1 to ${String(cap)}, the most an HNSW index on ${VECTOR_COLUMNS[precision].type} takes`);
    }
  }
  return { embedder, record: checkEmbeddingRecord(options.record, embedder) };
}

/** The quotable row tables `schema` holds, in `WIRE_TABLES` order, and whether it holds `ref_links`. */
async function copiedOf(tx: HubTransaction, schema: string): Promise<Copied> {
  // Drizzle's bun-sql result types its rows loosely; they are the two text columns selected.
  const rows = await tx.execute<ColumnRow>(sql`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = ${schema} ORDER BY table_name, ordinal_position`) as unknown as readonly ColumnRow[];
  const columnsOf = (table: string): readonly string[] => rows
    .filter((row) => row.table_name === table)
    .map((row) => row.column_name);
  const tables = Object.keys(WIRE_TABLES).flatMap((table): CopiedTable[] => {
    const entry = QUOTABLE_ROWS[table];
    const names = columnsOf(table);
    if (entry === undefined || !entry.quotable || names.length === 0) return [];
    const own = names.filter((name) => OWN_COLUMNS.includes(name));
    if (own.length > 0) {
      throw new IndexRebuildRefusal(`the row table ${table} holds ${own.join(', ')}, which the index build names as its own`);
    }
    return [{ table, entry }];
  });
  return { tables, links: columnsOf(LINKS_TABLE).length > 0 };
}

/** The rows `table` of `build` holds, and those of them with a vector, read only when `embedded`. */
async function countOf(tx: HubTransaction, build: string, table: string, embedded: boolean): Promise<{ readonly rows: number; readonly vectors: number }> {
  const vectors = embedded
    ? `count(${quoted(EMBEDDING_COLUMN)})`
    : '0';
  const [counted] = await tx.execute<{ rows: number; vectors: number }>(sql.raw(`SELECT count(*)::int AS rows, ${vectors}::int AS vectors FROM ${quoted(build)}.${quoted(table)}`));
  return { rows: Number(counted?.rows ?? 0), vectors: Number(counted?.vectors ?? 0) };
}

/** The rows of `table` with an origin pair, each by its key and every column its entry names. */
async function readRows(tx: HubTransaction, from: string, { entry, table }: CopiedTable): Promise<readonly ReadRow[]> {
  const { columns, dateColumn, skip } = entry;
  const skipColumns = skip === undefined
    ? []
    : [skip.column];
  const selected = [...new Set([...ROW_KEY, ...columns, dateColumn, ...skipColumns])];
  return tx.execute<Record<string, unknown>>(sql.raw(`SELECT ${selected.map(quoted).join(', ')} FROM ${quoted(from)}.${quoted(table)}
    WHERE origin_store IS NOT NULL AND origin_seq IS NOT NULL ORDER BY origin_store, origin_seq`));
}

/** The row as the build writes it, by {@link QUOTED_COLUMNS}, or none when `quoteOf` leaves it out. */
function quotedRow(entry: QuotableTable, row: ReadRow): readonly ReadRow[] {
  const text = quoteOf(entry, row);
  if (text === null) return [];
  return [{
    seq: row['seq'],
    origin_store: row['origin_store'],
    origin_seq: row['origin_seq'],
    [BODY_COLUMN]: text,
    [KIND_COLUMN]: entry.kind,
    [DATE_COLUMN]: row[entry.dateColumn],
    [KEY_COLUMN]: strippedText(text),
  }];
}

/** Writes the quoted rows of one row table into the build, {@link INSERT_BATCH} at a time, and makes their BM25 index. */
async function copyTable(tx: HubTransaction, from: string, build: string, copied: CopiedTable): Promise<void> {
  const { entry, table } = copied;
  const target = `${quoted(build)}.${quoted(table)}`;
  await tx.execute(sql.raw(`CREATE TABLE ${target} (${QUOTED_COLUMNS})`));
  const read = await readRows(tx, from, copied);
  const kept = read.flatMap((row) => quotedRow(entry, row));
  for (let start = 0; start < kept.length; start += INSERT_BATCH) {
    const batch = JSON.stringify(kept.slice(start, start + INSERT_BATCH));
    await tx.execute(sql`INSERT INTO ${sql.raw(target)}
      SELECT given.* FROM jsonb_to_recordset(CAST(${batch} AS text)::jsonb) AS given(${sql.raw(QUOTED_COLUMNS)})`);
  }
  await tx.execute(sql.raw(`CREATE INDEX ${quoted(`${table}_bm25`)} ON ${target} USING bm25 (seq, ${quoted(BODY_COLUMN)}) WITH (key_field = 'seq')`));
}

/** Refuses an embedder's answer for a batch that is not one vector of its dimension per text. */
function checkVectors(vectors: readonly Float32Array[], texts: number, dimension: number): void {
  if (vectors.length !== texts) {
    throw new IndexRebuildRefusal(`the embedder answered ${String(vectors.length)} vectors for ${String(texts)} texts`);
  }
  const wrong = vectors.find((vector) => vector.length !== dimension);
  if (wrong !== undefined) {
    throw new IndexRebuildRefusal(`the embedder answered a vector of ${String(wrong.length)} numbers, its dimension being ${String(dimension)}`);
  }
}

/**
 * The schema pgvector's types and operator classes live in, read from
 * `pg_extension`: the rebuild's `search_path` is the project's schema
 * alone, so each is named under it.
 */
async function vectorSchemaOf(tx: HubTransaction): Promise<string> {
  const [found] = await tx.execute<{ schema: string }>(sql`SELECT n.nspname AS schema FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = ${VECTOR_EXTENSION}`);
  if (found === undefined) {
    throw new IndexRebuildRefusal(`the database holds no ${VECTOR_EXTENSION} extension, which a build with an embedder needs`);
  }
  return String(found.schema);
}

/** Embeds every body of one table of quoted rows, {@link EMBED_BATCH} at a time, and makes its HNSW index. */
async function embedTable(tx: HubTransaction, build: string, table: string, plan: VectorPlan, vectorSchema: string): Promise<void> {
  const { embedder, record } = plan;
  const { type, ops } = vectorColumnOf(record);
  const target = `${quoted(build)}.${quoted(table)}`;
  const column = `${quoted(vectorSchema)}.${type}(${String(embedder.dimension)})`;
  await tx.execute(sql.raw(`ALTER TABLE ${target} ADD COLUMN ${quoted(EMBEDDING_COLUMN)} ${column}`));
  const rows = await tx.execute<{ seq: number | string; body: string }>(sql.raw(`SELECT seq, ${quoted(BODY_COLUMN)} AS body FROM ${target} ORDER BY seq`));
  for (let start = 0; start < rows.length; start += EMBED_BATCH) {
    const batch = rows.slice(start, start + EMBED_BATCH);
    const vectors = await embedder.embed(batch.map((row) => row.body));
    checkVectors(vectors, batch.length, embedder.dimension);
    const pairs = JSON.stringify(batch.map((row, at) => ({ seq: Number(row.seq), e: `[${Array.from(vectors[at] ?? []).join(',')}]` })));
    await tx.execute(sql`UPDATE ${sql.raw(target)} AS copied SET ${sql.raw(quoted(EMBEDDING_COLUMN))} = given.e::${sql.raw(column)}
      FROM jsonb_to_recordset(CAST(${pairs} AS text)::jsonb) AS given(seq bigint, e text) WHERE copied.seq = given.seq`);
  }
  await tx.execute(sql.raw(`CREATE INDEX ${quoted(`${table}_hnsw`)} ON ${target} USING hnsw (${quoted(EMBEDDING_COLUMN)} ${quoted(vectorSchema)}.${ops})`));
}

/** Makes the build's metadata table and writes its one row. */
async function writeMeta(tx: HubTransaction, build: string, request: IndexRebuildRequest, stamp: string, at: string, plan: VectorPlan | null): Promise<void> {
  const target = `${quoted(build)}.${quoted(BUILD_META_TABLE)}`;
  await tx.execute(sql.raw(`CREATE TABLE ${target} (
    id integer PRIMARY KEY CHECK (id = 1),
    project text NOT NULL,
    stamp text NOT NULL,
    built_at text NOT NULL,
    dimension integer,
    precision text
  )`));
  await tx.execute(sql`INSERT INTO ${sql.raw(target)} (id, project, stamp, built_at, dimension, precision)
    VALUES (1, ${request.project}, ${stamp}, ${at}, ${plan?.record.dimension ?? null}, ${plan?.record.precision ?? null})`);
}

/** Repoints the project at `build` with the pointer locked against readers and drops the build it served before. */
async function swapTo(tx: HubTransaction, build: string, stamp: string, at: string): Promise<void> {
  // A table lock, since later readers queue behind it; see the module note.
  await tx.execute(sql`LOCK TABLE ${hubIndexServing} IN EXCLUSIVE MODE`);
  const [old] = await tx
    .select({ schema: hubIndexServing.buildSchema })
    .from(hubIndexServing)
    .where(eq(hubIndexServing.id, 1));
  await tx
    .insert(hubIndexServing)
    .values({ id: 1, buildSchema: build, stamp, builtAt: at })
    .onConflictDoUpdate({ target: hubIndexServing.id, set: { buildSchema: build, stamp, builtAt: at } });
  if (old !== undefined && old.schema !== build) {
    await tx.execute(sql.raw(`DROP SCHEMA IF EXISTS ${quoted(checkedBuild(old.schema))} CASCADE`));
  }
}

/**
 * The build the project's searches read, `null` before its first
 * rebuild, its pointer row locked `FOR SHARE` until `tx` ends so no swap
 * drops it under the caller. `tx` runs in the project's schema
 * (`inProjectSchema`) and must be read-write; see the module note.
 */
export async function servingBuild(tx: HubTransaction): Promise<ServingBuild | null> {
  const [row] = await tx
    .select({ schema: hubIndexServing.buildSchema, stamp: hubIndexServing.stamp })
    .from(hubIndexServing)
    .where(eq(hubIndexServing.id, 1))
    .for('share');
  return row === undefined
    ? null
    : Object.freeze({ schema: checkedBuild(row.schema), stamp: row.stamp });
}

/** Whether `build` is of the old shape: one of its tables holds a body and lacks a row's kind, date or key; see the module note. */
export async function isOldBuild(tx: HubTransaction, build: string): Promise<boolean> {
  const columns = [BODY_COLUMN, KIND_COLUMN, DATE_COLUMN, KEY_COLUMN];
  const found = await tx.execute<{ table_name: string }>(sql`SELECT table_name FROM information_schema.columns
    WHERE table_schema = ${build} AND column_name IN (${sql.join(columns.map((column) => sql`${column}`), sql`, `)})
    GROUP BY table_name HAVING bool_or(column_name = ${BODY_COLUMN}) AND count(*) < ${columns.length} LIMIT 1`);
  return found.length > 0;
}

/** Fills, indexes and swaps in one build, inside the rebuild's transaction; answers the port's result. */
async function buildAndSwap(tx: HubTransaction, options: IndexBuildOptions, build: string, plan: VectorPlan | null): Promise<IndexRebuildResult> {
  const { hooks = {}, now, place, request } = options;
  await tx.execute(sql`LOCK TABLE ${hubIndexServing} IN SHARE ROW EXCLUSIVE MODE`);
  const stamp = rebuildStamp(now);
  const at = now().toISOString();
  const replaces = plan !== null && options.replaceRecord === true;
  if (plan !== null && !replaces) await claimEmbeddingRecord(tx, place.id, plan.record);
  const copied = await copiedOf(tx, place.schema);
  const vectorSchema = plan === null
    ? null
    : await vectorSchemaOf(tx);
  await tx.execute(sql.raw(`CREATE SCHEMA ${quoted(build)}`));
  const tables: IndexTableRows[] = [];
  let rows = 0;
  let vectors = 0;
  for (const table of copied.tables) {
    await copyTable(tx, place.schema, build, table);
    if (plan !== null && vectorSchema !== null) await embedTable(tx, build, table.table, plan, vectorSchema);
    const counted = await countOf(tx, build, table.table, plan !== null);
    if (plan !== null && counted.vectors !== counted.rows) {
      throw new IndexRebuildRefusal(`the build's ${table.table} holds ${String(counted.vectors)} vectors for ${String(counted.rows)} rows`);
    }
    rows += counted.rows;
    vectors += counted.vectors;
    tables.push(Object.freeze({ table: table.table, rows: counted.rows }));
  }
  if (copied.links) {
    await tx.execute(sql.raw(`CREATE TABLE ${quoted(build)}.${quoted(LINKS_TABLE)} AS SELECT * FROM ${quoted(place.schema)}.${quoted(LINKS_TABLE)}`));
    tables.push(Object.freeze({ table: LINKS_TABLE, rows: (await countOf(tx, build, LINKS_TABLE, false)).rows }));
  }
  await writeMeta(tx, build, request, stamp, at, plan);
  tables.push(Object.freeze({ table: BUILD_META_TABLE, rows: 1 }));
  await hooks.beforeSwap?.(build);
  if (plan !== null && replaces) await replaceEmbeddingRecord(tx, plan.record);
  await swapTo(tx, build, stamp, at);
  return Object.freeze({
    project: request.project,
    stamp,
    rows,
    vectors,
    tables: Object.freeze(tables),
    vector: plan !== null,
    why: plan === null
      ? options.vectorOff ?? NO_EMBEDDER
      : null,
  });
}

/**
 * Rebuilds the project's index as a new build schema and swaps it in,
 * in one transaction that waits for any other rebuild of the project;
 * see the module note. Rejects with nothing changed on a refusal or any
 * failure.
 */
export async function rebuildProjectIndex(options: IndexBuildOptions): Promise<IndexBuild> {
  const { db, place } = options;
  const plan = vectorPlan(options);
  const tail = randomUUID()
    .replaceAll('-', '')
    .slice(0, BUILD_ID_LENGTH);
  const build = buildSchemaName(place.id, tail);
  const result = await inProjectSchema(db, place.schema, (tx) => buildAndSwap(tx, options, build, plan), { isolationLevel: 'repeatable read' });
  return Object.freeze({ schema: build, result });
}
