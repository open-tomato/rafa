/**
 * The `calibrations` migration over a store an older runtime left, the
 * table it creates, and the rules the registries give that table.
 *
 * The table's own refusals come first, read through raw inserts, since
 * the writer refuses such a row before the table sees it
 * (`calibrations.test.ts`): each CHECK and each unique index is paired
 * with the row that differs in one value and is stored.
 *
 * The older store is planted the way that runtime leaves one: brought
 * through `bringForward` with the catalogue up to the entry before
 * `calibrations`, found by its id, and given a session row and a
 * `plan_ci` reading inserted as that runtime inserts them. The next open
 * applies the entry. A control shows the planted store has no such
 * table, so the table read afterwards cannot have been there already,
 * and every other table is compared row for row across the open.
 *
 * Every store is planted under this file's own temporary directory.
 */
import type { SessionEffortRow } from './types.js';

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { bringForward } from './bring-forward.js';
import { JSON_COLUMNS, KEPT_COLUMNS } from './fixture-extract.js';
import { MERGE_RULES } from './merge-rules.js';
import { LEGACY_GATE_OPEN, SQLITE_MIGRATIONS } from './migrations.js';
import { ORIGIN_TABLES } from './origins.js';
import { ROW_SCOPE } from './row-scope.js';
import { openSqliteStore, sqliteStorePath } from './sqlite.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-calibrations-migration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The entry's id. */
const ENTRY_ID = 'calibrations';

/** The entry, found by its id. */
const ENTRY = SQLITE_MIGRATIONS.find(({ id }) => id === ENTRY_ID);

/** The catalogue a runtime before `calibrations` holds: every entry ahead of it. */
const BEFORE_ENTRY = SQLITE_MIGRATIONS.slice(0, SQLITE_MIGRATIONS.findIndex(({ id }) => id === ENTRY_ID));

/** The session row an older runtime inserted, as the JSON text it wrote. */
const OLD_ROW_JSON = '{"sessionId":"01d-5e55","assistantRecordCount":2}';

/** The `plan_ci` reading an older runtime inserted, naming no origin column. */
const OLD_READING_SQL = 'INSERT INTO plan_ci (plan_stub, pr, head_sha, verdict, failing, read_at)'
  + ' VALUES (\'phase-1\', 6, \'sha-old\', \'red\', \'["lint"]\', \'2026-10-01T10:00:00.000Z\')';

/** The table's columns, in the order the entry declares them. */
const COLUMNS = [
  'seq', 'id', 'method', 'method_version', 'fact_kind', 'regime', 'epoch_from', 'epoch_to', 'measured_at',
  'true_positives', 'false_positives', 'false_negatives', 'sample_size', 'precision', 'recall', 'worst_mismatches',
  'origin_store', 'origin_seq',
];

/** The columns holding a name, each refused blank. */
const NAMED_COLUMNS = ['id', 'method', 'fact_kind'] as const;

/** The columns holding a time, each refused unless it is ISO 8601 in UTC. */
const TIME_COLUMNS = ['epoch_from', 'epoch_to', 'measured_at'] as const;

/** The columns holding a count, each refused below 0. */
const COUNT_COLUMNS = ['true_positives', 'false_positives', 'false_negatives', 'sample_size'] as const;

/** The two measures, each NULL or from 0 to 1. */
const MEASURE_COLUMNS = ['precision', 'recall'] as const;

/** One row read off a store, by column. */
type Row = Record<string, unknown>;

let planted = 0;

/** A fresh repo root of its own under the temporary directory. */
function freshRoot(): string {
  planted += 1;
  const root = join(tempBase, `root-${String(planted)}`);
  mkdirSync(root, { recursive: true });
  return root;
}

/**
 * The SQLite store under `root`, brought to the entry before
 * `calibrations`, holding one session row and one `plan_ci` reading
 * inserted as an older runtime inserts them. Answers the store file.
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

/** One `calibrations` row to insert: every column but `seq`, which the store picks. */
type PlantedCalibration = Readonly<Record<Exclude<typeof COLUMNS[number], 'seq'>, unknown>>;

/** A row the table takes, one mismatch in it, with `over` laid over it. */
function calibration(over: Row = {}): PlantedCalibration {
  return {
    id: 'record-1',
    method: 'commit-issue',
    method_version: 1,
    fact_kind: 'commit-issue',
    regime: 'loop',
    epoch_from: '2026-10-01T00:00:00.000Z',
    epoch_to: '2026-11-01T00:00:00.000Z',
    measured_at: '2026-12-27T10:00:00.000Z',
    true_positives: 9,
    false_positives: 1,
    false_negatives: 3,
    sample_size: 12,
    precision: 0.9,
    recall: 0.75,
    worst_mismatches: '[{"sha":"sha-a","found":[1434],"expected":[1433]}]',
    origin_store: null,
    origin_seq: null,
    ...over,
  };
}

/** Inserts `row` into `calibrations`, every column but `seq` named. */
function insert(db: Database, row: PlantedCalibration): void {
  const columns = Object.keys(row);
  db.query(`INSERT INTO calibrations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...(Object.values(row) as (string | number | null)[]));
}

/** How many rows `calibrations` holds. */
function countOf(db: Database): number {
  return db.query<{ n: number }, []>('SELECT count(*) AS n FROM calibrations').get()?.n ?? -1;
}

describe('what the calibrations table refuses', () => {
  it.each(COLUMNS.filter((column) => !['seq', 'precision', 'recall', 'origin_store', 'origin_seq'].includes(column)))('a missing %s', (column) => {
    withCurrentStore((db) => {
      expect(() => insert(db, calibration({ [column]: null }))).toThrow(`NOT NULL constraint failed: calibrations.${column}`);
      insert(db, calibration());

      expect(countOf(db)).toBe(1);
    });
  });

  it.each([...NAMED_COLUMNS, 'origin_store'])('a blank %s', (column) => {
    withCurrentStore((db) => {
      expect(() => insert(db, calibration({ [column]: '' }))).toThrow(`CHECK constraint failed: ${column} <> ''`);
      insert(db, calibration({ [column]: 'filled' }));

      expect(countOf(db)).toBe(1);
    });
  });

  it('a regime other than loop and hand', () => {
    withCurrentStore((db) => {
      for (const regime of ['', 'Loop', 'both']) {
        expect(() => insert(db, calibration({ regime }))).toThrow('CHECK constraint failed: regime IN (\'loop\', \'hand\')');
      }
      insert(db, calibration());
      insert(db, calibration({ id: 'record-2', regime: 'hand' }));

      expect(countOf(db)).toBe(2);
    });
  });

  it.each(TIME_COLUMNS)('a %s that is no ISO 8601 time in UTC', (column) => {
    withCurrentStore((db) => {
      const wrong = ['', 'yesterday', '2026-10-01', '2026-10-01T10:00:00.000', '2026-10-01T10:00:00+02:00', '2026-13-01T10:00:00Z', '2026-10-01TnoonZ'];
      for (const time of wrong) {
        expect(() => insert(db, calibration({ [column]: time }))).toThrow(`CHECK constraint failed: ${column} GLOB`);
      }
      insert(db, calibration({ [column]: '2026-10-05T10:00:00Z' }));

      expect(countOf(db)).toBe(1);
    });
  });

  it('a method version that is no whole number', () => {
    withCurrentStore((db) => {
      for (const version of ['one', 1.5]) {
        expect(() => insert(db, calibration({ method_version: version }))).toThrow('CHECK constraint failed: typeof(method_version) = \'integer\'');
      }
      insert(db, calibration({ method_version: 2 }));

      expect(countOf(db)).toBe(1);
    });
  });

  it.each(COUNT_COLUMNS)('a %s below 0 or that is no whole number', (column) => {
    withCurrentStore((db) => {
      for (const count of [-1, 0.5, 'many']) {
        expect(() => insert(db, calibration({ [column]: count }))).toThrow(`CHECK constraint failed: typeof(${column}) = 'integer' AND ${column} >= 0`);
      }
      insert(db, calibration({ [column]: 0 }));

      expect(countOf(db)).toBe(1);
    });
  });

  it.each(MEASURE_COLUMNS)('a %s outside 0 to 1, and takes both ends and NULL', (column) => {
    withCurrentStore((db) => {
      for (const measure of [-0.01, 1.01, 90, 'high']) {
        expect(() => insert(db, calibration({ [column]: measure }))).toThrow(`CHECK constraint failed: ${column} BETWEEN 0 AND 1`);
      }
      [0, 1, null].forEach((measure, index) => insert(db, calibration({ id: `record-${String(index)}`, [column]: measure })));

      expect(db.query<Row, []>(`SELECT ${column} AS measure, typeof(${column}) AS type FROM calibrations ORDER BY seq`).all()).toEqual([
        { measure: 0, type: 'real' },
        { measure: 1, type: 'real' },
        { measure: null, type: 'null' },
      ]);
    });
  });

  it('worst mismatches that are no JSON array, and takes an empty one', () => {
    withCurrentStore((db) => {
      for (const json of ['', 'sha-a', '[', '{}', 'null', '"sha-a"']) {
        expect(() => insert(db, calibration({ worst_mismatches: json }))).toThrow('CHECK constraint failed: json_valid(worst_mismatches)');
      }
      insert(db, calibration({ worst_mismatches: '[]' }));

      expect(countOf(db)).toBe(1);
    });
  });

  it('a second row under one id, whatever else it holds', () => {
    withCurrentStore((db) => {
      insert(db, calibration());

      const unique = 'UNIQUE constraint failed: calibrations.id';
      expect(() => insert(db, calibration())).toThrow(unique);
      expect(() => insert(db, calibration({ measured_at: '2026-12-28T10:00:00.000Z', origin_store: 'store-b', origin_seq: 1 }))).toThrow(unique);
      insert(db, calibration({ id: 'record-2' }));
      expect(countOf(db)).toBe(2);
    });
  });

  it('a second row under one origin pair, and takes any number with no origin', () => {
    withCurrentStore((db) => {
      insert(db, calibration({ id: 'first', origin_store: 'store-a', origin_seq: 1 }));
      insert(db, calibration({ id: 'second' }));
      insert(db, calibration({ id: 'third' }));

      expect(() => insert(db, calibration({ id: 'fourth', origin_store: 'store-a', origin_seq: 1 })))
        .toThrow('UNIQUE constraint failed: calibrations.origin_store, calibrations.origin_seq');
      insert(db, calibration({ id: 'fifth', origin_store: 'store-b', origin_seq: 1 }));
      expect(countOf(db)).toBe(4);
    });
  });
});

describe('what the calibrations table takes', () => {
  it('a whole record, every column read back as it was written', () => {
    withCurrentStore((db) => {
      insert(db, calibration());

      expect(db.query<Row, []>(`SELECT ${COLUMNS.join(', ')} FROM calibrations`).all()).toEqual([{ seq: 1, ...calibration() }]);
    });
  });

  it('a second write of one id absorbed on its identity, as the writer will', () => {
    withCurrentStore((db) => {
      const columns = Object.keys(calibration());
      const sql = `INSERT INTO calibrations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT (id) DO NOTHING`;

      db.query(sql).run(...(Object.values(calibration()) as (string | number | null)[]));
      db.query(sql).run(...(Object.values(calibration({ measured_at: '2026-12-28T10:00:00.000Z' })) as (string | number | null)[]));

      expect(db.query<Row, []>('SELECT measured_at FROM calibrations').all()).toEqual([{ measured_at: '2026-12-27T10:00:00.000Z' }]);
    });
  });
});

describe('the calibrations entry', () => {
  it('is in the catalogue under its id, additive', () => {
    expect(ENTRY?.id).toBe(ENTRY_ID);
    expect(ENTRY?.breaks).toEqual([]);
    expect(ENTRY?.contract).toBeUndefined();
  });

  it('makes a merged table, append-only by its id, among the tables whose inserts stamp their origin', () => {
    expect(MERGE_RULES['calibrations']).toEqual({ scope: 'merged', identity: ['id'], edited: {} });
    expect(ORIGIN_TABLES).toContain('calibrations');
  });

  it('is pushed by the commits its mismatches name', () => {
    expect(ROW_SCOPE['calibrations']).toEqual({ by: 'commits', column: 'worst_mismatches', field: 'sha' });
  });

  it('keeps its regime in an extract, whose CHECK admits a closed set of words, and maps its mismatches leaf by leaf', () => {
    expect(Object.keys(KEPT_COLUMNS).filter((column) => column.startsWith('calibrations.'))).toEqual(['calibrations.regime']);
    expect([...JSON_COLUMNS].filter((column) => column.startsWith('calibrations.'))).toEqual(['calibrations.worst_mismatches']);
  });
});

describe('calibrations over a store an older runtime left', () => {
  it('control: the planted store has no calibrations table and has not logged the entry', () => {
    const path = plantOlderStore(freshRoot());

    expect(tablesOf(path)).not.toContain('calibrations');
    expect(() => read(path, 'SELECT seq FROM calibrations')).toThrow('no such table: calibrations');
    expect(loggedIds(path)).not.toContain(ENTRY_ID);
    expect(loggedIds(path)).toEqual(BEFORE_ENTRY.map(({ id }) => id));
  });

  it('applies on the next open, creating the table empty with its columns in order and its origin index', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(read(path, 'SELECT name FROM pragma_table_info(\'calibrations\') ORDER BY cid').map(({ name }) => name)).toEqual(COLUMNS);
    expect(read(path, 'SELECT count(*) AS n FROM calibrations')).toEqual([{ n: 0 }]);
    expect(read(path, 'SELECT name FROM sqlite_master WHERE type = \'index\' AND tbl_name = \'calibrations\' AND sql IS NOT NULL ORDER BY name'))
      .toEqual([{ name: 'calibrations_by_origin' }]);
  });

  it('leaves every row the older runtime wrote as it was, in every other table', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const tables = tablesOf(path).filter((table) => table !== 'schema_migrations');
    const before = rowsOf(path, tables);

    const sessions = openSqliteStore(root).read('sessions');

    expect(before.sessions).toHaveLength(1);
    expect(before.plan_ci).toHaveLength(1);
    expect(rowsOf(path, tables)).toEqual(before);
    expect(tablesOf(path).filter((table) => !tables.includes(table))).toEqual(['calibrations', 'consultations', 'devices', 'hub_adoption', 'schema_migrations', 'store_devices']);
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

  it('applies once: a second open logs nothing more and leaves the table as it is', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    openSqliteStore(root).read('sessions');
    const logged = loggedIds(path);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toEqual(logged);
    expect(logged.filter((id) => id === ENTRY_ID)).toHaveLength(1);
  });
});
