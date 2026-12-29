/**
 * The rebuild-beside routine: an index file is never changed in place.
 * {@link rebuildIndex} builds a new one beside it from the store's rows,
 * checks it, and swaps it in with one rename. It mirrors the steps of
 * core's build-aside convention (`rebuild-aside.ts` in the effort store)
 * without importing it, since this package imports nothing from core.
 *
 * ## The steps
 *
 * 1. Refuse while a rollback journal or write-ahead log sits beside the
 *    index file: either means a write to it is in flight or was
 *    interrupted, and nothing but this routine's rename should change it.
 * 2. Refuse when the parallel file, `<index>.rebuild-<stamp>`, is
 *    already there, so two runs never overwrite each other's file. A
 *    refused run leaves that file where it found it.
 * 3. Build the parallel file: open it through the loader, which runs
 *    before the store is opened so macOS's library can still be named,
 *    create the schema, then read the store, opened read-only, and write
 *    one full-text row per row kept and, with vector search on, one
 *    vector row per row kept. The parallel file is closed once written.
 * 4. Check the parallel file on a connection of its own, so the bytes
 *    checked are the ones the rename swaps in: `PRAGMA integrity_check`
 *    must answer `ok`, and every index table ({@link indexTables}) must
 *    hold the rows the build kept, the metadata table one.
 * 5. Run the test hook {@link RebuildIndexHooks.beforeSwap}, then rename
 *    the parallel file over the index file, which replaces it in one
 *    step: a reader that opened the old file keeps reading it, and one
 *    opening the name afterwards reads the new file.
 *
 * Any failure from step 3 on removes the parallel file with its journal
 * and log and leaves the index file untouched. No backup is kept: the
 * index is derived from the store, so it is rebuilt, never restored.
 *
 * ## What is read
 *
 * The caller hands one {@link IndexTableSpec} per store table, plain data,
 * and the two functions a row's text and key come from. A table must
 * carry the origin pair (`origin_store`, `origin_seq`) and every column
 * its spec names, and one that lacks a column is refused naming it:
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
 * A kept row's full-text row and its vector row are written under one
 * `rowid`, its place among the rows kept, by which a search reads the
 * text of a hit.
 *
 * ## Vectors
 *
 * Vector search is on when the loader answered `vector: true` and an
 * {@link IndexEmbedder} was given. Without an embedder no vector table
 * is made, the answer's why is `no embedder configured`, and the
 * metadata row records a `null` dimension, as there is no embedder to
 * have one. Bodies are embedded {@link EMBED_BATCH} at a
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
import type { LoaderState, PrepareOptions, VectorAnswer } from './loader.js';
import type { Database } from 'bun:sqlite';

import { existsSync, renameSync, rmSync } from 'node:fs';

import { loadVector, openDatabase, openWithVector } from './loader.js';
import { createIndexSchema, FTS_TABLE, indexTables, META_TABLE, VECTOR_TABLE } from './schema.js';

/** A rebuild refused before the index file was changed. */
export class IndexRebuildRefusal extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'IndexRebuildRefusal';
  }
}

/** Rows left out of a table: those whose `column` holds `value`, as the caller's quote compares them. */
export interface IndexSkipRule {
  readonly column: string;
  readonly value: string | number;
}

/** One store table to index, as plain data. */
export interface IndexTableSpec {
  /** The store table, which carries the origin pair and every column named below. */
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
  /** Runs once the parallel file passed its checks, before it is renamed over the index file. */
  readonly beforeSwap?: (parallelPath: string) => void | Promise<void>;
}

/** What one rebuild is handed. */
export interface RebuildIndexOptions {
  /** The live index file, replaced by the rename; it need not exist yet. */
  readonly indexPath: string;
  /** The store file the rows are read from, opened read-only. */
  readonly storePath: string;
  /** The store tables to index, each named once. */
  readonly tables: readonly IndexTableSpec[];
  /** Answers each row's text, or `null` for a row to leave out. */
  readonly quote: IndexQuote;
  /** Answers the key a kept row's text collapses on, written as answered, an empty one too. */
  readonly collapseKey: (text: string) => string;
  /** The project whose rows the index holds, recorded in its metadata. */
  readonly project: string;
  /** The build stamp, naming the parallel file; letters, digits, `_` and `-`. A stamp of the clock when left out. */
  readonly stamp?: string;
  /** The embedder; without one vector search is off. */
  readonly embedder?: IndexEmbedder;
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

/** What a rebuild that swapped its file in answers. */
export interface RebuildIndexResult {
  /** The project recorded in the index's metadata. */
  readonly project: string;
  /** The build stamp recorded in the index's metadata. */
  readonly stamp: string;
  /** The rows kept, one full-text row each: those with an origin pair the quote answered a text for. */
  readonly rows: number;
  /** The rows embedded, one vector row each: `rows` with vector search on, 0 with it off. */
  readonly vectors: number;
  /** Each index table with the rows the check counted in it. */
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

/** The characters a stamp may hold, so it stays one file name. */
const STAMP_PATTERN = /^[\w-]+$/;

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

/** What a build reads the store's rows by. */
type RowReading = Pick<RebuildIndexOptions, 'collapseKey' | 'quote' | 'tables'>;

/** The parallel file of `indexPath` for `stamp`. */
export function parallelIndexPath(indexPath: string, stamp: string): string {
  return `${indexPath}${PARALLEL_SUFFIX}${stamp}`;
}

/** A stamp of the clock, as `20261108T230000123Z`. */
function clockStamp(): string {
  return new Date()
    .toISOString()
    .replace(/[-:.]/g, '');
}

/** A name quoted as an SQL identifier. */
function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Refuse the options before any file is touched. */
function checkOptions(specs: readonly IndexTableSpec[], stamp: string): void {
  if (!STAMP_PATTERN.test(stamp)) {
    throw new IndexRebuildRefusal(`the stamp ${JSON.stringify(stamp)} holds a character other than a letter, a digit, _ or -`);
  }
  const tables = specs.map((spec) => spec.name);
  const twice = tables.find((table, at) => tables.indexOf(table) !== at);
  if (twice !== undefined) {
    throw new IndexRebuildRefusal(`the table ${twice} is named twice, so its rows would be indexed twice`);
  }
}

/** Refuse while a journal or log beside the index file says a write is in flight or was interrupted. */
function refuseInFlight(indexPath: string): void {
  for (const suffix of ['-journal', '-wal']) {
    if (existsSync(`${indexPath}${suffix}`)) {
      throw new IndexRebuildRefusal(
        `${indexPath}${suffix} is there, so a write to the index is in flight or was interrupted;`
          + ' stop whatever writes it, then rebuild',
      );
    }
  }
}

/** Refuse a parallel file that is already there. */
function refuseTaken(parallelPath: string): void {
  if (existsSync(parallelPath)) {
    throw new IndexRebuildRefusal(`${parallelPath} is already there; move it aside or pass another stamp`);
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

/** The rows of one store table the build keeps: those with an origin pair the quote answers a text for. */
function readTable(store: Database, spec: IndexTableSpec, reading: RowReading): readonly KeptRow[] {
  const selected = selectedColumns(store, spec)
    .map(quoted)
    .join(', ');
  const rows = store
    .query<Record<string, unknown>, []>(
      `SELECT ${selected} FROM main.${quoted(spec.name)}`
        + ' WHERE origin_store IS NOT NULL AND origin_seq IS NOT NULL ORDER BY origin_store, origin_seq',
    )
    .all();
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

/** Every row kept of the tables named, read from the store opened read-only in one read transaction. */
function readStore(storePath: string, reading: RowReading, state: LoaderState | undefined): readonly KeptRow[] {
  const store = openDatabase(storePath, { readonly: true }, state);
  try {
    return store.transaction(() => reading.tables.flatMap((spec) => readTable(store, spec, reading)))();
  } finally {
    store.close();
  }
}

/** The `rowid` of the row kept at `at`, the same in both search tables. */
function rowidAt(at: number): number {
  return at + 1;
}

/** Write one full-text row per row kept, in one transaction. */
function writeFullText(database: Database, rows: readonly KeptRow[]): void {
  const insert = database.prepare<unknown, [number, string, string, number, string, string, string | null, string]>(
    `INSERT INTO ${FTS_TABLE} (rowid, row_table, origin_store, origin_seq, body, kind, row_date, collapse_key)`
      + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  database.transaction(() => {
    rows.forEach((row, at) => {
      insert.run(rowidAt(at), row.table, row.originStore, row.originSeq, row.text, row.kind, row.date, row.collapseKey);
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

/** Embed every body, {@link EMBED_BATCH} at a time, and write one vector row per row kept. */
async function writeVectors(database: Database, rows: readonly KeptRow[], embedder: IndexEmbedder): Promise<void> {
  const insert = database.prepare<unknown, [number, Float32Array, string, string, number]>(
    `INSERT INTO ${VECTOR_TABLE} (rowid, embedding, row_table, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)`,
  );
  for (let start = 0; start < rows.length; start += EMBED_BATCH) {
    const batch = rows.slice(start, start + EMBED_BATCH);
    const vectors = await embedder.embed(batch.map((row) => row.text));
    checkVectors(vectors, batch.length, embedder.dimension);
    database.transaction(() => {
      batch.forEach((row, at) => {
        insert.run(rowidAt(start + at), vectors[at] as Float32Array, row.table, row.originStore, row.originSeq);
      });
    })();
  }
}

/** The answer the rebuild works under: the loader's, then whether an embedder was given. */
function rebuildAnswer(loaded: VectorAnswer, embedder: IndexEmbedder | undefined): VectorAnswer {
  if (!loaded.vector) {
    return { vector: false, why: loaded.why };
  }
  return embedder === undefined
    ? { vector: false, why: NO_EMBEDDER }
    : { vector: true, why: null };
}

/** What the build step answers: the rows it kept and the answer it built under. */
interface Built {
  readonly rows: number;
  readonly answer: VectorAnswer;
}

/** Build the parallel file and close it. See the module note's step 3. */
async function build(options: RebuildIndexOptions, parallelPath: string, stamp: string): Promise<Built> {
  const { embedder, loader = {}, project, storePath } = options;
  const opened = openWithVector(parallelPath, loader);
  const { database } = opened;
  try {
    const answer = rebuildAnswer(opened, embedder);
    const dimension = embedder?.dimension ?? null;
    createIndexSchema(database, { dimension, project, stamp }, answer);
    const rows = readStore(storePath, options, loader.state);
    writeFullText(database, rows);
    if (answer.vector && embedder !== undefined) {
      await writeVectors(database, rows, embedder);
    }
    return { answer, rows: rows.length };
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

/** Check the closed parallel file on a connection of its own. See the module note's step 4. */
function check(parallelPath: string, built: Built, state: LoaderState | undefined): readonly IndexTableRows[] {
  const database = openDatabase(parallelPath, undefined, state);
  try {
    if (built.answer.vector) {
      const loaded = loadVector(database);
      if (!loaded.vector) {
        throw new IndexRebuildRefusal(`the rebuilt index cannot be checked: ${loaded.why ?? 'sqlite-vec did not load'}`);
      }
    }
    const integrity = integrityAnswer(database);
    if (integrity !== 'ok') {
      throw new IndexRebuildRefusal(`the rebuilt index failed integrity_check: ${integrity}`);
    }
    return indexTables(built.answer).map((table) => {
      const rows = database.query<{ readonly n: number }, []>(`SELECT count(*) AS n FROM main.${quoted(table)}`).get()?.n ?? 0;
      const expected = expectedRows(table, built.rows);
      if (rows !== expected) {
        throw new IndexRebuildRefusal(`the rebuilt ${table} holds ${String(rows)} rows, the build kept ${String(expected)}`);
      }
      return { rows, table };
    });
  } finally {
    database.close();
  }
}

/**
 * Rebuild the index file beside itself from the store's rows and swap
 * it in with one rename. Throws an {@link IndexRebuildRefusal} for a
 * refusal or a failed check, and rethrows any other failure, in every
 * case leaving the index file untouched and no parallel file of this
 * run behind. See the module note for the steps.
 */
export async function rebuildIndex(options: RebuildIndexOptions): Promise<RebuildIndexResult> {
  const { hooks = {}, indexPath, loader = {}, project, tables } = options;
  const stamp = options.stamp ?? clockStamp();
  checkOptions(tables, stamp);
  const parallelPath = parallelIndexPath(indexPath, stamp);
  refuseInFlight(indexPath);
  refuseTaken(parallelPath);
  try {
    const built = await build(options, parallelPath, stamp);
    await hooks.afterBuild?.(parallelPath);
    const counted = check(parallelPath, built, loader.state);
    await hooks.beforeSwap?.(parallelPath);
    renameSync(parallelPath, indexPath);
    return {
      project,
      rows: built.rows,
      stamp,
      tables: counted,
      vector: built.answer.vector,
      vectors: built.answer.vector
        ? built.rows
        : 0,
      why: built.answer.why,
    };
  } catch (error) {
    removeParallel(parallelPath);
    throw error;
  }
}
