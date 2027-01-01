/**
 * The SQLite connector's index half: the {@link HubIndex} over the hub's
 * store file, built on `packages/rafa-index`. `connectSqliteHub` in
 * `sqlite.ts` opens it beside the store half; this file names no store
 * file of its own and takes both paths from its caller.
 *
 * ## The files
 *
 * The index lives in its own file beside the store, `<store>.index.sqlite`
 * (`indexFileName` in `sqlite.ts`), and never in the store file:
 * `mergeStore` builds every merge in a new file and renames it over the
 * store, so an index table inside it would be gone after the next push.
 * The index is never written in place. {@link HubIndex.rebuild} runs
 * `rebuildIndex`, which builds a file beside the index, checks it, keeps it
 * as the named build `<store>.index.<build>.sqlite` and puts the index
 * file's name on it in one step, as a hard link. The index file is the
 * only one this half attaches, and a named build is never written again
 * (`build-files.ts` in `rafa-index`).
 *
 * That needs a directory that takes hard links, so the open tries one
 * first: it writes a temporary file beside the index file, links a second
 * name to it, and removes both. A directory that takes none is refused,
 * naming it and the reason, before anything is built there, in place of a
 * first rebuild that fails at its end.
 *
 * ## One index per project
 *
 * A half is one project's index: its store file and its index file
 * beside it, so a hub serving several projects opens one half each,
 * under each project's `storePath`. {@link routeSqliteHubIndex} is the
 * port's index over them. Every call runs on the
 * half of the project its request names, and a rebuild records that
 * project; one naming none, which a rebuild cannot, runs on the first
 * served project's half. Which half a project is, and when it opens, is
 * `sqlite.ts`'s to say.
 *
 * ## One read connection, attached
 *
 * The index half holds one read-only connection on the store file, with
 * the index file attached to it as {@link INDEX_SCHEMA}. The store is its
 * `main`, which `links` walks, and the index is the attached schema, which
 * `search` reads. Both names are put on another file while the hub runs:
 * the store by every push that adds rows, the index by every rebuild and
 * rollback. A
 * connection that opened the old file keeps reading it. So before each
 * `search` and `links` the half reads both files' device and inode and
 * compares them with what it attached. When either has changed, it
 * closes the connection and opens and attaches again. Each file is
 * read before it is opened or attached. If a rename lands between the
 * read and the open, the half holds an older identity than the file it
 * opened, and the next call attaches once more.
 *
 * When the index file is not there at open, the half builds it from the
 * store's rows with one rebuild, recording {@link SqliteHubIndexOptions.project},
 * so the file can be attached and a search answers. It builds the file
 * again the same way when the one there is of the old shape, its
 * `index_fts` made before it held a row's kind, date and collapse key
 * (`holdsOldIndex` in `rafa-index`), which no search could answer hits
 * from. A file of this shape is attached as it is, one holding no row
 * among them, and one made before builds had names: it answers `fts`
 * searches until its first rebuild, which puts a named build in its
 * place. One of the old shape renamed in at a later `search`, as an
 * older hub's rebuild would, is refused by `rafa-index`'s `search`, naming
 * the rebuild. When the index file is gone at a
 * later `search` or `links`, that call is refused, naming the file and the
 * rebuild, and a `rebuild` builds it again: a rebuild reads the store's
 * tables on a short read connection of its own and needs no index attached.
 *
 * ## Capabilities
 *
 * They are computed once, at open, from what was measured there and never
 * from what the engine is assumed to hold:
 *
 *   - `fts` is whether the engine has FTS5 compiled in, read with
 *     `sqlite_compileoption_used('ENABLE_FTS5')` on the read connection.
 *     Every index table set needs FTS5, so an engine without it fails
 *     the open, naming FTS5, before any index file is written.
 *   - `vector` is `true` when the loader's answer, which the connector
 *     takes before it opens any database ({@link SqliteHubIndexOptions.prepared}),
 *     is `true`, `sqlite-vec` loads into the read connection, and an
 *     embedder was given. Otherwise it is `false`, and the half keeps the
 *     why: the loader's, the load's, or `no embedder configured`.
 *   - `graph` is whether the store holds a `ref_links` table at open.
 *
 * Beside them the half keeps {@link SqliteHubIndex.sqliteVec}, the
 * extension's own answer at open: whether `sqlite-vec` loaded into the
 * read connection, or the loader's why when the loader answered `false`
 * and nothing was loaded. It is not `vector`: with no embedder the
 * extension can load and `vector` still be `false`. The hub logs it on
 * its `store.opened` line (`server.ts`).
 *
 * The index answers no `projection`: whether a pull is projected is the
 * store's answer, which `connectSqliteHub` composes beside these three.
 *
 * ## Refusals
 *
 * A `search` with `mode: 'vector'` or `'hybrid'` while `vector` is `false`
 * is refused by `rafa-index`'s `search`, with a message naming the why and
 * `fts`. A `rebuild` with `scope: 'vector'` while `vector` is `false` is
 * refused the same way, naming `fts`, before any file is touched.
 *
 * ## The embedding record
 *
 * An embedder is given with the record its vectors are made under
 * (`embedding-record.ts` in `rafa-index`), and {@link checkedEmbedding}
 * holds the two to one pair before anything opens, as the Postgres
 * connector does: neither is given without the other, and their
 * dimensions are one.
 *
 * Vectors of two records are not one space. So while `vector` is `true`
 * and the serving build's record is not the configured one, a `vector` or
 * `hybrid` search is refused, naming both records and the rebuild. A build
 * made with no vectors, and an index made before builds had names, which
 * records none, are refused the same way. The record is read from the
 * attached build at each such search, so the next one after a rebuild
 * answers. `fts` searches answer throughout, and `capabilities()` goes on
 * answering `vector: true`: it says what the connector can do, not what
 * the serving build holds.
 *
 * ## What a rebuild reads
 *
 * The tables indexed are those core's registry, `QUOTABLE_ROWS`, holds a
 * quotable entry for, of the catalogue tables the store holds, in
 * catalogue order. They are read from the store at each rebuild, since a
 * push can bring the store forward to a table it did not hold. Each is
 * handed to `rebuildIndex` as a spec, plain data from its entry, with the
 * two functions a row's text and key come from: core's `quoteOf`, which
 * holds every row rule, and core's `strippedText`. A row `quoteOf` answers
 * nothing for is not indexed, nor is one with no origin pair, and a table
 * lacking a column its entry names fails the rebuild, naming it.
 *
 * A rebuild copies the serving build and adds the rows the store took
 * since, makes no build when there are none, and starts from zero when its
 * request says `full` or the serving build cannot be copied (`delta.ts` in
 * `rafa-index` says when). A rebuild of any scope makes a whole build,
 * since the swap replaces the whole file: a scope names the least it must
 * hold. It embeds only when `vector` is `true`, so the vector half is built
 * under the answer `capabilities()` gives. The oldest builds past
 * {@link SqliteHubIndexOptions.keepBuilds} are deleted after each build.
 *
 * Rebuilds and rollbacks of one half run one after the other, in the
 * order asked: each reads the serving build and the names already taken,
 * which the one before it changes. A failed one rejects its own call
 * alone, and one still waiting when the half closes is refused.
 *
 * ## The builds
 *
 * `builds` lists the named builds held beside the index file, each read
 * from its own file, and marks the one the index file is. It waits for no
 * rebuild. `rollback` puts the index file's name on a build held
 * (`pointAtBuild` in `rafa-index`), and the next `search` finds another
 * inode there and attaches it. A `search` answers the build's name as the
 * attached file holds it, so the name is that of the file its hits were
 * read from, whatever the index file is by then.
 *
 * A rollback is refused, with no file changed, for a name no build held
 * has, listing those held, and by the rule the Postgres connector
 * refuses one by, read against the configured embedding record in place
 * of a stored one: a build whose vectors were made under another record,
 * naming both, whether or not `vector` is `true`; and a build with no
 * vectors while it is, which would leave a vector search nothing to
 * read. The build that already serves is answered as it is.
 */
import type {
  HubIndexCapabilities,
  HubIndex,
  IndexBuildsRequest,
  IndexBuildsResult,
  IndexBuildSummary,
  IndexLinksRequest,
  IndexLinksResult,
  IndexRebuildRequest,
  IndexRebuildResult,
  IndexRollbackRequest,
  IndexRollbackResult,
  IndexSearchRequest,
  IndexSearchResult,
} from './port.js';
import type { EmbeddingRecord, HeldBuild, IndexBuildRecord, IndexEmbedder, IndexTableSpec, LoaderState, RebuildIndexResult, SearchMode, VectorAnswer } from '@open-tomato/rafa-index';
import type { Database } from 'bun:sqlite';

import { randomUUID } from 'node:crypto';
import { linkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { QUOTABLE_ROWS, quoteOf } from '@open-tomato/rafa/store/quotable-rows';
import { COLLAPSE_RULE_VERSION, strippedText } from '@open-tomato/rafa/triage/bug-key';
import {
  checkEmbeddingRecord,
  describeEmbeddingRecord,
  heldBuilds,
  holdsOldIndex,
  holdsRefLinks,
  IndexRebuildRefusal,
  IndexSearchRefusal,
  links as walkLinks,
  loadVector,
  NO_EMBEDDER,
  openDatabase,
  pointAtBuild,
  readIndexMeta,
  rebuildIndex,
  sameEmbeddingRecord,
  search as searchIndex,
  servingBuild,
} from '@open-tomato/rafa-index';

/** The schema the index file is attached as, on the read connection to the store. */
export const INDEX_SCHEMA = 'hub_index';

/** The compile option an engine with FTS5 answers `1` for. */
const FTS5_OPTION = 'ENABLE_FTS5';

/** The command an operator rebuilds the index with, as a refusal names it. */
const REBUILD_COMMAND = 'rafa-hub index rebuild';

/** The suffix between the index file's name and the unique part of the two files the hard link probe makes. */
const PROBE_SUFFIX = '.probe-';

/** An embedder with the record its vectors are made under, checked as one pair by {@link checkedEmbedding}. */
export interface IndexEmbedding {
  readonly embedder: IndexEmbedder;
  readonly record: EmbeddingRecord;
}

/** What the index half is opened with. */
export interface SqliteHubIndexOptions {
  /** The store file, opened read-only. */
  readonly storePath: string;
  /** The index file, attached to the read connection; built at open when it is not there or is of the old shape. */
  readonly indexPath: string;
  /** This build's catalogue tables. Those the store holds with a quotable entry are indexed. */
  readonly tables: readonly string[];
  /** The loader's answer, taken by the connector before it opened any database. */
  readonly prepared: VectorAnswer;
  /** The project a build at open records. A rebuild records its request's project. */
  readonly project: string;
  /** The clock a build is stamped by. */
  readonly now: () => Date;
  /** The embedder and its record, which each build holding vectors records and is named by. Without them, `vector` is `false`. */
  readonly embedding?: IndexEmbedding;
  /** How many named builds to keep, the serving one included; every one when `null` or left out. */
  readonly keepBuilds?: number | null;
  /** The hard link the probe at open makes, `node:fs`'s own when left out; a test hands one that fails. */
  readonly link?: (from: string, to: string) => void;
  /** The loader's process state, the module's own when left out; a test hands a fresh one. */
  readonly loaderState?: LoaderState;
}

/** Whether `sqlite-vec` loaded into the index's read connection at open, and the why when it did not. */
export interface SqliteVecAnswer {
  readonly loaded: boolean;
  /** The loader's or the load's why when `loaded` is `false`; `null` when it loaded. */
  readonly why: string | null;
}

/** The index half once open: the index, the extension's answer, and the call that releases its connection. */
export interface SqliteHubIndex {
  readonly index: HubIndex;
  /** Whether `sqlite-vec` loaded at open, whatever `vector` the embedder rule left; see the module note. */
  readonly sqliteVec: SqliteVecAnswer;
  /** Closes the read connection; every call on the index is refused after. */
  readonly close: () => void;
}

/** A file's identity: the device and inode a rename changes. */
interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
}

/** The read connection with the identities of the two files it holds. */
interface Attached {
  readonly database: Database;
  readonly store: FileIdentity;
  readonly index: FileIdentity;
}

/** The vector answer the half works under: whether it is on, and why not. */
interface VectorState {
  readonly vector: boolean;
  readonly why: string | null;
}

/** The identity of the file at `path`, or `null` when nothing is there. */
function identityOf(path: string): FileIdentity | null {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats === undefined
    ? null
    : { dev: stats.dev, ino: stats.ino };
}

/** Whether two identities name one file; `null` names none and matches nothing. */
function sameFile(left: FileIdentity | null, right: FileIdentity | null): boolean {
  return left !== null && right !== null && left.dev === right.dev && left.ino === right.ino;
}

/** Whether the engine behind `database` was compiled with `option`, as `sqlite_compileoption_used` answers. */
export function compiledWith(database: Database, option: string): boolean {
  const row = database
    .query<{ readonly used: number }, [string]>('SELECT sqlite_compileoption_used(?) AS used')
    .get(option);
  return row?.used === 1;
}

/** The specs of the quotable catalogue tables the store at `main` holds, in catalogue order. */
function quotableSpecs(database: Database, catalogue: readonly string[]): readonly IndexTableSpec[] {
  const held = new Set(database
    .query<{ readonly name: string }, []>('SELECT name FROM main.sqlite_master WHERE type = \'table\'')
    .all()
    .map((table) => table.name));
  return Object.freeze(catalogue.flatMap((name): readonly IndexTableSpec[] => {
    const entry = QUOTABLE_ROWS[name];
    if (entry === undefined || !entry.quotable || !held.has(name)) {
      return [];
    }
    const { columns, dateColumn, kind, skip } = entry;
    return [Object.freeze({ columns, dateColumn, kind, name, skip })];
  }));
}

/** The refusal of a call whose index file is gone. */
function indexGone(indexPath: string): Error {
  return new Error(`hub index: ${indexPath} is not there; rebuild the index (${REBUILD_COMMAND})`);
}

/**
 * The embedder and the record its vectors are made under as one pair, or
 * `undefined` when neither is given. Throws a `TypeError` for one without
 * the other, and for a record that is none or of another dimension than
 * the embedder's.
 */
export function checkedEmbedding(embedder: IndexEmbedder | undefined, record: EmbeddingRecord | undefined): IndexEmbedding | undefined {
  if (embedder !== undefined) {
    return Object.freeze({ embedder, record: checkEmbeddingRecord(record, embedder) });
  }
  if (record !== undefined) {
    throw new TypeError('hub sqlite: an embedding record is given with no embedder; give the embedder its vectors are made by, or neither');
  }
  return undefined;
}

/** Refuse a directory that takes no hard link, by one link between two temporary files beside the index file; see the module note. */
function refuseWithoutLinks(indexPath: string, link: (from: string, to: string) => void): void {
  const from = `${indexPath}${PROBE_SUFFIX}${randomUUID()}`;
  const to = `${from}-link`;
  try {
    writeFileSync(from, '', { flag: 'wx' });
    link(from, to);
  } catch (error) {
    const reason = error instanceof Error
      ? error.message
      : String(error);
    throw new Error(
      `hub index: the directory ${dirname(indexPath)} takes no hard link, which the index's builds are served by: ${reason};`
        + ' keep the store in a directory that takes hard links',
      { cause: error },
    );
  } finally {
    rmSync(to, { force: true });
    rmSync(from, { force: true });
  }
}

/** What the serving build, `null` for an index with no name, holds in place of vectors made under the configured record, or `null` when it holds those. */
function otherVectors(build: IndexBuildRecord | null, record: EmbeddingRecord): string | null {
  if (build === null) return 'the serving index was made before builds had names and holds no embedding record';
  if (build.embedding === null) return `the serving build ${build.name} holds no vectors`;
  return sameEmbeddingRecord(build.embedding, record)
    ? null
    : `the serving build ${build.name} was made under (${describeEmbeddingRecord(build.embedding)})`;
}

/** Refuse a vector-backed search while the serving build's vectors are not of the configured record; see the module note. */
function refuseOtherVectors(build: IndexBuildRecord | null, record: EmbeddingRecord, mode: SearchMode): void {
  if (mode !== 'vector' && mode !== 'hybrid') return;
  const held = otherVectors(build, record);
  if (held === null) return;
  throw new IndexSearchRefusal(
    `a ${mode} search needs vectors made under the configured embedding record (${describeEmbeddingRecord(record)}), and ${held};`
      + ` rebuild the index (${REBUILD_COMMAND}), or search with mode 'fts'`,
  );
}

/** What the build `held` records of itself, read from its own file; refuses a file that holds another build or none, naming it. */
function recordOf(held: HeldBuild, state: LoaderState | undefined): IndexBuildRecord {
  const database = openDatabase(held.path, { readonly: true }, state);
  try {
    const build = readIndexMeta(database)?.build ?? null;
    if (build?.name !== held.name) {
      throw new IndexRebuildRefusal(`${held.path} does not hold the build ${held.name}; remove the file`);
    }
    return build;
  } finally {
    database.close();
  }
}

/** The named builds held beside the index file, oldest first, as the port's frozen records. */
function summariesOf(indexPath: string, state: LoaderState | undefined): readonly IndexBuildSummary[] {
  const serving = servingBuild(indexPath, state);
  return Object.freeze(heldBuilds(indexPath).map((held): IndexBuildSummary => {
    const { embedding, madeAt, name, rows } = recordOf(held, state);
    return Object.freeze({ embedding, madeAt, name, rows, serving: name === serving });
  }));
}

/** Refuse a rollback to a build whose vectors a search could not read under the configured `record`; see the module note. */
function checkRollback(build: IndexBuildRecord, record: EmbeddingRecord | undefined, vector: boolean): void {
  const { embedding, name } = build;
  if (embedding === null) {
    if (vector) {
      throw new IndexRebuildRefusal(`the build ${name} holds no vectors, and vector search is on; choose a build that holds them`);
    }
    return;
  }
  if (record !== undefined && sameEmbeddingRecord(record, embedding)) return;
  const configured = record === undefined
    ? 'none'
    : `(${describeEmbeddingRecord(record)})`;
  throw new IndexRebuildRefusal(
    `the build ${name} was made under the embedding record (${describeEmbeddingRecord(embedding)}), `
      + `and the configured one is ${configured}; vectors of two records are no one space`,
  );
}

/** Runs each work handed to it once every one before it has settled, answering its own outcome. */
function inTurns(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work);
    last = mine.catch(() => undefined);
    return mine;
  };
}

/** The rebuild's answer as the port's frozen record, its why the half's own when vector search is off. */
function toRebuildResult(built: RebuildIndexResult, state: VectorState): IndexRebuildResult {
  const why = state.vector
    ? built.why
    : state.why;
  return Object.freeze({
    build: built.build,
    made: built.made,
    project: built.project,
    rows: built.rows,
    stamp: built.stamp,
    tables: Object.freeze(built.tables.map((table) => Object.freeze({ rows: table.rows, table: table.table }))),
    vector: built.vector,
    vectors: built.vectors,
    why,
  });
}

/**
 * Opens the index half over the store file: one read-only connection on
 * the store with the index file attached as {@link INDEX_SCHEMA}, the
 * index file built first when it is not there or is of the old shape.
 * Throws when the directory takes no hard link, the engine has no FTS5 or
 * the first build fails, with the connection closed. See the module note.
 */
export async function openSqliteHubIndex(options: SqliteHubIndexOptions): Promise<SqliteHubIndex> {
  const { embedding, indexPath, keepBuilds, link = linkSync, loaderState, now, prepared, storePath, tables } = options;
  refuseWithoutLinks(indexPath, link);

  /** Opens the store read-only and loads `sqlite-vec` into it when the loader answered `true`. */
  const openStore = (): { readonly database: Database; readonly store: FileIdentity; readonly loaded: VectorAnswer } => {
    const store = identityOf(storePath);
    if (store === null) {
      throw new Error(`hub index: the store file ${storePath} is not there`);
    }
    const database = openDatabase(storePath, { readonly: true }, loaderState);
    const loaded = prepared.vector
      ? loadVector(database)
      : prepared;
    return { database, loaded, store };
  };

  /** Attaches the index file to `database`, answering the identity it read first. */
  const attachIndex = (database: Database): FileIdentity => {
    const index = identityOf(indexPath);
    if (index === null) {
      throw indexGone(indexPath);
    }
    database.run(`ATTACH DATABASE ? AS ${INDEX_SCHEMA}`, [indexPath]);
    return index;
  };

  const first = openStore();
  let state: VectorState;
  let capabilities: HubIndexCapabilities;
  try {
    if (!compiledWith(first.database, FTS5_OPTION)) {
      throw new Error('hub index: this SQLite engine has no FTS5 compiled in, which every index table set needs');
    }
    state = embedding === undefined && first.loaded.vector
      ? { vector: false, why: NO_EMBEDDER }
      : { vector: first.loaded.vector, why: first.loaded.why };
    capabilities = Object.freeze({
      fts: true,
      graph: holdsRefLinks({ database: first.database, schema: 'main' }),
      vector: state.vector,
    });
  } catch (error) {
    first.database.close();
    throw error;
  }

  /** The specs of the tables a rebuild reads, from a read connection of its own, so a rebuild needs no index attached. */
  const specsNow = (): readonly IndexTableSpec[] => {
    const reader = openDatabase(storePath, { readonly: true }, loaderState);
    try {
      return quotableSpecs(reader, tables);
    } finally {
      reader.close();
    }
  };

  /** Makes a named build of the store's quotable rows and serves it, from zero when `full` says so or none can be copied. */
  const build = (project: string, full: boolean): Promise<RebuildIndexResult> => rebuildIndex({
    collapseKey: strippedText,
    collapseVersion: COLLAPSE_RULE_VERSION,
    embedder: state.vector
      ? embedding?.embedder
      : undefined,
    embeddingRecord: embedding?.record,
    full,
    indexPath,
    keepBuilds,
    loader: { state: loaderState },
    now,
    project,
    quote: (spec, row) => quoteOf({ ...spec, quotable: true }, row),
    storePath,
    tables: specsNow(),
  });

  /** Whether the index file is there in this build's shape, read on a connection of its own, closed before a build is swapped in. */
  const holdsIndex = (): boolean => {
    if (identityOf(indexPath) === null) return false;
    const reader = openDatabase(indexPath, { readonly: true }, loaderState);
    try {
      return !holdsOldIndex(reader);
    } finally {
      reader.close();
    }
  };

  let attached: Attached | null;
  try {
    if (!holdsIndex()) {
      await build(options.project, false);
    }
    attached = { database: first.database, index: attachIndex(first.database), store: first.store };
  } catch (error) {
    first.database.close();
    throw error;
  }
  let closed = false;
  const refuseClosed = (): void => {
    if (closed) {
      throw new Error('hub index: the index is closed');
    }
  };

  /**
   * The read connection, opened and attached again when either file was
   * renamed over since. A reattach that fails leaves none attached, so
   * the next call tries again.
   */
  const current = (): Database => {
    refuseClosed();
    if (attached !== null && sameFile(attached.store, identityOf(storePath)) && sameFile(attached.index, identityOf(indexPath))) {
      return attached.database;
    }
    attached?.database.close();
    attached = null;
    const next = openStore();
    try {
      if (state.vector && !next.loaded.vector) {
        throw new Error(`hub index: sqlite-vec did not load on reattach: ${next.loaded.why ?? 'no reason was given'}`);
      }
      const reattached: Attached = { database: next.database, index: attachIndex(next.database), store: next.store };
      attached = reattached;
      return reattached.database;
    } catch (error) {
      next.database.close();
      throw error;
    }
  };

  /** Puts the index file's name on the build held as `name`, checked first unless it already serves. */
  const pointAt = (name: string): IndexRollbackResult => {
    const held = heldBuilds(indexPath).find((build) => build.name === name);
    if (held !== undefined && servingBuild(indexPath, loaderState) !== name) {
      checkRollback(recordOf(held, loaderState), embedding?.record, state.vector);
    }
    const swapped = pointAtBuild(indexPath, name, { state: loaderState });
    return Object.freeze({ build: name, swapped });
  };

  const inTurn = inTurns();
  const index: HubIndex = {
    builds: async (): Promise<IndexBuildsResult> => {
      refuseClosed();
      return Object.freeze({ builds: summariesOf(indexPath, loaderState) });
    },
    capabilities: () => capabilities,
    links: async (request: IndexLinksRequest): Promise<IndexLinksResult> => walkLinks({ database: current(), schema: 'main' }, request),
    rebuild: async (request: IndexRebuildRequest): Promise<IndexRebuildResult> => {
      if (request.scope === 'vector' && !state.vector) {
        throw new IndexRebuildRefusal(
          `a vector rebuild needs vector search, which is off (${state.why ?? 'no reason was given'}); rebuild with scope 'fts'`,
        );
      }
      return inTurn(async () => {
        refuseClosed();
        return toRebuildResult(await build(request.project, request.full === true), state);
      });
    },
    rollback: (request: IndexRollbackRequest): Promise<IndexRollbackResult> => inTurn(async () => {
      refuseClosed();
      return pointAt(request.build);
    }),
    search: async (request: IndexSearchRequest): Promise<IndexSearchResult> => {
      const database = current();
      const serving = readIndexMeta(database, INDEX_SCHEMA)?.build ?? null;
      if (state.vector && embedding !== undefined) {
        refuseOtherVectors(serving, embedding.record, request.mode);
      }
      const { hits } = await searchIndex({
        database,
        embedder: embedding?.embedder,
        schema: INDEX_SCHEMA,
        vector: state.vector,
        why: state.why,
      }, request);
      return Object.freeze({ build: serving?.name ?? null, hits });
    },
  };

  return {
    close: () => {
      if (!closed) {
        closed = true;
        attached?.database.close();
        attached = null;
      }
    },
    index: Object.freeze(index),
    sqliteVec: Object.freeze({ loaded: first.loaded.vector, why: first.loaded.why }),
  };
}

/** What {@link routeSqliteHubIndex} routes each call over. */
export interface SqliteHubIndexRoutes {
  /** The capabilities answered, measured when the first served project's half opened. */
  readonly capabilities: HubIndexCapabilities;
  /**
   * The index half of the project named, the first served project's for
   * none, opened on first use. Rejects for a project not served, or once
   * the connector is closed.
   */
  readonly halfOf: (project: string | undefined) => Promise<HubIndex>;
}

/**
 * The port's index over one half per served project: every call runs on
 * the half of the project it names, the first served project's when it
 * names none. See the module
 * note on projects.
 */
export function routeSqliteHubIndex(routes: SqliteHubIndexRoutes): HubIndex {
  const { capabilities, halfOf } = routes;
  return Object.freeze({
    builds: async (request: IndexBuildsRequest = {}): Promise<IndexBuildsResult> => (await halfOf(request.project)).builds(request),
    capabilities: () => capabilities,
    links: async (request: IndexLinksRequest): Promise<IndexLinksResult> => (await halfOf(request.project)).links(request),
    rebuild: async (request: IndexRebuildRequest): Promise<IndexRebuildResult> => (await halfOf(request.project)).rebuild(request),
    rollback: async (request: IndexRollbackRequest): Promise<IndexRollbackResult> => (await halfOf(request.project)).rollback(request),
    search: async (request: IndexSearchRequest): Promise<IndexSearchResult> => (await halfOf(request.project)).search(request),
  });
}
