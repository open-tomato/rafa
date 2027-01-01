/**
 * The `hub-adoption` migration over a store an older runtime left, the
 * table it creates, and what it leaves alone.
 *
 * The table's own refusals come first, read through raw inserts, so no
 * writer's own checks stand before them: each is paired with a row that
 * is stored. The table is local, so it has no entry among the origin
 * tables, the row scopes and the quotable rows, and a wire export read
 * from a store holding a row of it does not name it.
 *
 * The older store is planted the way that runtime leaves one: brought
 * through `bringForward` with the catalogue up to the entry before
 * `hub-adoption`, found by its id, and given a session row and a
 * `store_replaced` row. The next open applies the entry. A control shows
 * the planted store has no `hub_adoption`, so the table read afterwards
 * cannot have been there already, and every other table is compared row
 * for row across the open.
 *
 * Every store is planted under this file's own temporary directory.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { bringForward } from './bring-forward.js';
import { MERGE_RULES } from './merge-rules.js';
import { LEGACY_GATE_OPEN, SQLITE_MIGRATIONS } from './migrations.js';
import { ORIGIN_TABLES } from './origins.js';
import { QUOTABLE_ROWS } from './quotable-rows.js';
import { ROW_SCOPE } from './row-scope.js';
import { openSqliteStore, sqliteStorePath } from './sqlite.js';
import { exportWirePayload } from './wire.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adoption-migration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The entry's id. */
const ENTRY_ID = 'hub-adoption';

/** The table the entry creates. */
const TABLE = 'hub_adoption';

/** The table's columns, in the order the entry declares them. */
const COLUMNS = ['hub_id', 'project', 'key_name', 'adopted_at'] as const;

/** The entry, found by its id. */
const ENTRY = SQLITE_MIGRATIONS.find(({ id }) => id === ENTRY_ID);

/** The catalogue a runtime before `hub-adoption` holds: every entry ahead of it. */
const BEFORE_ENTRY = SQLITE_MIGRATIONS.slice(0, SQLITE_MIGRATIONS.findIndex(({ id }) => id === ENTRY_ID));

/** Two hubs' ids, as a hub mints them. */
const HUB_ONE = '11111111-0000-4000-8000-000000000001';
const HUB_TWO = '22222222-0000-4000-8000-000000000002';

/** One row read off a store, by column. */
type Row = Record<string, unknown>;

/** Values to insert, by column, with nothing left to a default. */
type Planted = Readonly<Record<typeof COLUMNS[number], string | null>>;

let planted = 0;

/** A fresh repo root of its own under the temporary directory. */
function freshRoot(): string {
  planted += 1;
  const root = join(tempBase, `root-${String(planted)}`);
  mkdirSync(root, { recursive: true });
  return root;
}

/** Opens the store under `root` with `migrations` applied, for writing until `use` returns. */
function withStore<T>(root: string, migrations: typeof SQLITE_MIGRATIONS, use: (db: Database, path: string) => T): T {
  const path = sqliteStorePath(root);
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { migrations });
    return use(db, path);
  } finally {
    db.close();
  }
}

/** The store file under `root` as an older runtime leaves it, holding a session row and a replaced id. */
function plantOlderStore(root: string): string {
  return withStore(root, BEFORE_ENTRY, (db, path) => {
    db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)').run('01d-5e55', '{"sessionId":"01d-5e55"}');
    db.query('INSERT INTO store_replaced (store_id, replaced_at) VALUES (?, ?)').run('store-old', '2026-10-01T10:00:00.000Z');
    return path;
  });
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

/** A row the table takes, with `over` laid over it. */
function adoption(over: Partial<Planted> = {}): Planted {
  return { hub_id: HUB_ONE, project: 'project-one', key_name: 'laptop', adopted_at: '2026-12-29T10:00:00.000Z', ...over };
}

/** Inserts `row`, every column named. */
function insert(db: Database, row: Planted): void {
  db.query(`INSERT INTO ${TABLE} (${COLUMNS.join(', ')}) VALUES (?, ?, ?, ?)`).run(...COLUMNS.map((column) => row[column]));
}

/** Every row of the table, by its declared columns, in insert order. */
function rowsIn(db: Database): Row[] {
  return db.query<Row, []>(`SELECT ${COLUMNS.join(', ')} FROM ${TABLE} ORDER BY rowid`).all();
}

describe('the hub_adoption table', () => {
  it('refuses a missing hub id, project or time', () => {
    withStore(freshRoot(), SQLITE_MIGRATIONS, (db) => {
      for (const column of ['hub_id', 'project', 'adopted_at']) {
        expect(() => insert(db, adoption({ [column]: null }))).toThrow(`NOT NULL constraint failed: ${TABLE}.${column}`);
      }
      expect(rowsIn(db)).toEqual([]);
    });
  });

  it('refuses a blank value in every column', () => {
    withStore(freshRoot(), SQLITE_MIGRATIONS, (db) => {
      for (const column of COLUMNS) {
        expect(() => insert(db, adoption({ [column]: '' }))).toThrow(`CHECK constraint failed: ${column} <> ''`);
      }
      expect(rowsIn(db)).toEqual([]);
    });
  });

  it('refuses a second row for one hub, whatever else differs, and takes one for another hub', () => {
    withStore(freshRoot(), SQLITE_MIGRATIONS, (db) => {
      insert(db, adoption());

      expect(() => insert(db, adoption({ project: 'project-two', key_name: null, adopted_at: '2026-12-30T10:00:00.000Z' })))
        .toThrow(`UNIQUE constraint failed: ${TABLE}.hub_id`);
      insert(db, adoption({ hub_id: HUB_TWO }));
      expect(rowsIn(db)).toEqual([adoption(), adoption({ hub_id: HUB_TWO })]);
    });
  });

  it('takes a row naming no key', () => {
    withStore(freshRoot(), SQLITE_MIGRATIONS, (db) => {
      insert(db, adoption({ key_name: null }));

      expect(rowsIn(db)).toEqual([adoption({ key_name: null })]);
    });
  });
});

describe('the hub-adoption entry', () => {
  it('is in the catalogue under its id, additive', () => {
    expect(ENTRY?.id).toBe(ENTRY_ID);
    expect(ENTRY?.breaks).toEqual([]);
    expect(ENTRY?.contract).toBeUndefined();
  });

  it('makes a local table, outside the origin tables, the row scopes and the quotable rows', () => {
    expect(MERGE_RULES[TABLE]).toEqual({ scope: 'local' });
    expect(ORIGIN_TABLES).not.toContain(TABLE);
    expect(Object.keys(ROW_SCOPE)).not.toContain(TABLE);
    expect(Object.keys(QUOTABLE_ROWS)).not.toContain(TABLE);
  });
});

describe('hub-adoption over a store an older runtime left', () => {
  it('control: the planted store has no hub_adoption and has not logged the entry', () => {
    const path = plantOlderStore(freshRoot());

    expect(tablesOf(path)).not.toContain(TABLE);
    expect(loggedIds(path)).toEqual(BEFORE_ENTRY.map(({ id }) => id));
  });

  it('applies on the next open, creating the table empty with its columns and key', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(read(path, `SELECT name, pk FROM pragma_table_info('${TABLE}') ORDER BY cid`))
      .toEqual(COLUMNS.map((name) => ({ name, pk: Number(name === 'hub_id') })));
    expect(read(path, `SELECT * FROM ${TABLE}`)).toEqual([]);
  });

  it('leaves every row the older runtime wrote as it was, in every other table, and the legacy gate open', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const tables = tablesOf(path).filter((table) => table !== 'schema_migrations');
    const before = rowsOf(path, tables);

    openSqliteStore(root).read('sessions');

    expect(before.sessions).toHaveLength(1);
    expect(before.store_replaced).toHaveLength(1);
    expect(rowsOf(path, tables)).toEqual(before);
    expect(tablesOf(path).filter((table) => !tables.includes(table))).toEqual(['devices', TABLE, 'schema_migrations', 'store_devices']);
    expect(read(path, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
  });

  it('applies once: a second open logs nothing more and keeps the row the store holds', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    withStore(root, SQLITE_MIGRATIONS, (db) => insert(db, adoption()));
    const logged = loggedIds(path);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toEqual(logged);
    expect(logged.filter((id) => id === ENTRY_ID)).toHaveLength(1);
    expect(read(path, `SELECT * FROM ${TABLE}`)).toEqual([adoption()]);
  });
});

describe('hub-adoption beside the wire', () => {
  it('is never sent, though the export names the migration and the store holds a row', () => {
    withStore(freshRoot(), SQLITE_MIGRATIONS, (db, path) => {
      insert(db, adoption());

      const payload = exportWirePayload({ path });

      expect(payload.migrations).toContain(ENTRY_ID);
      expect(rowsIn(db)).toHaveLength(1);
      expect(Object.keys(payload.tables)).not.toContain(TABLE);
      expect(Object.keys(payload.cursor)).not.toContain(TABLE);
      expect(Object.keys(payload.tables)).toContain('sessions');
    });
  });
});
