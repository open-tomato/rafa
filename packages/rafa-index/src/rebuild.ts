/**
 * The rebuild-beside routine: an index file is never changed in place.
 * {@link rebuildIndex} builds a new one beside it from the store's rows,
 * checks it, and swaps it in as a named build. The new one is made from
 * zero, or as a delta on a copy of the serving build; `delta.ts` says
 * when, and a delta with nothing to add makes no build. It mirrors the
 * steps of core's build-aside convention (`rebuild-aside.ts` in the effort store)
 * without importing it, since this package imports nothing from core.
 *
 * ## The steps
 *
 * 1. Refuse options that cannot make a build, then refuse while a
 *    rollback journal or write-ahead log sits beside the index file:
 *    either means a write to it is in flight or was interrupted, and
 *    nothing but a swap should change it.
 * 2. Take the build's stamp, the clock's or one millisecond past the
 *    newest build held (`stampAfter`), and refuse when the parallel file,
 *    `<index>.rebuild-<stamp>`, is already there, so two runs never
 *    overwrite each other's file. A refused run leaves that file where it
 *    found it.
 * 3. Read what the build holds. Vector search is measured on a database
 *    in memory, before any file is opened so macOS's library can still be
 *    named. The serving build's metadata is read unless a rebuild from
 *    zero was asked for, then the store, opened read-only: every row of
 *    it, or those above the marks of a build that may be copied. With
 *    none of those kept the run ends here, answering the serving build.
 * 4. Build the parallel file: create the schema in a new file, or copy the
 *    serving build, then write one full-text row per row kept and, with
 *    vector search on, one vector row per row kept. The metadata row is
 *    written last, since the build's name holds the count of rows. The
 *    parallel file is closed once written.
 * 5. Check the parallel file on a connection of its own, so the bytes
 *    checked are the ones swapped in: `PRAGMA integrity_check` must
 *    answer `ok`, and every index table ({@link indexTables}) must hold
 *    the rows the build kept, copied and added together, the metadata
 *    table one.
 * 6. Run the test hook {@link RebuildIndexHooks.beforeSwap}, then swap the
 *    parallel file in under the build's name (`swapInBuild`), which
 *    changes what the index file's name reads in one step: a reader that
 *    opened the old build keeps reading it, and one opening the name
 *    afterwards reads the new one.
 * 7. Delete the oldest builds past {@link RebuildIndexOptions.keepBuilds}.
 *    The new build serves by then, so a file that cannot be deleted
 *    rejects the call and changes nothing else.
 *
 * Any failure from step 3 to step 6 removes the parallel file with its
 * journal and log and leaves the index file and every build held as they
 * were.
 *
 * ## What is read
 *
 * The caller hands one {@link IndexTableSpec} per store table, plain data,
 * and the two functions a row's text and key come from. A table must
 * carry `seq`, the origin pair (`origin_store`, `origin_seq`) and every
 * column its spec names, and one that lacks a column is refused naming it:
 * SQLite reads a double-quoted name it does not know as a string, so the
 * column's name would be indexed as its text.
 *
 * Each row is handed to {@link RebuildIndexOptions.quote} with its spec,
 * holding the origin pair and the spec's quoted, date and skip columns. A
 * row it answers `null` for is left out, so which rows are quoted is the
 * caller's rule and this module restates none of it, the skip rule
 * included. A row kept is indexed under its table and origin pair, with
 * the text answered as its body, its spec's kind, its date column as
 * stored, and the key {@link RebuildIndexOptions.collapseKey} answers for
 * the text. A row whose origin pair is null names no row a search can
 * answer, so it is never read.
 *
 * Beside the rows a build records its mark per table, the highest `seq`
 * the table held in the same read transaction. The mark covers every row,
 * those left out of the index among them, so a row above it is one no
 * build has read. The highest `seq` of each table is read before its
 * rows, so a store that no longer reaches a mark is read whole.
 *
 * A kept row's full-text row and its vector row are written under one
 * `rowid`, its place among the rows kept after any copied, by which a
 * search reads the text of a hit.
 *
 * ## Vectors
 *
 * Vector search is on when the loader answered `vector: true` and an
 * {@link IndexEmbedder} was given. Without an embedder no vector table
 * is made, the answer's why is `no embedder configured`, and the
 * metadata row records a `null` dimension, as there is no embedder to
 * have one. An embedder comes with the {@link EmbeddingRecord} its vectors
 * are made under, refused when missing (`checkEmbeddingRecord`). A build
 * holding vectors records it and is named by its hash; one holding none
 * records no embedding record, whatever it was handed. Bodies are embedded {@link EMBED_BATCH} at a
 * time, and an embedder that answers another count of vectors, or a
 * vector of another length than its dimension, fails the rebuild.
 *
 * ## The store
 *
 * The store file is only ever opened read-only, and read in one read
 * transaction so every table is read at one point of its history. A
 * read-only open of a store in rollback-journal mode writes no file, so
 * the store's bytes are the same before and after.
 */
import type { RebuildMade, TableMarks } from './delta.js';
import type { EmbeddingRecord } from './embedding-record.js';
import type { LoaderState, PrepareOptions, VectorAnswer } from './loader.js';
import type { NamedIndexMeta } from './schema.js';
import type { Database } from 'bun:sqlite';

import { existsSync, rmSync } from 'node:fs';

import { checkKeepBuilds, heldBuilds, IndexRebuildRefusal, pruneBuilds, refuseInFlight, swapInBuild } from './build-files.js';
import { buildName, shortHash, specsDigest, stampAfter } from './build-name.js';
import { copyableBuild, copyServingBuild, openCopy, reachesMarks } from './delta.js';
import { checkEmbeddingRecord } from './embedding-record.js';
import { loadVector, openDatabase, openWithVector } from './loader.js';
import { createIndexSchema, FTS_TABLE, indexTables, META_TABLE, VECTOR_TABLE, writeIndexMeta } from './schema.js';

export { IndexRebuildRefusal } from './build-files.js';

/** Rows left out of a table: those whose `column` holds `value`, as the caller's quote compares them. */
export interface IndexSkipRule {
  readonly column: string;
  readonly value: string | number;
}

/** One store table to index, as plain data. */
export interface IndexTableSpec {
  /** The store table, which carries `seq`, the origin pair and every column named below. */
  readonly name: string;
  /** The columns whose text is quoted, in the order the quote joins them. */
  readonly columns: readonly string[];
  /** What a reader calls one row of the table, written beside its text. */
  readonly kind: string;
  /** The column holding the row's date, written as stored. */
  readonly dateColumn: string;
  /** The rows never quoted. Absent when every row may be. */
  readonly skip?: IndexSkipRule;
}

/** The text a row of `spec`'s table is indexed by, or `null` to leave the row out. */
export type IndexQuote = (spec: IndexTableSpec, row: Readonly<Record<string, unknown>>) => string | null;

/** The embedder a rebuild hands each batch of bodies to. */
export interface IndexEmbedder {
  /** The length of every vector it answers, a whole number from 1 to the schema's cap. */
  readonly dimension: number;
  /** One vector per text, in the order of the texts. */
  readonly embed: (texts: readonly string[]) => Promise<readonly Float32Array[]>;
}

/** The hooks a test runs inside a rebuild, each handed the parallel file's path. */
export interface RebuildIndexHooks {
  /** Runs once the parallel file is written and closed, before it is checked. */
  readonly afterBuild?: (parallelPath: string) => void | Promise<void>;
  /** Runs once the parallel file passed its checks, before it is swapped in as the serving build. */
  readonly beforeSwap?: (parallelPath: string) => void | Promise<void>;
}

/** What one rebuild is handed. */
export interface RebuildIndexOptions {
  /** The index file, which the swap puts on the new build; it need not exist yet. The builds are held beside it. */
  readonly indexPath: string;
  /** The store file the rows are read from, opened read-only. */
  readonly storePath: string;
  /** The store tables to index, each named once. */
  readonly tables: readonly IndexTableSpec[];
  /** Answers each row's text, or `null` for a row to leave out. */
  readonly quote: IndexQuote;
  /** Answers the key a kept row's text collapses on, written as answered, an empty one too. */
  readonly collapseKey: (text: string) => string;
  /** The version of the rule `collapseKey` answers by, recorded in the build. */
  readonly collapseVersion: number;
  /** The project whose rows the index holds, recorded in its metadata. */
  readonly project: string;
  /** The clock the build is stamped by, the process's own when left out. */
  readonly now?: () => Date;
  /** The embedder; without one vector search is off. */
  readonly embedder?: IndexEmbedder;
  /** The record the embedder's vectors are made under, needed with an embedder and unread without one. */
  readonly embeddingRecord?: EmbeddingRecord;
  /** Whether to build from zero whatever serves; a copy of the serving build is added to when `false` or left out, and it may be copied. */
  readonly full?: boolean;
  /** How many named builds to keep, the serving one included; every one when `null` or left out. */
  readonly keepBuilds?: number | null;
  /** The loader's inputs, the process's own when left out. */
  readonly loader?: PrepareOptions;
  /** The test hooks. */
  readonly hooks?: RebuildIndexHooks;
}

/** An index table with the rows it holds. */
export interface IndexTableRows {
  readonly table: string;
  readonly rows: number;
}

/** What a rebuild answers of the build that serves after it, one it made or, with `made` `none`, the one that served before. */
export interface RebuildIndexResult {
  /** What the rebuild did. */
  readonly made: RebuildMade;
  /** The project recorded in the index's metadata. */
  readonly project: string;
  /** The build's name. */
  readonly build: string;
  /** The build stamp its name opens with, recorded in the index's metadata. */
  readonly stamp: string;
  /** The rows the build holds, copied ones included, one full-text row each: those with an origin pair the quote answered a text for. */
  readonly rows: number;
  /** The vector rows the build holds: `rows` with vector search on, 0 with it off. A delta embedded only those it added. */
  readonly vectors: number;
  /** Each index table with the rows the check of its build counted in it. */
  readonly tables: readonly IndexTableRows[];
  /** Whether the index holds the vector table. */
  readonly vector: boolean;
  /** Why it does not, `null` when it does. */
  readonly why: string | null;
}

/** How many bodies one call of the embedder is handed. */
export const EMBED_BATCH = 64;

/** The why of an index built without an embedder. */
export const NO_EMBEDDER = 'no embedder configured';

/** The suffix between the index file's name and the stamp in the parallel file's name. */
export const PARALLEL_SUFFIX = '.rebuild-';

/** The column a store numbers a table's rows by, which a mark is read from. */
const SEQ_COLUMN = 'seq';

/** The columns naming a row, which every indexed table carries. */
const ORIGIN_COLUMNS: readonly string[] = Object.freeze(['origin_store', 'origin_seq']);

/** One store row as the build keeps it. */
interface KeptRow {
  readonly table: string;
  readonly originStore: string;
  readonly originSeq: number;
  readonly text: string;
  readonly kind: string;
  readonly date: string | null;
  readonly collapseKey: string;
}

/** What one read of the store answers: the rows kept, the mark of each table read, and the build the rows are to be added to. */
interface StoreReading {
  /** The serving build's metadata, the rows being those above its marks; `null` for every row of the store. */
  readonly copied: NamedIndexMeta | null;
  readonly rows: readonly KeptRow[];
  readonly marks: TableMarks;
}

/** What a build reads the store's rows by. */
type RowReading = Pick<RebuildIndexOptions, 'collapseKey' | 'quote' | 'tables'>;

/** The parallel file of `indexPath` for `stamp`. */
export function parallelIndexPath(indexPath: string, stamp: string): string {
  return `${indexPath}${PARALLEL_SUFFIX}${stamp}`;
}

/** A name quoted as an SQL identifier. */
function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Refuse the options before any file is touched, answering the record the embedder's vectors are made under. */
function checkOptions(options: RebuildIndexOptions): EmbeddingRecord | null {
  const { embedder, embeddingRecord, keepBuilds = null } = options;
  const tables = options.tables.map((spec) => spec.name);
  const twice = tables.find((table, at) => tables.indexOf(table) !== at);
  if (twice !== undefined) {
    throw new IndexRebuildRefusal(`the table ${twice} is named twice, so its rows would be indexed twice`);
  }
  checkKeepBuilds(keepBuilds);
  if (embedder === undefined) return null;
  const record = checkEmbeddingRecord(embeddingRecord, embedder);
  // A hash no build can be named by is refused here, before any text is embedded.
  shortHash(record.hash);
  return record;
}

/** Refuse a parallel file that is already there. */
function refuseTaken(parallelPath: string): void {
  if (existsSync(parallelPath)) {
    throw new IndexRebuildRefusal(`${parallelPath} is already there, so another rebuild is running or was interrupted; remove it once none is running`);
  }
}

/** Delete the parallel file and any journal or log it left. */
function removeParallel(parallelPath: string): void {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    rmSync(`${parallelPath}${suffix}`, { force: true });
  }
}

/** The columns read for a spec: the origin pair, then every column it names, each once. Refuses a table lacking any. */
function selectedColumns(store: Database, spec: IndexTableSpec): readonly string[] {
  const { columns, dateColumn, name, skip } = spec;
  const held = store
    .query<{ readonly name: string }, []>(`PRAGMA main.table_info(${quoted(name)})`)
    .all()
    .map((column) => column.name);
  if (held.length === 0) {
    throw new IndexRebuildRefusal(`the store holds no table ${name}`);
  }
  if (ORIGIN_COLUMNS.some((column) => !held.includes(column))) {
    throw new IndexRebuildRefusal(`the store table ${name} carries no origin pair (${ORIGIN_COLUMNS.join(', ')})`);
  }
  if (!held.includes(SEQ_COLUMN)) {
    throw new IndexRebuildRefusal(`the store table ${name} carries no ${SEQ_COLUMN}, which a build's mark is read from`);
  }
  const skipColumns = skip === undefined
    ? []
    : [skip.column];
  const named = [...new Set([...ORIGIN_COLUMNS, ...columns, dateColumn, ...skipColumns])];
  const missing = named.filter((column) => !held.includes(column));
  if (missing.length > 0) {
    throw new IndexRebuildRefusal(`the store table ${name} lacks a column its spec names: ${missing.join(', ')}`);
  }
  return named;
}

/** One table to read: its spec, and the columns {@link selectedColumns} answered for it. */
interface TableRead {
  readonly spec: IndexTableSpec;
  readonly columns: readonly string[];
}

/** The rows of one store table the build keeps, those above `mark` only when one is given: those with an origin pair the quote answers a text for. */
function readTable(store: Database, read: TableRead, reading: RowReading, mark: number | null): readonly KeptRow[] {
  const { columns, spec } = read;
  const selected = columns
    .map(quoted)
    .join(', ');
  const above = mark === null
    ? ''
    : ` AND ${quoted(SEQ_COLUMN)} > ?`;
  const rows = store
    .query<Record<string, unknown>, number[]>(
      `SELECT ${selected} FROM main.${quoted(spec.name)}`
        + ` WHERE origin_store IS NOT NULL AND origin_seq IS NOT NULL${above} ORDER BY origin_store, origin_seq`,
    )
    .all(...(mark === null
      ? []
      : [mark]));
  return rows.flatMap((row) => {
    const text = reading.quote(spec, row);
    if (text === null) {
      return [];
    }
    const date = row[spec.dateColumn] ?? null;
    return [{
      collapseKey: reading.collapseKey(text),
      date: date === null
        ? null
        : String(date),
      kind: spec.kind,
      originSeq: Number(row.origin_seq),
      originStore: String(row.origin_store),
      table: spec.name,
      text,
    }];
  });
}

/** The highest `seq` of a table {@link selectedColumns} found one in, over every row it holds, 0 for one with none. */
function readMark(store: Database, spec: IndexTableSpec): number {
  return store
    .query<{ readonly mark: number | null }, []>(`SELECT max(${quoted(SEQ_COLUMN)}) AS mark FROM main.${quoted(spec.name)}`)
    .get()?.mark ?? 0;
}

/**
 * The rows kept of the tables named and each table's mark, read from the
 * store opened read-only in one read transaction: the rows above the marks
 * of `copyable` when the store still reaches them, else every row.
 */
function readStore(storePath: string, reading: RowReading, copyable: NamedIndexMeta | null, state: LoaderState | undefined): StoreReading {
  const store = openDatabase(storePath, { readonly: true }, state);
  try {
    return store.transaction((): StoreReading => {
      const reads = reading.tables.map((spec) => ({ columns: selectedColumns(store, spec), spec }));
      const marks = Object.fromEntries(reads.map(({ spec }) => [spec.name, readMark(store, spec)]));
      const copied = copyable !== null && reachesMarks(copyable.build.marks, marks)
        ? copyable
        : null;
      const rows = reads.flatMap((read) => readTable(store, read, reading, copied?.build.marks[read.spec.name] ?? null));
      return { copied, marks, rows };
    })();
  } finally {
    store.close();
  }
}

/** Write one full-text row per row kept, under the `rowid`s after `last`, in one transaction. */
function writeFullText(database: Database, rows: readonly KeptRow[], last: number): void {
  const insert = database.prepare<unknown, [number, string, string, number, string, string, string | null, string]>(
    `INSERT INTO ${FTS_TABLE} (rowid, row_table, origin_store, origin_seq, body, kind, row_date, collapse_key)`
      + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  database.transaction(() => {
    rows.forEach((row, at) => {
      insert.run(last + 1 + at, row.table, row.originStore, row.originSeq, row.text, row.kind, row.date, row.collapseKey);
    });
  })();
}

/** Refuse an embedder's answer for a batch that is not one vector of its dimension per text. */
function checkVectors(vectors: readonly Float32Array[], texts: number, dimension: number): void {
  if (vectors.length !== texts) {
    throw new IndexRebuildRefusal(`the embedder answered ${String(vectors.length)} vectors for ${String(texts)} texts`);
  }
  const wrong = vectors.find((vector) => vector.length !== dimension);
  if (wrong !== undefined) {
    throw new IndexRebuildRefusal(`the embedder answered a vector of ${String(wrong.length)} numbers, its dimension being ${String(dimension)}`);
  }
}

/** Embed every body, {@link EMBED_BATCH} at a time, and write one vector row per row kept, under the `rowid`s {@link writeFullText} gave them. */
async function writeVectors(database: Database, rows: readonly KeptRow[], embedder: IndexEmbedder, last: number): Promise<void> {
  const insert = database.prepare<unknown, [number, Float32Array, string, string, number]>(
    `INSERT INTO ${VECTOR_TABLE} (rowid, embedding, row_table, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)`,
  );
  for (let start = 0; start < rows.length; start += EMBED_BATCH) {
    const batch = rows.slice(start, start + EMBED_BATCH);
    const vectors = await embedder.embed(batch.map((row) => row.text));
    checkVectors(vectors, batch.length, embedder.dimension);
    database.transaction(() => {
      batch.forEach((row, at) => {
        insert.run(last + 1 + start + at, vectors[at] as Float32Array, row.table, row.originStore, row.originSeq);
      });
    })();
  }
}

/** The answer the rebuild works under: the loader's, measured on a database in memory, then whether an embedder was given. */
function measureVector(loader: PrepareOptions, embedder: IndexEmbedder | undefined): VectorAnswer {
  const { database, vector, why } = openWithVector(':memory:', loader);
  database.close();
  if (!vector) {
    return { vector: false, why };
  }
  return embedder === undefined
    ? { vector: false, why: NO_EMBEDDER }
    : { vector: true, why: null };
}

/** Open the parallel file, with `sqlite-vec` loaded when it is to hold vectors. Refuses when that fails, which it did not at {@link measureVector}. */
function openParallel(parallelPath: string, answer: VectorAnswer, state: LoaderState | undefined): Database {
  const database = openDatabase(parallelPath, undefined, state);
  const loaded = answer.vector
    ? loadVector(database)
    : answer;
  if (answer.vector && !loaded.vector) {
    database.close();
    throw new IndexRebuildRefusal(`the rebuilt index cannot be opened: ${loaded.why ?? 'sqlite-vec did not load'}`);
  }
  return database;
}

/** What a build is made from: its stamp, the clock's time it was taken at, the vector answer, the record its vectors are made under, and the rows read. */
interface BuildPlan {
  readonly stamp: string;
  readonly at: Date;
  readonly answer: VectorAnswer;
  readonly embedding: EmbeddingRecord | null;
  readonly specsDigest: string;
  readonly reading: StoreReading;
}

/** What the build step answers: the build's name, and the rows it holds, copied and added. */
interface Built {
  readonly name: string;
  readonly copied: number;
  readonly added: number;
}

/** Measure what the build is made under and read its rows. See the module note's step 3. */
function planBuild(options: RebuildIndexOptions, record: EmbeddingRecord | null, stamped: Pick<BuildPlan, 'at' | 'stamp'>): BuildPlan {
  const { collapseVersion, embedder, full = false, indexPath, loader = {}, storePath, tables } = options;
  const answer = measureVector(loader, embedder);
  const embedding = answer.vector
    ? record
    : null;
  const digest = specsDigest(tables);
  const copyable = full
    ? null
    : copyableBuild(indexPath, { collapseVersion, embedding, specsDigest: digest }, loader.state);
  const reading = readStore(storePath, options, copyable, loader.state);
  return { ...stamped, answer, embedding, reading, specsDigest: digest };
}

/** Build the parallel file and close it. See the module note's step 4. */
async function build(options: RebuildIndexOptions, parallelPath: string, plan: BuildPlan): Promise<Built> {
  const { collapseVersion, embedder, indexPath, loader = {}, project } = options;
  const { answer, at, embedding, reading, specsDigest: digest, stamp } = plan;
  const { copied, marks, rows } = reading;
  const dimension = embedder?.dimension ?? null;
  if (copied !== null) await copyServingBuild(indexPath, parallelPath);
  const database = openParallel(parallelPath, answer, loader.state);
  try {
    if (copied === null) createIndexSchema(database, dimension, answer);
    const last = copied === null
      ? 0
      : openCopy(database, copied);
    writeFullText(database, rows, last);
    if (answer.vector && embedder !== undefined) {
      await writeVectors(database, rows, embedder, last);
    }
    const built = { added: rows.length, copied: copied?.build.rows ?? 0 };
    const held = built.copied + built.added;
    const name = buildName(stamp, held, embedding);
    writeIndexMeta(database, {
      build: { collapseVersion, embedding, madeAt: at.toISOString(), marks, name, rows: held, specsDigest: digest },
      dimension,
      project,
      stamp,
    });
    return { ...built, name };
  } finally {
    database.close();
  }
}

/** The rows each index table should hold after a build that kept `rows`. */
function expectedRows(table: string, rows: number): number {
  return table === META_TABLE
    ? 1
    : rows;
}

/** The SQLite answer to `PRAGMA integrity_check`, its lines joined into one. */
function integrityAnswer(database: Database): string {
  return database
    .query<{ readonly integrity_check: string }, []>('PRAGMA main.integrity_check')
    .all()
    .map((row) => row.integrity_check.replaceAll('\n', '; '))
    .join('; ');
}

/** What a failed check of a delta ends with: a fault it copied is in every later copy, and only a build from zero is rid of it. */
const COPY_REMEDY = '; if the build copied is at fault, a full rebuild makes one from zero';

/** Check the closed parallel file on a connection of its own. See the module note's step 5. */
function check(parallelPath: string, built: Built, answer: VectorAnswer, state: LoaderState | undefined): readonly IndexTableRows[] {
  const { added, copied } = built;
  const [kept, remedy] = copied === 0
    ? ['kept', '']
    : [`copied ${String(copied)} and added ${String(added)}, so it kept`, COPY_REMEDY];
  const database = openParallel(parallelPath, answer, state);
  try {
    const integrity = integrityAnswer(database);
    if (integrity !== 'ok') {
      throw new IndexRebuildRefusal(`the rebuilt index failed integrity_check: ${integrity}${remedy}`);
    }
    return indexTables(answer).map((table) => {
      const rows = database.query<{ readonly n: number }, []>(`SELECT count(*) AS n FROM main.${quoted(table)}`).get()?.n ?? 0;
      const expected = expectedRows(table, copied + added);
      if (rows !== expected) {
        throw new IndexRebuildRefusal(`the rebuilt ${table} holds ${String(rows)} rows, the build ${kept} ${String(expected)}${remedy}`);
      }
      return { rows, table };
    });
  } finally {
    database.close();
  }
}

/** The rows a build holds as a result tells them. */
function heldRows(rows: number, answer: VectorAnswer): Pick<RebuildIndexResult, 'rows' | 'vector' | 'vectors' | 'why'> {
  return {
    rows,
    vector: answer.vector,
    vectors: answer.vector
      ? rows
      : 0,
    why: answer.why,
  };
}

/** The answer of a rebuild that kept no new row: the serving build, as it recorded itself. */
function nothingNew(serving: NamedIndexMeta, answer: VectorAnswer): RebuildIndexResult {
  const { build: { name, rows }, project, stamp } = serving;
  return {
    ...heldRows(rows, answer),
    build: name,
    made: 'none',
    project,
    stamp,
    tables: indexTables(answer).map((table) => ({ rows: expectedRows(table, rows), table })),
  };
}

/**
 * Build a new index beside the index file and swap it in as the serving
 * build, answering its name and what was made: a build from zero, a copy
 * of the serving build with the store's new rows added, or nothing when no
 * new row was kept. Throws an {@link IndexRebuildRefusal} for a refusal or
 * a failed check, a `TypeError` for an embedder with no record of its own,
 * and rethrows any other failure. A failure before the swap leaves the
 * index file and the builds held untouched, and no file of this run
 * behind. See the module note for the steps.
 */
export async function rebuildIndex(options: RebuildIndexOptions): Promise<RebuildIndexResult> {
  const { hooks = {}, indexPath, keepBuilds = null, loader = {}, now = () => new Date(), project } = options;
  const record = checkOptions(options);
  refuseInFlight(indexPath);
  const at = now();
  const stamp = stampAfter(at, heldBuilds(indexPath).at(-1)?.stamp ?? null);
  const parallelPath = parallelIndexPath(indexPath, stamp);
  refuseTaken(parallelPath);
  const plan = planBuild(options, record, { at, stamp });
  const { answer, reading: { copied, rows } } = plan;
  if (copied !== null && rows.length === 0) return nothingNew(copied, answer);
  let built: Built;
  let counted: readonly IndexTableRows[];
  try {
    built = await build(options, parallelPath, plan);
    await hooks.afterBuild?.(parallelPath);
    counted = check(parallelPath, built, answer, loader.state);
    await hooks.beforeSwap?.(parallelPath);
    swapInBuild(indexPath, parallelPath, built.name);
  } catch (error) {
    removeParallel(parallelPath);
    throw error;
  }
  pruneBuilds(indexPath, keepBuilds, loader.state);
  return {
    ...heldRows(built.copied + built.added, answer),
    build: built.name,
    made: copied === null
      ? 'full'
      : 'delta',
    project,
    stamp,
    tables: counted,
  };
}
