/**
 * The index schema (`schema.ts`), its refusals first: metadata the table
 * cannot hold, a database already holding the tables, and the vector
 * table left out under `vector: false`, with the control that a `vec0`
 * table on a database without `sqlite-vec` throws, so leaving it out is
 * what keeps such a database usable. The tables created under
 * `vector: true` follow, over a real `sqlite-vec` load: the key columns
 * of both search tables, a vector query answering them, an index of the
 * shape before the text table's three added columns told apart from one of
 * this shape, and the metadata row: its refusals, its one row, what a
 * named build recorded read back, and an index made before builds had
 * names.
 */
import type { VectorAnswer } from './loader.js';
import type { NamedIndexMeta } from './schema.js';

import { Database } from 'bun:sqlite';
import { describe, expect, it } from 'bun:test';

import { createLoaderState, openWithVector } from './loader.js';
import {
  createIndexSchema,
  FTS_TABLE,
  holdsOldIndex,
  indexTables,
  MAX_DIMENSION,
  META_TABLE,
  readIndexMeta,
  VECTOR_TABLE,
  writeIndexMeta,
} from './schema.js';

const DIMENSION = 3;

const META: NamedIndexMeta = {
  build: {
    collapseVersion: 1,
    embedding: { dimension: DIMENSION, hash: 'ab12', model: 'fixture-model', precision: 'half' },
    madeAt: '2026-11-08T23:00:00.000Z',
    marks: { bugs: 9, tasks: 0 },
    name: '20261108T230000000Z-4-ab12',
    rows: 4,
    specsDigest: 'fixture-digest',
  },
  dimension: DIMENSION,
  project: 'fixture-project',
  stamp: '20261108T230000000Z',
};

const VECTOR_OFF: VectorAnswer = { vector: false, why: 'fixture: no extension' };

/** A database with `sqlite-vec` loaded through the loader, on a fresh state. */
function vectorDatabase(): { readonly database: Database; readonly answer: VectorAnswer } {
  const opened = openWithVector(':memory:', { state: createLoaderState() });
  return { answer: { vector: opened.vector, why: opened.why }, database: opened.database };
}

/** The names of the tables and virtual tables the database holds, the shadow tables left out. */
function tableNames(database: Database): readonly string[] {
  return database
    .query<{ readonly name: string }, []>('SELECT name FROM sqlite_master WHERE type = \'table\' ORDER BY name')
    .all()
    .map((row) => row.name)
    .filter((name) => [FTS_TABLE, META_TABLE, VECTOR_TABLE].includes(name));
}

describe('createIndexSchema, refused', () => {
  it('refuses a dimension that is not a whole number from 1 to the cap, creating nothing', () => {
    for (const dimension of [0, -1, 1.5, Number.NaN, MAX_DIMENSION + 1]) {
      const database = new Database(':memory:');
      expect(() => createIndexSchema(database, dimension, VECTOR_OFF)).toThrow('dimension must be a whole number from 1 to 8192');
      expect(tableNames(database)).toEqual([]);
    }
  });

  it('refuses a null dimension when the vector table is to be made, creating nothing', () => {
    const { answer, database } = vectorDatabase();
    expect(answer.vector).toBe(true);
    expect(() => createIndexSchema(database, null, answer)).toThrow('the vector table needs a dimension, got null');
    expect(tableNames(database)).toEqual([]);
  });

  it('throws on a database that already holds the tables, and keeps the first metadata row', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    writeIndexMeta(database, META);
    expect(() => createIndexSchema(database, DIMENSION, VECTOR_OFF)).toThrow('already exists');
    expect(readIndexMeta(database)?.project).toBe(META.project);
  });

  it('takes the cap itself, the largest dimension sqlite-vec 0.1.9 creates', () => {
    const { answer, database } = vectorDatabase();
    expect(answer.vector).toBe(true);
    expect(createIndexSchema(database, MAX_DIMENSION, answer)).toContain(VECTOR_TABLE);
  });
});

describe('createIndexSchema under vector: false', () => {
  it('control: a vec0 table on a database without sqlite-vec throws', () => {
    const database = new Database(':memory:');
    expect(() => database.run('CREATE VIRTUAL TABLE probe USING vec0(embedding float[3])')).toThrow('no such module: vec0');
  });

  it('creates the full-text and metadata tables and no vector table', () => {
    const database = new Database(':memory:');
    const created = createIndexSchema(database, DIMENSION, VECTOR_OFF);
    expect(created).toEqual([FTS_TABLE, META_TABLE]);
    expect(tableNames(database)).toEqual([FTS_TABLE, META_TABLE]);
  });

  it('leaves the vector table out on the answer alone, even with sqlite-vec loaded', () => {
    const { answer, database } = vectorDatabase();
    expect(answer.vector).toBe(true);
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    expect(tableNames(database)).toEqual([FTS_TABLE, META_TABLE]);
  });
});

describe('createIndexSchema under vector: true', () => {
  it('creates the three tables, in the order indexTables names them', () => {
    const { answer, database } = vectorDatabase();
    const created = createIndexSchema(database, DIMENSION, answer);
    expect(created).toEqual([FTS_TABLE, VECTOR_TABLE, META_TABLE]);
    expect(created).toEqual(indexTables(answer));
    expect([...tableNames(database)].sort()).toEqual([FTS_TABLE, META_TABLE, VECTOR_TABLE].sort());
  });

  it('keys a full-text hit by table and origin pair, matching the body only', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    database.run(
      `INSERT INTO ${FTS_TABLE} (row_table, origin_store, origin_seq, body) VALUES (?, ?, ?, ?), (?, ?, ?, ?)`,
      ['tasks', 'store-a', 4, 'rebuild the index beside', 'bugs', 'store-b', 9, 'tasks drift'],
    );
    const hits = database
      .query(`SELECT row_table, origin_store, origin_seq FROM ${FTS_TABLE} WHERE ${FTS_TABLE} MATCH ? ORDER BY rank`)
      .all('rebuild');
    expect(hits).toEqual([{ origin_seq: 4, origin_store: 'store-a', row_table: 'tasks' }]);
    // The key columns are unindexed: a table name is no full-text hit.
    expect(database.query(`SELECT count(*) AS n FROM ${FTS_TABLE} WHERE ${FTS_TABLE} MATCH 'bugs'`).get()).toEqual({ n: 0 });
  });

  it('holds a row\'s kind, date and collapse key beside its body, no word of them a hit', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    database.run(
      `INSERT INTO ${FTS_TABLE} (row_table, origin_store, origin_seq, body, kind, row_date, collapse_key) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['tasks', 'store-a', 4, 'rebuild the index', 'chore', '2026-09-30', 'stripped'],
    );
    const matches = (word: string): unknown[] => database
      .query(`SELECT kind, row_date, collapse_key FROM ${FTS_TABLE} WHERE ${FTS_TABLE} MATCH ?`)
      .all(word);
    expect(matches('rebuild')).toEqual([{ collapse_key: 'stripped', kind: 'chore', row_date: '2026-09-30' }]);
    for (const word of ['chore', '2026', 'stripped']) {
      expect(matches(word)).toEqual([]);
    }
  });

  it('keys a vector hit by table and origin pair, and refuses a vector off the dimension', () => {
    const { answer, database } = vectorDatabase();
    createIndexSchema(database, DIMENSION, answer);
    const insert = `INSERT INTO ${VECTOR_TABLE} (embedding, row_table, origin_store, origin_seq) VALUES (?, ?, ?, ?)`;
    database.run(insert, ['[1,0,0]', 'tasks', 'store-a', 4]);
    database.run(insert, ['[0,1,0]', 'bugs', 'store-b', 9]);
    expect(() => database.run(insert, ['[1,0]', 'tasks', 'store-a', 5])).toThrow('Expected 3 dimensions but received 2');
    const hits = database
      .query(`SELECT row_table, origin_store, origin_seq FROM ${VECTOR_TABLE} WHERE embedding MATCH ? AND k = 2 ORDER BY distance`)
      .all('[0.9,0.1,0]');
    expect(hits).toEqual([
      { origin_seq: 4, origin_store: 'store-a', row_table: 'tasks' },
      { origin_seq: 9, origin_store: 'store-b', row_table: 'bugs' },
    ]);
  });

  it('passes PRAGMA integrity_check', () => {
    const { answer, database } = vectorDatabase();
    createIndexSchema(database, DIMENSION, answer);
    expect(database.query('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
  });
});

describe('holdsOldIndex', () => {
  /** The full-text table as a build made it before it held a kind, a date and a collapse key. */
  const OLD_FTS = `CREATE VIRTUAL TABLE ${FTS_TABLE} USING fts5(row_table UNINDEXED, origin_store UNINDEXED, origin_seq UNINDEXED, body)`;

  it('answers true for a full-text table lacking the added columns, or one of them', () => {
    const old = new Database(':memory:');
    old.run(OLD_FTS);
    const partial = new Database(':memory:');
    partial.run(OLD_FTS.replace('body)', 'body, kind UNINDEXED, row_date UNINDEXED)'));

    expect([holdsOldIndex(old), holdsOldIndex(partial)]).toEqual([true, true]);
  });

  it('answers false for an index of this shape, holding no row, and for a database with no full-text table', () => {
    const current = new Database(':memory:');
    createIndexSchema(current, DIMENSION, VECTOR_OFF);

    expect([holdsOldIndex(current), holdsOldIndex(new Database(':memory:'))]).toEqual([false, false]);
  });

  it('reads the schema named, not the main one', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    database.run('ATTACH DATABASE \':memory:\' AS beside');
    database.run(OLD_FTS.replace(FTS_TABLE, `beside.${FTS_TABLE}`));

    expect([holdsOldIndex(database), holdsOldIndex(database, 'beside')]).toEqual([false, true]);
  });
});

describe('writeIndexMeta', () => {
  it('refuses an empty project or stamp, writing no row', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, null, VECTOR_OFF);
    expect(() => writeIndexMeta(database, { ...META, project: ' ' })).toThrow('project must be a non-empty string');
    expect(() => writeIndexMeta(database, { ...META, stamp: '' })).toThrow('stamp must be a non-empty string');
    expect(readIndexMeta(database)).toBeNull();
  });

  it('writes one row: a second is refused by the key, and any other key by the table', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, null, VECTOR_OFF);
    writeIndexMeta(database, META);
    expect(() => writeIndexMeta(database, { ...META, project: 'other' })).toThrow('UNIQUE constraint failed');
    expect(() => database.run(`UPDATE ${META_TABLE} SET id = 2`)).toThrow('CHECK constraint failed');
    expect(readIndexMeta(database)?.project).toBe(META.project);
  });
});

describe('readIndexMeta', () => {
  it('answers null for a database with no metadata table', () => {
    expect(readIndexMeta(new Database(':memory:'))).toBeNull();
  });

  it('answers a null build for an index made before builds had names', () => {
    const database = new Database(':memory:');
    database.run(`CREATE TABLE ${META_TABLE} (id INTEGER PRIMARY KEY CHECK (id = 1), project TEXT NOT NULL, dimension INTEGER, stamp TEXT NOT NULL)`);
    database.run(`INSERT INTO ${META_TABLE} VALUES (1, 'fixture-project', 3, 'old')`);
    expect(readIndexMeta(database)).toEqual({ build: null, dimension: 3, project: 'fixture-project', stamp: 'old' });
  });

  it('reads the schema named, not the main one', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    writeIndexMeta(database, META);
    database.run('ATTACH DATABASE \':memory:\' AS beside');
    const none = readIndexMeta(database, 'beside');
    database.run(`CREATE TABLE beside.${META_TABLE} AS SELECT id, 'other' AS project, dimension, stamp FROM main.${META_TABLE}`);

    expect(none).toBeNull();
    expect(readIndexMeta(database, 'beside')).toEqual({ build: null, dimension: META.dimension, project: 'other', stamp: META.stamp });
    expect(readIndexMeta(database)).toEqual(META);
  });

  it('answers the project, the dimension, the stamp and the build written', () => {
    const database = new Database(':memory:');
    createIndexSchema(database, DIMENSION, VECTOR_OFF);
    writeIndexMeta(database, META);
    expect(readIndexMeta(database)).toEqual(META);
  });

  it('answers a null dimension and a null embedding record for a build with no vectors', () => {
    const database = new Database(':memory:');
    const meta: NamedIndexMeta = { ...META, build: { ...META.build, embedding: null }, dimension: null };
    createIndexSchema(database, null, VECTOR_OFF);
    writeIndexMeta(database, meta);
    expect(readIndexMeta(database)).toEqual(meta);
  });
});
