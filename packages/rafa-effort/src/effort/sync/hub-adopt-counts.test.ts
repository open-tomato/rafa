/**
 * Tests for the adoption's row counts (`hub-adopt-counts.ts` beside this
 * file), over real store files and a real checkout under `tmpdir()`.
 *
 * The checkout's bare `origin` holds `main` alone, and its branch
 * `spike/local` holds a commit no push carried. The case for a store that
 * does not exist is paired with one over the same state root once it does,
 * so its zeros are not those of a wrong path.
 */
import type { AdoptionCountInput, AdoptionRowCounts } from './hub-adopt-counts.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { Database, SQLQueryBindings } from 'bun:sqlite';

import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { updatePushHeld } from '@open-tomato/rafa/store';
import { appendPublicRefs } from '@open-tomato/rafa/store/public-refs';
import { ROW_SCOPE } from '@open-tomato/rafa/store/row-scope';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { countAdoptionRows } from './hub-adopt-counts.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adopt-counts-')));
const AT = '2026-12-30T08:00:00.000Z';

let checkout = '';
/** The commit on `origin`, and the one only this checkout holds. */
let pushed = '';
let local = '';

/** A fresh folder of the suite's own. */
function freshDir(): string {
  return mkdtempSync(join(scope, 'dir-'));
}

/** Runs a fixture step and answers what it printed, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

beforeAll(() => {
  checkout = freshDir();
  const bare = join(freshDir(), 'origin.git');
  const git = createGitRunner(checkout);
  must(git, 'init', '--quiet', '--initial-branch=main');
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  must(git, 'commit', '--quiet', '--allow-empty', '-m', 'root');
  must(git, 'init', '--quiet', '--bare', bare);
  must(git, 'remote', 'add', 'origin', bare);
  must(git, 'push', '--quiet', 'origin', 'main');
  pushed = must(git, 'rev-parse', 'HEAD');
  must(git, 'checkout', '--quiet', '-b', 'spike/local');
  must(git, 'commit', '--quiet', '--allow-empty', '-m', 'local');
  local = must(git, 'rev-parse', 'HEAD');
});

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** Inserts one row of `table` and answers its `seq`. */
function plant(db: Database, table: string, values: Readonly<Record<string, SQLQueryBindings>>): number {
  const columns = Object.keys(values);
  return Number(db
    .query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(values)).lastInsertRowid);
}

/** Plants the session `id` recorded on `branch`, with an origin pair of its own when one is given. */
function plantSession(db: Database, id: string, branch: string, origin: Readonly<Record<string, SQLQueryBindings>> = {}): number {
  return plant(db, 'sessions', { session_id: id, row_json: JSON.stringify({ sessionId: id, gitBranchCounts: { [branch]: 1 } }), ...origin });
}

/** Plants a change note of the session `id`. */
function plantChange(db: Database, id: string): number {
  return plant(db, 'changes', { id: `c-${id}`, session_id: id, task_line: 'Add it', level: 'patch', summary: 'a change', collected_at: AT });
}

/** Three shared and two held sessions, one shared note and one of each commit, planted out of table order. */
function plantMixed(db: Database): void {
  plant(db, 'commits', { sha: pushed, row_json: JSON.stringify({ sha: pushed }) });
  plant(db, 'commits', { sha: local, row_json: JSON.stringify({ sha: local }) });
  plantSession(db, 's-1', 'main');
  plantSession(db, 's-2', 'main');
  plantSession(db, 's-3', 'main', { origin_store: 'another-store', origin_seq: 9 });
  plantSession(db, 's-4', 'spike/local');
  plantSession(db, 's-5', 'spike/local');
  plantChange(db, 's-1');
}

/** Makes the store under `stateRoot`, or opens the one there, for `rows` to write in. */
function write(stateRoot: string, rows: (db: Database) => void): void {
  withSqliteStore(sqliteStorePath(stateRoot), 'write', true, rows);
}

/** The state root of a new store holding what `rows` writes. */
function plantStore(rows: (db: Database) => void): string {
  const stateRoot = freshDir();
  write(stateRoot, rows);
  return stateRoot;
}

/** The counts of the store under `stateRoot`, under `tracked` in the scratch checkout unless `over` says otherwise. */
function count(stateRoot: string, over: Partial<AdoptionCountInput> = {}): AdoptionRowCounts {
  return countAdoptionRows({ stateRoot, checkout, config: { effortSyncRefs: 'tracked' }, ...over });
}

/** Every file under `dir` with its bytes. */
function filesOf(dir: string): Readonly<Record<string, string>> {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => [path, readFileSync(path).toString('base64')]));
}

describe('countAdoptionRows', () => {
  it('counts zeros for a store that does not exist and makes none, asking no git', () => {
    const stateRoot = freshDir();

    // A folder that is no repository: asking git would leave a problem.
    expect(count(stateRoot, { checkout: freshDir() })).toEqual({ tables: [], totals: { shared: 0, held: 0 }, problem: null });
    expect(readdirSync(stateRoot)).toEqual([]);

    write(stateRoot, plantMixed);
    expect(existsSync(sqliteStorePath(stateRoot))).toBe(true);
    expect(count(stateRoot).totals).toEqual({ shared: 5, held: 3 });
  });

  it('counts the shared and the held rows of each table, every origin included, with the totals', () => {
    expect(count(plantStore(plantMixed))).toEqual({
      tables: [
        { table: 'sessions', shared: 3, held: 2 },
        { table: 'commits', shared: 1, held: 1 },
        { table: 'changes', shared: 1, held: 0 },
      ],
      totals: { shared: 5, held: 3 },
      problem: null,
    });
  });

  it('counts a table whose every row is held', () => {
    const { tables } = count(plantStore((db) => {
      plantSession(db, 's-1', 'spike/local');
    }));

    expect(tables).toEqual([{ table: 'sessions', shared: 0, held: 1 }]);
  });

  it('leaves out every table of a store with no rows, and the tables no push carries', () => {
    const stateRoot = plantStore((db) => {
      appendPublicRefs(db, { refs: [{ ref: 'feat/gone', tipOid: pushed }], seenAt: new Date(AT), source: 'origin' });
    });

    expect(count(stateRoot)).toEqual({ tables: [], totals: { shared: 0, held: 0 }, problem: null });
  });

  it('names the tables in the order of ROW_SCOPE', () => {
    const names = count(plantStore(plantMixed)).tables.map(({ table }) => table);

    expect(names).toEqual(Object.keys(ROW_SCOPE).filter((table) => names.includes(table)));
  });

  it('counts a row an earlier push held back once, by what is public now', () => {
    const stateRoot = plantStore((db) => {
      const released = plantSession(db, 's-1', 'main');
      const kept = plantSession(db, 's-2', 'spike/local');
      updatePushHeld(db, {
        hold: [released, kept].map((seq) => ({ table: 'sessions', seq, origin: null, ref: 'spike/local' })),
        release: [],
        heldAt: new Date(AT),
      });
    });

    expect(count(stateRoot).tables).toEqual([{ table: 'sessions', shared: 1, held: 1 }]);
  });

  it('shares a row on a branch recorded as public that origin has no more', () => {
    const stateRoot = plantStore((db) => {
      plantSession(db, 's-1', 'feat/gone');
    });
    expect(count(stateRoot).totals).toEqual({ shared: 0, held: 1 });

    write(stateRoot, (db) => {
      appendPublicRefs(db, { refs: [{ ref: 'feat/gone', tipOid: pushed }], seenAt: new Date(AT), source: 'provider' });
    });

    expect(count(stateRoot).totals).toEqual({ shared: 1, held: 0 });
  });

  it('holds nothing under effort.syncRefs: all', () => {
    expect(count(plantStore(plantMixed), { config: { effortSyncRefs: 'all' } }).totals).toEqual({ shared: 8, held: 0 });
  });

  it('counts the rows that needed a git that failed as held, and says why', () => {
    const { totals, problem } = count(plantStore(plantMixed), { checkout: freshDir() });

    expect(totals).toEqual({ shared: 0, held: 8 });
    expect(problem).toContain('not a git repository');
  });

  it('writes nothing under the state root', () => {
    const stateRoot = plantStore(plantMixed);
    const before = filesOf(stateRoot);

    count(stateRoot);

    expect(Object.keys(before).length).toBeGreaterThan(0);
    expect(filesOf(stateRoot)).toEqual(before);
  });
});
