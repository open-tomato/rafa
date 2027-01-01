/**
 * The `dispatches-run-id` migration over a store an older runtime left,
 * and what its column `dispatches.run_id` refuses and takes.
 *
 * The refusal comes first, read through raw inserts: an empty run id is
 * refused by the column's CHECK, paired with the row that differs in that
 * one value and is stored.
 *
 * The older store is planted the way that runtime leaves one: brought
 * through `bringForward` with the catalogue up to the entry before
 * `dispatches-run-id`, found by its id, and given a session row and two
 * `dispatches` rows inserted as that runtime inserts them. The next open
 * applies the entry. A control shows the planted store has no such
 * column, so the NULL read afterwards cannot come from a column that was
 * already there.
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
import { LEGACY_GATE_OPEN, SQLITE_MIGRATIONS } from './migrations.js';
import { openSqliteStore, sqliteStorePath } from './sqlite.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-dispatches-run-id-migration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The entry's id. */
const ENTRY_ID = 'dispatches-run-id';

/** The index of the entry in the catalogue. */
const ENTRY_INDEX = SQLITE_MIGRATIONS.findIndex(({ id }) => id === ENTRY_ID);

/** The entry, found by its id. */
const ENTRY = SQLITE_MIGRATIONS[ENTRY_INDEX];

/** The catalogue a runtime before `dispatches-run-id` holds: every entry ahead of it. */
const BEFORE_ENTRY = SQLITE_MIGRATIONS.slice(0, ENTRY_INDEX);

/** The session row an older runtime inserted, as the JSON text it wrote. */
const OLD_ROW_JSON = '{"sessionId":"01d-5e55","assistantRecordCount":2}';

/** A `dispatches` insert as an older runtime writes one, naming no run. */
const OLD_DISPATCH_SQL = 'INSERT INTO dispatches'
  + ' (session_id, plan_stub, task_line, flags, resolver, skills_offered, lessons_offered, collected_at, origin_store, origin_seq)'
  + ' VALUES (?, \'phase-1\', \'Add the module\', \'["--effort","high"]\', \'planner\', \'["bun-testing"]\', \'[]\', \'2026-10-01T10:00:00.000Z\', ?, ?)';

/** The value of a run id a loop hands down. */
const RUN_ID = '0680b270-b01e-4f40-b188-219ae6475688';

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
 * `dispatches-run-id`, holding one session row and two `dispatches` rows,
 * one with an origin pair and one without. Answers the store file.
 */
function plantOlderStore(root: string): string {
  const path = sqliteStorePath(root);
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { migrations: BEFORE_ENTRY });
    db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)').run('01d-5e55', OLD_ROW_JSON);
    db.query(OLD_DISPATCH_SQL).run('01d-5e55', null, null);
    db.query(OLD_DISPATCH_SQL).run('01d-6e66', 'store-a', 2);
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

/** The tables the store at `path` holds but its migration log, by name, sorted. */
function tablesOf(path: string): string[] {
  return read(path, 'SELECT name FROM sqlite_master WHERE type = \'table\' AND name <> \'schema_migrations\' ORDER BY name')
    .map(({ name }) => String(name));
}

/** The columns of `dispatches` on the store at `path`, in table order. */
function columnsOf(path: string): string[] {
  return read(path, 'SELECT name FROM pragma_table_info(\'dispatches\') ORDER BY cid').map(({ name }) => String(name));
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

/** Inserts one `dispatches` row for `sessionId` naming `runId` as its run. */
function insert(db: Database, sessionId: string, runId: string | null): void {
  db.query('INSERT INTO dispatches (session_id, task_line, flags, collected_at, run_id) VALUES (?, ?, ?, ?, ?)')
    .run(sessionId, 'Add the module', '[]', '2026-12-27T10:00:00.000Z', runId);
}

describe('what dispatches.run_id refuses', () => {
  it('an empty run id, storing nothing, where the same row with a run id is stored', () => {
    withCurrentStore((db) => {
      const rows = db.query<Row, []>('SELECT session_id, run_id FROM dispatches ORDER BY seq');

      expect(() => insert(db, 's-1', '')).toThrow('CHECK constraint failed: run_id <> \'\'');
      expect(rows.all()).toEqual([]);

      insert(db, 's-1', RUN_ID);
      expect(rows.all()).toEqual([{ session_id: 's-1', run_id: RUN_ID }]);
    });
  });

  it('an update that empties a run id already stored', () => {
    withCurrentStore((db) => {
      insert(db, 's-1', RUN_ID);

      expect(() => db.run('UPDATE dispatches SET run_id = \'\'')).toThrow('CHECK constraint failed: run_id <> \'\'');
      expect(db.query<Row, []>('SELECT run_id FROM dispatches').all()).toEqual([{ run_id: RUN_ID }]);
    });
  });
});

describe('what dispatches.run_id takes', () => {
  it('no run, and one run on several rows, since a run dispatches many sessions', () => {
    withCurrentStore((db) => {
      insert(db, 's-1', null);
      insert(db, 's-2', RUN_ID);
      insert(db, 's-3', RUN_ID);

      expect(db.query<Row, []>('SELECT session_id, run_id FROM dispatches ORDER BY seq').all()).toEqual([
        { session_id: 's-1', run_id: null },
        { session_id: 's-2', run_id: RUN_ID },
        { session_id: 's-3', run_id: RUN_ID },
      ]);
    });
  });
});

describe('the dispatches-run-id entry', () => {
  it('is in the catalogue under its id, right after calibrations, additive', () => {
    expect(ENTRY?.id).toBe(ENTRY_ID);
    expect(SQLITE_MIGRATIONS[ENTRY_INDEX - 1]?.id).toBe('calibrations');
    expect(ENTRY?.breaks).toEqual([]);
    expect(ENTRY?.contract).toBeUndefined();
  });
});

describe('dispatches-run-id over a store an older runtime left', () => {
  it('control: the planted store has no run_id column and has not logged the entry', () => {
    const path = plantOlderStore(freshRoot());

    expect(columnsOf(path)).not.toContain('run_id');
    expect(() => read(path, 'SELECT run_id FROM dispatches')).toThrow('no such column: run_id');
    expect(loggedIds(path)).toEqual(BEFORE_ENTRY.map(({ id }) => id));
  });

  it('applies on the next open, adding the one column last', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const before = columnsOf(path);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(columnsOf(path)).toEqual([...before, 'run_id']);
  });

  it('keeps every dispatches row as it was with NULL in run_id, and every other table\'s rows', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const tables = tablesOf(path);
    const before = rowsOf(path, tables);

    const sessions = openSqliteStore(root).read('sessions');

    expect(before.dispatches).toHaveLength(2);
    expect(before.sessions).toHaveLength(1);
    expect(rowsOf(path, tables)).toEqual({
      ...before,
      dispatches: (before.dispatches ?? []).map((row) => ({ ...row, run_id: null })),
    });
    expect(sessions).toEqual([JSON.parse(OLD_ROW_JSON) as SessionEffortRow]);
  });

  it('keeps the legacy gate open, so a pre-log runtime still gets in', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);

    openSqliteStore(root).read('sessions');

    expect(read(path, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
  });

  it('still takes an older runtime\'s dispatch, naming no run', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    openSqliteStore(root).read('sessions');

    const db = new Database(path, { readwrite: true });
    try {
      db.query(OLD_DISPATCH_SQL).run('01d-7e77', null, null);
    } finally {
      db.close();
    }

    expect(read(path, 'SELECT session_id, run_id FROM dispatches ORDER BY seq')).toEqual([
      { session_id: '01d-5e55', run_id: null },
      { session_id: '01d-6e66', run_id: null },
      { session_id: '01d-7e77', run_id: null },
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
