/**
 * The rebuild-beside routine (`rebuild.ts`), its refusals first: a
 * journal or log beside the index, a parallel file already there, a table
 * named twice, a count of builds to keep below 1 and an embedder with no
 * record or a hash no build can be named by, then a build or check that
 * fails — a table missing, without an origin pair, a `seq` or a column
 * its spec names, a count mismatch, a failed `integrity_check`, a short
 * embedder answer, a throwing swap hook and a swap whose temporary name
 * is taken. Each leaves the live index's bytes and inode as they were and
 * no file of the run behind. The rows left out follow, a skipped, an
 * empty and an origin-less one, then the text, kind, date and key written
 * for the rows kept. The swap is next: the index file gets a new inode
 * under the same name, the store's sha256 is unchanged, and the hook
 * before the swap still sees the old index under the name. The hash and
 * inode readings each have a control that shows they see a change. The
 * named builds are last: what a build records of itself, a first build's
 * bytes after a second one, an unnamed index replaced, and the builds
 * kept. Every rebuild here is asked for from zero: `delta.test.ts` holds
 * the one that copies the serving build.
 *
 * The store is a fixture planted with `bun:sqlite` under the temporary
 * directory: this package imports nothing from core, so no store of
 * core's own is made here. The quote and key functions are fixtures too:
 * the quote reads the spec it is handed, and the key is the text in upper
 * case, so a key written from anything but the function shows.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { IndexEmbedder, IndexTableSpec, RebuildIndexOptions } from './rebuild.js';
import type { IndexMeta } from './schema.js';

import { appendFileSync, closeSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { buildFilePath, heldBuilds, pointAtBuild, swapLinkPath } from './build-files.js';
import { NO_VECTORS, readBuildName, specsDigest } from './build-name.js';
import { createLoaderState, openWithVector } from './loader.js';
import {
  EMBED_BATCH,
  IndexRebuildRefusal,
  NO_EMBEDDER,
  parallelIndexPath,
  rebuildIndex,
} from './rebuild.js';
import { FTS_TABLE, META_TABLE, readIndexMeta, VECTOR_TABLE } from './schema.js';

const DIMENSION = 3;

/** A deterministic fixture embedder: a body's length, vowels and spaces, each plus one. */
const FIXTURE_EMBEDDER: IndexEmbedder = {
  dimension: DIMENSION,
  embed: (texts) => Promise.resolve(texts.map((text) => new Float32Array([
    text.length + 1,
    (text.match(/[aeiou]/g)?.length ?? 0) + 1,
    (text.match(/ /g)?.length ?? 0) + 1,
  ]))),
};

/** The record {@link FIXTURE_EMBEDDER}'s vectors are made under, its short hash `ab12cd34ef56`. */
const RECORD: EmbeddingRecord = { dimension: DIMENSION, hash: 'sha256:AB12-CD34-EF56-7890', model: 'fixture-model', precision: 'full' };

/** The embedder with its record, as a rebuild is handed the two. */
const EMBEDDED = { embedder: FIXTURE_EMBEDDER, embeddingRecord: RECORD };

/** The clock every rebuild is handed, so each build after the first is stamped one millisecond past the last. */
const NOW = '2026-12-29T10:00:00.000Z';

/** The names of the first two builds of a test, the first the `beforeEach`'s. */
const FIRST = '20261229T100000000Z-5-fts';
const SECOND = '20261229T100000001Z-5-fts';

/** The version of the fixture's key function. */
const COLLAPSE_VERSION = 7;

let directory = '';
let storePath = '';
let indexPath = '';

/** The date every planted row was collected but `tasks` 3, which holds none. */
const DATE = '2026-09-30T10:00:00.000Z';

const TASKS: IndexTableSpec = {
  columns: ['title', 'notes'],
  dateColumn: 'collected_at',
  kind: 'task',
  name: 'tasks',
  skip: { column: 'priority', value: 9 },
};

const BUGS: IndexTableSpec = { columns: ['summary'], dateColumn: 'collected_at', kind: 'bug', name: 'bugs' };

/** The rows of the fixture the specs quote: three tasks and two bugs. */
const QUOTED_ROWS = 5;

/** The fixture's quote: nothing for the skipped value, else the filled columns joined by a newline, nothing when blank. */
function quote(spec: IndexTableSpec, row: Readonly<Record<string, unknown>>): string | null {
  if (spec.skip !== undefined && row[spec.skip.column] === spec.skip.value) {
    return null;
  }
  const text = spec.columns
    .map((column) => row[column])
    .filter((value) => typeof value === 'string')
    .join('\n');
  return text === ''
    ? null
    : text;
}

/**
 * Plant the fixture store: two tables with an origin pair, one without.
 * `tasks` holds, beside the three rows quoted, one with no origin, one the
 * skip rule names and one with no text in a quoted column; `trigger_text`
 * is a text column no spec names.
 */
function plantStore(path: string): void {
  const store = new Database(path);
  store.run('CREATE TABLE tasks (seq INTEGER PRIMARY KEY, notes VARCHAR(200), title TEXT, trigger_text TEXT, priority INTEGER, collected_at TEXT, origin_store TEXT, origin_seq INTEGER)');
  store.run('CREATE TABLE bugs (seq INTEGER PRIMARY KEY, summary TEXT, collected_at TEXT, origin_store TEXT, origin_seq INTEGER)');
  store.run('CREATE TABLE plain (seq INTEGER PRIMARY KEY, body TEXT)');
  const task = store.prepare('INSERT INTO tasks (title, notes, trigger_text, priority, collected_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?, ?, ?)');
  task.run('write the parser', 'tokens first', 'unquoted', 2, DATE, 'store-a', 1);
  task.run('ship the parser', null, 'unquoted', 1, DATE, 'store-a', 2);
  task.run('review the lexer', 'by friday', 'unquoted', 3, null, 'store-b', 7);
  task.run('no origin yet', null, 'unquoted', 1, DATE, null, null);
  task.run('a secret task', null, 'unquoted', 9, DATE, 'store-a', 4);
  task.run(null, null, 'unquoted', 1, DATE, 'store-a', 5);
  const bug = store.prepare('INSERT INTO bugs (summary, collected_at, origin_store, origin_seq) VALUES (?, ?, ?, ?)');
  bug.run('parser drops a token', DATE, 'store-a', 3);
  bug.run('lexer loops', DATE, 'store-b', 8);
  store.run('INSERT INTO plain VALUES (1, \'no pair\')');
  store.close();
}

/** Add one quoted bug to the planted store. */
function addBug(): void {
  const store = new Database(storePath);
  store.run('INSERT INTO bugs (summary, collected_at, origin_store, origin_seq) VALUES (\'new bug\', ?, \'store-c\', 1)', [DATE]);
  store.close();
}

/** The options of one rebuild from zero over the fixture, on a fresh loader state. */
function options(overrides: Partial<RebuildIndexOptions> = {}): RebuildIndexOptions {
  return {
    collapseKey: (text) => text.toUpperCase(),
    collapseVersion: COLLAPSE_VERSION,
    full: true,
    indexPath,
    loader: { state: createLoaderState() },
    now: () => new Date(NOW),
    project: 'fixture-project',
    quote,
    storePath,
    tables: [TASKS, BUGS],
    ...overrides,
  };
}

/** A file's sha256, hex. */
function sha256(path: string): string {
  return new Bun.CryptoHasher('sha256')
    .update(readFileSync(path))
    .digest('hex');
}

/** A file's sha256 and inode, what "untouched" compares. */
function fingerprint(path: string): { readonly hash: string; readonly inode: number } {
  return { hash: sha256(path), inode: statSync(path).ino };
}

/** The parallel files in the directory, any stamp. */
function parallelFiles(): readonly string[] {
  return readdirSync(directory).filter((name) => name.includes('.rebuild-'));
}

/** The names of the files in the directory, sorted. */
function files(): readonly string[] {
  return readdirSync(directory).sort();
}

/** The names of the builds held beside the index file, oldest first. */
function buildNames(): readonly string[] {
  return heldBuilds(indexPath).map((build) => build.name);
}

/** Append one page to a closed SQLite file and count it in the header, so `integrity_check` finds it never used. */
function addUnusedPage(path: string): void {
  const file = openSync(path, 'r+');
  try {
    const header = Buffer.alloc(100);
    readSync(file, header, 0, header.length, 0);
    const rawPageSize = header.readUInt16BE(16);
    const pageSize = rawPageSize === 1
      ? 65536
      : rawPageSize;
    const pages = Buffer.alloc(4);
    pages.writeUInt32BE(header.readUInt32BE(28) + 1);
    appendFileSync(path, Buffer.alloc(pageSize));
    writeSync(file, pages, 0, pages.length, 28);
  } finally {
    closeSync(file);
  }
}

/** The metadata row of an index file, read on a connection closed after. */
function metaOf(path: string): IndexMeta | null {
  const database = new Database(path, { readonly: true });
  try {
    return readIndexMeta(database);
  } finally {
    database.close();
  }
}

/** One full-text row, every column but `rowid`. */
interface FullTextRow {
  readonly row_table: string;
  readonly origin_store: string;
  readonly origin_seq: number;
  readonly body: string;
  readonly kind: string;
  readonly row_date: string | null;
  readonly collapse_key: string;
}

/** The full-text rows of an index file with every column, in the order written. */
function writtenRows(path: string): readonly FullTextRow[] {
  const database = new Database(path, { readonly: true });
  try {
    return database.query<FullTextRow, []>(`SELECT * FROM ${FTS_TABLE} ORDER BY rowid`).all();
  } finally {
    database.close();
  }
}

/** The full-text rows of an index file, keyed and sorted. */
function fullTextRows(path: string): readonly string[] {
  const database = new Database(path, { readonly: true });
  try {
    return database
      .query<{ readonly row: string }, []>(`SELECT row_table || ' ' || origin_store || ' ' || origin_seq || ': ' || body AS row FROM ${FTS_TABLE} ORDER BY row`)
      .all()
      .map((entry) => entry.row);
  } finally {
    database.close();
  }
}

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'rafa-index-rebuild-'));
  storePath = join(directory, 'store.sqlite');
  indexPath = join(directory, 'store.sqlite.index.sqlite');
  plantStore(storePath);
  await rebuildIndex(options());
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('rebuildIndex, refused before any file is written', () => {
  it('refuses a journal or a log beside the index file', async () => {
    const live = fingerprint(indexPath);
    for (const suffix of ['-journal', '-wal']) {
      writeFileSync(`${indexPath}${suffix}`, '');
      const refusal: unknown = await rebuildIndex(options()).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(IndexRebuildRefusal);
      expect((refusal as Error).message).toContain(`${indexPath}${suffix} is there, so a write to the index is in flight`);
      rmSync(`${indexPath}${suffix}`);
      expect(fingerprint(indexPath)).toEqual(live);
      expect(parallelFiles()).toEqual([]);
    }
  });

  it('refuses a parallel file already there, and leaves it as it found it', async () => {
    const live = fingerprint(indexPath);
    const taken = parallelIndexPath(indexPath, '20261229T100000001Z');
    writeFileSync(taken, 'another run\'s file');
    await expect(rebuildIndex(options())).rejects.toThrow(`${taken} is already there`);
    expect(readFileSync(taken, 'utf8')).toBe('another run\'s file');
    expect(parallelFiles()).toEqual(['store.sqlite.index.sqlite.rebuild-20261229T100000001Z']);
    expect(fingerprint(indexPath)).toEqual(live);
  });

  it('refuses a table named twice, and a count of builds to keep below 1', async () => {
    const live = fingerprint(indexPath);
    await expect(rebuildIndex(options({ tables: [TASKS, BUGS, { ...TASKS, columns: ['title'] }] }))).rejects.toThrow('the table tasks is named twice');
    await expect(rebuildIndex(options({ keepBuilds: 0 }))).rejects.toThrow('a whole number of builds from 1');
    expect(fingerprint(indexPath)).toEqual(live);
    expect(buildNames()).toEqual([FIRST]);
    expect(parallelFiles()).toEqual([]);
  });

  it('refuses an embedder with no record, and a hash no build can be named by, embedding nothing', async () => {
    let calls = 0;
    const counting: IndexEmbedder = { dimension: DIMENSION, embed: (texts) => {
      calls += 1;
      return FIXTURE_EMBEDDER.embed(texts);
    } };
    await expect(rebuildIndex(options({ embedder: counting }))).rejects.toThrow('an embedder is given with no embedding record');
    await expect(rebuildIndex(options({ embedder: counting, embeddingRecord: { ...RECORD, hash: '--' } }))).rejects.toThrow('holds no letter or digit');
    expect(calls).toBe(0);
    expect(buildNames()).toEqual([FIRST]);
    // Control: the count sees the calls of a rebuild that embeds.
    await rebuildIndex(options({ embedder: counting, embeddingRecord: RECORD }));
    expect(calls).toBe(1);
  });
});

describe('rebuildIndex, failing its build or its checks', () => {
  /** Run a rebuild that fails, and hold the live index and the directory to how they were. */
  async function expectFailure(overrides: Partial<RebuildIndexOptions>, message: string): Promise<void> {
    const live = fingerprint(indexPath);
    const held = files();
    await expect(rebuildIndex(options(overrides))).rejects.toThrow(message);
    expect(fingerprint(indexPath)).toEqual(live);
    expect(files()).toEqual(held);
    expect(metaOf(indexPath)?.build?.name).toBe(FIRST);
  }

  it('refuses a store table that is not there, and one carrying no origin pair', async () => {
    await expectFailure({ tables: [TASKS, { ...BUGS, name: 'missing' }] }, 'the store holds no table missing');
    await expectFailure({ tables: [{ ...BUGS, columns: ['body'], name: 'plain' }] }, 'the store table plain carries no origin pair');
  });

  it('refuses a store table carrying no seq to read a mark from', async () => {
    const store = new Database(storePath);
    store.run('ALTER TABLE bugs RENAME COLUMN seq TO place');
    store.close();
    await expectFailure({}, 'the store table bugs carries no seq');
  });

  it('refuses a quoted, date or skip column the table lacks, naming each one', async () => {
    const lacks = (columns: string): string => `the store table tasks lacks a column its spec names: ${columns}`;
    await expectFailure({ tables: [{ ...TASKS, columns: ['title', 'cause'] }] }, lacks('cause'));
    await expectFailure({ tables: [{ ...TASKS, dateColumn: 'read_at' }] }, lacks('read_at'));
    await expectFailure({ tables: [{ ...TASKS, skip: { column: 'security', value: 1 } }] }, lacks('security'));
    await expectFailure({ tables: [{ ...TASKS, columns: ['cause'], dateColumn: 'read_at' }] }, lacks('cause, read_at'));
  });

  it('refuses a count mismatch: an index row lost between the build and the check', async () => {
    const afterBuild = (parallelPath: string): void => {
      const database = new Database(parallelPath);
      database.run(`DELETE FROM ${FTS_TABLE} WHERE rowid = (SELECT min(rowid) FROM ${FTS_TABLE})`);
      database.close();
    };
    await expectFailure({ hooks: { afterBuild } }, `the rebuilt ${FTS_TABLE} holds 4 rows, the build kept 5`);
  });

  it('refuses a file failing integrity_check, with SQLite\'s own answer', async () => {
    await expectFailure({ hooks: { afterBuild: addUnusedPage } }, 'the rebuilt index failed integrity_check: *** in database main ***; Page');
  });

  it('control: the page the integrity case adds is all it takes, as the file reads fine before', async () => {
    let integrity = '';
    const afterBuild = (parallelPath: string): void => {
      const database = new Database(parallelPath, { readonly: true });
      integrity = database.query<{ readonly integrity_check: string }, []>('PRAGMA integrity_check').get()?.integrity_check ?? '';
      database.close();
    };
    await rebuildIndex(options({ hooks: { afterBuild } }));
    expect(integrity).toBe('ok');
  });

  it('refuses an embedder answering fewer vectors than texts', async () => {
    const short: IndexEmbedder = { dimension: DIMENSION, embed: (texts) => FIXTURE_EMBEDDER.embed(texts.slice(1)) };
    await expectFailure({ embedder: short, embeddingRecord: RECORD }, 'the embedder answered 4 vectors for 5 texts');
  });

  it('removes the new build and leaves the name it found when the swap\'s temporary name is taken', async () => {
    const taken = swapLinkPath(indexPath, SECOND);
    writeFileSync(taken, 'another swap\'s link');
    await expectFailure({}, `${taken} is already there`);
    expect(readFileSync(taken, 'utf8')).toBe('another swap\'s link');
  });

  it('removes the parallel file when the hook before the swap throws', async () => {
    const beforeSwap = (): void => {
      throw new Error('fixture: swap hook failed');
    };
    await expectFailure({ hooks: { beforeSwap } }, 'fixture: swap hook failed');
  });
});

describe('rebuildIndex, the rows it keeps', () => {
  it('leaves out a row the quote answers nothing for, skipped or empty, and a row with no origin', () => {
    const bodies = writtenRows(indexPath).map((row) => row.body);
    expect(bodies).not.toContain('a secret task');
    expect(bodies).not.toContain('no origin yet');
    expect(bodies).not.toContain('');
    expect(bodies).toHaveLength(QUOTED_ROWS);
  });

  it('control: with no skip rule in its spec the skipped row is kept, and an origin puts the origin-less row in', async () => {
    const store = new Database(storePath);
    store.run('UPDATE tasks SET origin_store = \'store-c\', origin_seq = 1 WHERE origin_store IS NULL');
    store.close();
    await rebuildIndex(options({ tables: [{ ...TASKS, skip: undefined }] }));
    const bodies = writtenRows(indexPath).map((row) => row.body);
    expect(bodies).toContain('a secret task');
    expect(bodies).toContain('no origin yet');
  });

  it('never hands the quote a row with no origin, and hands it every column the spec names', async () => {
    const seen: Readonly<Record<string, unknown>>[] = [];
    const spy: RebuildIndexOptions['quote'] = (spec, row) => {
      seen.push(row);
      return quote(spec, row);
    };
    await rebuildIndex(options({ quote: spy, tables: [TASKS] }));
    expect(seen.map((row) => row.title)).toEqual(['write the parser', 'ship the parser', 'a secret task', null, 'review the lexer']);
    expect(seen[0]).toEqual({
      collected_at: DATE,
      notes: 'tokens first',
      origin_seq: 1,
      origin_store: 'store-a',
      priority: 2,
      title: 'write the parser',
    });
  });

  it('writes each row its text, kind, date and key, the text as the quote answered it and a null date as null', () => {
    const [first, second, third, ...bugs] = writtenRows(indexPath);
    expect(first).toEqual({
      body: 'write the parser\ntokens first',
      collapse_key: 'WRITE THE PARSER\nTOKENS FIRST',
      kind: 'task',
      origin_seq: 1,
      origin_store: 'store-a',
      row_date: DATE,
      row_table: 'tasks',
    });
    expect(second).toMatchObject({ body: 'ship the parser', collapse_key: 'SHIP THE PARSER', row_date: DATE });
    expect(third).toMatchObject({ body: 'review the lexer\nby friday', kind: 'task', row_date: null });
    expect(bugs.map((row) => [row.row_table, row.kind, row.collapse_key])).toEqual([
      ['bugs', 'bug', 'PARSER DROPS A TOKEN'],
      ['bugs', 'bug', 'LEXER LOOPS'],
    ]);
  });

  it('writes an empty key as the function answered it', async () => {
    await rebuildIndex(options({ collapseKey: () => '' }));
    expect(writtenRows(indexPath).map((row) => row.collapse_key)).toEqual(['', '', '', '', '']);
  });

  it('answers the rows it kept, and none for no table', async () => {
    const all = await rebuildIndex(options());
    const none = await rebuildIndex(options({ tables: [] }));
    expect(all.rows).toBe(QUOTED_ROWS);
    expect(none.rows).toBe(0);
    expect(writtenRows(indexPath)).toEqual([]);
  });
});

describe('rebuildIndex, swapped in', () => {
  it('control: the store hash and the index inode each see a change', async () => {
    const before = fingerprint(storePath);
    addBug();
    expect(sha256(storePath)).not.toBe(before.hash);
    const index = statSync(indexPath).ino;
    writeFileSync(join(directory, 'beside'), '');
    expect(statSync(join(directory, 'beside')).ino).not.toBe(index);
  });

  it('gives the index file a new inode under the same name, and leaves the store\'s sha256 unchanged', async () => {
    const live = fingerprint(indexPath);
    const store = sha256(storePath);
    const beside = files();
    const result = await rebuildIndex(options());
    expect(statSync(indexPath).ino).not.toBe(live.inode);
    expect(sha256(storePath)).toBe(store);
    expect(files()).toEqual([...beside, 'store.sqlite.index.20261229T100000001Z-5-fts.sqlite'].sort());
    expect(metaOf(indexPath)).toMatchObject({
      dimension: null,
      project: 'fixture-project',
      stamp: '20261229T100000001Z',
    });
    expect(result).toEqual({
      build: SECOND,
      made: 'full',
      project: 'fixture-project',
      rows: 5,
      stamp: '20261229T100000001Z',
      tables: [{ rows: 5, table: FTS_TABLE }, { rows: 1, table: META_TABLE }],
      vector: false,
      vectors: 0,
      why: NO_EMBEDDER,
    });
  });

  it('indexes each row kept under its table and origin pair, by its quoted columns in the spec\'s order', () => {
    expect(fullTextRows(indexPath)).toEqual([
      'bugs store-a 3: parser drops a token',
      'bugs store-b 8: lexer loops',
      'tasks store-a 1: write the parser\ntokens first',
      'tasks store-a 2: ship the parser',
      'tasks store-b 7: review the lexer\nby friday',
    ]);
  });

  it('keeps the old index under the name until the swap, while the parallel file holds the new rows', async () => {
    addBug();
    const seen: { stamp?: string; old?: number; parallel?: number } = {};
    const beforeSwap = (parallelPath: string): void => {
      seen.stamp = metaOf(indexPath)?.stamp;
      seen.old = fullTextRows(indexPath).length;
      seen.parallel = fullTextRows(parallelPath).length;
    };
    await rebuildIndex(options({ hooks: { beforeSwap } }));
    expect(seen).toEqual({ old: 5, parallel: 6, stamp: '20261229T100000000Z' });
    expect(fullTextRows(indexPath)).toHaveLength(6);
  });

  it('writes one vector row per row kept with an embedder, its key answering a vector query', async () => {
    const result = await rebuildIndex(options({ ...EMBEDDED }));
    expect(result).toMatchObject({ rows: 5, vector: true, vectors: 5, why: null });
    expect(result.tables).toContainEqual({ rows: 5, table: VECTOR_TABLE });
    const { database } = openWithVector(indexPath, { open: { readonly: true }, state: createLoaderState() });
    const [query] = await FIXTURE_EMBEDDER.embed(['lexer loops']);
    const nearest = database
      .query<{ readonly row_table: string; readonly origin_store: string; readonly origin_seq: number }, [Float32Array]>(
        `SELECT row_table, origin_store, origin_seq FROM ${VECTOR_TABLE} WHERE embedding MATCH ? AND k = 1`,
      )
      .get(query as Float32Array);
    database.close();
    expect(nearest).toEqual({ origin_seq: 8, origin_store: 'store-b', row_table: 'bugs' });
    expect(metaOf(indexPath)?.dimension).toBe(DIMENSION);
  });

  it('writes a row under one rowid in both search tables, past one batch of the embedder', async () => {
    const store = new Database(storePath);
    const insert = store.prepare('INSERT INTO bugs (origin_store, origin_seq, summary) VALUES (?, ?, ?)');
    store.transaction(() => {
      for (let seq = 100; seq < 100 + EMBED_BATCH; seq += 1) insert.run('store-c', seq, `bug ${String(seq)}`);
    })();
    store.close();

    const { rows } = await rebuildIndex(options({ ...EMBEDDED }));

    expect(rows).toBeGreaterThan(EMBED_BATCH);
    const { database } = openWithVector(indexPath, { open: { readonly: true }, state: createLoaderState() });
    const placed = (table: string): readonly unknown[] => database
      .query(`SELECT rowid, row_table, origin_store, origin_seq FROM ${table} ORDER BY rowid`)
      .all();
    const [text, vectors] = [placed(FTS_TABLE), placed(VECTOR_TABLE)];
    database.close();
    expect(text).toHaveLength(rows);
    expect(vectors).toEqual(text);
  });
});

describe('rebuildIndex, the named builds', () => {
  it('leaves a first build\'s sha256 as it was after a second one', async () => {
    const first = buildFilePath(indexPath, FIRST);
    const before = fingerprint(first);
    addBug();

    const { build } = await rebuildIndex(options());

    expect(fingerprint(first)).toEqual(before);
    expect(build).toBe('20261229T100000001Z-6-fts');
    // Control: the second build holds other bytes, so the hash tells the two apart.
    expect(sha256(buildFilePath(indexPath, build))).not.toBe(before.hash);
  });

  it('makes the index file a link to the new build, and the builds a list oldest first', async () => {
    const { build } = await rebuildIndex(options());
    expect(statSync(indexPath).ino).toBe(statSync(buildFilePath(indexPath, build)).ino);
    expect(statSync(indexPath).ino).not.toBe(statSync(buildFilePath(indexPath, FIRST)).ino);
    expect(buildNames()).toEqual([FIRST, SECOND]);
  });

  it('records the name, the time, the rows, the marks, the key\'s version, the specs\' digest and no embedding record', () => {
    expect(metaOf(indexPath)?.build).toEqual({
      collapseVersion: COLLAPSE_VERSION,
      embedding: null,
      madeAt: NOW,
      marks: { bugs: 2, tasks: 6 },
      name: FIRST,
      rows: QUOTED_ROWS,
      specsDigest: specsDigest([TASKS, BUGS]),
    });
  });

  it('marks a table by its highest seq, a row left out and a row with no origin included, and 0 with no row', async () => {
    const store = new Database(storePath);
    store.run('INSERT INTO bugs (seq, summary, origin_store, origin_seq) VALUES (40, \'no origin\', NULL, NULL)');
    store.run('INSERT INTO tasks (seq, title, priority, origin_store, origin_seq) VALUES (50, \'a secret\', 9, \'store-c\', 1)');
    store.run('CREATE TABLE empty (seq INTEGER PRIMARY KEY, summary TEXT, collected_at TEXT, origin_store TEXT, origin_seq INTEGER)');
    store.close();

    const { rows } = await rebuildIndex(options({ tables: [TASKS, BUGS, { ...BUGS, name: 'empty' }] }));

    expect(rows).toBe(QUOTED_ROWS);
    expect(metaOf(indexPath)?.build?.marks).toEqual({ bugs: 40, empty: 0, tasks: 50 });
  });

  it('records the embedding record of a build with vectors and names it by its hash', async () => {
    const { build } = await rebuildIndex(options(EMBEDDED));
    expect(build).toBe('20261229T100000001Z-5-ab12cd34ef56');
    expect(metaOf(indexPath)?.build?.embedding).toEqual(RECORD);
  });

  it('records none for a build the loader held the vectors of off, its embedder and record given', async () => {
    const loader = { library: null, platform: 'darwin', state: createLoaderState() };
    const { build, vector } = await rebuildIndex(options({ ...EMBEDDED, loader }));
    expect(vector).toBe(false);
    expect(readBuildName(build).embedded).toBe(NO_VECTORS);
    expect(metaOf(indexPath)?.build?.embedding).toBeNull();
  });

  it('replaces an index made before builds had names, and keeps no copy of it', async () => {
    rmSync(buildFilePath(indexPath, FIRST));
    const old = new Database(indexPath);
    old.run(`ALTER TABLE ${META_TABLE} DROP COLUMN build`);
    old.close();
    expect(metaOf(indexPath)?.build).toBeNull();

    const { build } = await rebuildIndex(options());

    expect(files()).toEqual(['store.sqlite', 'store.sqlite.index.sqlite', `store.sqlite.index.${build}.sqlite`].sort());
    expect(metaOf(indexPath)?.build?.name).toBe(build);
  });

  it('keeps every build when no count is given, and the newest of a count given', async () => {
    const { build: second } = await rebuildIndex(options());
    const { build: third } = await rebuildIndex(options({ keepBuilds: null }));
    expect(buildNames()).toEqual([FIRST, second, third]);

    const { build: fourth } = await rebuildIndex(options({ keepBuilds: 2 }));

    expect(buildNames()).toEqual([third, fourth]);
    expect(metaOf(indexPath)?.build?.name).toBe(fourth);
  });

  it('makes a build that serves after a rollback, named past the newest held', async () => {
    await rebuildIndex(options());
    pointAtBuild(indexPath, FIRST);
    expect(metaOf(indexPath)?.build?.name).toBe(FIRST);

    const { build } = await rebuildIndex(options());

    expect(build).toBe('20261229T100000002Z-5-fts');
    expect(metaOf(indexPath)?.build?.name).toBe(build);
  });
});
