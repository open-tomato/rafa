/**
 * `push-selection.ts`: the rows it holds and the calls it refuses, then
 * the rows it answers as public and as released, then what it says of the
 * list and of the store.
 *
 * Every store is a real file under `tmpdir()`, brought through every
 * migration by `withSqliteStore`, with its rows planted by raw SQL. The
 * repository is a scratch one there with a bare `origin`: `main` and
 * `feat/pushed` were pushed, `spike/local` never was.
 */
import type { HeldRow } from './push-held.js';
import type { PushRows, PushSelection, PushSelectionOptions } from './push-selection.js';
import type { RowAddress } from './row-scope-resolve.js';
import type { StoreIdentitySeams } from './store-meta.js';
import type { GitRunner } from '../../core/git/index.js';
import type { Database, SQLQueryBindings } from 'bun:sqlite';

import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '../../core/git/index.js';

import { appendPublicRefs } from './public-refs.js';
import { updatePushHeld } from './push-held.js';
import { selectPushRows } from './push-selection.js';
import { withSqliteStore } from './sqlite.js';
import { exportWirePayload, WireExportRefusal, WireFormatError } from './wire.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-push-selection-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const AT = '2026-12-01T08:00:00.000Z';

/** Seams that read neither this machine's host id nor git. */
const SEAMS: StoreIdentitySeams = {
  readHostId: () => 'host-a',
  readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
  newStoreId: () => 'store-a',
  newGeneration: () => 'gen-1',
  now: () => new Date(AT),
};

/** A new directory of this file's own. */
function freshDir(name: string): string {
  return realpathSync(mkdtempSync(join(scope, `${name}-`)));
}

/** Runs a fixture step, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A clone and what it holds: a pushed commit and one on a branch `origin` never had. */
interface Repo {
  readonly cwd: string;
  readonly git: GitRunner;
  readonly tip: string;
  readonly local: string;
}

/** The scratch repository of the module note. */
function plantRepo(): Repo {
  const bare = freshDir('origin');
  must(createGitRunner(bare), 'init', '--quiet', '--bare', '--initial-branch=main');
  const cwd = freshDir('repo');
  const git = createGitRunner(cwd);
  must(git, 'init', '--quiet', '--initial-branch=main');
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  must(git, 'remote', 'add', 'origin', bare);
  must(git, 'commit', '--quiet', '--allow-empty', '-m', 'root');
  must(git, 'branch', 'feat/pushed');
  must(git, 'push', '--quiet', 'origin', 'main', 'feat/pushed');
  const tip = must(git, 'rev-parse', 'HEAD');
  must(git, 'checkout', '--quiet', '-b', 'spike/local');
  must(git, 'commit', '--quiet', '--allow-empty', '-m', 'local');
  return { cwd, git, tip, local: must(git, 'rev-parse', 'HEAD') };
}

const repo = plantRepo();

/** A folder that is no repository, where every git command fails. */
const NO_REPO = freshDir('no-repo');

/** A new store brought through every migration, with what `plantRows` puts in it. */
function plantStore(plantRows: (db: Database) => void = () => undefined): string {
  const path = join(freshDir('store'), 'effort.sqlite');
  withSqliteStore(path, 'write', true, plantRows, SEAMS);
  return path;
}

/** Inserts one row of `table` and answers its address. */
function plant(db: Database, table: string, values: Readonly<Record<string, SQLQueryBindings>>): RowAddress {
  const columns = Object.keys(values);
  const { lastInsertRowid } = db
    .query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(values));
  return { table, seq: Number(lastInsertRowid) };
}

/** Plants the session `id` recorded on `branches`, its origin pair laid over it when one is given. */
function plantSession(db: Database, id: string, branches: readonly string[], origin: Readonly<Record<string, SQLQueryBindings>> = {}): RowAddress {
  const gitBranchCounts = Object.fromEntries(branches.map((branch) => [branch, 1]));
  return plant(db, 'sessions', { session_id: id, row_json: JSON.stringify({ sessionId: id, gitBranchCounts }), ...origin });
}

/** Plants a change note of the session `id`, a row that follows it. */
function plantChange(db: Database, id: string): RowAddress {
  return plant(db, 'changes', { id: `c-${id}`, session_id: id, task_line: 'Add it', level: 'patch', summary: 'a change', collected_at: AT });
}

/** Plants the commit `sha`. */
function plantCommit(db: Database, sha: string): RowAddress {
  return plant(db, 'commits', { sha, row_json: JSON.stringify({ sha }) });
}

/** Lists `rows` in `push_held` as an earlier push would have. */
function list(db: Database, ...rows: readonly RowAddress[]): void {
  updatePushHeld(db, { hold: rows.map((row) => ({ ...row, origin: null, ref: 'spike/local' })), release: [], heldAt: new Date(AT) });
}

/** The selection of the store at `path` under `tracked` and the scratch repository, with `over` laid over it. */
function select(path: string, over: Partial<PushSelectionOptions> = {}): PushSelection {
  return selectPushRows({ path, refs: 'tracked', cwd: repo.cwd, ...over });
}

/** The `seq`s of each table of `rows` that has any. */
function seqsOf(rows: PushRows): Readonly<Record<string, readonly number[]>> {
  return Object.fromEntries(Object.entries(rows)
    .filter(([, held]) => held.length > 0)
    .map(([table, held]) => [table, held.map(({ seq }) => Number(seq))]));
}

/** The session `seq`, held by `ref`, with no origin pair unless one is given. */
function heldSession(seq: number, ref: string | null = 'spike/local', origin: HeldRow['origin'] = null): HeldRow {
  return { table: 'sessions', seq, origin, ref };
}

describe('the rows held', () => {
  it('holds a row past the cursor whose branch no origin has, with its ref and its origin pair', () => {
    const path = plantStore((db) => {
      plantSession(db, 's-1', ['main', 'spike/local'], { origin_store: 'store-b', origin_seq: 40 });
      plantSession(db, 's-2', ['main']);
      plantChange(db, 's-1');
    });

    const selection = select(path);

    expect(selection.held).toEqual([
      heldSession(1, 'spike/local', { store: 'store-b', seq: 40 }),
      { table: 'changes', seq: 1, origin: null, ref: 'spike/local' },
    ]);
    expect(seqsOf(selection.publicRows)).toEqual({ sessions: [2] });
    expect(seqsOf(selection.releasedRows)).toEqual({});
  });

  it('holds a listed row still on no public ref, at the ref that holds it now', () => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['main', 'spike/other']));
    });

    const selection = select(path, { cursor: { sessions: 1 } });

    expect(selection.held).toEqual([heldSession(1, 'spike/other')]);
    expect(seqsOf(selection.releasedRows)).toEqual({});
  });

  it('holds a commit no public tip reaches, with no ref', () => {
    const path = plantStore((db) => {
      plantCommit(db, repo.local);
      plantCommit(db, repo.tip);
    });

    const selection = select(path);

    expect(selection.held).toEqual([{ table: 'commits', seq: 1, origin: null, ref: null }]);
    expect(seqsOf(selection.publicRows)).toEqual({ commits: [2] });
  });

  it('holds what only git could share when git fails, says why, and still shares by public_refs', () => {
    const path = plantStore((db) => {
      appendPublicRefs(db, { refs: [{ ref: 'main', tipOid: repo.tip }], seenAt: new Date(AT), source: 'origin' });
      plantSession(db, 's-1', ['feat/pushed']);
      plantSession(db, 's-2', ['main']);
      plantCommit(db, repo.tip);
    });

    const selection = select(path, { cwd: NO_REPO });

    expect(selection.problem).toContain('not a git repository');
    expect(selection.held).toEqual([heldSession(1, 'feat/pushed'), { table: 'commits', seq: 1, origin: null, ref: null }]);
    expect(seqsOf(selection.publicRows)).toEqual({ sessions: [2] });

    // Control: the same rows are public once git answers.
    expect(select(path)).toMatchObject({ problem: null, held: [] });
  });
});

describe('the calls refused', () => {
  it('refuses a path with no file, and makes none', () => {
    const path = join(freshDir('absent'), 'effort.sqlite');

    expect(() => select(path)).toThrow(WireExportRefusal);
    expect(() => select(path)).toThrow('is not there');
  });

  it('refuses a cursor that names no merged table', () => {
    const path = plantStore();

    expect(() => select(path, { cursor: { push_held: 1 } })).toThrow(WireFormatError);
  });
});

describe('the public rows and the released rows', () => {
  it('releases a listed row once origin has its branch, apart from the public rows past the cursor', () => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['feat/pushed']));
      plantSession(db, 's-2', ['spike/local']);
      plantSession(db, 's-3', ['main']);
    });

    const selection = select(path, { cursor: { sessions: 2 } });

    expect(seqsOf(selection.releasedRows)).toEqual({ sessions: [1] });
    expect(seqsOf(selection.publicRows)).toEqual({ sessions: [3] });
    expect(selection.held).toEqual([]);
    expect(selection.cursor.sessions).toBe(3);
  });

  it('reads origin at the moment of the push, and records nothing of it', () => {
    const own = plantRepo();
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['spike/local']), plantCommit(db, own.local));
    });
    const options = { cwd: own.cwd, cursor: { sessions: 1, commits: 1 } };
    expect(seqsOf(select(path, options).releasedRows)).toEqual({});

    must(own.git, 'push', '--quiet', 'origin', 'spike/local');
    const before = readFileSync(path);

    expect(seqsOf(select(path, options).releasedRows)).toEqual({ sessions: [1], commits: [1] });
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  it('shares a branch origin no longer has when public_refs holds it', () => {
    const path = plantStore((db) => {
      appendPublicRefs(db, { refs: [{ ref: 'feat/deleted', tipOid: repo.local }], seenAt: new Date(AT), source: 'provider' });
      plantSession(db, 's-1', ['feat/deleted']);
      plantCommit(db, repo.local);
    });

    expect(seqsOf(select(path).publicRows)).toEqual({ sessions: [1], commits: [1] });
  });

  it('answers a row both listed and past the cursor once, by the cursor', () => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['main']), plantSession(db, 's-2', ['spike/local']), plantSession(db, 's-3', ['main']));
    });

    const selection = select(path, { cursor: { sessions: 1 } });

    expect(seqsOf(selection.releasedRows)).toEqual({ sessions: [1] });
    expect(seqsOf(selection.publicRows)).toEqual({ sessions: [3] });
    expect(selection.held).toEqual([heldSession(2)]);
    expect(seqsOf(select(path).publicRows)).toEqual({ sessions: [1, 3] });
  });

  it('answers whole rows, the migrations and the cursor as the export does', () => {
    const path = plantStore((db) => {
      plantSession(db, 's-1', ['main']);
      plantCommit(db, repo.tip);
    });
    const { migrations, tables, cursor } = exportWirePayload({ path });

    const selection = select(path);

    expect(selection.publicRows).toEqual(tables);
    expect(selection.migrations).toEqual(migrations);
    expect(selection.cursor).toEqual(cursor);
    expect(Object.keys(selection.releasedRows)).toEqual(Object.keys(tables));
  });

  it('answers the export\'s cursor past the held rows, which a listed row never moves', () => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['main']));
      plantSession(db, 's-2', ['main']);
      plantSession(db, 's-3', ['spike/local']);
    });

    expect(select(path, { cursor: { sessions: 1 } }).cursor.sessions).toBe(3);
    expect(select(path, { cursor: { sessions: 9 } }).cursor.sessions).toBe(9);
  });
});

describe('under all', () => {
  it('shares every row past the cursor and releases every listed one, asking git nothing', () => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['spike/local']), plantCommit(db, repo.local));
      plantSession(db, 's-2', ['HEAD']);
    });
    const options = { cwd: NO_REPO, cursor: { sessions: 1, commits: 1 } };

    const selection = select(path, { ...options, refs: 'all' });

    expect(seqsOf(selection.releasedRows)).toEqual({ sessions: [1], commits: [1] });
    expect(seqsOf(selection.publicRows)).toEqual({ sessions: [2] });
    expect(selection).toMatchObject({ held: [], problem: null });

    // Control: under tracked the same call holds all three, and git fails there.
    const tracked = select(path, options);
    expect(tracked.held).toHaveLength(3);
    expect(tracked.problem).not.toBeNull();
  });
});

describe('the list', () => {
  it.each(['tracked', 'all'] as const)('names a listed row its table no longer holds as gone, under %s', (refs) => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['main']), { table: 'sessions', seq: 7 }, { table: 'changes', seq: 1 });
    });

    const selection = select(path, { refs, cursor: { sessions: 1 } });

    expect(selection.gone).toEqual([{ table: 'changes', seq: 1 }, { table: 'sessions', seq: 7 }]);
    expect(seqsOf(selection.releasedRows)).toEqual({ sessions: [1] });
    expect(selection.held).toEqual([]);
  });

  it('answers every listed row, one that is past the cursor too', () => {
    const path = plantStore((db) => {
      list(db, plantSession(db, 's-1', ['main']), plantSession(db, 's-2', ['main']), { table: 'changes', seq: 4 });
      plantSession(db, 's-3', ['main']);
    });

    expect(select(path, { cursor: { sessions: 1 } }).listed).toEqual(new Map([
      ['changes', new Set([4])],
      ['sessions', new Set([1, 2])],
    ]));
  });

  it('leaves a listed row of a table this rafa does not merge listed, and nowhere else', () => {
    const path = plantStore((db) => {
      list(db, { table: 'a_later_table', seq: 1 });
    });

    const selection = select(path);

    expect(selection.listed).toEqual(new Map([['a_later_table', new Set([1])]]));
    expect(selection).toMatchObject({ held: [], gone: [], problem: null });
  });
});

describe('the store', () => {
  it('asks git nothing when no row is read', () => {
    const selection = select(plantStore(), { cwd: NO_REPO });

    expect(selection).toMatchObject({ held: [], gone: [], problem: null });
    expect(seqsOf(selection.publicRows)).toEqual({});
  });

  it('reads a store with neither local table, and leaves it without them', () => {
    const path = plantStore((db) => {
      plantSession(db, 's-1', ['main']);
      plantSession(db, 's-2', ['spike/local']);
      db.run('DROP TABLE push_held');
      db.run('DROP TABLE public_refs');
    });
    const before = readFileSync(path);

    const selection = select(path);

    expect(seqsOf(selection.publicRows)).toEqual({ sessions: [1] });
    expect(selection.held).toEqual([heldSession(2)]);
    expect(selection.listed.size).toBe(0);
    expect(readFileSync(path).equals(before)).toBe(true);
  });
});
