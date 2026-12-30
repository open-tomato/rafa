/**
 * The `push-scope` migration over a store an older runtime left, the two
 * tables it creates, and what it leaves alone in both backends.
 *
 * The tables' own refusals come first, read through raw inserts, so no
 * writer's own checks stand before them: each CHECK and each primary key
 * is paired with the row that differs in one value and is stored. Both tables are local,
 * so a merge never carries them and a wire export, read from a store
 * holding a row of each, names neither.
 *
 * The older store is planted the way that runtime leaves one: brought
 * through `bringForward` with the catalogue up to the entry before
 * `push-scope`, found by its id, and given a session row and a bug row
 * inserted as that runtime inserts them. The next open applies the
 * entry. A control shows the planted store has neither table, so the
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
import { MERGE_RULES } from './merge-rules.js';
import { LEGACY_GATE_OPEN, SQLITE_MIGRATIONS } from './migrations.js';
import { openNdjsonStore } from './ndjson.js';
import { ORIGIN_TABLES } from './origins.js';
import { openSqliteStore, sqliteStorePath, writeSqliteStore } from './sqlite.js';
import { EFFORT_KEY_PROJECTIONS } from './types.js';
import { exportWirePayload } from './wire.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-push-scope-migration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The entry's id. */
const ENTRY_ID = 'push-scope';

/** The entry, found by its id. */
const ENTRY = SQLITE_MIGRATIONS.find(({ id }) => id === ENTRY_ID);

/** The catalogue a runtime before `push-scope` holds: every entry ahead of it. */
const BEFORE_ENTRY = SQLITE_MIGRATIONS.slice(0, SQLITE_MIGRATIONS.findIndex(({ id }) => id === ENTRY_ID));

/** The session row an older runtime inserted, as the JSON text it wrote. */
const OLD_ROW_JSON = '{"sessionId":"01d-5e55","assistantRecordCount":2}';

/** The bug row an older runtime inserted, naming no origin column. */
const OLD_BUG_SQL = 'INSERT INTO out_of_scope_bugs (id, session_id, plan_stub, task_line, what, artifact, security, scope, outcome, collected_at)'
  + ' VALUES (\'o-old\', \'01d-5e55\', \'phase-1\', \'Add the module\', \'an old bug\', NULL, 0, \'rafa\', \'done\', \'2026-10-01T10:00:00.000Z\')';

/** The two tables the entry creates. */
type ScopeTable = 'public_refs' | 'push_held';

/** Each table's columns, in the order the entry declares them. */
const COLUMNS: Readonly<Record<ScopeTable, readonly string[]>> = {
  public_refs: ['ref', 'tip_oid', 'first_seen_at', 'source'],
  push_held: ['table_name', 'local_seq', 'origin_store', 'origin_seq', 'ref', 'held_since'],
};

/** The two tables, in name order. */
const TABLES: readonly ScopeTable[] = ['public_refs', 'push_held'];

/** Two commits a branch may have pointed at, one after the other. */
const OLD_TIP = 'a'.repeat(40);
const NEW_TIP = 'b'.repeat(40);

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
 * `push-scope`, holding one session row and one bug row inserted as an
 * older runtime inserts them. Answers the store file.
 */
function plantOlderStore(root: string): string {
  const path = sqliteStorePath(root);
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { migrations: BEFORE_ENTRY });
    db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)').run('01d-5e55', OLD_ROW_JSON);
    db.run(OLD_BUG_SQL);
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
function withCurrentStore<T>(use: (db: Database, path: string) => T): T {
  const path = sqliteStorePath(freshRoot());
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open');
    return use(db, path);
  } finally {
    db.close();
  }
}

/** Values to insert, by column, with nothing left to a default. */
type Planted = Readonly<Record<string, string | number | null>>;

/** A `public_refs` row the table takes, with `over` laid over it. */
function publicRef(over: Planted = {}): Planted {
  return { ref: 'rafa/one', tip_oid: OLD_TIP, first_seen_at: '2026-12-27T10:00:00.000Z', source: 'origin', ...over };
}

/** A `push_held` row the table takes, with `over` laid over it. */
function pushHeld(over: Planted = {}): Planted {
  return {
    table_name: 'findings',
    local_seq: 7,
    origin_store: 'store-one',
    origin_seq: 3,
    ref: 'rafa/one',
    held_since: '2026-12-27T10:00:00.000Z',
    ...over,
  };
}

/** Inserts `row` into `table`, every column named. */
function insert(db: Database, table: ScopeTable, row: Planted): void {
  const columns = Object.keys(row);
  db.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
}

/** How many rows `table` holds. */
function countOf(db: Database, table: ScopeTable): number {
  return db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n ?? -1;
}

/** Every row of `table`, by its declared columns, in insert order. */
function rowsIn(db: Database, table: ScopeTable): Row[] {
  return db.query<Row, []>(`SELECT ${COLUMNS[table].join(', ')} FROM ${table} ORDER BY rowid`).all();
}

describe('the public_refs table', () => {
  it('refuses a missing value in every column', () => {
    withCurrentStore((db) => {
      for (const column of COLUMNS.public_refs) {
        expect(() => insert(db, 'public_refs', publicRef({ [column]: null }))).toThrow(`NOT NULL constraint failed: public_refs.${column}`);
      }
      expect(countOf(db, 'public_refs')).toBe(0);
    });
  });

  it('refuses a blank value in every column', () => {
    withCurrentStore((db) => {
      for (const column of COLUMNS.public_refs) {
        expect(() => insert(db, 'public_refs', publicRef({ [column]: '' }))).toThrow(`CHECK constraint failed: ${column} <> ''`);
      }
      expect(countOf(db, 'public_refs')).toBe(0);
    });
  });

  it('refuses a second row for one ref at one tip, whoever saw it and whenever', () => {
    withCurrentStore((db) => {
      insert(db, 'public_refs', publicRef());

      expect(() => insert(db, 'public_refs', publicRef({ first_seen_at: '2026-12-28T10:00:00.000Z', source: 'provider' })))
        .toThrow('UNIQUE constraint failed: public_refs.ref, public_refs.tip_oid');
      expect(rowsIn(db, 'public_refs')).toEqual([publicRef()]);
    });
  });

  it('keeps the old tip of a force-pushed branch beside the new one, and one tip under two refs', () => {
    withCurrentStore((db) => {
      const rows = [publicRef(), publicRef({ tip_oid: NEW_TIP }), publicRef({ ref: 'rafa/two' })];
      for (const row of rows) insert(db, 'public_refs', row);

      expect(rowsIn(db, 'public_refs')).toEqual(rows);
    });
  });

  it('takes any non-blank source, so a later writer needs no migration', () => {
    withCurrentStore((db) => {
      const rows = ['origin', 'provider', 'a-later-writer'].map((source, index) => publicRef({ ref: `rafa/${String(index)}`, source }));
      for (const row of rows) insert(db, 'public_refs', row);

      expect(rowsIn(db, 'public_refs')).toEqual(rows);
    });
  });
});

describe('the push_held table', () => {
  it('refuses a missing table, local seq or time', () => {
    withCurrentStore((db) => {
      for (const column of ['table_name', 'local_seq', 'held_since']) {
        expect(() => insert(db, 'push_held', pushHeld({ [column]: null }))).toThrow(`NOT NULL constraint failed: push_held.${column}`);
      }
      expect(countOf(db, 'push_held')).toBe(0);
    });
  });

  it('refuses a blank value in every text column', () => {
    withCurrentStore((db) => {
      for (const column of ['table_name', 'origin_store', 'ref', 'held_since']) {
        expect(() => insert(db, 'push_held', pushHeld({ [column]: '' }))).toThrow(`CHECK constraint failed: ${column} <> ''`);
      }
      expect(countOf(db, 'push_held')).toBe(0);
    });
  });

  it('refuses a local or origin seq that is not an integer', () => {
    withCurrentStore((db) => {
      for (const seq of ['seven', 1.5]) {
        expect(() => insert(db, 'push_held', pushHeld({ local_seq: seq }))).toThrow('CHECK constraint failed: typeof(local_seq) = \'integer\'');
        expect(() => insert(db, 'push_held', pushHeld({ origin_seq: seq })))
          .toThrow('CHECK constraint failed: origin_seq IS NULL OR typeof(origin_seq) = \'integer\'');
      }
      expect(countOf(db, 'push_held')).toBe(0);
    });
  });

  it('refuses half an origin pair, and takes the pair missing whole', () => {
    withCurrentStore((db) => {
      const check = 'CHECK constraint failed: (origin_store IS NULL) = (origin_seq IS NULL)';
      expect(() => insert(db, 'push_held', pushHeld({ origin_store: null }))).toThrow(check);
      expect(() => insert(db, 'push_held', pushHeld({ origin_seq: null }))).toThrow(check);
      expect(countOf(db, 'push_held')).toBe(0);

      const bare = pushHeld({ origin_store: null, origin_seq: null });
      insert(db, 'push_held', bare);
      expect(rowsIn(db, 'push_held')).toEqual([bare]);
    });
  });

  it('refuses a second listing of one row, and lists the same seq under another table', () => {
    withCurrentStore((db) => {
      insert(db, 'push_held', pushHeld());

      expect(() => insert(db, 'push_held', pushHeld({ origin_store: null, origin_seq: null, ref: null })))
        .toThrow('UNIQUE constraint failed: push_held.table_name, push_held.local_seq');
      insert(db, 'push_held', pushHeld({ table_name: 'blockers' }));
      insert(db, 'push_held', pushHeld({ local_seq: 8 }));
      expect(countOf(db, 'push_held')).toBe(3);
    });
  });

  it('takes a row naming no ref, as a row whose session is missing is held', () => {
    withCurrentStore((db) => {
      insert(db, 'push_held', pushHeld({ ref: null }));

      expect(rowsIn(db, 'push_held')).toEqual([pushHeld({ ref: null })]);
    });
  });
});

describe('the push-scope entry', () => {
  it('is in the catalogue under its id, additive', () => {
    expect(ENTRY?.id).toBe(ENTRY_ID);
    expect(ENTRY?.breaks).toEqual([]);
    expect(ENTRY?.contract).toBeUndefined();
  });

  it('makes two local tables, outside the tables whose inserts stamp their origin', () => {
    for (const table of TABLES) {
      expect(MERGE_RULES[table]).toEqual({ scope: 'local' });
      expect(ORIGIN_TABLES).not.toContain(table);
    }
  });
});

describe('push-scope over a store an older runtime left', () => {
  it('control: the planted store has neither table and has not logged the entry', () => {
    const path = plantOlderStore(freshRoot());

    for (const table of TABLES) {
      expect(tablesOf(path)).not.toContain(table);
      expect(() => read(path, `SELECT ref FROM ${table}`)).toThrow(`no such table: ${table}`);
    }
    expect(loggedIds(path)).not.toContain(ENTRY_ID);
    expect(loggedIds(path)).toEqual(BEFORE_ENTRY.map(({ id }) => id));
  });

  it('applies on the next open, creating both tables empty with their columns and keys in order', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toContain(ENTRY_ID);
    for (const table of TABLES) {
      expect(read(path, `SELECT name FROM pragma_table_info('${table}') ORDER BY cid`).map(({ name }) => name)).toEqual([...COLUMNS[table]]);
      expect(read(path, `SELECT count(*) AS n FROM ${table}`)).toEqual([{ n: 0 }]);
      expect(read(path, `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}' AND sql IS NOT NULL`)).toEqual([]);
    }
    const keyOf = (table: ScopeTable): unknown[] => read(path, `SELECT name FROM pragma_table_info('${table}') WHERE pk > 0 ORDER BY pk`)
      .map(({ name }) => name);
    expect(keyOf('public_refs')).toEqual(['ref', 'tip_oid']);
    expect(keyOf('push_held')).toEqual(['table_name', 'local_seq']);
  });

  it('leaves every row the older runtime wrote as it was, in every other table', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const tables = tablesOf(path).filter((table) => table !== 'schema_migrations');
    const before = rowsOf(path, tables);

    const sessions = openSqliteStore(root).read('sessions');

    expect(before.sessions).toHaveLength(1);
    expect(before.out_of_scope_bugs).toHaveLength(1);
    expect(rowsOf(path, tables)).toEqual(before);
    expect(tablesOf(path).filter((table) => !tables.includes(table))).toEqual(['calibrations', 'consultations', 'devices', 'hub_adoption', 'public_refs', 'push_held', 'schema_migrations', 'store_devices']);
    expect(sessions).toEqual([JSON.parse(OLD_ROW_JSON) as SessionEffortRow]);
  });

  it('keeps the legacy gate open, so a pre-log runtime still gets in', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    expect(read(path, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);

    openSqliteStore(root).read('sessions');

    expect(read(path, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
  });

  it('still takes an older runtime\'s insert into another table, naming no new column', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    openSqliteStore(root).read('sessions');

    const db = new Database(path, { readwrite: true });
    try {
      db.run(OLD_BUG_SQL.replace('\'o-old\'', '\'o-old-2\'').replace('an old bug', 'a second old bug'));
    } finally {
      db.close();
    }

    expect(read(path, 'SELECT id, origin_store FROM out_of_scope_bugs ORDER BY seq')).toEqual([
      { id: 'o-old', origin_store: null },
      { id: 'o-old-2', origin_store: null },
    ]);
  });

  it('applies once: a second open logs nothing more and leaves the store as it is', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    openSqliteStore(root).read('sessions');
    const logged = loggedIds(path);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toEqual(logged);
    expect(logged.filter((id) => id === ENTRY_ID)).toHaveLength(1);
  });
});

describe('push-scope beside both backends and the wire', () => {
  it('names no kind of the port, so neither backend routes a table of it as one', () => {
    expect(Object.keys(EFFORT_KEY_PROJECTIONS)).toEqual(['sessions', 'commits']);
  });

  it('is applied by the SQLite backend\'s own append, which stores its row beside the old one', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);
    const row = { sessionId: 'n3w-5e55', assistantRecordCount: 1 } as unknown as SessionEffortRow;

    const appended = openSqliteStore(root).append('sessions', [row]);

    expect(appended.appended).toBe(1);
    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(read(path, 'SELECT session_id FROM sessions ORDER BY seq')).toEqual([{ session_id: '01d-5e55' }, { session_id: 'n3w-5e55' }]);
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
    for (const table of TABLES) expect(tablesOf(path)).toContain(table);
    expect(readFileSync(ndjsonFile).equals(before)).toBe(true);
    expect(ndjson.read('sessions')).toEqual([row]);
    expect(readdirSync(dirname(path)).filter((name) => /held|refs/.test(name))).toEqual([]);
  });

  it('is never sent on the wire, though the export names the migration and the store holds a row of each table', () => {
    withCurrentStore((db, path) => {
      insert(db, 'public_refs', publicRef());
      insert(db, 'push_held', pushHeld());

      const payload = exportWirePayload({ path });

      expect(payload.migrations).toContain(ENTRY_ID);
      for (const table of TABLES) {
        expect(countOf(db, table)).toBe(1);
        expect(Object.keys(payload.tables)).not.toContain(table);
        expect(Object.keys(payload.cursor)).not.toContain(table);
      }
      expect(Object.keys(payload.tables)).toContain('findings');
    });
  });
});
