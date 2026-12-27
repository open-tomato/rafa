/**
 * Row scope across its modules, over a branch's life on `origin`:
 * `origin-refs.ts` reads what the clone knows, `public-refs.ts` keeps it,
 * and `row-scope-resolve.ts` answers for the rows of a real store.
 *
 * Every case builds its own bare `origin`, clone and store under
 * `tmpdir()`. A ref is public when the store recorded it or `origin`
 * holds it now, so each case that leans on the record asks a second time
 * over `origin` alone, which holds what the record shares.
 */
import type { PublicRef } from './public-refs.js';
import type { ResolvedRow, RowAddress } from './row-scope-resolve.js';
import type { StoreIdentitySeams } from './store-meta.js';
import type { GitRunner } from '../../core/git/index.js';
import type { Database, SQLQueryBindings } from 'bun:sqlite';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '../../core/git/index.js';

import { readOriginRefs } from './origin-refs.js';
import { appendPublicRefs, readPublicRefs } from './public-refs.js';
import { resolveRowScopes } from './row-scope-resolve.js';
import { withSqliteStore } from './sqlite.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-row-scope-scenarios-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const AT = new Date('2026-12-01T08:00:00.000Z');

/** Seams that read neither this machine's host id nor git. */
const SEAMS: StoreIdentitySeams = {
  readHostId: () => 'host-a',
  readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
  newStoreId: () => 'store-a',
  newGeneration: () => 'gen-1',
  now: () => AT,
};

/** A clone with its bare `origin`. */
interface Project {
  /** The clone's folder. */
  readonly cwd: string;
  /** Runs git in the clone. */
  readonly git: GitRunner;
  /** Runs git in the bare `origin`, as the server or another clone changes it. */
  readonly origin: GitRunner;
}

/** Runs a fixture step, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Adds one empty commit to the current branch and answers its sha. */
function commit({ git }: Project, message: string): string {
  must(git, 'commit', '--quiet', '--allow-empty', '-m', message);
  return must(git, 'rev-parse', 'HEAD');
}

/** A clone of a bare `origin` that holds `main`, checked out on `main`. */
function plantProject(): Project {
  const root = realpathSync(mkdtempSync(join(scope, 'project-')));
  const bare = join(root, 'origin.git');
  const cwd = join(root, 'clone');
  const outside = createGitRunner(root);
  must(outside, 'init', '--quiet', '--bare', '--initial-branch=main', bare);
  must(outside, 'clone', '--quiet', bare, cwd);

  const git = createGitRunner(cwd);
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  must(git, 'checkout', '--quiet', '-B', 'main');
  const project = { cwd, git, origin: createGitRunner(bare) };
  commit(project, 'root');
  must(git, 'push', '--quiet', 'origin', 'main');
  return project;
}

/** Starts `branch` from `main` with two commits, and answers them oldest first. */
function startBranch(project: Project, branch: string): readonly [string, string] {
  must(project.git, 'checkout', '--quiet', '-b', branch, 'main');
  return [commit(project, `${branch}: first`), commit(project, `${branch}: second`)];
}

/** Runs `use` over a new store brought through every migration. */
function withStore<T>(use: (db: Database) => T): T {
  const path = join(realpathSync(mkdtempSync(join(scope, 'store-'))), 'effort.sqlite');
  return withSqliteStore(path, 'write', true, use, SEAMS);
}

/** Inserts one row of `table` and answers its address. */
function plant(db: Database, table: string, values: Readonly<Record<string, SQLQueryBindings>>): RowAddress {
  const columns = Object.keys(values);
  const { lastInsertRowid } = db
    .query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(values));
  return { table, seq: Number(lastInsertRowid) };
}

/** Plants a session recorded on `branch` and the rows of `shas`, the session first. */
function plantWork(db: Database, branch: string, shas: readonly string[]): readonly RowAddress[] {
  const row = { sessionId: branch, gitBranchCounts: { [branch]: 1 } };
  return [
    plant(db, 'sessions', { session_id: branch, row_json: JSON.stringify(row) }),
    ...shas.map((sha) => plant(db, 'commits', { sha, row_json: JSON.stringify({ sha }) })),
  ];
}

/** What a collect does with `origin`: fetch with a prune, then keep every branch the clone knows. */
function fetchAndRecord(db: Database, { cwd, git }: Project): void {
  must(git, 'fetch', '--quiet', '--prune', 'origin');
  appendPublicRefs(db, { refs: originRefs(cwd), seenAt: AT, source: 'origin' });
}

/** The branches `origin` holds now, or a throw when git could not say. */
function originRefs(cwd: string): readonly PublicRef[] {
  const { refs, problem } = readOriginRefs(cwd);
  if (problem !== null) throw new Error(problem);
  return refs;
}

/** The standings of `rows` over `refs`, asserting git answered. */
function resolve(db: Database, rows: readonly RowAddress[], { cwd }: Project, refs: readonly PublicRef[]): readonly ResolvedRow[] {
  const reading = resolveRowScopes(db, rows, { refs, cwd });
  expect(reading.problem).toBeNull();
  return reading.rows;
}

/** The standings over what a push reads: the recorded refs and `origin`'s branches now. */
function atPush(db: Database, rows: readonly RowAddress[], project: Project): readonly ResolvedRow[] {
  return resolve(db, rows, project, [...readPublicRefs(db), ...originRefs(project.cwd)]);
}

/** `rows` answered as public. */
function shared(rows: readonly RowAddress[]): readonly ResolvedRow[] {
  return rows.map((row) => ({ ...row, held: false, ref: null }));
}

/** A session and its commits answered as held: the session by `branch`, a commit by no ref. */
function heldWork(rows: readonly RowAddress[], branch: string): readonly ResolvedRow[] {
  return rows.map((row) => ({
    ...row,
    held: true,
    ref: row.table === 'sessions'
      ? branch
      : null,
  }));
}

describe('a branch recorded on origin, then deleted there and pruned', () => {
  it('keeps its session and commits public', () => {
    const project = plantProject();
    const shas = startBranch(project, 'feat/merged');
    must(project.git, 'push', '--quiet', 'origin', 'feat/merged');

    withStore((db) => {
      const rows = plantWork(db, 'feat/merged', shas);
      fetchAndRecord(db, project);

      must(project.origin, 'branch', '--quiet', '-D', 'feat/merged');
      must(project.git, 'checkout', '--quiet', 'main');
      must(project.git, 'branch', '--quiet', '-D', 'feat/merged');
      fetchAndRecord(db, project);

      expect(originRefs(project.cwd).map(({ ref }) => ref)).toEqual(['main']);
      expect(atPush(db, rows, project)).toEqual(shared(rows));
      // Control: `origin` alone no longer says so.
      expect(resolve(db, rows, project, originRefs(project.cwd))).toEqual(heldWork(rows, 'feat/merged'));
    });
  });
});

describe('a branch never pushed', () => {
  it('stays held through later fetches, beside a pushed branch that is shared', () => {
    const project = plantProject();
    const localShas = startBranch(project, 'spike/local');
    const pushedShas = startBranch(project, 'feat/pushed');
    must(project.git, 'push', '--quiet', 'origin', 'feat/pushed');

    withStore((db) => {
      const local = plantWork(db, 'spike/local', localShas);
      const pushed = plantWork(db, 'feat/pushed', pushedShas);
      fetchAndRecord(db, project);
      fetchAndRecord(db, project);

      expect(atPush(db, local, project)).toEqual(heldWork(local, 'spike/local'));
      expect(atPush(db, pushed, project)).toEqual(shared(pushed));
    });
  });
});

describe('a branch force-pushed on origin', () => {
  it('keeps its old commits public beside its new one', () => {
    const project = plantProject();
    const oldShas = startBranch(project, 'feat/forced');
    must(project.git, 'push', '--quiet', 'origin', 'feat/forced');

    withStore((db) => {
      const before = plantWork(db, 'feat/forced', oldShas);
      fetchAndRecord(db, project);

      must(project.git, 'reset', '--quiet', '--hard', 'main');
      const newSha = commit(project, 'feat/forced: rewritten');
      must(project.git, 'push', '--quiet', '--force', 'origin', 'feat/forced');
      const after = plant(db, 'commits', { sha: newSha, row_json: JSON.stringify({ sha: newSha }) });
      fetchAndRecord(db, project);

      const rows = [...before, after];
      expect(readPublicRefs(db).filter(({ ref }) => ref === 'feat/forced')
        .map(({ tipOid }) => tipOid))
        .toEqual([oldShas[1], newSha].sort());
      expect(atPush(db, rows, project)).toEqual(shared(rows));
      // Control: `origin` alone shares the session by its name and the new commit, not the old ones.
      expect(resolve(db, rows, project, originRefs(project.cwd))
        .map(({ held }) => held))
        .toEqual([false, true, true, false]);
    });
  });
});
