/**
 * `ROW_SCOPE` against the schema every migration builds and the merged
 * tables of `MERGE_RULES`.
 *
 * The schema is read from a real store under `tmpdir()`, brought through
 * `bringForward` with the migrations as its seam, so a scratch migration
 * is added to that one store and never to `SQLITE_MIGRATIONS`. Each check
 * has a planted control beside it that makes it fail, so a clean reading
 * of the real schema cannot come from a check that finds nothing.
 *
 * Three faults are read: a merged table with no entry, an entry naming no
 * merged table, and an entry naming a column its table lacks. The field a
 * `branches` or `commits` entry names sits inside a JSON column, where no
 * schema shows it. The type of a session's row holds the first name; the
 * second is compared as text.
 */
import type { MergeRule } from '@open-tomato/rafa/store/merge-rules';
import type { SqliteMigration } from '@open-tomato/rafa/store/migrations';
import type { RowScope } from '@open-tomato/rafa/store/row-scope';
import type { SessionStats } from '@open-tomato/rafa/store/session-row-types';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { bringForward } from '@open-tomato/rafa/store/bring-forward';
import { MERGE_RULES } from '@open-tomato/rafa/store/merge-rules';
import { SQLITE_MIGRATIONS } from '@open-tomato/rafa/store/migrations';
import { ROW_SCOPE } from '@open-tomato/rafa/store/row-scope';

import { SWEEP_TIMEOUT } from '../../../sweep-timeout.js';

setDefaultTimeout(SWEEP_TIMEOUT);

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-row-scope-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** The clock and version every store here is logged under. */
const OPENED = { appliedBy: '0.25.0', now: () => new Date('2026-12-27T10:00:00.000Z') };

/** A store's tables with their column names. */
type Columns = Readonly<Record<string, readonly string[]>>;

/** The merge rules as the sweep reads them. */
type Rules = Readonly<Record<string, MergeRule>>;

/** The registry as the sweep reads it. */
type Registry = Readonly<Record<string, RowScope>>;

let planted = 0;

/** The columns of every table of a store brought through `SQLITE_MIGRATIONS` and then `extra`. */
function columnsAfter(extra: readonly SqliteMigration[]): Columns {
  planted += 1;
  const path = join(scope, `${String(planted)}.sqlite`);
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { ...OPENED, migrations: [...SQLITE_MIGRATIONS, ...extra] });
    const tables = db
      .query<{ name: string }, []>('SELECT name FROM sqlite_master WHERE type = \'table\' AND name NOT LIKE \'sqlite_%\'')
      .all()
      .map(({ name }) => name);
    return Object.fromEntries(tables.map((table) => [table, db
      .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
      .all()
      .map(({ name }) => name)]));
  } finally {
    db.close();
  }
}

/** Every column of its own table `entry` names. */
function columnsNamed(entry: RowScope): readonly string[] {
  switch (entry.by) {
    case 'branches':
    case 'commit':
    case 'commits':
    case 'session':
      return [entry.column];
    case 'reading':
      return [entry.tableColumn, entry.keyColumn];
    case 'always':
    case 'never':
      return [];
  }
}

/** Every way `registry`, the merged tables of `rules` and the store's `columns` disagree, one line each, sorted. */
function scopeFaults(columns: Columns, registry: Registry, rules: Rules): string[] {
  const isMerged = (name: string): boolean => Object.hasOwn(columns, name) && rules[name]?.scope === 'merged';
  const unlisted = Object.keys(columns)
    .filter((name) => isMerged(name) && !Object.hasOwn(registry, name))
    .map((name) => `${name}: merged with no ROW_SCOPE entry`);
  const listed = Object.entries(registry).flatMap(([name, entry]) => {
    if (!isMerged(name)) return [`${name}: ROW_SCOPE entry with no merged table`];
    return columnsNamed(entry)
      .filter((column) => !(columns[name] ?? []).includes(column))
      .map((column) => `${name}: ROW_SCOPE column ${column} is not a column`);
  });
  return [...unlisted, ...listed].sort();
}

/** A scratch migration adding the table `scratch_notes`, which names a session. */
const SCRATCH_NOTES: SqliteMigration = {
  id: 'scratch-notes',
  breaks: [],
  sql: 'CREATE TABLE scratch_notes (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, session_id TEXT, origin_store TEXT, origin_seq INTEGER);',
};

/** The rules with `scratch_notes` merged by `id`. */
const WITH_SCRATCH: Rules = {
  ...MERGE_RULES,
  scratch_notes: { scope: 'merged', identity: ['id'], edited: {} },
};

describe('ROW_SCOPE against the schema every migration builds', () => {
  const columns = columnsAfter([]);
  const withNotes = columnsAfter([SCRATCH_NOTES]);

  it('fails on a merged table with no entry (control)', () => {
    expect(scopeFaults(withNotes, ROW_SCOPE, WITH_SCRATCH))
      .toEqual(['scratch_notes: merged with no ROW_SCOPE entry']);
  });

  it('passes the same table once it has its entry (control)', () => {
    const registry: Registry = { ...ROW_SCOPE, scratch_notes: { by: 'session', column: 'session_id' } };

    expect(scopeFaults(withNotes, registry, WITH_SCRATCH)).toEqual([]);
  });

  it('passes a local table with no entry (control)', () => {
    const rules: Rules = { ...MERGE_RULES, scratch_notes: { scope: 'local' } };

    expect(scopeFaults(withNotes, ROW_SCOPE, rules)).toEqual([]);
  });

  it('fails on an entry whose table no migration creates (control)', () => {
    const registry: Registry = { ...ROW_SCOPE, scratch_notes: { by: 'always' } };

    expect(scopeFaults(columns, registry, WITH_SCRATCH))
      .toEqual(['scratch_notes: ROW_SCOPE entry with no merged table']);
  });

  it('fails on an entry naming a local table (control)', () => {
    const registry: Registry = { ...ROW_SCOPE, push_held: { by: 'never' } };

    expect(scopeFaults(columns, registry, MERGE_RULES))
      .toEqual(['push_held: ROW_SCOPE entry with no merged table']);
  });

  it.each<[string, RowScope, readonly string[]]>([
    ['branches', { by: 'branches', column: 'row', field: 'gitBranchCounts' }, ['row']],
    ['commit', { by: 'commit', column: 'oid' }, ['oid']],
    ['commits', { by: 'commits', column: 'shas', field: 'sha' }, ['shas']],
    ['session', { by: 'session', column: 'session' }, ['session']],
    ['reading', { by: 'reading', tableColumn: 'reading_table', keyColumn: 'reading_key' }, ['reading_key', 'reading_table']],
  ])('fails on a %s entry naming a column its table lacks (control)', (_by, entry, missing) => {
    expect(scopeFaults(withNotes, { ...ROW_SCOPE, scratch_notes: entry }, WITH_SCRATCH))
      .toEqual(missing.map((column) => `scratch_notes: ROW_SCOPE column ${column} is not a column`));
  });

  it('gives every merged table an entry whose columns it holds, and no other table one', () => {
    expect(scopeFaults(columns, ROW_SCOPE, MERGE_RULES)).toEqual([]);
  });
});

describe('what ROW_SCOPE declares', () => {
  /** The tables whose entry is found by `by`, sorted. */
  const tablesBy = (by: RowScope['by']): string[] => Object.entries(ROW_SCOPE)
    .filter(([, entry]) => entry.by === by)
    .map(([name]) => name)
    .sort();

  it('never shares a row of preflight alone, and always shares one of devices, plan_ci and store_devices', () => {
    expect(tablesBy('never')).toEqual(['preflight']);
    expect(tablesBy('always')).toEqual(['devices', 'plan_ci', 'store_devices']);
  });

  it('ties eleven tables to the session they name', () => {
    expect(tablesBy('session')).toEqual([
      'blockers', 'bug_routes', 'changes', 'consultations', 'dispatches', 'findings', 'out_of_scope_bugs', 'report_absences',
      'skill_invocations', 'stale_docs', 'task_reports',
    ]);
  });

  it('reads a session\'s branches, a commit\'s sha, a calibration\'s mismatched shas and a supersede\'s superseded reading', () => {
    const branches: keyof SessionStats = 'gitBranchCounts';

    expect(ROW_SCOPE['sessions']).toEqual({ by: 'branches', column: 'row_json', field: branches });
    expect(ROW_SCOPE['commits']).toEqual({ by: 'commit', column: 'sha' });
    expect(ROW_SCOPE['calibrations']).toEqual({ by: 'commits', column: 'worst_mismatches', field: 'sha' });
    expect(ROW_SCOPE['reading_supersedes'])
      .toEqual({ by: 'reading', tableColumn: 'table_name', keyColumn: 'superseded_key' });
  });
});
