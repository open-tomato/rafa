/**
 * The index schema: the tables an index file holds, created once on a
 * fresh file by {@link createIndexSchema}. The index is derived from the
 * store and is rebuilt, never migrated, so there is no schema version:
 * a new shape is a new rebuild. {@link holdsOldIndex} tells a file whose
 * `index_fts` was made before it held the `kind`, `row_date` and
 * `collapse_key` columns, which a search refuses and its opener rebuilds.
 *
 * | Table | Kind | Holds |
 * | --- | --- | --- |
 * | `index_fts` | FTS5 | one row per indexed store row: `row_table`, `origin_store`, `origin_seq`, `kind`, `row_date` and `collapse_key`, unindexed, and its `body`, indexed |
 * | `index_vectors` | `vec0` | one row per embedded store row: its `embedding` and the same three key columns, auxiliary |
 * | `index_meta` | table | one row: the `project`, the embedder's `dimension` (null with no embedder), the build `stamp` and the {@link IndexBuildRecord} of the named build |
 *
 * ## The key
 *
 * A store row is named by its table and its origin pair, as the wire
 * names it: `row_table`, `origin_store`, `origin_seq`. Both search
 * tables carry the three columns, so the fusion query joins an FTS hit
 * to a vector hit on them.
 *
 * The columns are unindexed in both, so finding a row by its key reads
 * the whole table. A build therefore writes a store row under one `rowid`
 * in both tables, and a search reads each hit's text by it.
 *
 * ## Beside the body
 *
 * `body` is the text the row is quoted by. `kind` is what a reader calls
 * the row, `row_date` its date as the store holds it, null when it holds
 * none, and `collapse_key` the key rows of like text share, which can be
 * empty. The three are unindexed, so no word of them is ever a hit, and
 * the vector table does not repeat them: a vector hit's are read from
 * `index_fts` by its `rowid`. A search answers the body, the kind and the
 * date in each hit, and never the collapse key.
 *
 * ## The vector table
 *
 * `vec0` is `sqlite-vec`'s module, so `index_vectors` is created only
 * when the loader answered `vector: true`; on any other answer the
 * index holds full text alone. Its distance is cosine, the metric text
 * embedders are compared by. Its dimension is the embedder's, a whole
 * number from 1 to {@link MAX_DIMENSION}, the cap `sqlite-vec` 0.1.9
 * refuses past (`Dimension on vector column too large`).
 *
 * ## No embedder
 *
 * An index built with no embedder has no dimension: the metadata row
 * records `null`, and the schema refuses `null` only when it is to make
 * the vector table, which cannot be made without one. A dimension that
 * is given is held to the same range whether or not the table is made.
 *
 * ## The metadata row
 *
 * {@link writeIndexMeta} writes it after every other row, since a build's
 * name holds the number of rows it was made with. An index made before
 * builds had names holds none of the columns {@link IndexBuildRecord} is
 * read from, and {@link readIndexMeta} answers its `build` as `null`.
 */
import type { EmbeddingPrecision, EmbeddingRecord } from './embedding-record.js';
import type { VectorAnswer } from './loader.js';
import type { Database } from 'bun:sqlite';

/** The full-text table, FTS5. */
export const FTS_TABLE = 'index_fts';

/** The vector table, `sqlite-vec`'s `vec0`, present only with vector search on. */
export const VECTOR_TABLE = 'index_vectors';

/** The metadata table, one row. */
export const META_TABLE = 'index_meta';

/** The columns `index_fts` gained beside its body, which an index of the older shape lacks. */
const ADDED_COLUMNS: readonly string[] = Object.freeze(['kind', 'row_date', 'collapse_key']);

/** The largest dimension `sqlite-vec` 0.1.9 takes on a `vec0` column. */
export const MAX_DIMENSION = 8192;

/** What a named build records of itself, so a later rebuild knows what it holds and what it was made under. */
export interface IndexBuildRecord {
  /** The build's name, as `build-name.ts` makes it. */
  readonly name: string;
  /** When it was made, as an ISO time of the clock. The name's stamp is later when the clock had not moved past an older build's. */
  readonly madeAt: string;
  /** The rows it holds. */
  readonly rows: number;
  /** Its mark per table indexed: the highest `seq` it read there, 0 for a table with no row. */
  readonly marks: Readonly<Record<string, number>>;
  /** The record its vectors were made under, `null` for a build with none. */
  readonly embedding: EmbeddingRecord | null;
  /** The version of the rule its collapse keys were made by. */
  readonly collapseVersion: number;
  /** The digest of the table specs it was made from. */
  readonly specsDigest: string;
}

/** What the metadata table holds: whose rows, the embedder's dimension, when the build ran, and what it recorded. */
export interface IndexMeta {
  /** The project whose rows the index holds. */
  readonly project: string;
  /** The embedder's dimension, the length of every vector it answers; `null` when no embedder was given. */
  readonly dimension: number | null;
  /** The build stamp, written by the build that made the file. */
  readonly stamp: string;
  /** What the named build recorded, `null` for an index made before builds had names. */
  readonly build: IndexBuildRecord | null;
}

/** The metadata of a named build, the only one written. */
export interface NamedIndexMeta extends IndexMeta {
  readonly build: IndexBuildRecord;
}

/** The metadata columns every index holds, as SQLite answers them. */
interface MetaRow {
  readonly project: string;
  readonly dimension: number | null;
  readonly stamp: string;
}

/** The metadata columns of a named build beside them. */
interface NamedMetaRow extends MetaRow {
  readonly build: string;
  readonly made_at: string;
  readonly build_rows: number;
  readonly marks: string;
  readonly embedding_model: string | null;
  readonly embedding_hash: string | null;
  readonly embedding_precision: EmbeddingPrecision | null;
  readonly collapse_version: number;
  readonly specs_digest: string;
}

/** The statement creating the full-text table. */
const CREATE_FTS = `CREATE VIRTUAL TABLE ${FTS_TABLE} USING fts5(
  row_table UNINDEXED,
  origin_store UNINDEXED,
  origin_seq UNINDEXED,
  body,
  kind UNINDEXED,
  row_date UNINDEXED,
  collapse_key UNINDEXED
)`;

/** The statement creating the metadata table, held to one row by its key. */
const CREATE_META = `CREATE TABLE ${META_TABLE} (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  project TEXT NOT NULL,
  dimension INTEGER,
  stamp TEXT NOT NULL,
  build TEXT NOT NULL,
  made_at TEXT NOT NULL,
  build_rows INTEGER NOT NULL,
  marks TEXT NOT NULL,
  embedding_model TEXT,
  embedding_hash TEXT,
  embedding_precision TEXT CHECK (embedding_precision IN ('half', 'full')),
  collapse_version INTEGER NOT NULL,
  specs_digest TEXT NOT NULL
)`;

/** The statement creating the vector table, for a dimension already checked. */
function createVectorSql(dimension: number): string {
  return `CREATE VIRTUAL TABLE ${VECTOR_TABLE} USING vec0(
  embedding float[${dimension}] distance_metric=cosine,
  +row_table TEXT,
  +origin_store TEXT,
  +origin_seq INTEGER
)`;
}

/**
 * Refuse a dimension the vector table cannot be made with, before it
 * reaches SQL text: `null` only when no vector table is to be made.
 */
function checkDimension(dimension: number | null, answer: VectorAnswer): void {
  if (dimension === null) {
    if (answer.vector) {
      throw new Error('index schema: the vector table needs a dimension, got null');
    }
    return;
  }
  if (!Number.isInteger(dimension) || dimension < 1 || dimension > MAX_DIMENSION) {
    throw new Error(`index schema: dimension must be a whole number from 1 to ${MAX_DIMENSION}, got ${String(dimension)}`);
  }
}

/**
 * The search and metadata tables an index holds under the answer given,
 * in creation order: the vector table only when `vector` is `true`. The
 * rebuild checks the count of each search table against the rows it kept.
 */
export function indexTables(answer: VectorAnswer): readonly string[] {
  return answer.vector
    ? [FTS_TABLE, VECTOR_TABLE, META_TABLE]
    : [FTS_TABLE, META_TABLE];
}

/**
 * Create the index tables on a fresh database, in one transaction,
 * answering the tables created. The vector table is created only when
 * `answer.vector` is `true`, which the loader answered for this database.
 * Throws on a dimension the vector table cannot take, `null` with
 * `answer.vector` `true` among them, and on a database that already holds
 * any of the tables. The metadata row is {@link writeIndexMeta}'s.
 */
export function createIndexSchema(database: Database, dimension: number | null, answer: VectorAnswer): readonly string[] {
  checkDimension(dimension, answer);
  database.transaction(() => {
    database.run(CREATE_FTS);
    if (answer.vector && dimension !== null) {
      database.run(createVectorSql(dimension));
    }
    database.run(CREATE_META);
  })();
  return indexTables(answer);
}

/** Write the metadata row of a named build, once. Throws on an empty project or stamp, and when the row is there. */
export function writeIndexMeta(database: Database, meta: NamedIndexMeta): void {
  const { build, dimension, project, stamp } = meta;
  if (project.trim() === '') {
    throw new Error('index schema: project must be a non-empty string');
  }
  if (stamp.trim() === '') {
    throw new Error('index schema: stamp must be a non-empty string');
  }
  database.run(
    `INSERT INTO ${META_TABLE} (id, project, dimension, stamp, build, made_at, build_rows, marks,`
      + ' embedding_model, embedding_hash, embedding_precision, collapse_version, specs_digest)'
      + ' VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      project,
      dimension,
      stamp,
      build.name,
      build.madeAt,
      build.rows,
      JSON.stringify(build.marks),
      build.embedding?.model ?? null,
      build.embedding?.hash ?? null,
      build.embedding?.precision ?? null,
      build.collapseVersion,
      build.specsDigest,
    ],
  );
}

/**
 * Whether the index in the database's schema `schema` is of the older
 * shape: it holds `index_fts`, and that table lacks one of the columns
 * beside the body. `false` for a database with no `index_fts`, which
 * holds no index at all, and for an index of this shape holding no row.
 */
export function holdsOldIndex(database: Database, schema = 'main'): boolean {
  const columns = database
    .query<{ readonly name: string }, [string, string]>('SELECT name FROM pragma_table_info(?, ?)')
    .all(FTS_TABLE, schema)
    .map((column) => column.name);
  return columns.length > 0 && !ADDED_COLUMNS.every((column) => columns.includes(column));
}

/** The embedding record of a metadata row, `null` for a build with no vectors. */
function embeddingOf(row: NamedMetaRow): EmbeddingRecord | null {
  const { dimension, embedding_hash: hash, embedding_model: model, embedding_precision: precision } = row;
  return model === null || hash === null || precision === null || dimension === null
    ? null
    : Object.freeze({ dimension, hash, model, precision });
}

/** The columns of a metadata row a named build alone holds, as its record. */
function buildRecordOf(row: NamedMetaRow): IndexBuildRecord {
  return Object.freeze({
    collapseVersion: row.collapse_version,
    embedding: embeddingOf(row),
    madeAt: row.made_at,
    marks: Object.freeze(JSON.parse(row.marks) as Record<string, number>),
    name: row.build,
    rows: row.build_rows,
    specsDigest: row.specs_digest,
  });
}

/**
 * The metadata row of the index in the database's schema `schema`, or
 * `null` for one that holds no metadata table or no row in it. `build` is
 * `null` for an index made before builds had names.
 */
export function readIndexMeta(database: Database, schema = 'main'): IndexMeta | null {
  const table = database
    .query<{ readonly name: string }, [string]>(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table' AND name = ?`)
    .get(META_TABLE);
  if (table === null) {
    return null;
  }
  const row = database
    .query<MetaRow | NamedMetaRow, []>(`SELECT * FROM ${schema}.${META_TABLE} WHERE id = 1`)
    .get();
  if (row === null) {
    return null;
  }
  return {
    build: 'build' in row
      ? buildRecordOf(row)
      : null,
    dimension: row.dimension,
    project: row.project,
    stamp: row.stamp,
  };
}
