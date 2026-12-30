/**
 * The `consultations` migration over a store an older runtime left, the
 * table it creates, and the rules the registries give that table.
 *
 * The table's own refusals come first, read through raw inserts, so that
 * they are the table's and no writer's: each CHECK and each unique index
 * is paired with the row that differs in one value and is stored.
 *
 * The older store is planted the way that runtime leaves one: brought
 * through `bringForward` with the catalogue up to the entry before
 * `consultations`, found by its id, and given a session row and a
 * `plan_ci` reading inserted as that runtime inserts them. The next open
 * applies the entry. A control shows the planted store has no such
 * table, so the table read afterwards cannot have been there already,
 * and every other table is compared row for row across the open.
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

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-consultations-migration-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The entry's id. */
const ENTRY_ID = 'consultations';

/** The entry, found by its id. */
const ENTRY = SQLITE_MIGRATIONS.find(({ id }) => id === ENTRY_ID);

/** The catalogue a runtime before `consultations` holds: every entry ahead of it. */
const BEFORE_ENTRY = SQLITE_MIGRATIONS.slice(0, SQLITE_MIGRATIONS.findIndex(({ id }) => id === ENTRY_ID));

/** The session row an older runtime inserted, as the JSON text it wrote. */
const OLD_ROW_JSON = '{"sessionId":"01d-5e55","assistantRecordCount":2}';

/** The `plan_ci` reading an older runtime inserted, naming no origin column. */
const OLD_READING_SQL = 'INSERT INTO plan_ci (plan_stub, pr, head_sha, verdict, failing, read_at)'
  + ' VALUES (\'phase-1\', 6, \'sha-old\', \'red\', \'["lint"]\', \'2026-10-01T10:00:00.000Z\')';

/** The table's columns, in the order the entry declares them. */
const COLUMNS = [
  'seq', 'reader', 'session_id', 'task_line', 'asked_at', 'question_hash', 'scope', 'mode_asked', 'mode_answered',
  'build', 'degraded', 'hits', 'withheld', 'flagged', 'outcome', 'refusal', 'origin_store', 'origin_seq',
];

/** The columns a receipt may leave NULL; every other one but `seq` is refused missing. */
const NULLABLE_COLUMNS = ['task_line', 'mode_answered', 'build', 'degraded', 'refusal', 'origin_store', 'origin_seq'];

/** The columns holding a name or a word of no closed set, each refused blank. */
const NAMED_COLUMNS = ['reader', 'session_id', 'question_hash', 'scope', 'mode_asked', 'mode_answered', 'build', 'degraded', 'origin_store'];

/** The columns holding a count, each refused below 0. */
const COUNT_COLUMNS = ['withheld', 'flagged'];

/** The five columns that make two receipts one, `origin_store` last. */
const IDENTITY = ['reader', 'session_id', 'asked_at', 'question_hash', 'origin_store'];

/** What the store answers to a second receipt under one identity: the index names an expression, so SQLite names the index. */
const SAME_RECEIPT = 'UNIQUE constraint failed: index \'consultations_by_question\'';

/** Another receipt's value of each identity column but the origin. */
const OTHERWISE: readonly (readonly [string, string])[] = [
  ['reader', 'recall'],
  ['session_id', 's-2'],
  ['asked_at', '2026-12-29T10:00:00.001Z'],
  ['question_hash', 'b'.repeat(64)],
];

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
 * `consultations`, holding one session row and one `plan_ci` reading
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

/** One `consultations` row to insert: every column but `seq`, which the store picks. */
type PlantedConsultation = Readonly<Record<Exclude<typeof COLUMNS[number], 'seq'>, unknown>>;

/** A receipt the table takes, answered with one hit, with `over` laid over it. */
function receipt(over: Row = {}): PlantedConsultation {
  return {
    reader: 'door',
    session_id: 's-1',
    task_line: 'Add the module',
    asked_at: '2026-12-29T10:00:00.000Z',
    question_hash: 'a'.repeat(64),
    scope: 'project-a',
    mode_asked: 'hybrid',
    mode_answered: 'lexical',
    build: 'build-1',
    degraded: 'vector',
    hits: '[{"table":"findings","originStore":"store-a","originSeq":7,"matched":["lexical"]}]',
    withheld: 1,
    flagged: 0,
    outcome: 'answered',
    refusal: null,
    origin_store: null,
    origin_seq: null,
    ...over,
  };
}

/** What a refused consultation leaves: no answer, no hit and the reason. */
const REFUSED = {
  mode_answered: null, build: null, degraded: null, hits: '[]', withheld: 0, outcome: 'refused', refusal: 'hub.url is not set',
};

/** Inserts `row` into `consultations`, every column but `seq` named. */
function insert(db: Database, row: PlantedConsultation): void {
  const columns = Object.keys(row);
  db.query(`INSERT INTO consultations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...(Object.values(row) as (string | number | null)[]));
}

/** How many rows `consultations` holds. */
function countOf(db: Database): number {
  return db.query<{ n: number }, []>('SELECT count(*) AS n FROM consultations').get()?.n ?? -1;
}

describe('what the consultations table refuses', () => {
  it.each(COLUMNS.filter((column) => column !== 'seq' && !NULLABLE_COLUMNS.includes(column)))('a missing %s', (column) => {
    withCurrentStore((db) => {
      expect(() => insert(db, receipt({ [column]: null }))).toThrow(`NOT NULL constraint failed: consultations.${column}`);
      insert(db, receipt());

      expect(countOf(db)).toBe(1);
    });
  });

  it.each(NAMED_COLUMNS)('a blank %s', (column) => {
    withCurrentStore((db) => {
      expect(() => insert(db, receipt({ [column]: '' }))).toThrow(`CHECK constraint failed: ${column} <> ''`);
      insert(db, receipt({ [column]: 'filled' }));

      expect(countOf(db)).toBe(1);
    });
  });

  it('an asked_at that is no ISO 8601 time in UTC', () => {
    withCurrentStore((db) => {
      const wrong = ['', 'yesterday', '2026-10-01', '2026-10-01T10:00:00.000', '2026-10-01T10:00:00+02:00', '2026-13-01T10:00:00Z', '2026-10-01TnoonZ'];
      for (const time of wrong) {
        expect(() => insert(db, receipt({ asked_at: time }))).toThrow('CHECK constraint failed: asked_at GLOB');
      }
      insert(db, receipt({ asked_at: '2026-10-05T10:00:00Z' }));

      expect(countOf(db)).toBe(1);
    });
  });

  it.each(COUNT_COLUMNS)('a %s below 0 or that is no whole number', (column) => {
    withCurrentStore((db) => {
      for (const count of [-1, 0.5, 'many']) {
        expect(() => insert(db, receipt({ [column]: count }))).toThrow(`CHECK constraint failed: typeof(${column}) = 'integer' AND ${column} >= 0`);
      }
      insert(db, receipt({ [column]: 0 }));

      expect(countOf(db)).toBe(1);
    });
  });

  it('hits that are no JSON array, and takes an empty one', () => {
    withCurrentStore((db) => {
      for (const json of ['', 'findings', '[', '{}', 'null', '"findings"']) {
        expect(() => insert(db, receipt({ hits: json }))).toThrow('CHECK constraint failed: json_valid(hits)');
      }
      insert(db, receipt({ hits: '[]' }));

      expect(countOf(db)).toBe(1);
    });
  });

  it('an outcome other than answered, empty and refused', () => {
    withCurrentStore((db) => {
      for (const outcome of ['', 'Answered', 'skipped']) {
        expect(() => insert(db, receipt({ outcome }))).toThrow('CHECK constraint failed: outcome IN (\'answered\', \'empty\', \'refused\')');
      }
      insert(db, receipt());
      insert(db, receipt({ session_id: 's-2', outcome: 'empty', hits: '[]' }));
      insert(db, receipt({ session_id: 's-3', ...REFUSED }));

      expect(countOf(db)).toBe(3);
    });
  });

  it('a refused receipt that gives no reason, or a blank one', () => {
    withCurrentStore((db) => {
      expect(() => insert(db, receipt({ ...REFUSED, refusal: null }))).toThrow('CHECK constraint failed: (outcome = \'refused\') = (refusal IS NOT NULL)');
      expect(() => insert(db, receipt({ ...REFUSED, refusal: '' }))).toThrow('CHECK constraint failed: refusal <> \'\'');
      insert(db, receipt(REFUSED));

      expect(countOf(db)).toBe(1);
    });
  });

  it.each(['answered', 'empty'])('a reason beside the outcome %s', (outcome) => {
    withCurrentStore((db) => {
      expect(() => insert(db, receipt({ outcome, refusal: 'hub.url is not set' })))
        .toThrow('CHECK constraint failed: (outcome = \'refused\') = (refusal IS NOT NULL)');
      insert(db, receipt({ outcome }));

      expect(countOf(db)).toBe(1);
    });
  });

  it.each([
    ['no origin', null],
    ['one origin', 'store-a'],
  ])('a second receipt under one identity and %s, whatever else it holds', (_label, origin) => {
    withCurrentStore((db) => {
      insert(db, receipt({ origin_store: origin, origin_seq: 1 }));

      expect(() => insert(db, receipt({ origin_store: origin, origin_seq: 2 }))).toThrow(SAME_RECEIPT);
      expect(() => insert(db, receipt({ ...REFUSED, origin_store: origin, origin_seq: 3 }))).toThrow(SAME_RECEIPT);
      expect(countOf(db)).toBe(1);
    });
  });

  it('a second row under one origin pair, and takes any number with no origin', () => {
    withCurrentStore((db) => {
      insert(db, receipt({ session_id: 'first', origin_store: 'store-a', origin_seq: 1 }));
      insert(db, receipt({ session_id: 'second' }));
      insert(db, receipt({ session_id: 'third' }));

      expect(() => insert(db, receipt({ session_id: 'fourth', origin_store: 'store-a', origin_seq: 1 })))
        .toThrow('UNIQUE constraint failed: consultations.origin_store, consultations.origin_seq');
      insert(db, receipt({ session_id: 'fifth', origin_store: 'store-b', origin_seq: 1 }));
      expect(countOf(db)).toBe(4);
    });
  });
});

describe('what the consultations table takes', () => {
  it.each(OTHERWISE)('a receipt that differs from another in its %s alone', (column, other) => {
    withCurrentStore((db) => {
      insert(db, receipt());
      insert(db, receipt({ [column]: other }));

      expect(countOf(db)).toBe(2);
    });
  });

  it('one receipt under no origin and under each of two devices, three rows', () => {
    withCurrentStore((db) => {
      insert(db, receipt());
      insert(db, receipt({ origin_store: 'store-a', origin_seq: 1 }));
      insert(db, receipt({ origin_store: 'store-b', origin_seq: 1 }));

      expect(countOf(db)).toBe(3);
    });
  });

  it('a whole receipt, every column read back as it was written', () => {
    withCurrentStore((db) => {
      insert(db, receipt());

      expect(db.query<Row, []>(`SELECT ${COLUMNS.join(', ')} FROM consultations`).all()).toEqual([{ seq: 1, ...receipt() }]);
    });
  });

  it('a person\'s refused question: no session but the word for none, no task line, and NULL in all it could not answer', () => {
    withCurrentStore((db) => {
      const asked = receipt({ ...REFUSED, reader: 'recall', session_id: 'none', task_line: null, scope: 'all' });
      insert(db, asked);

      expect(db.query<Row, []>(`SELECT ${COLUMNS.join(', ')} FROM consultations`).all()).toEqual([{ seq: 1, ...asked }]);
    });
  });
});

describe('the consultations entry', () => {
  it('is in the catalogue under its id, right after dispatches-run-id, additive', () => {
    expect(ENTRY?.id).toBe(ENTRY_ID);
    expect(ENTRY?.breaks).toEqual([]);
    expect(ENTRY?.contract).toBeUndefined();
    expect(BEFORE_ENTRY.at(-1)?.id).toBe('dispatches-run-id');
  });

  it('makes a merged table, append-only by its five identity columns, among the tables whose inserts stamp their origin', () => {
    expect(MERGE_RULES['consultations']).toEqual({ scope: 'merged', identity: IDENTITY, edited: {} });
    expect(ORIGIN_TABLES).toContain('consultations');
  });

  it('is pushed by its session, and never quoted', () => {
    expect(ROW_SCOPE['consultations']).toEqual({ by: 'session', column: 'session_id' });
    expect(QUOTABLE_ROWS['consultations']?.quotable).toBe(false);
  });

  it('keeps its outcome in an extract, whose CHECK admits a closed set of words, and maps its hits leaf by leaf', () => {
    expect(Object.keys(KEPT_COLUMNS).filter((column) => column.startsWith('consultations.'))).toEqual(['consultations.outcome']);
    expect([...JSON_COLUMNS].filter((column) => column.startsWith('consultations.'))).toEqual(['consultations.hits']);
  });
});

describe('consultations over a store an older runtime left', () => {
  it('control: the planted store has no consultations table and has not logged the entry', () => {
    const path = plantOlderStore(freshRoot());

    expect(tablesOf(path)).not.toContain('consultations');
    expect(() => read(path, 'SELECT seq FROM consultations')).toThrow('no such table: consultations');
    expect(loggedIds(path)).not.toContain(ENTRY_ID);
    expect(loggedIds(path)).toEqual(BEFORE_ENTRY.map(({ id }) => id));
  });

  it('applies on the next open, creating the table empty with its columns in order and its two indexes', () => {
    const root = freshRoot();
    const path = plantOlderStore(root);

    openSqliteStore(root).read('sessions');

    expect(loggedIds(path)).toContain(ENTRY_ID);
    expect(read(path, 'SELECT name FROM pragma_table_info(\'consultations\') ORDER BY cid').map(({ name }) => name)).toEqual(COLUMNS);
    expect(read(path, 'SELECT count(*) AS n FROM consultations')).toEqual([{ n: 0 }]);
    expect(read(path, 'SELECT name FROM sqlite_master WHERE type = \'index\' AND tbl_name = \'consultations\' AND sql IS NOT NULL ORDER BY name'))
      .toEqual([{ name: 'consultations_by_origin' }, { name: 'consultations_by_question' }]);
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
    expect(tablesOf(path).filter((table) => !tables.includes(table))).toEqual(['consultations', 'devices', 'hub_adoption', 'schema_migrations', 'store_devices']);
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

describe('consultations beside both backends', () => {
  it('names no kind of the port, so neither backend routes the table as one', () => {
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
    expect(tablesOf(path)).toContain('consultations');
    expect(readFileSync(ndjsonFile).equals(before)).toBe(true);
    expect(ndjson.read('sessions')).toEqual([row]);
    expect(readdirSync(dirname(path)).filter((name) => name.includes('consult'))).toEqual([]);
  });
});
