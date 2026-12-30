/**
 * `MERGE_RULES` against the schema every migration builds and against
 * every production edit under the root's `src/` and core's
 * `packages/rafa/src/`, and `QUOTABLE_ROWS` against both: an entry for
 * each merged table and none for any other, no column named that its
 * table lacks, and no quoted, date or skip column that is edited after
 * the insert, since an index build copies the rows of the build before it.
 *
 * The schema is read from a real store under `tmpdir()`, brought through
 * `bringForward` with the migrations as its seam, so a scratch migration
 * is added to that one store and never to `SQLITE_MIGRATIONS`. Each check
 * has a planted control beside it that makes it fail, so a clean reading
 * of the real schema cannot come from a check that finds nothing.
 *
 * The edits are read from source, as `origins.test.ts` reads the inserts:
 * every `UPDATE <table> SET <columns>` in a production module, spelled in
 * upper-case SQL with a lower-case table name as every statement under
 * `src/` is. An `UPDATE` whose table or columns the scan cannot read, and
 * any upsert's `DO UPDATE`, is a fault of its own rather than a pass.
 */
import type { MergeRule } from '@open-tomato/rafa/store/merge-rules';
import type { SqliteMigration } from '@open-tomato/rafa/store/migrations';
import type { QuotableEntry, QuotableTable } from '@open-tomato/rafa/store/quotable-rows';

import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { bringForward } from '@open-tomato/rafa/store/bring-forward';
import { MERGE_RULES, SET_ONCE } from '@open-tomato/rafa/store/merge-rules';
import { SQLITE_MIGRATIONS } from '@open-tomato/rafa/store/migrations';
import { ORIGIN_TABLES } from '@open-tomato/rafa/store/origins';
import { QUOTABLE_ROWS } from '@open-tomato/rafa/store/quotable-rows';

import { SWEEP_TIMEOUT } from '../../../sweep-timeout.js';

setDefaultTimeout(SWEEP_TIMEOUT);

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-merge-rules-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** The root's `src/` directory, one of the two whose production modules the edit scan reads. */
const SOURCE_ROOT = join(import.meta.dir, '..', '..', '..', '..');

/** Core's source directory, `packages/rafa/src/`, the other: the store's own modules sit there. */
const CORE_SOURCE_ROOT = join(SOURCE_ROOT, '..', 'packages', 'rafa', 'src');

/** The clock and version every store here is logged under. */
const OPENED = { appliedBy: '0.25.0', now: () => new Date('2026-09-29T10:00:00.000Z') };

/** The pair every merged table carries, in index order. */
const ORIGIN_COLUMNS = ['origin_store', 'origin_seq'];

/** The condition the origin index covers, as `row-origins` spells it. */
const ORIGIN_INDEX_WHERE = 'WHERE origin_store IS NOT NULL';

/** One index of a table, as the store describes it. */
interface LiveIndex {
  readonly name: string;
  readonly unique: boolean;
  readonly partial: boolean;
  readonly columns: readonly string[];
  readonly sql: string | null;
}

/** One table of a store: its columns and its indexes. */
interface LiveTable {
  readonly columns: readonly string[];
  readonly indexes: readonly LiveIndex[];
}

/** A store's tables by name, without SQLite's own. */
type LiveSchema = Readonly<Record<string, LiveTable>>;

let planted = 0;

/** A store brought through `migrations` under a path of its own, handed to `use`. */
function withStore<T>(migrations: readonly SqliteMigration[], use: (db: Database) => T): T {
  planted += 1;
  const path = join(scope, `${String(planted)}.sqlite`);
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { ...OPENED, migrations });
    return use(db);
  } finally {
    db.close();
  }
}

/** The indexes of `table`, with their columns in order and the SQL that made them. */
function indexesOf(db: Database, table: string): LiveIndex[] {
  const listed = db
    .query<{ name: string; unique: number; partial: number }, []>(`PRAGMA index_list(${table})`)
    .all();
  return listed.map(({ name, unique, partial }) => ({
    name,
    unique: unique === 1,
    partial: partial === 1,
    columns: db
      .query<{ seqno: number; name: string | null }, []>(`PRAGMA index_info(${name})`)
      .all()
      .sort((left, right) => left.seqno - right.seqno)
      .map((column) => column.name ?? '<expression>'),
    sql: db
      .query<{ sql: string | null }, [string]>('SELECT sql FROM sqlite_master WHERE type = \'index\' AND name = ?')
      .get(name)?.sql ?? null,
  }));
}

/** Every table of the store open on `db`, with its columns and indexes. */
function liveSchema(db: Database): LiveSchema {
  const tables = db
    .query<{ name: string }, []>('SELECT name FROM sqlite_master WHERE type = \'table\' AND name NOT LIKE \'sqlite_%\'')
    .all()
    .map(({ name }) => name);
  return Object.fromEntries(tables.map((table) => [table, {
    columns: db
      .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
      .all()
      .map(({ name }) => name),
    indexes: indexesOf(db, table),
  }]));
}

/** Whether `index` is the partial unique index `row-origins` gives a merged table. */
function isOriginIndex(index: LiveIndex): boolean {
  const where = (index.sql ?? '').replaceAll(/\s+/g, ' ').trim();
  return index.unique
    && index.partial
    && index.columns.join(',') === ORIGIN_COLUMNS.join(',')
    && where.endsWith(ORIGIN_INDEX_WHERE);
}

/** What is wrong with one merged table's entry against the table it names. */
function mergedTableFaults(name: string, table: LiveTable, rule: MergeRule): string[] {
  if (rule.scope === 'local') return [];

  const has = new Set(table.columns);
  const missingOrigin = ORIGIN_COLUMNS
    .filter((column) => !has.has(column))
    .map((column) => `${name}: merged without ${column}`);
  const index = table.indexes.some(isOriginIndex)
    ? []
    : [`${name}: merged without a unique index on (origin_store, origin_seq) ${ORIGIN_INDEX_WHERE}`];
  const identity = rule.identity
    .filter((column) => !has.has(column))
    .map((column) => `${name}: identity column ${column} is not a column`);
  const edited = Object.keys(rule.edited)
    .filter((column) => !has.has(column))
    .map((column) => `${name}: edited column ${column} is not a column`);
  return [...missingOrigin, ...index, ...identity, ...edited];
}

/** Every way `schema` and `rules` disagree, one line each, sorted. */
function schemaFaults(schema: LiveSchema, rules: Readonly<Record<string, MergeRule>>): string[] {
  const fromSchema = Object.entries(schema).flatMap(([name, table]) => {
    const rule = rules[name];
    return rule === undefined
      ? [`${name}: no MERGE_RULES entry`]
      : mergedTableFaults(name, table, rule);
  });
  const fromRules = Object.keys(rules)
    .filter((name) => !Object.hasOwn(schema, name))
    .map((name) => `${name}: MERGE_RULES entry with no table`);
  return [...fromSchema, ...fromRules].sort();
}

/** Every column a quotable entry reads, with what it reads it for. */
function columnsRead(entry: QuotableTable): { readonly role: string; readonly column: string }[] {
  return [
    ...entry.columns.map((column) => ({ role: 'quoted', column })),
    { role: 'date', column: entry.dateColumn },
    ...(entry.skip === undefined
      ? []
      : [{ role: 'skip', column: entry.skip.column }]),
  ];
}

/** What is wrong with one merged table's registry entry against the table it names. */
function entryFaults(name: string, table: LiveTable | undefined, entry: QuotableEntry): string[] {
  if (!entry.quotable) {
    return entry.reason.trim() === ''
      ? [`${name}: unquotable with a blank reason`]
      : [];
  }

  const has = new Set(table?.columns);
  return columnsRead(entry)
    .filter(({ column }) => !has.has(column))
    .map(({ role, column }) => `${name}: ${role} column ${column} is not a column`);
}

/** Every way `registry` disagrees with `rules` and `schema`, one line each, sorted. */
function registryFaults(
  schema: LiveSchema,
  rules: Readonly<Record<string, MergeRule>>,
  registry: Readonly<Record<string, QuotableEntry>>,
): string[] {
  const merged = Object.keys(rules).filter((name) => rules[name]?.scope === 'merged');
  const fromRules = merged
    .filter((name) => !Object.hasOwn(registry, name))
    .map((name) => `${name}: merged with no QUOTABLE_ROWS entry`);
  const fromRegistry = Object.entries(registry).flatMap(([name, entry]) => (merged.includes(name)
    ? entryFaults(name, schema[name], entry)
    : [`${name}: QUOTABLE_ROWS entry with no merged table`]));
  return [...fromRules, ...fromRegistry].sort();
}

/** Every column a quotable entry reads that `rules` lets an edit change, one line each, sorted. */
function staleCopyFaults(
  rules: Readonly<Record<string, MergeRule>>,
  registry: Readonly<Record<string, QuotableEntry>>,
): string[] {
  return Object.entries(registry).flatMap(([name, entry]) => {
    const rule = rules[name];
    if (!entry.quotable || rule?.scope !== 'merged') return [];
    return columnsRead(entry)
      .filter(({ column }) => Object.hasOwn(rule.edited, column))
      .map(({ role, column }) => `${name}: ${role} column ${column} is an edited column, so a copied row of an index build would go stale`);
  })
    .sort();
}

/** One production edit found in source. */
interface FoundEdit {
  readonly file: string;
  readonly table: string;
  readonly column: string;
}

/** What a source scan found: the edits it read, and the ones it could not. */
interface ScannedEdits {
  readonly edits: readonly FoundEdit[];
  readonly unreadable: readonly string[];
}

/** An `UPDATE`, its table, and the rest of its statement up to a quote or `;`. */
const UPDATE_STATEMENT = /\bUPDATE\s+([a-z_]\w*|\$\{[^}]*\})([^`'";]*)/g;

/** The `SET` clause of an `UPDATE`'s rest, up to its `WHERE`, `FROM` or `RETURNING`. */
const SET_CLAUSE = /^\s+SET\s+([\s\S]*?)(?:\s+(?:WHERE|FROM|RETURNING)\b|$)/;

/** One `SET` assignment's column. */
const ASSIGNED_COLUMN = /^\s*([a-z_]\w*)\s*=/;

/** An upsert's edit, whose table the scan does not read. */
const UPSERT_EDIT = /\bDO\s+UPDATE\b/g;

/** Every edit `source` makes, read as the module note says. */
function editsIn(file: string, source: string): ScannedEdits {
  const statements = [...source.matchAll(UPDATE_STATEMENT)].map((match) => {
    const table = match[1] ?? '';
    const assignments = SET_CLAUSE.exec(match[2] ?? '')?.[1] ?? '';
    const columns = assignments.split(',').flatMap((part) => {
      const column = ASSIGNED_COLUMN.exec(part)?.[1];
      return column === undefined
        ? []
        : [column];
    });
    return { table, columns, text: match[0].trim() };
  });
  const readable = statements.filter(({ table, columns }) => !table.startsWith('$') && columns.length > 0);
  const unreadable = [
    ...statements.filter((statement) => !readable.includes(statement)).map(({ text }) => `${file}: ${text}`),
    ...[...source.matchAll(UPSERT_EDIT)].map((match) => `${file}: ${match[0]}`),
  ];
  return {
    edits: readable.flatMap(({ table, columns }) => columns.map((column) => ({ file, table, column }))),
    unreadable,
  };
}

/** Every edit with no rule, and every edit the scan could not read, one line each, sorted. */
function editFaults(scanned: ScannedEdits, rules: Readonly<Record<string, MergeRule>>): string[] {
  const unruled = scanned.edits.flatMap(({ file, table, column }) => {
    const rule = rules[table];
    if (rule === undefined) return [`${file}: UPDATE ${table} has no MERGE_RULES entry`];
    if (rule.scope === 'local' || Object.hasOwn(rule.edited, column)) return [];
    return [`${file}: UPDATE ${table} SET ${column} has no rule`];
  });
  const unread = scanned.unreadable.map((text) => `unreadable edit in ${text}`);
  return [...unruled, ...unread].sort();
}

/** Every production module under the root's `src/` and core's, each relative to its own, and its source. */
function productionSources(): { readonly file: string; readonly source: string }[] {
  return [SOURCE_ROOT, CORE_SOURCE_ROOT].flatMap((root) => [...new Bun.Glob('**/*.ts').scanSync({ cwd: root })]
    .filter((file) => !file.endsWith('.test.ts'))
    .sort()
    .map((file) => ({ file, source: readFileSync(join(root, file), 'utf8') })));
}

/** The edits every production module makes, read from source. */
function productionEdits(): ScannedEdits {
  const scans = productionSources().map(({ file, source }) => editsIn(file, source));
  return {
    edits: scans.flatMap(({ edits }) => edits),
    unreadable: scans.flatMap(({ unreadable }) => unreadable),
  };
}

/** A scratch migration adding the table `scratch_notes` with `columns` and then `extra`. */
function scratchTable(columns: string, extra = ''): SqliteMigration {
  return {
    id: 'scratch-notes',
    breaks: [],
    sql: `CREATE TABLE scratch_notes (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, note TEXT${columns});${extra}`,
  };
}

/** The origin pair's columns, as `row-origins` adds them. */
const WITH_ORIGIN = ', origin_store TEXT, origin_seq INTEGER';

/** The origin index `row-origins` gives each merged table, for `scratch_notes`. */
const ORIGIN_INDEX = `
  CREATE UNIQUE INDEX scratch_notes_by_origin
    ON scratch_notes (origin_store, origin_seq)
    WHERE origin_store IS NOT NULL;`;

/** The registry with `scratch_notes` merged by `id`, never edited. */
const WITH_SCRATCH: Readonly<Record<string, MergeRule>> = {
  ...MERGE_RULES,
  scratch_notes: { scope: 'merged', identity: ['id'], edited: {} },
};

/** The faults of a store brought through every migration and then `scratch`. */
function scratchFaults(scratch: SqliteMigration, rules: Readonly<Record<string, MergeRule>>): string[] {
  return withStore([...SQLITE_MIGRATIONS, scratch], (db) => schemaFaults(liveSchema(db), rules));
}

describe('MERGE_RULES against the schema every migration builds', () => {
  const schema = withStore(SQLITE_MIGRATIONS, liveSchema);

  it('reads the twenty-eight tables the migrations create', () => {
    expect(Object.keys(schema).sort()).toEqual([
      'blockers', 'bug_routes', 'calibrations', 'changes', 'commits', 'consultations', 'devices', 'dispatches', 'findings', 'held_rows', 'hub_adoption',
      'merge_conflicts', 'merges', 'out_of_scope_bugs', 'plan_ci', 'preflight', 'public_refs', 'push_held', 'reading_supersedes', 'report_absences',
      'schema_migrations', 'sessions', 'skill_invocations', 'stale_docs', 'store_devices', 'store_meta', 'store_replaced', 'task_reports',
    ]);
  });

  it('gives every table an entry, and every merged table its origin pair, its index and its columns', () => {
    expect(schemaFaults(schema, MERGE_RULES)).toEqual([]);
  });

  it('merges exactly the tables every production insert stamps an origin on', () => {
    const merged = Object.entries(MERGE_RULES)
      .filter(([, rule]) => rule.scope === 'merged')
      .map(([name]) => name);

    expect(merged.sort()).toEqual([...ORIGIN_TABLES].sort());
  });

  it('fails on a scratch migration adding a table with no entry (control)', () => {
    expect(scratchFaults(scratchTable(WITH_ORIGIN, ORIGIN_INDEX), MERGE_RULES))
      .toEqual(['scratch_notes: no MERGE_RULES entry']);
  });

  it('passes the same scratch table once it has its entry (control)', () => {
    expect(scratchFaults(scratchTable(WITH_ORIGIN, ORIGIN_INDEX), WITH_SCRATCH)).toEqual([]);
  });

  it('fails on a merged table without either origin column or its index (control)', () => {
    expect(scratchFaults(scratchTable(''), WITH_SCRATCH)).toEqual([
      `scratch_notes: merged without a unique index on (origin_store, origin_seq) ${ORIGIN_INDEX_WHERE}`,
      'scratch_notes: merged without origin_seq',
      'scratch_notes: merged without origin_store',
    ]);
  });

  it('fails on a merged table with both origin columns and no index over them (control)', () => {
    expect(scratchFaults(scratchTable(WITH_ORIGIN), WITH_SCRATCH)).toEqual([
      `scratch_notes: merged without a unique index on (origin_store, origin_seq) ${ORIGIN_INDEX_WHERE}`,
    ]);
  });

  it('fails on an origin index that is unique but not partial (control)', () => {
    const whole = '\n  CREATE UNIQUE INDEX scratch_notes_by_origin ON scratch_notes (origin_store, origin_seq);';

    expect(scratchFaults(scratchTable(WITH_ORIGIN, whole), WITH_SCRATCH)).toEqual([
      `scratch_notes: merged without a unique index on (origin_store, origin_seq) ${ORIGIN_INDEX_WHERE}`,
    ]);
  });

  it('fails on an origin index that is partial but not unique (control)', () => {
    const plain = ORIGIN_INDEX.replace('CREATE UNIQUE INDEX', 'CREATE INDEX');

    expect(scratchFaults(scratchTable(WITH_ORIGIN, plain), WITH_SCRATCH)).toEqual([
      `scratch_notes: merged without a unique index on (origin_store, origin_seq) ${ORIGIN_INDEX_WHERE}`,
    ]);
  });

  it('fails on an entry naming an identity or edited column the table lacks (control)', () => {
    const rules = {
      ...MERGE_RULES,
      scratch_notes: { scope: 'merged', identity: ['uuid'], edited: { status: SET_ONCE } },
    } as const;

    expect(scratchFaults(scratchTable(WITH_ORIGIN, ORIGIN_INDEX), rules)).toEqual([
      'scratch_notes: edited column status is not a column',
      'scratch_notes: identity column uuid is not a column',
    ]);
  });

  it('fails on an entry whose table no migration creates (control)', () => {
    const rules = { ...MERGE_RULES, ref_links: { scope: 'local' } } as const;

    expect(schemaFaults(schema, rules)).toEqual(['ref_links: MERGE_RULES entry with no table']);
  });
});

describe('MERGE_RULES against every production edit under src/', () => {
  const scanned = productionEdits();

  it('reads every source module under the root\'s src/ and core\'s', () => {
    const files = productionSources().map(({ file }) => file);

    expect(files).toContain('effort/store/tracker-refs.ts');
    expect(files).toContain('rafa.ts');
  });

  it('finds the edits production modules make, a filing, the two edits of a merge, a held row listed again, the new generation a write rotates in, the identity and new generation a rebuild carries and the fresh generation it spoils a carry-less parallel row with, and each has a rule', () => {
    expect(scanned.edits).toEqual([
      { file: 'effort/store/merge-commit-gaps.ts', table: 'commits', column: 'row_json' },
      { file: 'effort/store/merge-conflicts.ts', table: 'findings', column: 'tracker_ref' },
      { file: 'effort/store/push-held.ts', table: 'push_held', column: 'origin_store' },
      { file: 'effort/store/push-held.ts', table: 'push_held', column: 'origin_seq' },
      { file: 'effort/store/push-held.ts', table: 'push_held', column: 'ref' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'generation' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'generation' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'file_dev' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'file_ino' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'generation' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'file_dev' },
      { file: 'effort/store/store-meta.ts', table: 'store_meta', column: 'file_ino' },
      { file: 'effort/store/tracker-refs.ts', table: 'findings', column: 'tracker_ref' },
    ]);
    expect(editFaults(scanned, MERGE_RULES)).toEqual([]);
  });

  it('fails on a planted edit of a merged column with no rule (control)', () => {
    const planted = editsIn('planted.ts', 'const SQL = \'UPDATE findings SET outcome = ? WHERE seq = ?\';');

    expect(editFaults(planted, MERGE_RULES)).toEqual(['planted.ts: UPDATE findings SET outcome has no rule']);
  });

  it('reads every column of a planted edit that sets two (control)', () => {
    const source = 'const SQL = `UPDATE findings\n  SET tracker_ref = ?,\n      outcome = ?\n  WHERE seq = ?`;';

    expect(editFaults(editsIn('planted.ts', source), MERGE_RULES))
      .toEqual(['planted.ts: UPDATE findings SET outcome has no rule']);
  });

  it('fails on a planted edit of a table with no entry (control)', () => {
    const planted = editsIn('planted.ts', 'const SQL = \'UPDATE scratch_notes SET note = ?\';');

    expect(editFaults(planted, MERGE_RULES)).toEqual(['planted.ts: UPDATE scratch_notes has no MERGE_RULES entry']);
  });

  it('passes a planted edit of a local table (control)', () => {
    const planted = editsIn('planted.ts', 'const SQL = \'UPDATE merges SET rows_added = ? WHERE id = ?\';');

    expect(planted.edits).toEqual([{ file: 'planted.ts', table: 'merges', column: 'rows_added' }]);
    expect(editFaults(planted, MERGE_RULES)).toEqual([]);
  });

  it('fails on an edit whose table or columns it cannot read, and on an upsert (control)', () => {
    const source = [
      'const A = `UPDATE ${table} SET note = ?`;',
      'const B = `INSERT INTO findings (id) VALUES (?) ON CONFLICT (id) DO UPDATE SET outcome = excluded.outcome`;',
    ].join('\n');

    expect(editFaults(editsIn('planted.ts', source), MERGE_RULES)).toEqual([
      'unreadable edit in planted.ts: DO UPDATE',
      'unreadable edit in planted.ts: UPDATE ${table} SET note = ?',
    ]);
  });
});

/** `QUOTABLE_ROWS` with `scratch_notes` entered as `entry`. */
function withScratchEntry(entry: QuotableEntry): Readonly<Record<string, QuotableEntry>> {
  return { ...QUOTABLE_ROWS, scratch_notes: entry };
}

/** A quotable entry for `scratch_notes`, naming only columns it has. */
const SCRATCH_QUOTED: QuotableEntry = {
  quotable: true,
  columns: ['note'],
  kind: 'note',
  dateColumn: 'id',
  skip: { column: 'seq', value: 1 },
};

/** The registry faults of a store brought through every migration and then the scratch table. */
function scratchRegistryFaults(registry: Readonly<Record<string, QuotableEntry>>): string[] {
  return withStore(
    [...SQLITE_MIGRATIONS, scratchTable(WITH_ORIGIN, ORIGIN_INDEX)],
    (db) => registryFaults(liveSchema(db), WITH_SCRATCH, registry),
  );
}

describe('QUOTABLE_ROWS against MERGE_RULES and the schema every migration builds', () => {
  const schema = withStore(SQLITE_MIGRATIONS, liveSchema);

  it('fails on a merged scratch table with no entry (control)', () => {
    expect(scratchRegistryFaults(QUOTABLE_ROWS)).toEqual(['scratch_notes: merged with no QUOTABLE_ROWS entry']);
  });

  it('passes the same scratch table once it has its entry (control)', () => {
    expect(scratchRegistryFaults(withScratchEntry(SCRATCH_QUOTED))).toEqual([]);
  });

  it('fails on an entry with no merged table, a local one or one no migration creates (control)', () => {
    const registry = {
      ...QUOTABLE_ROWS,
      merges: { quotable: false, reason: 'Local.' },
      ref_links: { quotable: false, reason: 'No such table.' },
    } as const;

    expect(registryFaults(schema, MERGE_RULES, registry)).toEqual([
      'merges: QUOTABLE_ROWS entry with no merged table',
      'ref_links: QUOTABLE_ROWS entry with no merged table',
    ]);
  });

  it('fails on an entry naming a quoted, date or skip column its table lacks (control)', () => {
    const registry = withScratchEntry({
      quotable: true,
      columns: ['note', 'body'],
      kind: 'note',
      dateColumn: 'collected_at',
      skip: { column: 'security', value: 1 },
    });

    expect(scratchRegistryFaults(registry)).toEqual([
      'scratch_notes: date column collected_at is not a column',
      'scratch_notes: quoted column body is not a column',
      'scratch_notes: skip column security is not a column',
    ]);
  });

  it('fails on an unquotable entry whose reason is blank (control)', () => {
    expect(scratchRegistryFaults(withScratchEntry({ quotable: false, reason: ' \n\t' })))
      .toEqual(['scratch_notes: unquotable with a blank reason']);
  });

  it('fails on a quoted, date or skip column that is an edited column, and on no other edited one (control)', () => {
    const rules: Readonly<Record<string, MergeRule>> = {
      ...MERGE_RULES,
      scratch_notes: {
        scope: 'merged',
        identity: ['id'],
        edited: { note: SET_ONCE, id: SET_ONCE, seq: SET_ONCE, origin_seq: SET_ONCE },
      },
    };

    expect(staleCopyFaults(rules, withScratchEntry(SCRATCH_QUOTED))).toEqual([
      'scratch_notes: date column id is an edited column, so a copied row of an index build would go stale',
      'scratch_notes: quoted column note is an edited column, so a copied row of an index build would go stale',
      'scratch_notes: skip column seq is an edited column, so a copied row of an index build would go stale',
    ]);
  });

  it('reads no quoted, date or skip column of a quotable table that is an edited column', () => {
    expect(staleCopyFaults(MERGE_RULES, QUOTABLE_ROWS)).toEqual([]);
  });

  it('gives every merged table an entry and no other, a reason to each unquoted one and a real column to each quoted one', () => {
    expect(registryFaults(schema, MERGE_RULES, QUOTABLE_ROWS)).toEqual([]);
  });
});
