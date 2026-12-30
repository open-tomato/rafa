/**
 * Tests for the dispatch writer, its reader, and the migration that
 * creates their table.
 *
 * Every store sits under a fresh temporary repo root, and the disk is
 * real. Every reading of the table goes through `bun:sqlite` directly and
 * never through the module, save in the reader's own cases, so the
 * columns and the one-row-per-session rule are spelled here rather than
 * read off the code under test. Each write is built the way the loop
 * builds one: the declaration is `parseTaskDeclaration`'s answer over a
 * task line a plan could write, and the flags are what
 * `resolveDeclarationFlags` answered for it.
 *
 * The merge case mints two stores of one project and merges one's file
 * into the other's, reading no git and running as an installed runtime.
 *
 * Each refusal sits beside the write it was varied from, which the store
 * takes, so a writer refusing everything reddens.
 */
import type { DispatchWrite } from './dispatches.js';
import type { MergeResult } from './merge-store.js';
import type { RuntimeIdentity } from '../../core/runtime/index.js';

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { parseTaskDeclaration, resolveDeclarationFlags } from '../../core/plan/index.js';

import { countRunsAfter, readSessionAgents, readSessionBudgets, writeDispatch } from './dispatches.js';
import { mergeStore } from './merge-store.js';
import { LEGACY_GATE_OPEN } from './migrations.js';
import {
  migrateSchema,
  SQLITE_MIGRATIONS,
  sqliteStorePath,
  withSqliteStore,
} from './sqlite.js';

/** A dispatch row as the table holds it. */
interface StoredDispatch {
  seq: number;
  session_id: string;
  plan_stub: string | null;
  task_line: string;
  declaration: string | null;
  agent: string | null;
  model: string | null;
  effort: string | null;
  budget_usd: number | null;
  tools: string | null;
  flags: string;
  collected_at: string;
  resolver: string | null;
  skills_offered: string | null;
  lessons_offered: string | null;
  origin_store: string | null;
  origin_seq: number | null;
  run_id: string | null;
}

/** The table's columns, in order. */
const COLUMNS = [
  'seq',
  'session_id',
  'plan_stub',
  'task_line',
  'declaration',
  'agent',
  'model',
  'effort',
  'budget_usd',
  'tools',
  'flags',
  'collected_at',
  'resolver',
  'skills_offered',
  'lessons_offered',
  'origin_store',
  'origin_seq',
  'run_id',
];

/** Every table a store at the last version holds, by name. */
const TABLES = [
  'blockers',
  'bug_routes',
  'calibrations',
  'changes',
  'commits',
  'consultations',
  'devices',
  'dispatches',
  'findings',
  'held_rows',
  'hub_adoption',
  'merge_conflicts',
  'merges',
  'out_of_scope_bugs',
  'plan_ci',
  'preflight',
  'public_refs',
  'push_held',
  'reading_supersedes',
  'report_absences',
  'schema_migrations',
  'sessions',
  'skill_invocations',
  'stale_docs',
  'store_devices',
  'store_meta',
  'store_replaced',
  'task_reports',
];

/** The time every write here is stamped with. */
const WRITTEN_AT = '2026-09-15T12:00:00.000Z';

/** The clock every write here reads. */
const CLOCK = { now: () => new Date(WRITTEN_AT) };

/** The plan every write here is dispatched under. */
const STUB = 'phase-1-installable';

/** A task line declaring every recognised key, `skills` among them, which has no column. */
const FULL_LINE = 'Add the module  {agent=loop-implementer model=opus effort=high budget=0.5 tools=Read,Bash skills=bun-testing}';

/** A lone high surrogate, built from its code unit. */
const LONE_HIGH = String.fromCharCode(0xd800);

const tempBase = mkdtempSync(join(tmpdir(), 'rafa-dispatches-'));
let planted = 0;

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A new repo root under {@link tempBase}, not yet created. */
function freshRoot(name: string): string {
  planted += 1;
  return join(tempBase, `${planted}-${name}`);
}

/** Every row a query answers over the store under `root`, opened read-only. */
function rawQuery<T>(root: string, sql: string, ...params: string[]): T[] {
  const db = new Database(sqliteStorePath(root), { readonly: true });
  try {
    return db.query<T, string[]>(sql).all(...params);
  } finally {
    db.close();
  }
}

/** Every dispatch row under `root`, in append order. */
function rowsOf(root: string): StoredDispatch[] {
  return rawQuery<StoredDispatch>(root, 'SELECT * FROM dispatches ORDER BY seq');
}

/** Every table under `root`, by name. */
function tablesOf(root: string): string[] {
  const tables = rawQuery<{ name: string }>(root, 'SELECT name FROM sqlite_master WHERE type = ? ORDER BY name', 'table');
  return tables.map(({ name }) => name);
}

/**
 * The write the loop makes for `sessionId` dispatched on `line`: its text,
 * its declaration, and the flags it resolves to when no agent definition
 * declares an effort.
 */
function writeOf(sessionId: string, line: string, planStub: string | null = STUB): DispatchWrite {
  const { text, declaration } = parseTaskDeclaration(line);
  return {
    sessionId,
    planStub,
    taskLine: text,
    declaration,
    flags: resolveDeclarationFlags(declaration, () => false).args,
  };
}

describe('the dispatches table', () => {
  it('is created with its columns, in order, at the last version', () => {
    const root = freshRoot('columns');

    const result = writeDispatch(root, writeOf('s-1', 'Do it  {effort=low}'), CLOCK);

    expect(result).toEqual({ path: sqliteStorePath(root), appended: 1, skipped: 0 });
    expect(result.path.startsWith(`${tempBase}/`)).toBe(true);
    const columns = rawQuery<{ name: string }>(root, 'SELECT name FROM pragma_table_info(?) ORDER BY cid', 'dispatches');
    expect(columns.map(({ name }) => name)).toEqual(COLUMNS);
    expect(tablesOf(root)).toEqual(TABLES);
    expect(rawQuery(root, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
  });

  it('brings a version-6 store forward, keeping the rows it holds', () => {
    const root = freshRoot('v6');
    mkdirSync(dirname(sqliteStorePath(root)), { recursive: true });
    const db = new Database(sqliteStorePath(root), { create: true, readwrite: true });
    migrateSchema(db, sqliteStorePath(root), SQLITE_MIGRATIONS.slice(0, 6));
    db.run(
      'INSERT INTO task_reports (id, session_id, task_line, status, outcome, collected_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['t-1', 's-0', 'A task', 'done', 'done', WRITTEN_AT],
    );
    db.close();

    // The control: the first six entries make every earlier table and no
    // dispatches table, so the table this write fills came from a later
    // entry, and was not added to a shipped one.
    expect(tablesOf(root)).toEqual(TABLES.filter((table) => table !== 'schema_migrations' && table !== 'dispatches' && table !== 'changes' && table !== 'skill_invocations' && table !== 'plan_ci' && table !== 'stale_docs' && table !== 'bug_routes' && table !== 'reading_supersedes' && table !== 'calibrations' && table !== 'consultations' && table !== 'devices' && table !== 'store_devices' && table !== 'store_meta' && table !== 'store_replaced' && table !== 'merges' && table !== 'merge_conflicts' && table !== 'held_rows' && table !== 'public_refs' && table !== 'push_held' && table !== 'hub_adoption'));

    writeDispatch(root, writeOf('s-1', 'Do it'), CLOCK);

    expect(rawQuery(root, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
    expect(rawQuery(root, 'SELECT id FROM task_reports')).toEqual([{ id: 't-1' }]);
    expect(rowsOf(root).map(({ session_id }) => session_id)).toEqual(['s-1']);
  });

  it('brings a version-9 store forward, reading its rows as not recorded', () => {
    const root = freshRoot('v9');
    mkdirSync(dirname(sqliteStorePath(root)), { recursive: true });
    const db = new Database(sqliteStorePath(root), { create: true, readwrite: true });
    migrateSchema(db, sqliteStorePath(root), SQLITE_MIGRATIONS.slice(0, 9));
    db.run(
      'INSERT INTO dispatches (session_id, plan_stub, task_line, flags, collected_at) VALUES (?, ?, ?, ?, ?)',
      ['s-0', STUB, 'An earlier task', '[]', WRITTEN_AT],
    );
    db.close();

    // The control: the first nine entries make the table without the
    // three columns, so they came from a later entry, as the origin
    // columns after them did.
    const before = rawQuery<{ name: string }>(root, 'SELECT name FROM pragma_table_info(?) ORDER BY cid', 'dispatches');
    expect(before.map(({ name }) => name)).toEqual(COLUMNS.slice(0, COLUMNS.indexOf('resolver')));

    writeDispatch(root, { ...writeOf('s-1', 'Do it'), resolver: 'tag', skillsOffered: ['bun-testing'], lessonsOffered: [] }, CLOCK);

    expect(rawQuery(root, 'PRAGMA user_version')).toEqual([{ user_version: LEGACY_GATE_OPEN }]);
    expect(rowsOf(root).map(({ session_id, resolver, skills_offered, lessons_offered }) => [
      session_id,
      resolver,
      skills_offered,
      lessons_offered,
    ])).toEqual([
      ['s-0', null, null, null],
      ['s-1', 'tag', '["bun-testing"]', '[]'],
    ]);
  });

  it('refuses, at the table, a resolver outside the set and an offer that is no JSON list', () => {
    const root = freshRoot('checks');
    writeDispatch(root, writeOf('s-0', 'Do it'), CLOCK);
    const db = new Database(sqliteStorePath(root), { readwrite: true });
    const insert = (sessionId: string, column: string, value: string): void => {
      db.run(
        `INSERT INTO dispatches (session_id, task_line, flags, collected_at, ${column}) VALUES (?, ?, ?, ?, ?)`,
        [sessionId, 'A task', '[]', WRITTEN_AT, value],
      );
    };
    try {
      expect(() => insert('s-1', 'resolver', 'random')).toThrow(/CHECK constraint failed/);
      expect(() => insert('s-2', 'skills_offered', '{"a":1}')).toThrow(/CHECK constraint failed/);
      expect(() => insert('s-3', 'lessons_offered', '"one"')).toThrow(/CHECK constraint failed/);

      // The control: the same inserts holding values the columns take.
      insert('s-4', 'resolver', 'none');
      insert('s-5', 'skills_offered', '[]');
      insert('s-6', 'lessons_offered', '["l-1"]');
    } finally {
      db.close();
    }
    expect(rowsOf(root).map(({ session_id }) => session_id)).toEqual(['s-0', 's-4', 's-5', 's-6']);
  });
});

describe('writeDispatch', () => {
  it('stores each declared value, and the flags that reached the CLI', () => {
    const root = freshRoot('full');

    writeDispatch(root, writeOf('s-1', FULL_LINE), CLOCK);

    expect(rowsOf(root)).toEqual([{
      seq: 1,
      session_id: 's-1',
      plan_stub: STUB,
      task_line: 'Add the module',
      declaration: '{agent=loop-implementer model=opus effort=high budget=0.5 tools=Read,Bash skills=bun-testing}',
      agent: 'loop-implementer',
      model: 'opus',
      effort: 'high',
      budget_usd: 0.5,
      tools: 'Read,Bash',
      flags: '["--agent","loop-implementer","--effort","high","--max-budget-usd","0.5"]',
      collected_at: WRITTEN_AT,
      resolver: null,
      skills_offered: null,
      lessons_offered: null,
      origin_store: null,
      origin_seq: null,
      run_id: null,
    }]);
  });

  it('stores the resolver and what was offered, in the order it was handed', () => {
    const root = freshRoot('offered');

    writeDispatch(root, {
      ...writeOf('s-1', FULL_LINE),
      resolver: 'planner',
      skillsOffered: ['bun-testing', 'api-design'],
      lessonsOffered: ['lesson-b', 'lesson-a'],
    }, CLOCK);
    writeDispatch(root, { ...writeOf('s-2', 'Do it'), resolver: 'none', skillsOffered: [], lessonsOffered: [] }, CLOCK);
    writeDispatch(root, { ...writeOf('s-3', 'Do it'), resolver: null, skillsOffered: null, lessonsOffered: null }, CLOCK);

    expect(rowsOf(root).map(({ resolver, skills_offered, lessons_offered }) => [resolver, skills_offered, lessons_offered])).toEqual([
      ['planner', '["bun-testing","api-design"]', '["lesson-b","lesson-a"]'],
      ['none', '[]', '[]'],
      [null, null, null],
    ]);
  });

  it('stores the run it was dispatched under, and NULL when that is null or left out', () => {
    const root = freshRoot('run-id');

    writeDispatch(root, { ...writeOf('s-1', 'Do it'), runId: 'run-1' }, CLOCK);
    writeDispatch(root, { ...writeOf('s-2', 'Do it'), runId: null }, CLOCK);
    writeDispatch(root, writeOf('s-3', 'Do it'), CLOCK);

    expect(rowsOf(root).map(({ session_id, run_id }) => [session_id, run_id])).toEqual([
      ['s-1', 'run-1'],
      ['s-2', null],
      ['s-3', null],
    ]);
  });

  it('stores a task with no declaration as no values and no flags', () => {
    const root = freshRoot('bare');

    writeDispatch(root, writeOf('s-1', 'Add the module', null), CLOCK);

    expect(rowsOf(root)).toEqual([{
      seq: 1,
      session_id: 's-1',
      plan_stub: null,
      task_line: 'Add the module',
      declaration: null,
      agent: null,
      model: null,
      effort: null,
      budget_usd: null,
      tools: null,
      flags: '[]',
      collected_at: WRITTEN_AT,
      resolver: null,
      skills_offered: null,
      lessons_offered: null,
      origin_store: null,
      origin_seq: null,
      run_id: null,
    }]);
  });

  it('stores a value the parser dropped as no value, keeping it in the block', () => {
    const root = freshRoot('dropped');

    writeDispatch(root, writeOf('s-1', 'Do it  {budget=$2 effort=low}'), CLOCK);

    const [row] = rowsOf(root);
    expect(row).toMatchObject({
      declaration: '{budget=$2 effort=low}',
      effort: 'low',
      budget_usd: null,
      flags: '["--effort","low"]',
    });
  });

  it('adds nothing for a session already recorded, keeping its first row', () => {
    const root = freshRoot('dedup');

    expect(writeDispatch(root, writeOf('s-1', 'Do it  {budget=1}'), CLOCK).appended).toBe(1);
    const again = writeDispatch(root, writeOf('s-1', 'Do it  {budget=2}'), CLOCK);
    const other = writeDispatch(root, writeOf('s-2', 'Do it  {budget=2}'), CLOCK);

    expect(again).toMatchObject({ appended: 0, skipped: 1 });
    expect(other).toMatchObject({ appended: 1, skipped: 0 });
    expect(rowsOf(root).map(({ session_id, budget_usd }) => [session_id, budget_usd])).toEqual([['s-1', 1], ['s-2', 2]]);
  });

  it('refuses a write it cannot store, opening nothing', () => {
    const good = writeOf('s-1', FULL_LINE);
    const declaration = good.declaration;
    if (declaration === null) throw new Error('the full line parsed to no declaration');
    const withDeclaration = (fields: Record<string, unknown>): DispatchWrite => (
      { ...good, declaration: { ...declaration, ...fields } } as unknown as DispatchWrite
    );
    const refused: readonly (readonly [string, DispatchWrite])[] = [
      ['an empty session id', { ...good, sessionId: '' }],
      ['a blank plan stub', { ...good, planStub: ' ' }],
      ['an empty run id', { ...good, runId: '' }],
      ['a blank run id', { ...good, runId: ' ' }],
      ['a run id that is no string', { ...good, runId: 7 } as unknown as DispatchWrite],
      ['a run id holding a lone surrogate', { ...good, runId: `run${LONE_HIGH}` }],
      ['a task line holding a lone surrogate', { ...good, taskLine: `Add ${LONE_HIGH}` }],
      ['no declaration field at all', { ...good, declaration: undefined } as unknown as DispatchWrite],
      ['a blank block', withDeclaration({ raw: '' })],
      ['a blank agent', withDeclaration({ agent: '' })],
      ['a zero budget', withDeclaration({ budget: 0 })],
      ['a budget that is no number', withDeclaration({ budget: '0.5' })],
      ['an infinite budget', withDeclaration({ budget: Number.POSITIVE_INFINITY })],
      ['an empty tool list', withDeclaration({ tools: [] })],
      ['a tool name holding a comma', withDeclaration({ tools: ['Read,Bash'] })],
      ['flags that are not strings', { ...good, flags: [42] } as unknown as DispatchWrite],
      ['a resolver outside the set', { ...good, resolver: 'random' } as unknown as DispatchWrite],
      ['a resolver that is no string', { ...good, resolver: 1 } as unknown as DispatchWrite],
      ['offered skills that are no list', { ...good, skillsOffered: 'bun-testing' } as unknown as DispatchWrite],
      ['an offered skill that is blank', { ...good, skillsOffered: [' '] }],
      ['an offered skill that is no string', { ...good, skillsOffered: [null] } as unknown as DispatchWrite],
      ['an offered skill named twice', { ...good, skillsOffered: ['bun-testing', 'bun-testing'] }],
      ['an offered skill holding a lone surrogate', { ...good, skillsOffered: [`a${LONE_HIGH}`] }],
      ['offered lessons that are no list', { ...good, lessonsOffered: { id: 'l-1' } } as unknown as DispatchWrite],
      ['an offered lesson that is blank', { ...good, lessonsOffered: [''] }],
      ['an offered lesson that is no string', { ...good, lessonsOffered: [7] } as unknown as DispatchWrite],
      ['an offered lesson named twice', { ...good, lessonsOffered: ['l-1', 'l-1'] }],
    ];

    for (const [label, write] of refused) {
      const root = freshRoot('refused');
      expect(() => writeDispatch(root, write, CLOCK), label).toThrow(/^effort store: dispatch write .+; nothing written$/);
      expect(existsSync(root), label).toBe(false);
    }

    // The control: the write each refusal was varied from is stored, bare
    // and with every offer field it was varied by.
    const root = freshRoot('refused-control');
    expect(writeDispatch(root, good, CLOCK).appended).toBe(1);
    const offered = { ...good, sessionId: 's-2', resolver: 'tag', skillsOffered: ['bun-testing'], lessonsOffered: ['l-1'], runId: 'run-1' } as const;
    expect(writeDispatch(root, offered, CLOCK).appended).toBe(1);
  });
});

describe('readSessionBudgets', () => {
  it('reads back the sessions dispatched with a budget, alone, in append order', () => {
    const root = freshRoot('budgets');
    writeDispatch(root, writeOf('s-1', 'Do it  {agent=doc-updater budget=0.25}'), CLOCK);
    writeDispatch(root, writeOf('s-2', 'Do it  {effort=low}'), CLOCK);
    writeDispatch(root, writeOf('s-3', 'Do it too  {budget=3}', null), CLOCK);

    expect(readSessionBudgets(root)).toEqual([
      { sessionId: 's-1', planStub: STUB, taskLine: 'Do it', budgetUsd: 0.25 },
      { sessionId: 's-3', planStub: null, taskLine: 'Do it too', budgetUsd: 3 },
    ]);
    expect(rowsOf(root)).toHaveLength(3);
  });

  it('reads none, and creates nothing, under a root with no store', () => {
    const root = freshRoot('absent');

    expect(readSessionBudgets(root)).toEqual([]);
    expect(existsSync(root)).toBe(false);
  });
});

describe('readSessionAgents', () => {
  it('reads back the sessions dispatched with an agent, alone, in append order', () => {
    const root = freshRoot('agents');
    writeDispatch(root, writeOf('s-1', 'Do it  {agent=doc-updater}'), CLOCK);
    writeDispatch(root, writeOf('s-2', 'Do it  {effort=low}'), CLOCK);
    writeDispatch(root, writeOf('s-3', 'Do it too  {agent=tdd-guide}', null), CLOCK);

    expect(readSessionAgents(root)).toEqual([
      { sessionId: 's-1', agent: 'doc-updater' },
      { sessionId: 's-3', agent: 'tdd-guide' },
    ]);
  });

  it('reads none, and creates nothing, under a root with no store', () => {
    const root = freshRoot('absent-agents');

    expect(readSessionAgents(root)).toEqual([]);
    expect(existsSync(root)).toBe(false);
  });
});

describe('countRunsAfter', () => {
  /** Stores a dispatch of `sessionId` under `runId`, collected at `at`. */
  function dispatchAt(root: string, sessionId: string, runId: string | null, at: string): void {
    writeDispatch(root, { ...writeOf(sessionId, 'Do it'), runId }, { now: () => new Date(at) });
  }

  it('refuses an instant it cannot place in time, opening nothing', () => {
    const refused: readonly unknown[] = [
      '',
      'yesterday',
      '1',
      '2026-09-15',
      '2026-09-15T12:00:00',
      '2026-13-15T12:00:00Z',
      null,
      7,
    ];

    for (const instant of refused) {
      const root = freshRoot('refused-instant');
      expect(() => countRunsAfter(root, [WRITTEN_AT, instant as string]), String(instant))
        .toThrow(/^effort store: cannot count runs after .+, not an ISO 8601 instant with Z or an offset$/);
      expect(existsSync(root), String(instant)).toBe(false);
    }

    // The control: the good instant each sat beside is taken alone.
    expect(countRunsAfter(freshRoot('taken-instant'), [WRITTEN_AT])).toEqual([0]);
  });

  it('answers a zero for each instant, and creates nothing, under a root with no store', () => {
    const root = freshRoot('absent-runs');

    expect(countRunsAfter(root, [WRITTEN_AT, '2020-01-01T00:00:00Z'])).toEqual([0, 0]);
    expect(existsSync(root)).toBe(false);
  });

  it('answers nothing for no instants', () => {
    const root = freshRoot('no-instants');
    dispatchAt(root, 's-1', 'run-1', WRITTEN_AT);

    expect(countRunsAfter(root, [])).toEqual([]);
  });

  it('counts a row naming no run as no run', () => {
    const root = freshRoot('null-runs');
    dispatchAt(root, 's-1', null, WRITTEN_AT);
    dispatchAt(root, 's-2', null, WRITTEN_AT);
    expect(countRunsAfter(root, ['2026-09-01T00:00:00Z'])).toEqual([0]);

    dispatchAt(root, 's-3', 'run-1', WRITTEN_AT);
    expect(countRunsAfter(root, ['2026-09-01T00:00:00Z'])).toEqual([1]);
  });

  it('counts two dispatches of one run once, and a second run beside it', () => {
    const root = freshRoot('one-run');
    dispatchAt(root, 's-1', 'run-1', '2026-09-15T12:00:00.000Z');
    dispatchAt(root, 's-2', 'run-1', '2026-09-15T13:00:00.000Z');
    expect(countRunsAfter(root, ['2026-09-01T00:00:00Z'])).toEqual([1]);

    dispatchAt(root, 's-3', 'run-2', '2026-09-15T14:00:00.000Z');
    expect(countRunsAfter(root, ['2026-09-01T00:00:00Z'])).toEqual([2]);
  });

  it('leaves out a dispatch at the instant itself, and counts one a millisecond later', () => {
    const root = freshRoot('at-the-instant');
    dispatchAt(root, 's-1', 'run-1', WRITTEN_AT);

    expect(countRunsAfter(root, [WRITTEN_AT, '2026-09-15T11:59:59.999Z'])).toEqual([0, 1]);
  });

  it('compares an instant with an offset by its time, not its text', () => {
    const root = freshRoot('offsets');
    dispatchAt(root, 's-1', 'run-1', WRITTEN_AT);

    // As text the first sorts before the row's 12:00Z and the second after it.
    expect(countRunsAfter(root, ['2026-09-15T08:00:00-05:00', '2026-09-15T13:00:00+02:00'])).toEqual([0, 1]);
  });

  it('answers each instant its own count, in the order they were handed', () => {
    const root = freshRoot('several');
    dispatchAt(root, 's-1', 'run-1', '2026-09-10T00:00:00.000Z');
    dispatchAt(root, 's-2', 'run-2', '2026-09-12T00:00:00.000Z');
    dispatchAt(root, 's-3', 'run-1', '2026-09-14T00:00:00.000Z');

    expect(countRunsAfter(root, [
      '2026-09-13T00:00:00Z',
      '2026-09-01T00:00:00Z',
      '2026-09-20T00:00:00Z',
      '2026-09-11T00:00:00Z',
    ])).toEqual([1, 2, 0, 2]);
  });
});

describe('a dispatch naming its run, merged into a second store', () => {
  const INSTALLED: RuntimeIdentity = { kind: 'installed', entry: '/home/u/.rafa/runtime/0.24.1/cli.js' };
  const PROJECT = { rootCommit: 'a1b2c3d4', remote: null };

  /** A root whose store is minted as `storeId`, in the one project. */
  function mintedRoot(storeId: string): string {
    const root = freshRoot(storeId);
    withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
      readProject: () => PROJECT,
      newStoreId: () => storeId,
    });
    return root;
  }

  /** Merges the store under `from` into the store under `to`. */
  function mergeInto(from: string, to: string): MergeResult {
    return mergeStore({
      path: sqliteStorePath(to),
      otherPath: sqliteStorePath(from),
      backend: 'sqlite',
      dryRun: false,
      stamp: 'run-id',
      now: () => new Date('2026-09-16T00:00:00.000Z'),
      newMergeId: () => 'merge-1',
      readProject: () => PROJECT,
      identity: INSTALLED,
      isAlive: () => false,
    });
  }

  it('arrives with its run id, and counts as a run there', () => {
    const sender = mintedRoot('store-a');
    const receiver = mintedRoot('store-b');
    writeDispatch(sender, { ...writeOf('s-1', 'Do it'), runId: 'run-1' }, CLOCK);
    writeDispatch(sender, writeOf('s-2', 'Do it'), CLOCK);
    expect(countRunsAfter(receiver, ['2026-09-01T00:00:00Z'])).toEqual([0]);

    expect(mergeInto(sender, receiver)).toMatchObject({ status: 'merged', rowsAdded: 2 });

    expect(rowsOf(receiver).map(({ session_id, origin_store, run_id }) => [session_id, origin_store, run_id])).toEqual([
      ['s-1', 'store-a', 'run-1'],
      ['s-2', 'store-a', null],
    ]);
    expect(countRunsAfter(receiver, ['2026-09-01T00:00:00Z'])).toEqual([1]);
  });
});
