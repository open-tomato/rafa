/**
 * The `sqlite` connector's index half (`sqlite-index.ts`), opened through
 * `connectSqliteHub` in `sqlite.ts`: refusals first, a vector search
 * naming `fts` while vector search is off, under either reason, then what
 * the half answers. The refusals of the connector's open follow, an
 * embedder and a record that are no pair and a directory that takes no
 * hard link, the link failing through a seam, then those of a vector
 * search over a build whose vectors were made under another record, and
 * those of a rollback, each leaving the serving build and the files as
 * they were. What is answered covers the index file attached on open,
 * capabilities from the loader, the embedder and `ref_links`, the
 * connector's `sqliteVec` answer over a stubbed macOS loader that names
 * its library or refuses it, the named build each rebuild makes and what
 * it records, a rebuild with nothing to add and one from zero, how many
 * builds are kept, rebuilds asked for at once, the listing of builds, a
 * rollback, the searches after it with no reopen, the build's file the
 * index file is then a link to, and its turn behind a
 * running rebuild, an index made before builds
 * had names on both sides of its first rebuild, which rows of the store its index holds and
 * with what beside them, a file of the shape before the hit's text built
 * again at open and one of this shape attached as it is, and the file
 * attached again after a rebuild or a push renames a new one in.
 *
 * Stores are made under the temporary directory, as the contract suite
 * makes them: the connector creates its own, and a push carries a finding
 * built from a real export (`contract-quotables.ts`), the word a search
 * looks for in its `what`. A `ref_links` table is planted in the store
 * file with `bun:sqlite`, with the four columns the walk reads, since no
 * migration holds it yet (#1436). The loader runs on a state of the
 * test's own, so no other file's opens reach its answer. The embedder is
 * a fixture that counts two letters, so no model runs.
 */
import type { QuotableTemplate } from './contract-quotables.js';
import type { HubConnector, HubIndex, HubStore, IndexSearchHit } from './port.js';
import type { WirePayload } from '@open-tomato/rafa/store';
import type { EmbeddingRecord, IndexEmbedder, PrepareOptions } from '@open-tomato/rafa-index';

import { copyFileSync, existsSync, linkSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { COLLAPSE_RULE_VERSION } from '@open-tomato/rafa/triage/bug-key';
import { heldBuilds } from '@open-tomato/rafa-index/build-files';
import { createLoaderState } from '@open-tomato/rafa-index/loader';
import { readIndexMeta } from '@open-tomato/rafa-index/schema';
import { Database } from 'bun:sqlite';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';

import { DEFAULT_STORE_FILE } from '../config.js';

import { quotableBuilders, readQuotableTemplate } from './contract-quotables.js';
import { builders } from './contract.js';
import { compiledWith, INDEX_SCHEMA } from './sqlite-index.js';
import { connectSqliteHub, indexFileName, openSqliteHubStore } from './sqlite.js';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const T0 = '2026-11-09T10:00:00.000Z';
const PROJECT = 'fixture-project';

/** The library a stubbed loader names; no file is there, since the stub's `setCustomSQLite` never opens it. */
const STUB_LIBRARY = '/nonexistent/rafa-1614/libsqlite3.dylib';

/** The connector as the port types it, so the case below fails to compile if it stops fitting. */
const CONNECTOR: HubConnector = connectSqliteHub;

/** A fixture embedder: the count of `a` and of `b` in the text, then a constant one. */
const FIXTURE_EMBEDDER: IndexEmbedder = {
  dimension: 3,
  embed: (texts) => Promise.resolve(texts.map((text) => new Float32Array([
    [...text].filter((letter) => letter === 'a').length,
    [...text].filter((letter) => letter === 'b').length,
    1,
  ]))),
};

/** The record {@link FIXTURE_EMBEDDER}'s vectors are made under. */
const RECORD: EmbeddingRecord = { dimension: 3, hash: 'fixture-hash', model: 'fixture-model', precision: 'full' };

/** Another record the same embedder may be configured under. */
const OTHER_RECORD: EmbeddingRecord = { ...RECORD, hash: 'other-hash', model: 'other-model' };

/** The word the finding a case pushes holds in its `what`, and one no row holds. */
const HELD = 'zebrafish';
const UNHELD = 'quokka';

/** A real export's finding, its quoted text and origin pair set by the case. */
let template: QuotableTemplate | undefined;

/** The template read before the cases. */
function readFilled(): QuotableTemplate {
  if (template === undefined) throw new Error('the template was not read');
  return template;
}

const { blocker, bug, change, finding, payload: payloadOf } = quotableBuilders(readFilled);
const { commit } = builders(readFilled);

/** A payload of one finding created by `origin` as its `originSeq`th row, {@link HELD} its `what`. */
function payload(origin: string, originSeq: number): WirePayload {
  return payloadOf({ findings: [finding(origin, originSeq, { what: HELD })] });
}

/** A hit's key as one string: `table:store/seq`. */
function keyOf(hit: IndexSearchHit): string {
  return `${hit.table}:${hit.origin.originStore}/${String(hit.origin.originSeq)}`;
}

/** A file's device and inode, as one string. */
function inodeOf(path: string): string {
  const stats = statSync(path);
  return `${String(stats.dev)}:${String(stats.ino)}`;
}

/** A file's sha256, hex. */
function sha256(path: string): string {
  return new Bun.CryptoHasher('sha256')
    .update(readFileSync(path))
    .digest('hex');
}

/** One full-text row of an index file: its key, its text and what stands beside it. */
interface IndexedRow {
  readonly key: string;
  readonly body: string;
  readonly kind: string;
  readonly row_date: string;
  readonly collapse_key: string;
}

/** What a case may open the connector with. */
interface ConnectOptions {
  readonly embedder?: IndexEmbedder;
  /** {@link RECORD} with an embedder and none without, unless the case names it. */
  readonly embeddingRecord?: EmbeddingRecord;
  readonly keepBuilds?: number | null;
  readonly link?: (from: string, to: string) => void;
  readonly loader?: PrepareOptions;
}

/** Every full-text row of the index file at `path`, by key. */
function indexedRows(path: string): readonly IndexedRow[] {
  const database = new Database(path, { readonly: true });
  try {
    return database
      .query<IndexedRow, []>('SELECT row_table || \'/\' || origin_seq AS key, body, kind, row_date, collapse_key FROM index_fts ORDER BY key')
      .all();
  } finally {
    database.close();
  }
}

/** Puts an index of the old shape at `path`: its full-text table holds no kind, date or collapse key, and one row whose text the store does not hold. */
function plantOldIndex(path: string): void {
  rmSync(path, { force: true });
  const database = new Database(path);
  try {
    database.run('CREATE VIRTUAL TABLE index_fts USING fts5(row_table UNINDEXED, origin_store UNINDEXED, origin_seq UNINDEXED, body)');
    database.run('INSERT INTO index_fts VALUES (\'findings\', ?, 1, ?)', [A, UNHELD]);
    database.run('CREATE TABLE index_meta (id INTEGER PRIMARY KEY CHECK (id = 1), project TEXT NOT NULL, dimension INTEGER, stamp TEXT NOT NULL)');
    database.run('INSERT INTO index_meta VALUES (1, ?, NULL, \'20261109T100000000Z-old\')', [PROJECT]);
  } finally {
    database.close();
  }
}

/**
 * Makes the index at `path` one from before builds had names: a plain file
 * with no named build beside it, whose metadata holds the project, the
 * dimension and the stamp alone. Its search tables stay as they were built.
 */
function unnameIndex(path: string): void {
  const plain = `${path}.plain`;
  copyFileSync(path, plain);
  for (const build of heldBuilds(path)) rmSync(build.path);
  const database = new Database(plain);
  try {
    database.run('CREATE TABLE old_meta (id INTEGER PRIMARY KEY CHECK (id = 1), project TEXT NOT NULL, dimension INTEGER, stamp TEXT NOT NULL)');
    database.run('INSERT INTO old_meta SELECT id, project, dimension, stamp FROM index_meta');
    database.run('DROP TABLE index_meta');
    database.run('ALTER TABLE old_meta RENAME TO index_meta');
  } finally {
    database.close();
  }
  renameSync(plain, path);
}

/** What a rejected call rejected with, as a message. */
async function refusal(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => null, (thrown: unknown) => thrown);
  if (!(error instanceof Error)) throw new Error('the call did not reject');
  return error.message;
}

describe('the sqlite connector\'s index half', () => {
  let directory = '';
  let storePath = '';
  let indexPath = '';
  let opened: HubStore[] = [];

  /** Opens the connector over the test's directory, its store closed after the test. */
  const connect = async (options: ConnectOptions = {}): Promise<{ store: HubStore; index: HubIndex }> => {
    const { embedder, keepBuilds, link, loader } = options;
    const embeddingRecord = 'embeddingRecord' in options || embedder === undefined
      ? options.embeddingRecord
      : RECORD;
    const hub = await connectSqliteHub(
      { directory, keepBuilds, now: () => new Date(T0) },
      { embedder, embeddingRecord, link, loader: { state: createLoaderState(), ...loader }, project: PROJECT },
    );
    opened.push(hub.store);
    return hub;
  };

  /** Closes every store the case opened. */
  const closeAll = async (): Promise<void> => {
    await Promise.all(opened.map((store) => store.close()));
    opened = [];
  };

  /** The names of the builds held beside the index file, oldest first. */
  const buildNames = (): readonly string[] => heldBuilds(indexPath).map((build) => build.name);

  /** Plants a `ref_links` table in the store file holding the links given. */
  const plantLinks = (path: string, links: readonly (readonly [string, string, string, string])[]): void => {
    const store = new Database(path);
    try {
      store.run('CREATE TABLE IF NOT EXISTS ref_links (from_kind TEXT NOT NULL, from_id TEXT NOT NULL, role TEXT NOT NULL, ref_kind TEXT NOT NULL, ref_text TEXT NOT NULL)');
      for (const [fromKind, fromId, refKind, refText] of links) {
        store.run('INSERT INTO ref_links VALUES (?, ?, \'mentions\', ?, ?)', [fromKind, fromId, refKind, refText]);
      }
    } finally {
      store.close();
    }
  };

  /** Makes the store file through the plain store and closes it, so a case can plant in it before connecting. */
  const makeStore = async (): Promise<void> => {
    await openSqliteHubStore({ directory, now: () => new Date(T0) }).close();
  };

  beforeAll(() => {
    template = readQuotableTemplate();
  });
  beforeEach(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-sqlite-index-')));
    storePath = join(directory, DEFAULT_STORE_FILE);
    indexPath = join(directory, indexFileName(DEFAULT_STORE_FILE));
  });
  afterEach(async () => {
    await Promise.all(opened.map((store) => store.close()));
    opened = [];
    rmSync(directory, { recursive: true, force: true });
  });

  describe('vector search off', () => {
    it('refuses a vector and a hybrid search naming fts when no embedder is given', async () => {
      const { index } = await connect();

      const vector = await refusal(index.search({ mode: 'vector', query: 'parser' }));
      const hybrid = await refusal(index.search({ mode: 'hybrid', query: 'parser' }));

      expect(index.capabilities().vector).toBe(false);
      expect(vector).toContain('\'fts\'');
      expect(vector).toContain('no embedder configured');
      expect(hybrid).toContain('\'fts\'');
    });

    it('refuses a vector search naming fts and the loader\'s why when the loader answers false, an embedder given', async () => {
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER, loader: { library: null, platform: 'darwin' } });

      const vector = await refusal(index.search({ mode: 'vector', query: 'parser' }));

      expect(index.capabilities().vector).toBe(false);
      expect(vector).toContain('\'fts\'');
      expect(vector).toContain('no SQLite library is named');
    });

    it('refuses a vector-scoped rebuild naming fts, writing nothing', async () => {
      const { index } = await connect();
      const before = inodeOf(indexPath);

      const refused = await refusal(index.rebuild({ project: PROJECT, scope: 'vector' }));

      expect(refused).toContain('\'fts\'');
      expect(inodeOf(indexPath)).toBe(before);
    });

    it('answers the same searches in fts mode, as the control', async () => {
      const { index } = await connect();

      const answered = await index.search({ mode: 'fts', query: 'parser' });

      expect(answered.hits).toEqual([]);
    });
  });

  describe('an embedder and a record that are no pair', () => {
    it('are refused before a file is made: a record alone, an embedder alone, and two dimensions', async () => {
      const refused = [
        await refusal(connect({ embeddingRecord: RECORD })),
        await refusal(connect({ embedder: FIXTURE_EMBEDDER, embeddingRecord: undefined })),
        await refusal(connect({ embedder: FIXTURE_EMBEDDER, embeddingRecord: { ...RECORD, dimension: 4 } })),
      ];

      expect(refused[0]).toContain('an embedding record is given with no embedder');
      expect(refused[1]).toContain('an embedder is given with no embedding record');
      expect(refused[2]).toContain('dimension is 4, its embedder\'s 3');
      expect(readdirSync(directory)).toEqual([]);
    });
  });

  describe('a directory that takes no hard link', () => {
    it('is refused at open, naming the directory and the reason, with no index and no file of the probe left', async () => {
      const link = (): void => {
        throw new Error('EPERM: operation not permitted, link');
      };

      const refused = await refusal(connect({ link }));

      expect(refused).toContain(directory);
      expect(refused).toContain('hard link');
      expect(refused).toContain('EPERM: operation not permitted, link');
      expect(readdirSync(directory).filter((name) => name.includes('.index.'))).toEqual([]);
    });

    it('is refused over an index already built, which is left as it was', async () => {
      await connect();
      await closeAll();
      const before = [inodeOf(indexPath), ...readdirSync(directory)];

      const refused = await refusal(connect({ link: () => {
        throw new Error('ENOTSUP');
      } }));

      expect(refused).toContain('ENOTSUP');
      expect([inodeOf(indexPath), ...readdirSync(directory)]).toEqual(before);
    });

    it('is told by one link between two files of the store\'s directory, both gone after, as the control', async () => {
      const linked: (readonly [string, string])[] = [];
      const link = (from: string, to: string): void => {
        linkSync(from, to);
        linked.push([from, to]);
      };

      await connect({ link });

      expect(linked).toHaveLength(1);
      expect(linked.flat().map((path) => join(path, '..'))).toEqual([directory, directory]);
      expect(linked.flat().filter((path) => existsSync(path))).toEqual([]);
      expect(buildNames()).toHaveLength(1);
    });
  });

  describe('a serving build made under another embedding record', () => {
    /** One row held and indexed under {@link RECORD}, or with no vectors for `null`, every store closed. */
    const builtUnder = async (record: EmbeddingRecord | null): Promise<void> => {
      const { index, store } = await connect(record === null
        ? {}
        : { embedder: FIXTURE_EMBEDDER, embeddingRecord: record });
      await store.push({ device: A, payload: payload(A, 1) });
      await index.rebuild({ project: PROJECT });
      await closeAll();
    };

    it('refuses a vector and a hybrid search, naming both records and the rebuild, and answers full text', async () => {
      await builtUnder(RECORD);
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER, embeddingRecord: OTHER_RECORD });

      const refused = [
        await refusal(index.search({ mode: 'vector', query: 'a' })),
        await refusal(index.search({ mode: 'hybrid', query: HELD })),
      ];
      const { hits } = await index.search({ mode: 'fts', query: HELD });

      for (const message of refused) {
        expect(message).toContain('model other-model, hash other-hash, dimension 3, precision full');
        expect(message).toContain('model fixture-model, hash fixture-hash, dimension 3, precision full');
        expect(message).toContain('rafa-hub index rebuild');
      }
      expect(hits.map(keyOf)).toEqual([`findings:${A}/1`]);
    });

    it('refuses the same over a build holding no vectors, saying so', async () => {
      await builtUnder(null);
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER });

      const refused = await refusal(index.search({ mode: 'vector', query: 'a' }));

      expect(refused).toContain('model fixture-model, hash fixture-hash, dimension 3, precision full');
      expect(refused).toContain('holds no vectors');
      expect(refused).toContain('rafa-hub index rebuild');
    });

    it('answers both once a rebuild, with no new row in the store, made one under the configured record', async () => {
      await builtUnder(RECORD);
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER, embeddingRecord: OTHER_RECORD });

      await index.rebuild({ project: PROJECT });
      const vector = await index.search({ mode: 'vector', query: 'a' });
      const hybrid = await index.search({ mode: 'hybrid', query: HELD });

      expect([vector, hybrid].map(({ hits }) => hits.map(keyOf))).toEqual([[`findings:${A}/1`], [`findings:${A}/1`]]);
      expect(buildNames().at(-1)).toBe('20261109T100000002Z-1-otherhash');
    });

    it('is not one reopened under the same record, which answers a vector search with no rebuild, as the control', async () => {
      await builtUnder(RECORD);
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER });

      expect((await index.search({ mode: 'vector', query: 'a' })).hits.map(keyOf)).toEqual([`findings:${A}/1`]);
    });
  });

  describe('a refused rollback', () => {
    /** What a refused rollback must leave: the build that serves and every file of the directory. */
    const leftAs = (): readonly string[] => [inodeOf(indexPath), ...readdirSync(directory).sort()];

    it('lists the builds held, oldest first, for a name none has, a path and an index file\'s own name among them', async () => {
      const { index } = await connect();
      await index.rebuild({ full: true, project: PROJECT });
      const before = leftAs();
      const names = ['nope', '', '../store', heldBuilds(indexPath)[0]?.path ?? '', indexFileName(DEFAULT_STORE_FILE)];

      const refused: string[] = [];
      for (const build of names) refused.push(await refusal(index.rollback({ build })));

      expect(refused).toEqual(names.map((name) => `no build ${JSON.stringify(name)} is held; the builds held are: 20261109T100000000Z-0-fts, 20261109T100000001Z-0-fts`));
      expect(leftAs()).toEqual(before);
    });

    it('names both records for a build made under another than the configured one, vector search on or off, or with none configured', async () => {
      const first = await connect({ embedder: FIXTURE_EMBEDDER });
      const [made] = buildNames();
      await first.store.close();
      const other = { embedder: FIXTURE_EMBEDDER, embeddingRecord: OTHER_RECORD };
      const under = await connect(other);
      await under.index.rebuild({ full: true, project: PROJECT });
      await closeAll();
      const before = leftAs();

      const refused: string[] = [];
      for (const options of [other, { ...other, loader: { library: null, platform: 'darwin' as const } }, {}]) {
        const { index } = await connect(options);
        refused.push(await refusal(index.rollback({ build: made ?? '' })));
        await closeAll();
      }

      const [on, off, unconfigured] = refused;
      expect(on).toContain(`the build ${made ?? ''} was made under the embedding record (model fixture-model, hash fixture-hash, dimension 3, precision full)`);
      expect(on).toContain('the configured one is (model other-model, hash other-hash, dimension 3, precision full)');
      expect(off).toBe(on ?? '');
      expect(unconfigured).toContain('the configured one is none');
      expect(leftAs()).toEqual(before);
    });

    it('is one to a build with no vectors while vector search is on, and is taken while it is off', async () => {
      await connect();
      const [plain] = buildNames();
      await closeAll();
      const on = await connect({ embedder: FIXTURE_EMBEDDER });
      const embedded = await on.index.rebuild({ project: PROJECT });
      const before = leftAs();

      const refused = await refusal(on.index.rollback({ build: plain ?? '' }));
      const kept = leftAs();
      await closeAll();
      const off = await connect({ embedder: FIXTURE_EMBEDDER, loader: { library: null, platform: 'darwin' } });
      const taken = await off.index.rollback({ build: plain ?? '' });
      // The control: a build of the configured record is taken.
      const back = await off.index.rollback({ build: embedded.build });

      expect(refused).toBe(`the build ${plain ?? ''} holds no vectors, and vector search is on; choose a build that holds them`);
      expect(kept).toEqual(before);
      expect([taken, back]).toEqual([{ build: plain ?? '', swapped: true }, { build: embedded.build, swapped: true }]);
    });

    it('is one to a file under a build\'s name that holds another build, naming the file', async () => {
      const { index } = await connect();
      const [held] = heldBuilds(indexPath);
      const planted = '20261109T095959000Z-0-fts';
      const path = (held?.path ?? '').replace(held?.name ?? '', planted);
      copyFileSync(held?.path ?? '', path);
      await index.rebuild({ full: true, project: PROJECT });
      const before = leftAs();

      const refused = [await refusal(index.rollback({ build: planted })), await refusal(index.builds())];

      for (const message of refused) expect(message).toBe(`${path} does not hold the build ${planted}; remove the file`);
      expect(leftAs()).toEqual(before);
    });
  });

  describe('a call it cannot answer', () => {
    it('refuses a search once the index file is gone, naming the rebuild, and a rebuild brings it back', async () => {
      const { index } = await connect();
      rmSync(indexPath);

      const refused = await refusal(index.search({ mode: 'fts', query: 'parser' }));
      const rebuilt = await index.rebuild({ project: PROJECT });
      const answered = await index.search({ mode: 'fts', query: 'parser' });

      expect(refused).toContain(indexPath);
      expect(refused).toContain('rebuild');
      expect(rebuilt.project).toBe(PROJECT);
      expect(answered.hits).toEqual([]);
    });

    it('refuses every call once its store is closed', async () => {
      const { index, store } = await connect();
      await store.close();
      opened = [];

      const refused = await Promise.all([
        refusal(index.search({ mode: 'fts', query: 'parser' })),
        refusal(index.links({ id: '#1', kind: 'issue' })),
        refusal(index.rebuild({ project: PROJECT })),
        refusal(index.builds()),
        refusal(index.rollback({ build: buildNames()[0] ?? '' })),
      ]);

      expect(refused.every((message) => message.includes('closed'))).toBe(true);
    });
  });

  describe('the FTS5 probe', () => {
    it('answers false for a compile option the engine was not built with, and true for FTS5', () => {
      const database = new Database(':memory:');
      try {
        expect(compiledWith(database, 'OMIT_FIXTURE_NEVER_COMPILED')).toBe(false);
        expect(compiledWith(database, 'ENABLE_FTS5')).toBe(true);
      } finally {
        database.close();
      }
    });
  });

  describe('its file', () => {
    it('names the index file from the store file it is given', () => {
      expect(indexFileName('team.sqlite')).toBe('team.index.sqlite');
      expect(indexFileName(DEFAULT_STORE_FILE)).toBe('rafa-hub.index.sqlite');
    });

    it('builds <store>.index.sqlite on open from the rows the store held, and attaches it', async () => {
      const plain = openSqliteHubStore({ directory, now: () => new Date(T0) });
      await plain.push({ device: A, payload: payload(A, 1) });
      await plain.close();
      expect(existsSync(indexPath)).toBe(false);

      const { index } = await CONNECTOR({ directory, now: () => new Date(T0) }).then((hub) => {
        opened.push(hub.store);
        return hub;
      });
      const found = await index.search({ mode: 'fts', query: HELD });
      const missing = await index.search({ mode: 'fts', query: UNHELD });

      expect(readdirSync(directory)).toContain(indexFileName(DEFAULT_STORE_FILE));
      expect(found.hits.map(keyOf)).toEqual([`findings:${A}/1`]);
      expect(missing.hits).toEqual([]);
    });

    it('attaches an index file already there without rebuilding it', async () => {
      const first = await connect();
      await first.store.close();
      opened = [];
      const before = inodeOf(indexPath);

      await connect();

      expect(inodeOf(indexPath)).toBe(before);
      expect(INDEX_SCHEMA).toBe('hub_index');
    });
  });

  describe('its named builds', () => {
    it('makes one at open and one at each rebuild, the index file a link to the last, the first one\'s bytes kept', async () => {
      const { index, store } = await connect();
      const [first] = heldBuilds(indexPath);
      const before = sha256(first?.path ?? '');
      await store.push({ device: A, payload: payload(A, 1) });

      const rebuilt = await index.rebuild({ full: true, project: PROJECT });

      const builds = heldBuilds(indexPath);
      expect(builds.map((build) => build.name)).toEqual(['20261109T100000000Z-0-fts', '20261109T100000001Z-1-fts']);
      expect(rebuilt.stamp).toBe('20261109T100000001Z');
      expect(inodeOf(indexPath)).toBe(inodeOf(builds[1]?.path ?? ''));
      expect(sha256(first?.path ?? '')).toBe(before);
    });

    it('records the collapse rule\'s version, the marks of the quotable tables and the embedding record in it', async () => {
      const { index, store } = await connect({ embedder: FIXTURE_EMBEDDER });
      await store.push({ device: A, payload: payload(A, 1) });
      await index.rebuild({ full: true, project: PROJECT });

      const database = new Database(indexPath, { readonly: true });
      const build = readIndexMeta(database)?.build;
      database.close();

      expect(build).toMatchObject({
        collapseVersion: COLLAPSE_RULE_VERSION,
        embedding: RECORD,
        madeAt: T0,
        marks: { blockers: 0, changes: 0, findings: 1, out_of_scope_bugs: 0 },
        name: '20261109T100000001Z-1-fixturehash',
        rows: 1,
      });
    });
  });

  describe('what a rebuild makes', () => {
    it('makes no build with no new row, and one from zero when asked in full', async () => {
      const { index, store } = await connect();
      await store.push({ device: A, payload: payload(A, 1) });
      const first = await index.rebuild({ project: PROJECT });
      const held = buildNames();

      const again = await index.rebuild({ project: PROJECT });
      const heldAfter = buildNames();
      const full = await index.rebuild({ full: true, project: PROJECT });

      expect([again.stamp, again.rows]).toEqual([first.stamp, 1]);
      expect([first, again, full].map(({ made }) => made)).toEqual(['delta', 'none', 'full']);
      expect([first, again, full].map(({ build }) => build)).toEqual([held.at(-1) ?? '', held.at(-1) ?? '', buildNames().at(-1) ?? '']);
      expect(heldAfter).toEqual(held);
      expect(full.stamp).not.toBe(first.stamp);
      expect(buildNames()).toHaveLength(held.length + 1);
    });

    it('embeds only the row added since the serving build, and every row in full', async () => {
      const embedded: string[] = [];
      const embedder: IndexEmbedder = { ...FIXTURE_EMBEDDER, embed: (texts) => {
        embedded.push(...texts);
        return FIXTURE_EMBEDDER.embed(texts);
      } };
      const { index, store } = await connect({ embedder });
      await store.push({ device: A, payload: payload(A, 1) });
      await index.rebuild({ project: PROJECT });
      await store.push({ device: A, payload: payloadOf({ findings: [finding(A, 2, { what: UNHELD })] }) });
      embedded.length = 0;

      const delta = await index.rebuild({ project: PROJECT });
      const ofDelta = embedded.splice(0);
      await index.rebuild({ full: true, project: PROJECT });

      expect([delta.rows, delta.vectors]).toEqual([2, 2]);
      expect(ofDelta).toEqual([UNHELD]);
      expect([...embedded].sort()).toEqual([UNHELD, HELD].sort());
    });
  });

  describe('the builds it keeps', () => {
    /** Opens under `keepBuilds` and rebuilds three times, a new row pushed before each. */
    const rebuildThrice = async (keepBuilds: number | null): Promise<HubIndex> => {
      const { index, store } = await connect({ keepBuilds });
      for (const seq of [1, 2, 3]) {
        await store.push({ device: A, payload: payload(A, seq) });
        await index.rebuild({ project: PROJECT });
      }
      return index;
    };

    it('is the newest alone under keepBuilds 1, after three rebuilds with new rows, and it answers', async () => {
      const index = await rebuildThrice(1);

      const { hits } = await index.search({ mode: 'fts', query: HELD });

      expect(buildNames()).toEqual(['20261109T100000003Z-3-fts']);
      expect(inodeOf(indexPath)).toBe(inodeOf(heldBuilds(indexPath)[0]?.path ?? ''));
      expect(hits.map(keyOf).sort()).toEqual([1, 2, 3].map((seq) => `findings:${A}/${String(seq)}`));
    });

    it('is every one with no limit, the open\'s own among them, as the control', async () => {
      await rebuildThrice(null);

      expect(buildNames()).toEqual([0, 1, 2, 3].map((n) => `20261109T10000000${String(n)}Z-${String(n)}-fts`));
    });
  });

  describe('rebuilds asked for at once', () => {
    /** An embedder that keeps the most of its calls that ran at once, its first call failing when asked. */
    const watched = (failsFirst = false): { readonly embedder: IndexEmbedder; readonly most: () => number } => {
      let calls = 0;
      let running = 0;
      let most = 0;
      return {
        embedder: {
          ...FIXTURE_EMBEDDER,
          embed: async (texts) => {
            calls += 1;
            running += 1;
            most = Math.max(most, running);
            const fails = failsFirst && calls === 1;
            await Bun.sleep(5);
            running -= 1;
            if (fails) throw new Error('the fixture embedder failed');
            return FIXTURE_EMBEDDER.embed(texts);
          },
        },
        most: () => most,
      };
    };

    it('run one after the other, each making its own build', async () => {
      const { embedder, most } = watched();
      const { index, store } = await connect({ embedder });
      await store.push({ device: A, payload: payload(A, 1) });

      const built = await Promise.all([1, 2, 3].map(() => index.rebuild({ full: true, project: PROJECT })));

      expect(most()).toBe(1);
      expect(built.map((result) => result.stamp)).toEqual(['20261109T100000001Z', '20261109T100000002Z', '20261109T100000003Z']);
      expect(buildNames()).toHaveLength(4);
    });

    it('go on after one that failed, which alone rejects', async () => {
      const { embedder } = watched(true);
      const { index, store } = await connect({ embedder });
      await store.push({ device: A, payload: payload(A, 1) });

      const failing = refusal(index.rebuild({ project: PROJECT }));
      const after = index.rebuild({ project: PROJECT });

      expect(await failing).toContain('the fixture embedder failed');
      expect((await after).rows).toBe(1);
      expect(buildNames()).toHaveLength(2);
    });

    it('are refused once the store is closed, one still waiting its turn among them', async () => {
      const { embedder } = watched();
      const { index, store } = await connect({ embedder });
      await store.push({ device: A, payload: payload(A, 1) });
      const running = index.rebuild({ full: true, project: PROJECT });
      const waiting = refusal(index.rebuild({ full: true, project: PROJECT }));
      await Bun.sleep(0);

      await closeAll();

      expect((await running).rows).toBe(1);
      expect(await waiting).toContain('closed');
      expect(buildNames()).toHaveLength(2);
    });
  });

  describe('the listing of its builds', () => {
    it('answers each build oldest first, when it was made, its rows, its record or none, and which serves, frozen', async () => {
      await connect();
      await closeAll();
      const { index, store } = await connect({ embedder: FIXTURE_EMBEDDER });
      await store.push({ device: A, payload: payload(A, 1) });
      await index.rebuild({ project: PROJECT });

      const { builds } = await index.builds();

      expect(builds).toEqual([
        { embedding: null, madeAt: T0, name: '20261109T100000000Z-0-fts', rows: 0, serving: false },
        { embedding: RECORD, madeAt: T0, name: '20261109T100000001Z-1-fixturehash', rows: 1, serving: true },
      ]);
      expect([await index.builds(), builds, ...builds, builds[1]?.embedding].every((value) => Object.isFrozen(value))).toBe(true);
    });

    it('answers while a rebuild runs, without waiting for it', async () => {
      const gate = Promise.withResolvers<undefined>();
      const { index, store } = await connect({ embedder: { ...FIXTURE_EMBEDDER, embed: async (texts) => {
        await gate.promise;
        return FIXTURE_EMBEDDER.embed(texts);
      } } });
      await store.push({ device: A, payload: payload(A, 1) });
      const running = index.rebuild({ project: PROJECT });

      const { builds } = await index.builds();
      gate.resolve(undefined);
      await running;

      expect(builds.map(({ name, serving }) => [name, serving])).toEqual([['20261109T100000000Z-0-fixturehash', true]]);
    });
  });

  describe('a rollback', () => {
    /** Two builds held, of one row and of two, the second serving. */
    const twoBuilds = async (options: ConnectOptions = {}): Promise<{ readonly index: HubIndex; readonly store: HubStore; readonly first: string; readonly second: string }> => {
      const { index, store } = await connect(options);
      await store.push({ device: A, payload: payload(A, 1) });
      const { build: first } = await index.rebuild({ project: PROJECT });
      await store.push({ device: A, payload: payload(A, 2) });
      const { build: second } = await index.rebuild({ project: PROJECT });
      return { first, index, second, store };
    };

    /** The build a search names and the rows it answers, sorted. */
    const answerOf = async (index: HubIndex, mode: 'fts' | 'hybrid' | 'vector' = 'fts'): Promise<readonly [string | null, readonly string[]]> => {
      const { build, hits } = await index.search({ mode, query: HELD });
      return [build, hits.map(keyOf).sort()];
    };

    it('is answered from by the next search, with no reopen, which names the chosen build and holds its rows alone, in each mode', async () => {
      const { first, index, second } = await twoBuilds({ embedder: FIXTURE_EMBEDDER });
      const before = await answerOf(index);

      const rolled = await index.rollback({ build: first });
      const after = [await answerOf(index), await answerOf(index, 'vector'), await answerOf(index, 'hybrid')];
      const { builds } = await index.builds();
      const forward = await index.rollback({ build: second });

      const [one, two] = [`findings:${A}/1`, `findings:${A}/2`];
      expect(before).toEqual([second, [one, two]]);
      expect([rolled, forward]).toEqual([{ build: first, swapped: true }, { build: second, swapped: true }]);
      expect(Object.isFrozen(rolled)).toBe(true);
      expect(after).toEqual([1, 2, 3].map(() => [first, [one]]));
      expect(builds.filter(({ serving }) => serving).map(({ name }) => name)).toEqual([first]);
      expect(await answerOf(index)).toEqual([second, [one, two]]);
    });

    it('leaves a search it lands beside answering from the build that one began on, under its name', async () => {
      const entered = Promise.withResolvers<undefined>();
      const gate = Promise.withResolvers<undefined>();
      let held = false;
      const { first, index, second } = await twoBuilds({ embedder: { ...FIXTURE_EMBEDDER, embed: async (texts) => {
        if (held) {
          entered.resolve(undefined);
          await gate.promise;
        }
        return FIXTURE_EMBEDDER.embed(texts);
      } } });
      held = true;
      const searching = answerOf(index, 'vector');
      await entered.promise;

      await index.rollback({ build: first });
      gate.resolve(undefined);

      expect(await searching).toEqual([second, [`findings:${A}/1`, `findings:${A}/2`]]);
      expect(await answerOf(index, 'vector')).toEqual([first, [`findings:${A}/1`]]);
    });

    it('puts the index file\'s name on the chosen build\'s own file, and on the next build\'s after a rebuild', async () => {
      const { first, index, second } = await twoBuilds();
      /** The inode of the file of the build held as `name`. */
      const inodeOfBuild = (name: string): string => inodeOf(heldBuilds(indexPath).find((build) => build.name === name)?.path ?? '');
      const serving = inodeOf(indexPath);

      await index.rollback({ build: first });
      const rolled = inodeOf(indexPath);
      const { build: third } = await index.rebuild({ project: PROJECT });

      expect([serving, rolled]).toEqual([inodeOfBuild(second), inodeOfBuild(first)]);
      expect(rolled).not.toBe(serving);
      expect(inodeOf(indexPath)).toBe(inodeOfBuild(third));
      expect(inodeOf(indexPath)).not.toBe(rolled);
    });

    it('makes no swap to the build that serves, answering so', async () => {
      const { index, second } = await twoBuilds();
      const before = inodeOf(indexPath);

      const rolled = await index.rollback({ build: second });

      expect(rolled).toEqual({ build: second, swapped: false });
      expect(inodeOf(indexPath)).toBe(before);
    });

    it('is followed by a rebuild that takes in the rows pushed since the chosen build, as a new build that serves', async () => {
      const { first, index } = await twoBuilds();
      await index.rollback({ build: first });

      const rebuilt = await index.rebuild({ project: PROJECT });

      expect([rebuilt.made, rebuilt.rows]).toEqual(['delta', 2]);
      expect(buildNames().at(-1)).toBe(rebuilt.build);
      expect(await answerOf(index)).toEqual([rebuilt.build, [`findings:${A}/1`, `findings:${A}/2`]]);
    });

    it('takes its turn behind a running rebuild, then reads the builds that one left', async () => {
      const gate = Promise.withResolvers<undefined>();
      let held = false;
      const { first, index, store } = await twoBuilds({ embedder: { ...FIXTURE_EMBEDDER, embed: async (texts) => {
        if (held) await gate.promise;
        return FIXTURE_EMBEDDER.embed(texts);
      } } });
      await store.push({ device: A, payload: payload(A, 3) });
      held = true;
      const order: string[] = [];
      const running = index.rebuild({ project: PROJECT }).finally(() => order.push('rebuild'));
      const unknown = refusal(index.rollback({ build: 'nope' })).finally(() => order.push('refused'));
      const rolled = index.rollback({ build: first }).finally(() => order.push('rollback'));
      await Bun.sleep(20);
      const settledBeside = [...order];

      gate.resolve(undefined);
      const rebuilt = await running;

      expect(settledBeside).toEqual([]);
      expect(await unknown).toEndWith(rebuilt.build);
      expect(await rolled).toEqual({ build: first, swapped: true });
      expect(order).toEqual(['rebuild', 'refused', 'rollback']);
      expect((await index.search({ mode: 'fts', query: HELD })).build).toBe(first);
    });
  });

  describe('an index made before builds had names', () => {
    /** One row indexed under {@link RECORD} in an index with no name, every store closed. */
    const plantUnnamed = async (): Promise<void> => {
      const { index, store } = await connect({ embedder: FIXTURE_EMBEDDER });
      await store.push({ device: A, payload: payload(A, 1) });
      await index.rebuild({ project: PROJECT });
      await closeAll();
      unnameIndex(indexPath);
    };

    it('is refused a vector search until its first rebuild, naming the rebuild', async () => {
      await plantUnnamed();
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER });

      const refused = await refusal(index.search({ mode: 'vector', query: 'a' }));

      expect(refused).toContain('model fixture-model, hash fixture-hash, dimension 3, precision full');
      expect(refused).toContain('no embedding record');
      expect(refused).toContain('rafa-hub index rebuild');
    });

    it('is attached as it is and answers full text, with no build made', async () => {
      await plantUnnamed();
      const before = inodeOf(indexPath);

      const { index } = await connect();
      const { build, hits } = await index.search({ mode: 'fts', query: HELD });

      expect(hits.map(keyOf)).toEqual([`findings:${A}/1`]);
      expect(build).toBeNull();
      expect(await index.builds()).toEqual({ builds: [] });
      expect(inodeOf(indexPath)).toBe(before);
      expect(buildNames()).toEqual([]);
    });

    it('is replaced by a named build from zero at its first rebuild, with no new row, which answers every mode', async () => {
      await plantUnnamed();
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER });

      const rebuilt = await index.rebuild({ project: PROJECT });
      const answers = [
        await index.search({ mode: 'fts', query: HELD }),
        await index.search({ mode: 'vector', query: 'a' }),
        await index.search({ mode: 'hybrid', query: HELD }),
      ];

      expect(rebuilt.rows).toBe(1);
      expect(buildNames()).toEqual(['20261109T100000000Z-1-fixturehash']);
      expect(inodeOf(indexPath)).toBe(inodeOf(heldBuilds(indexPath)[0]?.path ?? ''));
      expect(answers.map(({ hits }) => hits.map(keyOf))).toEqual([1, 2, 3].map(() => [`findings:${A}/1`]));
    });
  });

  describe('an index of the old shape', () => {
    it('refuses a search over one renamed in while the hub runs, naming the rebuild, which answers after it', async () => {
      const { index, store } = await connect();
      await store.push({ device: A, payload: payload(A, 1) });
      plantOldIndex(indexPath);

      const refused = await refusal(index.search({ mode: 'fts', query: UNHELD }));
      await index.rebuild({ project: PROJECT });
      const answered = await index.search({ mode: 'fts', query: HELD });

      expect(refused).toContain('of an older shape');
      expect(refused).toContain('rebuild the index');
      expect(answered.hits.map((hit) => hit.text)).toEqual([HELD]);
    });

    it('is built again at open from the store\'s rows, so a hit answers its text, kind and date', async () => {
      const plain = openSqliteHubStore({ directory, now: () => new Date(T0) });
      await plain.push({ device: A, payload: payload(A, 1) });
      await plain.close();
      plantOldIndex(indexPath);
      const planted = inodeOf(indexPath);
      const stored = sha256(storePath);

      const { index } = await connect();
      const { hits } = await index.search({ mode: 'fts', query: HELD });

      expect(hits.map(({ date, kind, text }) => [text, kind, date])).toEqual([[HELD, 'finding', '2026-09-30T10:00:00.000Z']]);
      expect((await index.search({ mode: 'fts', query: UNHELD })).hits).toEqual([]);
      expect(inodeOf(indexPath)).not.toBe(planted);
      expect(sha256(storePath)).toBe(stored);
      expect(readdirSync(directory).filter((name) => name.includes('.rebuild-'))).toEqual([]);
    });

    it('is not one built over a store with no quotable table, which is attached as it is', async () => {
      await makeStore();
      const store = new Database(storePath);
      for (const table of ['findings', 'blockers', 'out_of_scope_bugs', 'changes']) store.run(`DROP TABLE ${table}`);
      store.close();
      const first = await connect();
      await first.store.close();
      opened = [];
      const built = inodeOf(indexPath);

      const { index } = await connect();

      expect((await index.search({ mode: 'fts', query: HELD })).hits).toEqual([]);
      expect(inodeOf(indexPath)).toBe(built);
    });
  });

  describe('capabilities', () => {
    it('answers fts and vector from the loader and the embedder, graph false with no ref_links, and no projection', async () => {
      const { index } = await connect({ embedder: FIXTURE_EMBEDDER });

      const capabilities = index.capabilities();

      expect(capabilities).toEqual({ fts: true, graph: false, vector: true });
      expect(Object.isFrozen(capabilities)).toBe(true);
    });

    it('composes the store\'s contract from the index\'s fts, vector and graph and the store\'s projection', async () => {
      const { index, store } = await connect({ embedder: FIXTURE_EMBEDDER });

      const capabilities = store.contract().capabilities;

      expect(capabilities).toEqual({ ...index.capabilities(), projection: true });
      expect(capabilities).toEqual({ fts: true, graph: false, projection: true, vector: true });
      expect(Object.isFrozen(capabilities)).toBe(true);
    });

    it('answers fts, vector and graph false and projection true from the plain store, as the control', async () => {
      const plain = openSqliteHubStore({ directory, now: () => new Date(T0) });
      opened.push(plain);

      expect(plain.contract().capabilities).toEqual({ fts: false, graph: false, projection: true, vector: false });
    });

    it('answers graph true over a store holding ref_links, and walks it', async () => {
      await makeStore();
      plantLinks(storePath, [['commit', 'abc123', 'issue', '#1'], ['issue', '#1', 'pr', '#2']]);

      const { index } = await connect();
      const walked = await index.links({ depth: 2, id: 'abc123', kind: 'commit' });

      expect(index.capabilities().graph).toBe(true);
      expect(walked).toEqual({ graph: true, links: [{ depth: 1, id: '#1', kind: 'issue' }, { depth: 2, id: '#2', kind: 'pr' }] });
    });
  });

  describe('the sqlite-vec answer', () => {
    /** A loader standing in macOS's: `platform` darwin, a library named, and `setCustomSQLite` answering `named`. */
    const stubbedLoader = (named: boolean): PrepareOptions => ({ library: STUB_LIBRARY, platform: 'darwin', setCustomSQLite: () => named });

    it('answers loaded with no why when the stubbed loader names the library, though vector is off with no embedder', async () => {
      const hub = await connectSqliteHub(
        { directory, now: () => new Date(T0) },
        { loader: { state: createLoaderState(), ...stubbedLoader(true) }, project: PROJECT },
      );
      opened.push(hub.store);

      expect(hub.sqliteVec).toEqual({ loaded: true, why: null });
      expect(hub.index.capabilities().vector).toBe(false);
    });

    it('answers not loaded with the loader\'s why when the stubbed loader names no library, an embedder given', async () => {
      const hub = await connectSqliteHub(
        { directory, now: () => new Date(T0) },
        { embedder: FIXTURE_EMBEDDER, embeddingRecord: RECORD, loader: { state: createLoaderState(), ...stubbedLoader(false) }, project: PROJECT },
      );
      opened.push(hub.store);

      expect(hub.sqliteVec).toEqual({ loaded: false, why: `Database.setCustomSQLite(${STUB_LIBRARY}) loaded no library` });
      expect(hub.index.capabilities().vector).toBe(false);
    });
  });

  describe('the rows it holds', () => {
    /** When the template's rows were collected. */
    const COLLECTED_AT = '2026-09-30T10:00:00.000Z';

    /** A store holding one kept row of each quotable table, and beside them a commit, a security bug, a finding holding an artifact alone and one whose origin is then taken off. */
    const plantRows = async (): Promise<void> => {
      const plain = openSqliteHubStore({ directory, now: () => new Date(T0) });
      await plain.push({
        device: A,
        payload: payloadOf({
          blockers: [blocker(A, 1, { what: 'no key' })],
          changes: [change(A, 1, { summary: 'adds 3 flags' })],
          commits: [commit(A, 1)],
          findings: [
            finding(A, 1, { cause: 'a cause', resolution: 'a fix', what: 'src/a.ts fails' }),
            { ...finding(A, 2, { what: 'an artifact alone' }), what: null },
            finding(A, 3, { what: 'an old finding' }),
          ],
          out_of_scope_bugs: [bug(A, 1, { what: 'a bug' }), bug(A, 2, { security: 1, what: 'a leak' })],
        }),
      });
      await plain.close();
      const store = new Database(storePath);
      try {
        store.run('UPDATE findings SET origin_store = NULL, origin_seq = NULL WHERE origin_seq = 3');
      } finally {
        store.close();
      }
    };

    it('leaves out an unquotable table, a security bug, an empty row and a row with no origin, and writes the rest by core\'s quote and key', async () => {
      await plantRows();

      const { index } = await connect();
      const rebuilt = await index.rebuild({ project: PROJECT });

      expect(rebuilt.rows).toBe(4);
      expect(indexedRows(indexPath)).toEqual([
        { body: 'no key', collapse_key: 'no key', key: 'blockers/1', kind: 'blocker', row_date: COLLECTED_AT },
        { body: 'adds 3 flags', collapse_key: 'adds flags', key: 'changes/1', kind: 'change', row_date: COLLECTED_AT },
        { body: 'src/a.ts fails\na cause\na fix', collapse_key: 'a.ts fails a cause a fix', key: 'findings/1', kind: 'finding', row_date: COLLECTED_AT },
        { body: 'a bug', collapse_key: 'a bug', key: 'out_of_scope_bugs/1', kind: 'bug', row_date: COLLECTED_AT },
      ]);
    });

    it('leaves the store file\'s sha256 as it was, through the build at open and a rebuild', async () => {
      await plantRows();
      const before = sha256(storePath);

      const { index } = await connect();
      await index.rebuild({ project: PROJECT });

      expect(sha256(storePath)).toBe(before);
    });

    it('indexes the quotable tables the store holds, when it lacks one', async () => {
      await plantRows();
      const store = new Database(storePath);
      store.run('DROP TABLE changes');
      store.close();

      await connect();

      expect(indexedRows(indexPath).map((row) => row.key)).toEqual(['blockers/1', 'findings/1', 'out_of_scope_bugs/1']);
    });

    it('refuses to open over a quotable table lacking its skip column, naming it', async () => {
      await makeStore();
      const store = new Database(storePath);
      store.run('ALTER TABLE out_of_scope_bugs RENAME COLUMN security TO secured');
      store.close();

      expect(await refusal(connect())).toContain('the store table out_of_scope_bugs lacks a column its spec names: security');
      expect(existsSync(indexPath)).toBe(false);
    });
  });

  describe('attaching again', () => {
    it('attaches the index again after a rebuild renames a new file in, a push having swapped the store first', async () => {
      const { index, store } = await connect({ embedder: FIXTURE_EMBEDDER });
      const storeBefore = inodeOf(storePath);
      const indexBefore = inodeOf(indexPath);

      await store.push({ device: A, payload: payload(A, 1) });
      const beforeRebuild = await index.search({ mode: 'fts', query: HELD });
      const rebuilt = await index.rebuild({ project: PROJECT });
      const byText = await index.search({ mode: 'fts', query: HELD });
      const byVector = await index.search({ mode: 'vector', query: 'a' });

      expect(inodeOf(storePath)).not.toBe(storeBefore);
      expect(beforeRebuild.hits).toEqual([]);
      expect([rebuilt.rows, rebuilt.vectors, rebuilt.vector, rebuilt.why]).toEqual([1, 1, true, null]);
      expect(inodeOf(indexPath)).not.toBe(indexBefore);
      expect(byText.hits.map(keyOf)).toEqual([`findings:${A}/1`]);
      expect(byVector.hits.map(keyOf)).toEqual([`findings:${A}/1`]);
      expect(Object.keys(byVector.hits[0] ?? {}).sort()).toEqual(['date', 'kind', 'origin', 'score', 'table', 'text']);
    });

    it('attaches the store again after a new store file is renamed over it, as a merge does', async () => {
      await makeStore();
      plantLinks(storePath, [['commit', 'abc123', 'issue', '#1']]);
      const { index } = await connect();
      const before = await index.links({ id: 'abc123', kind: 'commit' });
      const storeBefore = inodeOf(storePath);
      const next = join(directory, 'next.sqlite');
      copyFileSync(storePath, next);
      plantLinks(next, [['commit', 'abc123', 'issue', '#7']]);

      renameSync(next, storePath);
      const after = await index.links({ id: 'abc123', kind: 'commit' });

      expect(inodeOf(storePath)).not.toBe(storeBefore);
      expect(before.links.map((link) => link.id)).toEqual(['#1']);
      expect(after.links.map((link) => link.id)).toEqual(['#1', '#7']);
    });
  });
});
