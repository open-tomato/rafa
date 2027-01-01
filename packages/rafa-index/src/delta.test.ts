/**
 * The delta (`delta.ts`), made through `rebuildIndex`. What starts a
 * rebuild from zero is first, one case per trigger: each plants a new row
 * and is read by the bodies embedded or by a planted fault, beside a
 * control showing the same rebuild without the trigger is a delta. The
 * failures follow, each leaving the serving build and no file of the run
 * behind. Then a rebuild with nothing to add, which makes no file, the
 * rows, `rowid`s and marks of a delta over two tables of different counts,
 * a new row the quote leaves out, and the embedding calls of a delta and
 * of a rebuild from zero. Last, a delta answers the same hits and scores
 * in every mode as a build from zero over the same store, with a control
 * that the serving build before it did not.
 *
 * The store is a fixture planted with `bun:sqlite` under the temporary
 * directory, and the embedder counts a few words and records the texts it
 * was handed, so no model runs.
 */
import type { TableMarks } from './delta.js';
import type { EmbeddingRecord } from './embedding-record.js';
import type { IndexEmbedder, IndexTableSpec, RebuildIndexOptions, RebuildIndexResult } from './rebuild.js';
import type { IndexSearchResult, SearchMode } from './search.js';

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { buildFilePath, heldBuilds, IndexRebuildRefusal, pointAtBuild } from './build-files.js';
import { copyableBuild, openCopy, reachesMarks } from './delta.js';
import { createLoaderState, openWithVector } from './loader.js';
import { EMBED_BATCH, NO_EMBEDDER, rebuildIndex } from './rebuild.js';
import { FTS_TABLE, META_TABLE, readIndexMeta, VECTOR_TABLE } from './schema.js';
import { search, SEARCH_MODES } from './search.js';

const WORDS = ['parser', 'lexer', 'token', 'ship'] as const;
const DIMENSION = WORDS.length + 1;
const DATE = '2026-12-29T09:00:00.000Z';
const NOW = '2026-12-29T10:00:00.000Z';
const PROJECT = 'fixture-project';

const RECORD: EmbeddingRecord = { dimension: DIMENSION, hash: 'aa11', model: 'fixture-model', precision: 'full' };

const TASKS: IndexTableSpec = {
  columns: ['title', 'notes'],
  dateColumn: 'collected_at',
  kind: 'task',
  name: 'tasks',
  skip: { column: 'priority', value: 9 },
};
const BUGS: IndexTableSpec = { columns: ['summary'], dateColumn: 'collected_at', kind: 'bug', name: 'bugs' };

/** The rows the first build keeps: three tasks of the four planted, and one bug. */
const FIRST_ROWS = 4;

let directory = '';
let storePath = '';
let indexPath = '';

/** The batches the embedder was handed, in order. */
let batches: (readonly string[])[] = [];

/** Each word's count in the text and a constant one, the texts written down as handed. */
const EMBEDDER: IndexEmbedder = {
  dimension: DIMENSION,
  embed: (texts) => {
    batches = [...batches, texts];
    return Promise.resolve(texts.map((text) => new Float32Array([...WORDS.map((word) => text.split(word).length - 1), 1])));
  },
};

/** The options that turn vector search on. */
const EMBEDDED = { embedder: EMBEDDER, embeddingRecord: RECORD };

/** Run statements on the store file, each with its bindings. */
function onStore(...statements: readonly (readonly [string, ...(string | number | null)[]])[]): void {
  const store = new Database(storePath);
  for (const [sql, ...bindings] of statements) store.run(sql, bindings);
  store.close();
}

/** The insert of a task at `seq`, `priority` 9 being the skipped value. */
function task(seq: number, title: string, priority = 1): readonly [string, ...(string | number)[]] {
  return ['INSERT INTO tasks (seq, title, priority, collected_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, \'store-a\', ?)', seq, title, priority, DATE, seq];
}

/** The insert of a bug at `seq`. */
function bug(seq: number, summary: string): readonly [string, ...(string | number)[]] {
  return ['INSERT INTO bugs (seq, summary, collected_at, origin_store, origin_seq) VALUES (?, ?, ?, \'store-b\', ?)', seq, summary, DATE, seq];
}

/** Plant the store: four tasks, the last skipped, and one bug, so the two marks differ. */
function plantStore(): void {
  onStore(
    ['CREATE TABLE tasks (seq INTEGER PRIMARY KEY, title TEXT, notes TEXT, priority INTEGER, collected_at TEXT, origin_store TEXT, origin_seq INTEGER)'],
    ['CREATE TABLE bugs (seq INTEGER PRIMARY KEY, summary TEXT, collected_at TEXT, origin_store TEXT, origin_seq INTEGER)'],
    task(1, 'write the parser'),
    task(2, 'ship the parser'),
    task(3, 'review the lexer'),
    task(4, 'a secret task', 9),
    bug(1, 'parser drops a token'),
  );
}

/** One rebuild of the fixture, a delta wherever one may be made. */
function rebuild(overrides: Partial<RebuildIndexOptions> = {}): Promise<RebuildIndexResult> {
  return rebuildIndex({
    collapseKey: (text) => text.toUpperCase(),
    collapseVersion: 1,
    indexPath,
    loader: { state: createLoaderState() },
    now: () => new Date(NOW),
    project: PROJECT,
    quote: (spec, row) => (spec.skip !== undefined && row[spec.skip.column] === spec.skip.value
      ? null
      : spec.columns
        .map((column) => row[column])
        .filter((value) => typeof value === 'string')
        .join('\n')),
    storePath,
    tables: [TASKS, BUGS],
    ...overrides,
  });
}

/** Read `path`'s index on a read-only connection with `sqlite-vec`, closed after. */
function reading<Value>(path: string, read: (database: Database) => Value): Value {
  const { database } = openWithVector(path, { open: { readonly: true }, state: createLoaderState() });
  try {
    return read(database);
  } finally {
    database.close();
  }
}

/** The body of each full-text row of the serving build, in `rowid` order, as `rowid body`. */
function placedBodies(path = indexPath): readonly string[] {
  return reading(path, (database) => database
    .query<{ readonly rowid: number; readonly body: string }, []>(`SELECT rowid, body FROM ${FTS_TABLE} ORDER BY rowid`)
    .all()
    .map(({ body, rowid }) => `${String(rowid)} ${body}`));
}

/** The keys of a search table in `rowid` order. */
function placedKeys(table: string): readonly unknown[] {
  return reading(indexPath, (database) => database
    .query(`SELECT rowid, row_table, origin_store, origin_seq FROM ${table} ORDER BY rowid`)
    .all());
}

/** The marks the serving build recorded. */
function marks(): TableMarks | undefined {
  return reading(indexPath, readIndexMeta)?.build?.marks;
}

/** Every file of the directory with its inode and sha256, but the store. */
function files(): readonly string[] {
  return readdirSync(directory)
    .filter((name) => name !== 'store.sqlite')
    .sort()
    .map((name) => {
      const path = join(directory, name);
      const hash = new Bun.CryptoHasher('sha256').update(readFileSync(path));
      return `${name} ${String(statSync(path).ino)} ${hash.digest('hex')}`;
    });
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'rafa-index-delta-'));
  storePath = join(directory, 'store.sqlite');
  indexPath = join(directory, 'store.index.sqlite');
  batches = [];
  plantStore();
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('a rebuild from zero, by its trigger', () => {
  /**
   * Make a first build under `first`, add a bug, and rebuild under `next`,
   * answering what was made. A row of the first build is taken out of the
   * store before, so a build that copied would still hold it.
   */
  async function remade(first: Partial<RebuildIndexOptions>, next: Partial<RebuildIndexOptions>): Promise<string> {
    expect((await rebuild(first)).made).toBe('full');
    onStore(bug(2, 'lexer loops'), ['DELETE FROM tasks WHERE seq = 1']);
    const { made, rows } = await rebuild(next);
    const copied = placedBodies().includes('1 write the parser');
    expect({ copied, rows }).toEqual(made === 'delta'
      ? { copied: true, rows: FIRST_ROWS + 1 }
      : { copied: false, rows: FIRST_ROWS });
    return made;
  }

  it('control: with none of them the serving build is copied, with vectors and without', async () => {
    expect(await remade({}, {})).toBe('delta');
    rmSync(directory, { force: true, recursive: true });
    directory = mkdtempSync(join(tmpdir(), 'rafa-index-delta-'));
    storePath = join(directory, 'store.sqlite');
    indexPath = join(directory, 'store.index.sqlite');
    plantStore();
    expect(await remade(EMBEDDED, EMBEDDED)).toBe('delta');
  });

  it('is asked for by full', async () => {
    expect(await remade({}, { full: true })).toBe('full');
  });

  it.each([
    ['model', { model: 'other-model' }],
    ['hash', { hash: 'bb22' }],
    ['precision', { precision: 'half' }],
  ] as const)('follows an embedding record of another %s', async (_field, change) => {
    expect(await remade(EMBEDDED, { ...EMBEDDED, embeddingRecord: { ...RECORD, ...change } })).toBe('full');
  });

  it('follows a build with vectors over one with none, and one with none over one with vectors', async () => {
    expect(await remade({}, EMBEDDED)).toBe('full');
    onStore(bug(3, 'token lost'));
    expect(await rebuild()).toMatchObject({ build: '20261229T100000002Z-5-fts', made: 'full', vectors: 0 });
  });

  it('follows another version of the collapse rule', async () => {
    expect(await remade({}, { collapseVersion: 2 })).toBe('full');
  });

  it('follows another digest of the specs', async () => {
    expect(await remade({}, { tables: [{ ...TASKS, kind: 'chore' }, BUGS] })).toBe('full');
  });

  it('follows an index made before builds had names, which holds no mark', async () => {
    const { build } = await rebuild();
    rmSync(buildFilePath(indexPath, build));
    const old = new Database(indexPath);
    for (const column of ['build', 'made_at', 'build_rows', 'marks']) old.run(`ALTER TABLE ${META_TABLE} DROP COLUMN ${column}`);
    old.close();

    expect((await rebuild()).made).toBe('full');
    expect(marks()).toEqual({ bugs: 1, tasks: 4 });
  });

  it('follows a table whose highest seq is below its mark, whatever the other table holds', async () => {
    await rebuild();
    onStore(['DELETE FROM tasks WHERE seq >= 3'], bug(2, 'lexer loops'));

    expect((await rebuild()).made).toBe('full');
    expect(placedBodies()).toEqual(['1 write the parser', '2 ship the parser', '3 parser drops a token', '4 lexer loops']);
    expect(marks()).toEqual({ bugs: 2, tasks: 2 });
  });

  it('follows a table emptied since, and no new row beside it is needed', async () => {
    await rebuild();
    onStore(['DELETE FROM bugs']);
    expect(await rebuild()).toMatchObject({ made: 'full', rows: 3 });
  });
});

describe('a delta that fails', () => {
  beforeEach(async () => {
    await rebuild(EMBEDDED);
    onStore(bug(2, 'lexer loops'));
  });

  /** Run a delta that fails, and hold every file beside the store to how it was. */
  async function expectFailure(overrides: Partial<RebuildIndexOptions>, message: string): Promise<void> {
    const before = files();
    await expect(rebuild({ ...EMBEDDED, ...overrides })).rejects.toThrow(message);
    expect(files()).toEqual(before);
    // Control: without the fault the same rebuild is a delta.
    expect((await rebuild(EMBEDDED)).made).toBe('delta');
  }

  it('is refused when a copied row is lost, naming both counts and the full rebuild', async () => {
    const afterBuild = (path: string): void => {
      const database = new Database(path);
      database.run(`DELETE FROM ${FTS_TABLE} WHERE rowid = 1`);
      database.close();
    };
    await expectFailure(
      { hooks: { afterBuild } },
      `the rebuilt ${FTS_TABLE} holds 4 rows, the build copied 4 and added 1, so it kept 5; if the build copied is at fault, a full rebuild`,
    );
  });

  it('is refused when the embedder answers another count of vectors', async () => {
    await expectFailure({ embedder: { ...EMBEDDER, embed: () => Promise.resolve([]) } }, 'the embedder answered 0 vectors for 1 texts');
  });

  it('is refused over an index file that cannot be read, which a full rebuild replaces', async () => {
    rmSync(indexPath);
    writeFileSync(indexPath, 'no database, but long enough to be read as the header of one file'.repeat(4));
    const before = files();
    const refusal: unknown = await rebuild(EMBEDDED).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(IndexRebuildRefusal);
    expect((refusal as Error).message).toContain(`${indexPath} cannot be read`);
    expect(files()).toEqual(before);
    expect((await rebuild({ ...EMBEDDED, full: true })).made).toBe('full');
  });

  it('is refused when the index file was put on another build before the copy', async () => {
    const [first] = heldBuilds(indexPath);
    const { build } = await rebuild(EMBEDDED);
    const copied = copyableBuild(indexPath, { collapseVersion: 1, embedding: RECORD, specsDigest: reading(indexPath, readIndexMeta)?.build?.specsDigest ?? '' });
    if (copied === null || first === undefined) throw new Error('fixture: no build to copy');
    pointAtBuild(indexPath, first.name);
    const other = new Database(indexPath, { readonly: true });
    try {
      expect(() => openCopy(other, copied)).toThrow(`the index was put on ${first.name} while ${build} was being copied`);
    } finally {
      other.close();
    }
  });
});

describe('a rebuild with nothing to add', () => {
  it('answers the serving build and makes, embeds and prunes nothing', async () => {
    await rebuild({ ...EMBEDDED, full: true });
    const first = await rebuild({ ...EMBEDDED, full: true });
    const before = files();
    batches = [];

    expect(await rebuild({ ...EMBEDDED, keepBuilds: 1 })).toEqual({ ...first, made: 'none' });

    expect(files()).toEqual(before);
    expect(batches).toEqual([]);
  });

  it('answers the why of a build with no vectors', async () => {
    await rebuild();
    expect(await rebuild()).toMatchObject({ made: 'none', rows: FIRST_ROWS, vector: false, vectors: 0, why: NO_EMBEDDER });
  });

  it('is what new rows the quote leaves out or with no origin come to, until a kept one joins them', async () => {
    const { build } = await rebuild();
    const before = files();
    onStore(task(5, 'another secret', 9), ['INSERT INTO bugs (seq, summary) VALUES (7, \'no origin\')']);

    expect(await rebuild()).toMatchObject({ build, made: 'none', rows: FIRST_ROWS });
    expect(files()).toEqual(before);

    onStore(task(6, 'ship the lexer'));
    expect(await rebuild()).toMatchObject({ made: 'delta', rows: FIRST_ROWS + 1 });
    expect(placedBodies().at(-1)).toBe('5 ship the lexer');
    expect(marks()).toEqual({ bugs: 7, tasks: 6 });
  });
});

describe('a delta', () => {
  it('adds each table\'s rows above its own mark after the last rowid, and leaves the build it copied as it was', async () => {
    const first = await rebuild(EMBEDDED);
    const held = placedBodies();
    const before = files();
    // Bugs 2 to 4 are below the tasks' mark of 4, so one mark for both tables would lose them.
    onStore(bug(2, 'lexer loops'), bug(3, 'token lost'), bug(4, 'ship late'), task(5, 'ship the lexer'));

    const second = await rebuild(EMBEDDED);

    expect(second).toEqual({
      build: '20261229T100000001Z-8-aa11',
      made: 'delta',
      project: PROJECT,
      rows: 8,
      stamp: '20261229T100000001Z',
      tables: [{ rows: 8, table: FTS_TABLE }, { rows: 8, table: VECTOR_TABLE }, { rows: 1, table: META_TABLE }],
      vector: true,
      vectors: 8,
      why: null,
    });
    expect(placedBodies()).toEqual([...held, '5 ship the lexer', '6 lexer loops', '7 token lost', '8 ship late']);
    expect(placedKeys(VECTOR_TABLE)).toEqual(placedKeys(FTS_TABLE));
    expect(reading(indexPath, readIndexMeta)?.build).toMatchObject({ marks: { bugs: 4, tasks: 5 }, name: second.build, rows: 8 });
    const copied = `store.index.${first.build}.sqlite`;
    expect(files().find((file) => file.startsWith(copied))).toBe(before.find((file) => file.startsWith(copied)));
    expect(heldBuilds(indexPath).map((build) => build.name)).toEqual([first.build, second.build]);
  });

  it('leaves out a new row the quote answers nothing for, and marks past it', async () => {
    await rebuild();
    onStore(bug(2, 'lexer loops'), task(5, 'another secret', 9));
    expect((await rebuild()).rows).toBe(FIRST_ROWS + 1);
    expect(placedBodies().join()).not.toContain('secret');
    expect(marks()).toEqual({ bugs: 2, tasks: 5 });
  });

  it('is made over the build a rollback chose, by that build\'s marks', async () => {
    const { build } = await rebuild();
    onStore(bug(2, 'lexer loops'));
    await rebuild();
    pointAtBuild(indexPath, build);

    expect(await rebuild()).toMatchObject({ build: '20261229T100000002Z-5-fts', made: 'delta' });
    expect(placedBodies().at(-1)).toBe('5 lexer loops');
  });

  it('is made over a build of no row', async () => {
    onStore(['DELETE FROM tasks'], ['DELETE FROM bugs']);
    expect(await rebuild()).toMatchObject({ made: 'full', rows: 0 });
    onStore(bug(1, 'lexer loops'));
    expect(await rebuild()).toMatchObject({ made: 'delta', rows: 1 });
    expect(placedBodies()).toEqual(['1 lexer loops']);
  });

  it('embeds the added rows alone, where a full rebuild embeds every row', async () => {
    const added = Array.from({ length: EMBED_BATCH + 1 }, (_, at) => bug(2 + at, `bug ${String(at)}`));
    await rebuild(EMBEDDED);
    onStore(...added);
    batches = [];

    await rebuild(EMBEDDED);
    expect(batches.map((batch) => batch.length)).toEqual([EMBED_BATCH, 1]);
    expect(batches.flat()).toEqual(added.map((_, at) => `bug ${String(at)}`));
    expect(placedKeys(VECTOR_TABLE)).toEqual(placedKeys(FTS_TABLE));

    batches = [];
    await rebuild({ ...EMBEDDED, full: true });
    expect(batches.map((batch) => batch.length)).toEqual([EMBED_BATCH, FIRST_ROWS + 1]);
  });
});

describe('a search over a delta', () => {
  /** What the serving build answers in `mode`, more hits asked for than it holds. */
  async function answers(mode: SearchMode, query: string): Promise<IndexSearchResult> {
    const { database, vector, why } = openWithVector(indexPath, { open: { readonly: true }, state: createLoaderState() });
    try {
      return await search({ database, embedder: EMBEDDER, vector, why }, { limit: 100, mode, query });
    } finally {
      database.close();
    }
  }

  /** The answers of every mode to two queries. */
  function allAnswers(): Promise<readonly IndexSearchResult[]> {
    return Promise.all(SEARCH_MODES.flatMap((mode) => ['parser', 'the lexer'].map((query) => answers(mode, query))));
  }

  it('answers the hits and scores of a build from zero over the same store, in every mode', async () => {
    await rebuild(EMBEDDED);
    const before = await allAnswers();
    onStore(
      ...Array.from({ length: 20 }, (_, at) => task(10 + at, `${at % 2 === 0
        ? 'the lexer and a token'
        : 'ship the parser, parser first'} ${'word '.repeat(at)}`)),
      bug(2, 'the lexer loops'),
    );

    expect((await rebuild(EMBEDDED)).made).toBe('delta');
    const delta = await allAnswers();
    expect((await rebuild({ ...EMBEDDED, full: true })).made).toBe('full');

    expect(delta).toEqual(await allAnswers());
    expect(delta.every(({ hits }) => hits.length > 10)).toBe(true);
    // Control: the build copied scores the row it already held another way.
    const [first] = before[0]?.hits ?? [];
    expect(first).toBeDefined();
    expect(delta[0]?.hits).not.toContainEqual(first as NonNullable<typeof first>);
  });
});

describe('reachesMarks', () => {
  it('is false for a table below its mark or with none, and true at the mark or past it', () => {
    expect(reachesMarks({ bugs: 2, tasks: 4 }, { bugs: 1, tasks: 9 })).toBe(false);
    expect(reachesMarks({ tasks: 4 }, { bugs: 0, tasks: 4 })).toBe(false);
    expect(reachesMarks({ bugs: 2, tasks: 4 }, { bugs: 2, tasks: 9 })).toBe(true);
  });
});
