/**
 * The `sqlite` connector's index half (`sqlite-index.ts`), opened through
 * `connectSqliteHub` in `sqlite.ts`: refusals first, a vector search
 * naming `fts` while vector search is off, under either reason, then what
 * the half answers. That covers the index file attached on open,
 * capabilities from the loader, the embedder and `ref_links`, the
 * connector's `sqliteVec` answer over a stubbed macOS loader that names
 * its library or refuses it, the named build each rebuild makes and what
 * it records, which rows of the store its index holds and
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

import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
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
  const connect = async (options: { embedder?: IndexEmbedder; loader?: PrepareOptions } = {}): Promise<{ store: HubStore; index: HubIndex }> => {
    const hub = await connectSqliteHub(
      { directory, now: () => new Date(T0) },
      { embedder: options.embedder, embeddingRecord: RECORD, loader: { state: createLoaderState(), ...options.loader }, project: PROJECT },
    );
    opened.push(hub.store);
    return hub;
  };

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
