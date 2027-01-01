/**
 * The `devices` migration over a store an older runtime left, the two
 * tables it creates, and the rules the registries give each.
 *
 * The tables' own refusals come first, read through raw inserts, so that
 * they are the tables' and no writer's: each CHECK and each unique index
 * is paired with the row that differs in one value and is stored.
 *
 * The older store is planted the way that runtime leaves one: brought
 * through `bringForward` with the catalogue up to the entry before
 * `devices`, found by its id, and given a session row and a `plan_ci`
 * reading inserted as that runtime inserts them. The next open applies
 * the entry. A control shows the planted store has neither table, so the
 * tables read afterwards cannot have been there already, and every other
 * table is compared row for row across the open.
 *
 * Every store is planted under this file's own temporary directory.
 */
import type { SessionEffortRow } from './types.js';

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { bringForward } from './bring-forward.js';
import { JSON_COLUMNS, KEPT_COLUMNS } from './fixture-extract.js';
import { MERGE_RULES } from './merge-rules.js';
import { LEGACY_GATE_OPEN, SQLITE_MIGRATIONS } from './migrations.js';
import { openNdjsonStore } from './ndjson.js';
import { ORIGIN_TABLES } from './origins.js';
import { QUOTABLE_ROWS } from './quotable-rows.js';
import { ROW_SCOPE } from './row-scope.js';
import { openSqliteStore, sqliteStorePath, writeSqliteStore } from './sqlite.js';
import { EFFORT_KEY_PROJECTIONS } from './types.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-devices-migration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The entry's id, which is also the name of one of its tables. */
const ENTRY_ID = 'devices';

/** The entry, found by its id. */
const ENTRY = SQLITE_MIGRATIONS.find(({ id }) => id === ENTRY_ID);

/** The catalogue a runtime before `devices` holds: every entry ahead of it. */
const BEFORE_ENTRY = SQLITE_MIGRATIONS.slice(0, SQLITE_MIGRATIONS.findIndex(({ id }) => id === ENTRY_ID));

/** The session row an older runtime inserted, as the JSON text it wrote. */
const OLD_ROW_JSON = '{"sessionId":"01d-5e55","assistantRecordCount":2}';

/** The `plan_ci` reading an older runtime inserted, naming no origin column. */
const OLD_READING_SQL = 'INSERT INTO plan_ci (plan_stub, pr, head_sha, verdict, failing, read_at)'
  + ' VALUES (\'phase-1\', 6, \'sha-old\', \'red\', \'["lint"]\', \'2026-10-01T10:00:00.000Z\')';

/** One row read off a store, or to insert into one, by column. */
type Row = Readonly<Record<string, string | number | null>>;

/** One of the entry's two tables, as the cases below read it. */
interface TableCase {
  readonly name: string;
  /** The columns, in the order the entry declares them. */
  readonly columns: readonly string[];
  /** The columns that make two rows one, `origin_store` last. */
  readonly identity: readonly string[];
  /** The unique index over {@link TableCase.identity}. */
  readonly identityIndex: string;
  /** A row the table takes, every column but `seq`. */
  readonly row: Row;
  /** Another row's value of each identity column but the origin. */
  readonly otherwise: Row;
}

const FIRST_SEEN = '2026-12-30T10:00:00.000Z';

const DEVICES: TableCase = {
  name: 'devices',
  columns: ['seq', 'device_id', 'name', 'first_seen_at', 'origin_store', 'origin_seq'],
  identity: ['device_id', 'name', 'origin_store'],
  identityIndex: 'devices_by_name',
  row: { device_id: 'device-a', name: 'laptop', first_seen_at: FIRST_SEEN, origin_store: null, origin_seq: null },
  otherwise: { device_id: 'device-b', name: 'studio' },
};

const STORE_DEVICES: TableCase = {
  name: 'store_devices',
  columns: ['seq', 'store_id', 'device_id', 'first_seen_at', 'origin_store', 'origin_seq'],
  identity: ['store_id', 'device_id', 'origin_store'],
  identityIndex: 'store_devices_by_device',
  row: { store_id: 'store-a', device_id: 'device-a', first_seen_at: FIRST_SEEN, origin_store: null, origin_seq: null },
  otherwise: { store_id: 'store-b', device_id: 'device-b' },
};

/** The entry's tables, by name, for `describe.each`. */
const TABLES = [[DEVICES.name, DEVICES], [STORE_DEVICES.name, STORE_DEVICES]] as const;

/** The entry's table names, sorted. */
const TABLE_NAMES = TABLES.map(([name]) => name);

let planted = 0;

/** A fresh repo root of its own under the temporary directory. */
function freshRoot(): string {
  planted += 1;
  const root = join(tempBase, `root-${String(planted)}`);
  mkdirSync(root, { recursive: true });
  return root;
}

/**
 * The SQLite store under `root`, brought to the entry before `devices`,
 * holding one session row and one `plan_ci` reading inserted as an older
 * runtime inserts them. Answers the store file.
 */
function plantOlderStore(root: string): string {
  const path = sqliteStorePath(root);
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { migrations: BEFORE_ENTRY });
    db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)').run('01d-5e55', OLD_ROW_JSON);
    db.run(OLD_READING_SQL);
  } finally {
    db.close();
  }
  return path;
}

/** What `sql` answers on the store at `path`, read-only. */
function read(path: string, sql: string): Row[] {
  const db = new Database(path, { readonly: true });
  try {
    return db.query<Row, []>(sql).all();
  } finally {
    db.close();
  }
}

/** The tables the store at `path` holds, by name, sorted. */
function tablesOf(path: string): string[] {
  return read(path, 'SELECT name FROM sqlite_master WHERE type = \'table\' ORDER BY name').map(({ name }) => String(name));
}

/** The migration ids the store at `path` has logged, in the order it applied them. */
function loggedIds(path: string): string[] {
  return read(path, 'SELECT id FROM schema_migrations ORDER BY rowid').map(({ id }) => String(id));
}

/** Every row of every table of `tables` on the store at `path`, in `rowid` order. */
function rowsOf(path: string, tables: readonly string[]): Record<string, Row[]> {
  return Object.fromEntries(tables.map((table) => [table, read(path, `SELECT * FROM ${table} ORDER BY rowid`)]));
}

/** A store under a fresh root brought through every migration, open for writing until `use` returns. */
function withCurrentStore<T>(use: (db: Database) => T): T {
  const path = sqliteStorePath(freshRoot());
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open');
    return use(db);
  } finally {
    db.close();
  }
}

/** Inserts the row of `table` with `over` laid over it, every column but `seq` named. */
function insert(db: Database, table: TableCase, over: Row = {}): void {
  const row: Row = { ...table.row, ...over };
  const columns = Object.keys(row);
  db.query(`INSERT INTO ${table.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
}

/** How many rows `table` holds. */
function countOf(db: Database, table: TableCase): number {
  return db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table.name}`).get()?.n ?? -1;
}

describe.each(TABLES)('what the %s table refuses', (name, table) => {
  const required = table.columns.filter((column) => !['seq', 'origin_store', 'origin_seq'].includes(column));

  it.each(required)('a missing %s', (column) => {
    withCurrentStore((db) => {
      expect(() => insert(db, table, { [column]: null })).toThrow(`NOT NULL constraint failed: ${name}.${column}`);
      insert(db, table);

      expect(countOf(db, table)).toBe(1);
    });
  });

  it.each(table.identity)('a blank %s', (column) => {
    withCurrentStore((db) => {
      expect(() => insert(db, table, { [column]: '' })).toThrow(`CHECK constraint failed: ${column} <> ''`);
      insert(db, table, { [column]: 'filled' });

      expect(countOf(db, table)).toBe(1);
    });
  });

  it('a first_seen_at that is no ISO 8601 time in UTC', () => {
    withCurrentStore((db) => {
      const wrong = ['', 'yesterday', '2026-10-01', '2026-10-01T10:00:00.000', '2026-10-01T10:00:00+02:00', '2026-13-01T10:00:00Z', '2026-10-01TnoonZ'];
      for (const time of wrong) {
        expect(() => insert(db, table, { first_seen_at: time })).toThrow('CHECK constraint failed: first_seen_at GLOB');
      }
      insert(db, table, { first_seen_at: '2026-10-05T10:00:00Z' });

      expect(countOf(db, table)).toBe(1);
    });
  });

  it.each([
    ['no origin', null],
    ['one origin', 'store-a'],
  ])('a second row under one identity and %s, at whatever time', (_label, origin) => {
    withCurrentStore((db) => {
      insert(db, table, { origin_store: origin, origin_seq: 1 });

      // The index names an expression, so SQLite names the index and not its columns.
      expect(() => insert(db, table, { origin_store: origin, origin_seq: 2, first_seen_at: '2026-12-31T10:00:00.000Z' }))
        .toThrow(`UNIQUE constraint failed: index '${table.identityIndex}'`);
      expect(countOf(db, table)).toBe(1);
    });
  });

  it('a second row under one origin pair, and takes any number with no origin', () => {
    withCurrentStore((db) => {
      insert(db, table, { device_id: 'first', origin_store: 'store-a', origin_seq: 1 });
      insert(db, table, { device_id: 'second' });
      insert(db, table, { device_id: 'third' });

      expect(() => insert(db, table, { device_id: 'fourth', origin_store: 'store-a', origin_seq: 1 }))
        .toThrow(`UNIQUE constraint failed: ${name}.origin_store, ${name}.origin_seq`);
      insert(db, table, { device_id: 'fifth', origin_store: 'store-b', origin_seq: 1 });
      expect(countOf(db, table)).toBe(4);
    });
  });
});

describe.each(TABLES)('what the %s table takes', (_name, table) => {
  it.each(Object.entries(table.otherwise))('a row that differs from another in its %s alone', (column, other) => {
    withCurrentStore((db) => {
      insert(db, table);
      insert(db, table, { [column]: other });

      expect(countOf(db, table)).toBe(2);
    });
  });

  it('one row under no origin and under each of two stores, at two times, three rows', () => {
    withCurrentStore((db) => {
      insert(db, table);
      insert(db, table, { origin_store: 'store-a', origin_seq: 1 });
      insert(db, table, { origin_store: 'store-b', origin_seq: 1, first_seen_at: '2026-12-31T10:00:00.000Z' });

      expect(countOf(db, table)).toBe(3);
    });
  });

  it('a whole row, every column read back as it was written', () => {
    withCurrentStore((db) => {
      const stamped = { ...table.row, origin_store: 'store-a', origin_seq: 7 };
      insert(db, table, stamped);

      expect(db.query<Row, []>(`SELECT ${table.columns.join(', ')} FROM ${table.name}`).all()).toEqual([{ seq: 1, ...stamped }]);
    });
  });
});

describe('the devices entry', () => {
  it('is in the catalogue under its id, right after hub-adoption, additive', () => {
    expect(ENTRY?.id).toBe(ENTRY_ID);
    expect(ENTRY?.breaks).toEqual([]);
    expect(ENTRY?.contract).toBeUndefined();
    expect(BEFORE_ENTRY.at(-1)?.id).toBe('hub-adoption');
  });

  it.each(TABLES)('makes %s a merged table, append-only by its identity columns, its inserts among those that stamp their origin', (name, table) => {
    expect(MERGE_RULES[name]).toEqual({ scope: 'merged', identity: table.identity, edited: {} });
    expect((ORIGIN_TABLES as readonly string[]).includes(name)).toBe(true);
  });

  it.each(TABLE_NAMES)('pushes every row of %s, and never quotes one', (name) => {
    expect(ROW_SCOPE[name]).toEqual({ by: 'always' });
    expect(QUOTABLE_ROWS[name]?.quotable).toBe(false);
  });

  it.each(TABLE_NAMES)('keeps no text of %s in an extract: it holds no closed set of words and no JSON', (name) => {
    expect([...Object.keys(KEPT_COLUMNS), ...JSON_COLUMNS].filter((column) => column.startsWith(`${name}.`))).toEqual([]);
  });
});

describe('devices over a store an older runtime left', () => {
  it('control: the planted store has neither table and has not logged the entry', () => {
    const path = plantOlderStore(freshRoot());

    for (const name of TABLE_NAMES) {
      expect(tablesOf(path)).not.toContain(name);
      expect(() => read(path, `SELECT seq FROM ${name}`)).toThrow(`no such table: ${name}`);
    }
    expect(loggedIds(path)).toEqual(BEFORE_ENTRY.map(({ id }) => id));
  });

  it.each(TABLES)('applies on the next open, creating %s empty with its columns in order and its two indexes', (name, table) => {
    const root = freshRoot();
    const path = plantOlderStore(root);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(read(path, `SELECT name FROM pragma_table_info('${name}') ORDER BY cid`).map((column) => String(column['name']))).toEqual([...table.columns]);
    expect(read(path, `SELECT count(*) AS n FROM ${name}`)).toEqual([{ n: 0 }]);
    expect(read(path, `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = '${name}' AND sql IS NOT NULL ORDER BY name`))
      .toEqual([table.identityIndex, `${name}_by_origin`].sort().map((index) => ({ name: index })));
  });

  it('leaves every row the older runtime wrote as it was, in every other table', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const tables = tablesOf(path).filter((table) => table !== 'schema_migrations');
    const before = rowsOf(path, tables);

    const sessions = openSqliteStore(root).read('sessions');

    expect(before['sessions']).toHaveLength(1);
    expect(before['plan_ci']).toHaveLength(1);
    expect(rowsOf(path, tables)).toEqual(before);
    expect(tablesOf(path).filter((table) => !tables.includes(table))).toEqual(['devices', 'schema_migrations', 'store_devices']);
    expect(sessions).toEqual([JSON.parse(OLD_ROW_JSON) as SessionEffortRow]);
  });

  it('keeps the legacy gate open, so a pre-log runtime still gets in', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    expect(read(path, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);

    openSqliteStore(root).read('sessions');

    expect(read(path, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
  });

  it('still takes an older runtime\'s reading, naming no new column', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    openSqliteStore(root).read('sessions');

    const db = new Database(path, { readwrite: true });
    try {
      db.run(OLD_READING_SQL.replace('2026-10-01T10:00:00.000Z', '2026-10-01T11:00:00.000Z'));
    } finally {
      db.close();
    }

    expect(read(path, 'SELECT read_at, origin_store FROM plan_ci ORDER BY seq')).toEqual([
      { read_at: '2026-10-01T10:00:00.000Z', origin_store: null },
      { read_at: '2026-10-01T11:00:00.000Z', origin_store: null },
    ]);
  });

  it('applies once: a second open logs nothing more', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    openSqliteStore(root).read('sessions');
    const logged = loggedIds(path);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toEqual(logged);
    expect(logged.filter((id) => id === ENTRY_ID)).toHaveLength(1);
  });
});

describe('devices beside both backends', () => {
  it('names no kind of the port, so neither backend routes a table as one', () => {
    expect(Object.keys(EFFORT_KEY_PROJECTIONS)).toEqual(['sessions', 'commits']);
  });

  it('reaches the SQLite file of a project whose rows the NDJSON backend holds, and leaves that backend\'s files alone', () => {
    const root = freshRoot();
    const ndjson = openNdjsonStore(root);
    const row = { sessionId: 'nd-5e55', assistantRecordCount: 1 } as unknown as SessionEffortRow;
    ndjson.append('sessions', [row]);
    const path = plantOlderStore(root);
    const ndjsonFile = ndjson.path('sessions');
    const before = readFileSync(ndjsonFile);

    writeSqliteStore(path, 0, undefined, () => undefined);

    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(tablesOf(path)).toEqual(expect.arrayContaining([...TABLE_NAMES]));
    expect(readFileSync(ndjsonFile).equals(before)).toBe(true);
    expect(ndjson.read('sessions')).toEqual([row]);
    expect(readdirSync(dirname(path)).filter((name) => name.includes('device'))).toEqual([]);
  });
});
