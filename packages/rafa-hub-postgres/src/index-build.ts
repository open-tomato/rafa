/**
 * The connector's index rebuild: {@link rebuildProjectIndex} builds one
 * project's index as a named build, a schema of its own, and repoints
 * the project at it. The build is made from zero, or as a delta on the
 * rows of the serving build; `index-delta.ts` says when, and a delta with
 * nothing to add makes no build. `index-builds.ts` holds what is done with
 * a finished build: its name, its row in `hub_index_builds`, the swap, the
 * prune and the rollback.
 *
 * ## A build is a schema
 *
 * The index never sits on the row tables. `pg_search` allows one BM25
 * index per table ("a relation may only have one ParadeDB index"), so a
 * rebuild beside the serving index needs tables of its own, and an index
 * on the row tables would be one a later fold of the rows could not
 * apply. Each build is the schema `index_<project>_<build>`
 * (`buildSchemaName` in `index-builds.ts`), and holds:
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
 * row, {@link INSERT_BATCH} rows to a statement, or with an embedder the
 * {@link EMBED_BATCH} rows it was just handed, each with its vector. A row
 * table lacking a column its entry names fails the rebuild with Postgres's
 * own error, which names it.
 *
 * A build from zero reads every row this way. A delta copies each table
 * of the serving build first, vectors included, and reads this way only
 * the rows above that table's mark, so it embeds those alone. The BM25
 * index and the HNSW index of a table are made once it holds every row.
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
 * ## The transaction
 *
 * The rebuild runs in one repeatable-read transaction, so every row table
 * is read at one point of its history. It waits for any other rebuild or
 * rollback of the project (`lockBuildChanges`), reads and quotes the rows
 * to add, makes the build's schema, copies, embeds and indexes, then names
 * the build, swaps it in (`swapTo`) and prunes the oldest builds past
 * {@link IndexBuildOptions.keepBuilds}. With nothing to add it ends after
 * the reading, answering the serving build: it makes no schema, leaves the
 * pointer alone and prunes nothing. Nothing of the build is seen
 * before that transaction commits, so no query reads its tables while
 * their indexes are built, and a rebuild that fails anywhere, or whose
 * process dies, leaves the serving build, the pointer and the builds held
 * as they were, and no schema or row of its own behind.
 *
 * ## What a build records
 *
 * Its row in `hub_index_builds` holds, beside its name and schema, when
 * it was made, its count of quoted rows, its mark per quotable table, the
 * embedding record of its vectors, the version of core's collapse rule
 * and the digest of its table specs. A mark is the highest `seq` the
 * table held in the rebuild's snapshot, over every row, those left out of
 * the build among them, so a row above it is one no build has read.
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
 * touched: a `vector`-scoped rebuild with no embedder, naming `fts`, an
 * embedder dimension the HNSW index cannot take
 * ({@link HNSW_MAX_DIMENSION}), and a count of builds to keep that is no
 * whole number from 1. Refused with its `BuildNameRefusal`: an embedding
 * record whose hash no build can be named by. Refused with a `TypeError` before
 * anything is touched: an embedder with no embedding record, or with one
 * whose dimension is not its own. Refused inside the build, so nothing
 * changes: a record other than the one the store metadata holds
 * (`EmbeddingRecordMismatch`, an `IndexRebuildRefusal`), an embedder
 * answering another count of vectors than bodies or a vector of another
 * length than its dimension, a row table holding a column named as the
 * build's own, a serving build that cannot be copied, and a delta holding
 * another count of rows than its build copied recorded and it added.
 *
 * Nothing here is exported from the package's entry: it takes the
 * `Bun.sql` client and the Drizzle database, which the leak rule keeps
 * inside the connector.
 */
import type { EmbeddingPrecision, EmbeddingRecord } from './embedding-record.js';
import type { ProjectSchema } from './hub-projects.js';
import type { HubDatabase, HubTransaction } from './hub-tables.js';
import type { HeldBuild } from './index-builds.js';
import type { QuotableTable } from '@open-tomato/rafa/store/quotable-rows';
import type { IndexRebuildRequest, IndexRebuildResult } from '@open-tomato/rafa-hub-port';
import type { IndexEmbedder, IndexTableSpec, RebuildMade, TableMarks } from '@open-tomato/rafa-index';

import { randomUUID } from 'node:crypto';

import { QUOTABLE_ROWS, quoteOf } from '@open-tomato/rafa/store/quotable-rows';
import { COLLAPSE_RULE_VERSION, strippedText } from '@open-tomato/rafa/triage/bug-key';
import { checkKeepBuilds, IndexRebuildRefusal, NO_EMBEDDER, shortHash, specsDigest } from '@open-tomato/rafa-index';
import { sql } from 'drizzle-orm';

import {
  checkEmbeddingRecord,
  claimEmbeddingRecord,
  EMBEDDING_PRECISIONS,
  replaceEmbeddingRecord,
  VECTOR_COLUMNS,
  vectorColumnOf,
} from './embedding-record.js';
import { inProjectSchema } from './hub-tables.js';
import { BUILD_ID_LENGTH, buildSchemaName, lockBuildChanges, nextBuildStamp, pruneBuilds, quoted, recordBuild, swapTo } from './index-builds.js';
import { COPY_REMEDY, copyableServing, copyRows, linksDiffer } from './index-delta.js';
import { WIRE_TABLES } from './schema.js';

export type { EmbeddingPrecision } from './embedding-record.js';
export { EMBEDDING_PRECISIONS } from './embedding-record.js';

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

/** A column's name and its Postgres type. */
type TypedColumn = readonly [name: string, type: string];

/** The columns of a table of quoted rows and their types, which each batch of rows is read back by too; a build with vectors adds {@link EMBEDDING_COLUMN}. */
const QUOTED_COLUMNS: readonly TypedColumn[] = Object.freeze([
  ['seq', 'bigint'],
  ['origin_store', 'text'],
  ['origin_seq', 'bigint'],
  [BODY_COLUMN, 'text'],
  [KIND_COLUMN, 'text'],
  [DATE_COLUMN, 'text'],
  [KEY_COLUMN, 'text'],
]);

/** A test's hook inside the rebuild's transaction. */
export interface IndexBuildHooks {
  /** Runs once the build is filled, indexed and named, before the pointer is locked against readers, and never when no build is made; a throw rolls the whole build back. */
  readonly beforeSwap?: (schema: string) => void | Promise<void>;
}

/** What one rebuild of a project's index is handed. */
export interface IndexBuildOptions {
  /** The connector's Drizzle database, the rebuild's transaction taken on it. */
  readonly db: HubDatabase;
  /** The project's schema, migrated and recorded by the store. */
  readonly place: ProjectSchema;
  /** The request: the project recorded in the build's metadata, the scope, and whether to build from zero whatever serves. */
  readonly request: IndexRebuildRequest;
  /** The clock the stamp and the build time are read from. */
  readonly now: () => Date;
  /** The embedder; without one the build holds no vector and no HNSW index. */
  readonly embedder?: IndexEmbedder;
  /** The embedding record the embedder's vectors are made under, its precision choosing the column; required with an embedder, read only with one. */
  readonly record?: EmbeddingRecord;
  /** Writes `record` over the stored one as the build swaps in, in place of the claim, and builds from zero; a re-embed's build. Read only with an embedder. */
  readonly replaceRecord?: boolean;
  /** Why vector search is off, which a build with no embedder answers and a `vector` rebuild is refused naming; `NO_EMBEDDER` when left out. */
  readonly vectorOff?: string;
  /** How many named builds to keep, the new one included; every one when `null` or left out. */
  readonly keepBuilds?: number | null;
  /** The test hooks. */
  readonly hooks?: IndexBuildHooks;
}

/** What a rebuild answers of the build that serves after it, one it made or, with `made` `none`, the one that served before. */
export interface IndexBuild {
  /** What the rebuild did: a build from zero, a delta, or nothing. */
  readonly made: RebuildMade;
  /** The serving build's name. */
  readonly name: string;
  /** The serving build's schema. */
  readonly schema: string;
  /** The port's answer, frozen, which holds what was done and the name too. */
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

/** What a rebuild read before it makes anything. */
interface BuildReading {
  /** The serving build to copy, the rows being those above its marks; `null` for every row of the project. */
  readonly copied: HeldBuild | null;
  /** Each quotable table with the quoted rows to add to it. */
  readonly tables: readonly QuotedTable[];
  /** Whether the project's schema holds `ref_links`. */
  readonly links: boolean;
  /** The highest `seq` of each table, over every row it holds. */
  readonly marks: TableMarks;
  /** The digest of the tables' specs. */
  readonly specsDigest: string;
}

/** A quotable table by name, with the rows of it a build adds, as {@link quotedRow} answers them. */
interface QuotedTable {
  readonly table: string;
  readonly added: readonly ReadRow[];
}

/** The vector half of a build's tables: what embeds, and the type and operator class under pgvector's schema. */
interface VectorHalf {
  readonly embedder: IndexEmbedder;
  readonly type: string;
  readonly ops: string;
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
  const record = checkEmbeddingRecord(options.record, embedder);
  // A hash no build can be named by is refused here, before any text is embedded.
  shortHash(record.hash);
  return { embedder, record };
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

/** The table's spec as plain data, which a build's digest is taken over. */
function specOf({ entry, table }: CopiedTable): IndexTableSpec {
  const { columns, dateColumn, kind, skip } = entry;
  return { name: table, columns, kind, dateColumn, skip };
}

/** The highest `seq` of each table of `copied` in the project's schema, over every row it holds, 0 for an empty one. */
async function marksOf(tx: HubTransaction, from: string, copied: readonly CopiedTable[]): Promise<TableMarks> {
  const marks: [string, number][] = [];
  for (const { table } of copied) {
    const [read] = await tx.execute<{ mark: number | string | null }>(sql.raw(`SELECT max(seq) AS mark FROM ${quoted(from)}.${quoted(table)}`));
    marks.push([table, Number(read?.mark ?? 0)]);
  }
  return Object.freeze(Object.fromEntries(marks));
}

/** The rows `table` of `build` holds, and those of them with a vector, read only when `embedded`. */
async function countOf(tx: HubTransaction, build: string, table: string, embedded: boolean): Promise<{ readonly rows: number; readonly vectors: number }> {
  const vectors = embedded
    ? `count(${quoted(EMBEDDING_COLUMN)})`
    : '0';
  const [counted] = await tx.execute<{ rows: number; vectors: number }>(sql.raw(`SELECT count(*)::int AS rows, ${vectors}::int AS vectors FROM ${quoted(build)}.${quoted(table)}`));
  return { rows: Number(counted?.rows ?? 0), vectors: Number(counted?.vectors ?? 0) };
}

/** The rows of `table` with an origin pair, those above `mark` only when one is given, each by its key and every column its entry names. */
async function readRows(tx: HubTransaction, from: string, { entry, table }: CopiedTable, mark: number | null): Promise<readonly ReadRow[]> {
  const { columns, dateColumn, skip } = entry;
  const skipColumns = skip === undefined
    ? []
    : [skip.column];
  const selected = [...new Set([...ROW_KEY, ...columns, dateColumn, ...skipColumns])];
  const above = mark === null
    ? sql``
    : sql` AND seq > CAST(${String(mark)} AS text)::bigint`;
  return tx.execute<Record<string, unknown>>(sql`SELECT ${sql.raw(selected.map(quoted).join(', '))} FROM ${sql.raw(`${quoted(from)}.${quoted(table)}`)}
    WHERE origin_store IS NOT NULL AND origin_seq IS NOT NULL${above} ORDER BY origin_store, origin_seq`);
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

/** The vector half of a build made under `plan`, `null` for one with no vectors. */
async function vectorHalf(tx: HubTransaction, plan: VectorPlan | null): Promise<VectorHalf | null> {
  if (plan === null) return null;
  const { embedder, record } = plan;
  const { ops, type } = vectorColumnOf(record);
  const schema = quoted(await vectorSchemaOf(tx));
  return { embedder, ops: `${schema}.${ops}`, type: `${schema}.${type}(${String(embedder.dimension)})` };
}

/** `rows` each with the vector of its body, written as pgvector reads one. */
async function withVectors(rows: readonly ReadRow[], embedder: IndexEmbedder): Promise<readonly ReadRow[]> {
  const vectors = await embedder.embed(rows.map((row) => String(row[BODY_COLUMN])));
  checkVectors(vectors, rows.length, embedder.dimension);
  return rows.map((row, at) => ({ ...row, [EMBEDDING_COLUMN]: `[${Array.from(vectors[at] ?? []).join(',')}]` }));
}

/** Writes `added` into one table of the build: {@link INSERT_BATCH} rows at a time, or {@link EMBED_BATCH} embedded and written at a time. */
async function writeRows(tx: HubTransaction, target: string, added: readonly ReadRow[], columns: readonly TypedColumn[], half: VectorHalf | null): Promise<void> {
  const size = half === null
    ? INSERT_BATCH
    : EMBED_BATCH;
  const names = sql.raw(columns.map(([name]) => quoted(name)).join(', '));
  for (let start = 0; start < added.length; start += size) {
    const batch = added.slice(start, start + size);
    const rows = JSON.stringify(half === null
      ? batch
      : await withVectors(batch, half.embedder));
    await tx.execute(sql`INSERT INTO ${sql.raw(target)} (${names})
      SELECT ${names} FROM jsonb_to_recordset(CAST(${rows} AS text)::jsonb) AS given(${sql.raw(definitionOf(columns))})`);
  }
}

/** `columns` as a table's or a record's definition names them. */
function definitionOf(columns: readonly TypedColumn[]): string {
  return columns.map(([name, type]) => `${quoted(name)} ${type}`).join(', ');
}

/** Makes one table of the build: the rows of the build copied, if any, those added, then its BM25 index and its HNSW one over them all. */
async function fillTable(tx: HubTransaction, build: string, copied: HeldBuild | null, { added, table }: QuotedTable, half: VectorHalf | null): Promise<void> {
  const target = `${quoted(build)}.${quoted(table)}`;
  const columns: readonly TypedColumn[] = half === null
    ? QUOTED_COLUMNS
    : [...QUOTED_COLUMNS, [EMBEDDING_COLUMN, half.type]];
  await tx.execute(sql.raw(`CREATE TABLE ${target} (${definitionOf(columns)})`));
  if (copied !== null) await copyRows(tx, { from: copied, to: build, table, columns: columns.map(([name]) => name) });
  await writeRows(tx, target, added, columns, half);
  await tx.execute(sql.raw(`CREATE INDEX ${quoted(`${table}_bm25`)} ON ${target} USING bm25 (seq, ${quoted(BODY_COLUMN)}) WITH (key_field = 'seq')`));
  if (half !== null) await tx.execute(sql.raw(`CREATE INDEX ${quoted(`${table}_hnsw`)} ON ${target} USING hnsw (${quoted(EMBEDDING_COLUMN)} ${half.ops})`));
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

/** Whether `build` is of the old shape: one of its tables holds a body and lacks a row's kind, date or key; see the module note. */
export async function isOldBuild(tx: HubTransaction, build: string): Promise<boolean> {
  const columns = [BODY_COLUMN, KIND_COLUMN, DATE_COLUMN, KEY_COLUMN];
  const found = await tx.execute<{ table_name: string }>(sql`SELECT table_name FROM information_schema.columns
    WHERE table_schema = ${build} AND column_name IN (${sql.join(columns.map((column) => sql`${column}`), sql`, `)})
    GROUP BY table_name HAVING bool_or(column_name = ${BODY_COLUMN}) AND count(*) < ${columns.length} LIMIT 1`);
  return found.length > 0;
}

/** What a build holds, as counted in it: the rows of each table, and the quoted rows and vectors of them all. */
interface Counted {
  readonly tables: readonly IndexTableRows[];
  readonly rows: number;
  readonly vectors: number;
}

/** Reads and quotes the rows a build adds, and finds the serving build to copy, `null` when `full` says so or none can be. */
async function readProject(tx: HubTransaction, from: string, plan: VectorPlan | null, full: boolean): Promise<BuildReading> {
  const { links, tables } = await copiedOf(tx, from);
  const marks = await marksOf(tx, from, tables);
  const digest = specsDigest(tables.map(specOf));
  const copied = full
    ? null
    : await copyableServing(tx, { embedding: plan?.record ?? null, collapseVersion: COLLAPSE_RULE_VERSION, specsDigest: digest }, marks);
  const quotedTables: QuotedTable[] = [];
  for (const table of tables) {
    const read = await readRows(tx, from, table, copied?.marks[table.table] ?? null);
    quotedTables.push({ table: table.table, added: read.flatMap((row) => quotedRow(table.entry, row)) });
  }
  return { copied, links, marks, specsDigest: digest, tables: quotedTables };
}

/** Counts the tables `reading` names in `build`, refusing one with rows that lack a vector while the build is `embedded`. */
async function countBuild(tx: HubTransaction, build: string, { links, tables: read }: BuildReading, embedded: boolean): Promise<Counted> {
  const tables: IndexTableRows[] = [];
  let rows = 0;
  let vectors = 0;
  for (const { table } of read) {
    const counted = await countOf(tx, build, table, embedded);
    if (embedded && counted.vectors !== counted.rows) {
      throw new IndexRebuildRefusal(`the build's ${table} holds ${String(counted.vectors)} vectors for ${String(counted.rows)} rows`);
    }
    rows += counted.rows;
    vectors += counted.vectors;
    tables.push(Object.freeze({ table, rows: counted.rows }));
  }
  if (links) tables.push(Object.freeze({ table: LINKS_TABLE, rows: (await countOf(tx, build, LINKS_TABLE, false)).rows }));
  return { tables, rows, vectors };
}

/** Makes the build's schema with its tables of quoted rows, their vectors and indexes, and the copy of `ref_links`, and counts what it holds. */
async function fillBuild(tx: HubTransaction, from: string, build: string, reading: BuildReading, plan: VectorPlan | null): Promise<Counted> {
  const { copied, links, tables } = reading;
  const half = await vectorHalf(tx, plan);
  await tx.execute(sql.raw(`CREATE SCHEMA ${quoted(build)}`));
  for (const table of tables) await fillTable(tx, build, copied, table, half);
  if (links) await tx.execute(sql.raw(`CREATE TABLE ${quoted(build)}.${quoted(LINKS_TABLE)} AS SELECT * FROM ${quoted(from)}.${quoted(LINKS_TABLE)}`));
  const counted = await countBuild(tx, build, reading, half !== null);
  const added = addedRows(reading);
  if (copied !== null && counted.rows !== copied.rows + added) {
    throw new IndexRebuildRefusal(`the build holds ${String(counted.rows)} rows, having copied ${copied.name}, which recorded ${String(copied.rows)}, and added ${String(added)}; ${COPY_REMEDY}`);
  }
  return counted;
}

/** The quoted rows `reading` adds, over every table. */
function addedRows({ tables }: BuildReading): number {
  return tables.reduce((sum, { added }) => sum + added.length, 0);
}

/** What a rebuild answers of the build that serves after it, `counted` being what was read in it. */
function answerOf(options: IndexBuildOptions, build: Omit<IndexBuild, 'result'>, stamp: string, counted: Counted, plan: VectorPlan | null): IndexBuild {
  const { rows, tables, vectors } = counted;
  const result: IndexRebuildResult = Object.freeze({
    project: options.request.project,
    build: build.name,
    made: build.made,
    stamp,
    rows,
    vectors,
    tables: Object.freeze([...tables, Object.freeze({ table: BUILD_META_TABLE, rows: 1 })]),
    vector: plan !== null,
    why: plan === null
      ? options.vectorOff ?? NO_EMBEDDER
      : null,
  });
  return Object.freeze({ ...build, result });
}

/** Reads, fills, names and swaps in one build and prunes the oldest, or answers the serving one when there is nothing to add, inside the rebuild's transaction; see the module note. */
async function buildAndSwap(tx: HubTransaction, options: IndexBuildOptions, build: string, plan: VectorPlan | null): Promise<IndexBuild> {
  const { hooks = {}, keepBuilds = null, now, place, request } = options;
  await lockBuildChanges(tx);
  const made = now();
  const replaces = plan !== null && options.replaceRecord === true;
  if (plan !== null && !replaces) await claimEmbeddingRecord(tx, place.id, plan.record);
  const reading = await readProject(tx, place.schema, plan, replaces || request.full === true);
  const { copied, marks } = reading;
  if (copied !== null && addedRows(reading) === 0 && !await linksDiffer(tx, place.schema, copied.schema, LINKS_TABLE)) {
    const held = await countBuild(tx, copied.schema, reading, plan !== null);
    return answerOf(options, { made: 'none', name: copied.name, schema: copied.schema }, copied.stamp, held, plan);
  }
  const stamp = await nextBuildStamp(tx, made);
  const madeAt = made.toISOString();
  const counted = await fillBuild(tx, place.schema, build, reading, plan);
  await writeMeta(tx, build, request, stamp, madeAt, plan);
  const name = await recordBuild(tx, {
    schema: build,
    stamp,
    madeAt,
    rows: counted.rows,
    marks,
    embedding: plan?.record ?? null,
    collapseVersion: COLLAPSE_RULE_VERSION,
    specsDigest: reading.specsDigest,
  });
  await hooks.beforeSwap?.(build);
  if (plan !== null && replaces) await replaceEmbeddingRecord(tx, plan.record);
  await swapTo(tx, { madeAt, schema: build, stamp });
  await pruneBuilds(tx, keepBuilds);
  const did: RebuildMade = copied === null
    ? 'full'
    : 'delta';
  return answerOf(options, { made: did, name, schema: build }, stamp, counted, plan);
}

/**
 * Rebuilds the project's index as a new named build, from zero or on a
 * copy of the serving one, and swaps it in, pruning the oldest past
 * `keepBuilds`; with nothing to add it makes none and answers the serving
 * build. It runs in one transaction that waits for any other rebuild or
 * rollback of the project; see the module note.
 * Rejects with nothing changed on a refusal or any failure.
 */
export async function rebuildProjectIndex(options: IndexBuildOptions): Promise<IndexBuild> {
  const { db, keepBuilds = null, place } = options;
  checkKeepBuilds(keepBuilds);
  const plan = vectorPlan(options);
  const tail = randomUUID()
    .replaceAll('-', '')
    .slice(0, BUILD_ID_LENGTH);
  const build = buildSchemaName(place.id, tail);
  return inProjectSchema(db, place.schema, (tx) => buildAndSwap(tx, options, build, plan), { isolationLevel: 'repeatable read' });
}
