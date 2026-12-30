/**
 * `row-scope-resolve.ts`: the rows it holds, then the rows it answers as
 * public, then what it reads to do so.
 *
 * Every store is a real file under `tmpdir()`, brought through every
 * migration by `withSqliteStore`, and its rows are planted by raw SQL.
 * The commits are real, in one scratch repository there: `main` is
 * public, and a commit past it is on no public branch.
 *
 * A held case and the public case it is paired with differ in one value.
 */
import type { PublicRef } from './public-refs.js';
import type { ReachableCommitsReader, ResolvedRow, RowAddress, RowScopeReading } from './row-scope-resolve.js';
import type { StoreIdentitySeams } from './store-meta.js';
import type { GitRunner } from '../../core/git/index.js';
import type { Database, SQLQueryBindings } from 'bun:sqlite';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createGitRunner } from '../../core/git/index.js';

import { NO_SESSION } from './consultations.js';
import { readReachableCommits } from './origin-refs.js';
import { resolveRowScopes } from './row-scope-resolve.js';
import { ROW_SCOPE } from './row-scope.js';
import { withSqliteStore } from './sqlite.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-row-scope-resolve-')));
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

/** Runs a fixture step, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A repository with two commits on `main` and one past them on `spike/local`. */
function plantRepo(): { readonly cwd: string; readonly root: string; readonly tip: string; readonly local: string } {
  const cwd = realpathSync(mkdtempSync(join(scope, 'repo-')));
  const git = createGitRunner(cwd);
  must(git, 'init', '--quiet', '--initial-branch=main');
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  const commit = (message: string): string => {
    must(git, 'commit', '--quiet', '--allow-empty', '-m', message);
    return must(git, 'rev-parse', 'HEAD');
  };
  const root = commit('root');
  const tip = commit('tip');
  must(git, 'checkout', '--quiet', '-b', 'spike/local');
  return { cwd, root, tip, local: commit('local') };
}

const repo = plantRepo();

/** The refs every case starts from: `main` and `feat/pushed`, both at `main`'s tip. */
const REFS: readonly PublicRef[] = [
  { ref: 'main', tipOid: repo.tip },
  { ref: 'feat/pushed', tipOid: repo.tip },
];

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

/** Plants the session `id` recorded on `branches`, with no origin pair unless one is given. */
function plantSession(db: Database, id: string, branches: readonly string[], origin: Readonly<Record<string, SQLQueryBindings>> = {}): RowAddress {
  const gitBranchCounts = Object.fromEntries(branches.map((branch) => [branch, 1]));
  return plant(db, 'sessions', { session_id: id, row_json: JSON.stringify({ sessionId: id, gitBranchCounts }), ...origin });
}

/** Plants a change note of the session `id`, a row that follows it; `summary` tells two apart. */
function plantChange(db: Database, id: string, summary = 'a change'): RowAddress {
  return plant(db, 'changes', { ...VALUES.changes, id: `${id}: ${summary}`, session_id: id, summary });
}

/** Plants the commit `sha`. */
function plantCommit(db: Database, sha: string): RowAddress {
  return plant(db, 'commits', { sha, row_json: JSON.stringify({ sha }) });
}

/** Plants one passing item of a run's preflight. */
function plantPreflight(db: Database): RowAddress {
  return plant(db, 'preflight', {
    run_id: 'run-1', position: 0, tier: 'required', kind: 'tool', item: 'git', outcome: 'pass', duration_ms: 1, collected_at: AT,
  });
}

/** The columns of a calibration past its mismatches; `id` is the caller's. */
const MEASURED: Readonly<Record<string, SQLQueryBindings>> = {
  method: 'commit-issue', method_version: 1, fact_kind: 'commit-issue', regime: 'loop',
  epoch_from: AT, epoch_to: AT, measured_at: AT,
  true_positives: 1, false_positives: 1, false_negatives: 1, sample_size: 2,
};

/**
 * Plants a calibration holding `mismatches` as its JSON text. The table's
 * CHECKs are off for the insert, since a text that is no JSON array is
 * among the cases and the table refuses one.
 */
function plantMismatches(db: Database, mismatches: string): RowAddress {
  db.run('PRAGMA ignore_check_constraints = ON');
  try {
    return plant(db, 'calibrations', { ...MEASURED, id: mismatches, worst_mismatches: mismatches });
  } finally {
    db.run('PRAGMA ignore_check_constraints = OFF');
  }
}

/** Plants a calibration whose mismatches are the commits `shas`. */
function plantCalibration(db: Database, shas: readonly string[]): RowAddress {
  return plantMismatches(db, JSON.stringify(shas.map((sha) => ({ sha, found: [7], expected: [8] }))));
}

/** Plants a reading of pull request 7's checks at `readAt`. */
function plantReading(db: Database, readAt: string): RowAddress {
  return plant(db, 'plan_ci', { plan_stub: 'phase-1', pr: 7, head_sha: 'sha-a', verdict: 'green', failing: '[]', read_at: readAt });
}

/** Plants a supersede of the reading `supersededKey` names in `table`. */
function plantSupersede(db: Database, supersededKey: string, table = 'plan_ci'): RowAddress {
  return plant(db, 'reading_supersedes', {
    table_name: table, canonical_key: `[7,"sha-a","${AT}"]`, superseded_key: supersededKey, rule: 'same-fact@1',
  });
}

/** The columns past `session_id` one row of each table that follows its session needs. */
const VALUES: Readonly<Record<string, Readonly<Record<string, SQLQueryBindings>>>> = {
  findings: { id: 'f-1', task_line: 'Add it', artifact: 'an error', outcome: 'done', collected_at: AT },
  blockers: { id: 'b-1', task_line: 'Add it', what: 'a blocker', outcome: 'blocked', collected_at: AT },
  out_of_scope_bugs: { id: 'o-1', task_line: 'Add it', what: 'a bug', outcome: 'done', collected_at: AT },
  report_absences: { id: 'a-1', task_line: 'Add it', reason: 'missing', detail: 'no block', outcome: 'done', collected_at: AT },
  task_reports: { id: 'r-1', task_line: 'Add it', outcome: 'done', collected_at: AT },
  dispatches: { task_line: 'Add it', flags: '--print', collected_at: AT },
  changes: { id: 'c-1', task_line: 'Add it', level: 'patch', summary: 'a change', collected_at: AT },
  skill_invocations: { name: 'bun-testing', sidechain: 0, count: 1 },
  stale_docs: { id: 's-1', task_line: 'Add it', kind: 'sighting', what: 'a stale line', outcome: 'done', collected_at: AT },
  bug_routes: { id: 'g-1', task_line: 'Add it', entry_index: 0, what: 'a bug', kind: 'bug', route: 'filed', collected_at: AT },
  consultations: { reader: 'door', asked_at: AT, question_hash: 'q-1', scope: 'all', mode_asked: 'hybrid', hits: '[]', withheld: 0, flagged: 0, outcome: 'empty' },
};

/** What the resolver answers for `rows`, over `refs` and the scratch repository. */
function resolve(db: Database, rows: readonly RowAddress[], refs: readonly PublicRef[] = REFS): RowScopeReading {
  return resolveRowScopes(db, rows, { refs, cwd: repo.cwd });
}

/** `row` answered as held, by `ref` when one was found. */
function held(row: RowAddress, ref: string | null = null): ResolvedRow {
  return { ...row, held: true, ref };
}

/** `row` answered as public. */
function shared(row: RowAddress): ResolvedRow {
  return { ...row, held: false, ref: null };
}

describe('the rows held', () => {
  it('holds a session on a branch no origin holds, by that branch', () => {
    withStore((db) => {
      const row = plantSession(db, 's-1', ['spike/local']);

      expect(resolve(db, [row])).toEqual({ rows: [held(row, 'spike/local')], problem: null });
    });
  });

  it('holds a session on two branches when one is local, whichever comes first', () => {
    withStore((db) => {
      const localLast = plantSession(db, 's-1', ['main', 'spike/local']);
      const localFirst = plantSession(db, 's-2', ['spike/local', 'main']);

      expect(resolve(db, [localLast, localFirst]).rows).toEqual([held(localLast, 'spike/local'), held(localFirst, 'spike/local')]);
    });
  });

  it('names the first of two local branches', () => {
    withStore((db) => {
      const row = plantSession(db, 's-1', ['main', 'spike/two', 'spike/one']);

      expect(resolve(db, [row]).rows).toEqual([held(row, 'spike/two')]);
    });
  });

  it('matches a branch by its whole name', () => {
    withStore((db) => {
      const rows = ['Main', 'feat', 'feat/pushed-2', 'origin/main'].map((branch) => ({ branch, row: plantSession(db, branch, [branch]) }));

      expect(resolve(db, rows.map(({ row }) => row)).rows).toEqual(rows.map(({ branch, row }) => held(row, branch)));
    });
  });

  it('holds a session that names HEAD, even when the refs given name it too', () => {
    withStore((db) => {
      const alone = plantSession(db, 's-1', ['HEAD']);
      const beside = plantSession(db, 's-2', ['main', 'HEAD']);
      const refs = [...REFS, { ref: 'HEAD', tipOid: repo.tip }];

      expect(resolve(db, [alone, beside], refs).rows).toEqual([held(alone, 'HEAD'), held(beside, 'HEAD')]);
    });
  });

  it('holds a session whose branch has a blank name, with no ref, even when the refs given hold one', () => {
    withStore((db) => {
      const row = plantSession(db, 's-1', ['', ' ']);

      expect(resolve(db, [row], [...REFS, { ref: '', tipOid: repo.tip }, { ref: ' ', tipOid: repo.tip }]).rows).toEqual([held(row)]);
    });
  });

  it.each([
    ['an empty branch map', '{"gitBranchCounts":{}}'],
    ['no branch map', '{"sessionId":"s-1"}'],
    ['a branch map that is null', '{"gitBranchCounts":null}'],
    ['a list for a branch map', '{"gitBranchCounts":["main"]}'],
    ['a text for a branch map', '{"gitBranchCounts":"main"}'],
    ['a row that is null', 'null'],
    ['a row that does not parse', '{"gitBranchCounts":{"main":1}'],
  ])('holds a session with %s, with no ref', (_name, rowJson) => {
    withStore((db) => {
      const row = plant(db, 'sessions', { session_id: 's-1', row_json: rowJson });

      expect(resolve(db, [row])).toEqual({ rows: [held(row)], problem: null });
    });
  });

  it.each(Object.keys(VALUES))('holds a row of %s with its session, by its ref, and with none when the session is missing', (table) => {
    withStore((db) => {
      plantSession(db, 's-local', ['spike/local']);
      const row = plant(db, table, { session_id: 's-local', ...VALUES[table] });

      expect(resolve(db, [row]).rows).toEqual([held(row, 'spike/local')]);

      db.run('DELETE FROM sessions');
      expect(resolve(db, [row]).rows).toEqual([held(row)]);
    });
  });

  it('holds a preflight row', () => {
    withStore((db) => {
      const row = plantPreflight(db);

      expect(resolve(db, [row])).toEqual({ rows: [held(row)], problem: null });
    });
  });

  it('holds a commit no public tip reaches, and one the clone lacks', () => {
    withStore((db) => {
      const local = plantCommit(db, repo.local);
      const absent = plantCommit(db, 'd'.repeat(40));

      expect(resolve(db, [local, absent])).toEqual({ rows: [held(local), held(absent)], problem: null });
    });
  });

  it('holds a commit only the tip of a HEAD entry reaches', () => {
    withStore((db) => {
      const row = plantCommit(db, repo.local);

      expect(resolve(db, [row], [...REFS, { ref: 'HEAD', tipOid: repo.local }]).rows).toEqual([held(row)]);
      expect(resolve(db, [row], [...REFS, { ref: 'spike/local', tipOid: repo.local }]).rows).toEqual([shared(row)]);
    });
  });

  it('holds every commit, a public tip too, and says why when git fails, and still answers the other rows', () => {
    withStore((db) => {
      const session = plantSession(db, 's-1', ['main']);
      const commit = plantCommit(db, repo.tip);
      const cwd = realpathSync(mkdtempSync(join(scope, 'no-repo-')));

      const { rows, problem } = resolveRowScopes(db, [session, commit], { refs: REFS, cwd });

      expect(rows).toEqual([shared(session), held(commit)]);
      expect(problem).toContain('not a git repository');
    });
  });

  it('holds a calibration naming a commit no public tip reaches or the clone lacks, wherever it stands in the list', () => {
    withStore((db) => {
      const rows = [
        [repo.local], [repo.local, repo.tip], [repo.tip, repo.local], [repo.root, 'd'.repeat(40)],
      ].map((shas) => plantCalibration(db, shas));

      expect(resolve(db, rows)).toEqual({ rows: rows.map((row) => held(row)), problem: null });
    });
  });

  it('holds a calibration naming a commit when no ref is public', () => {
    withStore((db) => {
      const row = plantCalibration(db, [repo.tip]);

      expect(resolve(db, [row], [])).toEqual({ rows: [held(row)], problem: null });
    });
  });

  it('holds every calibration when git fails, one naming no commit too, and says why', () => {
    withStore((db) => {
      const rows = [plantCalibration(db, [repo.tip]), plantCalibration(db, [])];
      const cwd = realpathSync(mkdtempSync(join(scope, 'no-repo-')));

      const { rows: answered, problem } = resolveRowScopes(db, rows, { refs: REFS, cwd });

      expect(answered).toEqual(rows.map((row) => held(row)));
      expect(problem).toContain('not a git repository');
      expect(resolve(db, rows).rows).toEqual(rows.map(shared));
    });
  });

  it.each([
    ['that do not parse', `[{"sha":"${repo.tip}"}`],
    ['that are blank', ''],
    ['that are null', 'null'],
    ['that are an object', `{"sha":"${repo.tip}"}`],
    ['with an entry that is null', `[{"sha":"${repo.tip}"},null]`],
    ['with an entry that is a bare sha', `["${repo.tip}"]`],
    ['with an entry naming no sha', `[{"sha":"${repo.tip}"},{"found":[7]}]`],
    ['with an entry whose sha is a list', `[{"sha":["${repo.tip}"]}]`],
    ['with an entry whose sha is short', `[{"sha":"${repo.tip.slice(0, 12)}"}]`],
  ])('holds a calibration with mismatches %s', (_name, mismatches) => {
    withStore((db) => {
      const row = plantMismatches(db, mismatches);

      expect(resolve(db, [row])).toEqual({ rows: [held(row)], problem: null });
    });
  });

  it.each([
    ['a reading the store lacks', `[7,"sha-a","${AT}"]`, 'plan_ci'],
    ['a key that is no key', 'sha-a', 'plan_ci'],
    ['a table that holds no readings', '["s-1"]', 'sessions'],
    ['a table the store lacks', '["s-1"]', 'constructor'],
  ])('holds a supersede naming %s', (_name, key, table) => {
    withStore((db) => {
      plantSession(db, 's-1', ['main']);
      plantReading(db, '2026-12-09T08:00:00.000Z');
      const row = plantSupersede(db, key, table);

      expect(resolve(db, [row]).rows).toEqual([held(row)]);
    });
  });

  it('holds a row the store does not hold and a row of a table with no entry', () => {
    withStore((db) => {
      plantSession(db, 's-1', ['main']);
      const rows = ['sessions', 'commits', 'calibrations', 'findings', 'reading_supersedes', 'store_meta', 'toString'].map((table) => ({ table, seq: 99 }));

      expect(resolve(db, rows).rows).toEqual(rows.map((row) => held(row)));
    });
  });

  it('holds every session and commit when no ref is public', () => {
    withStore((db) => {
      const session = plantSession(db, 's-1', ['main']);
      const commit = plantCommit(db, repo.tip);

      expect(resolve(db, [session, commit], [])).toEqual({ rows: [held(session, 'main'), held(commit)], problem: null });
    });
  });
});

describe('the rows public', () => {
  it('answers a session whose every branch is public, with no origin pair and with one another store wrote', () => {
    withStore((db) => {
      const noOrigin = plantSession(db, 's-1', ['main']);
      const own = plantSession(db, 's-2', ['main', 'feat/pushed'], { origin_store: 'store-a', origin_seq: 2 });
      const other = plantSession(db, 's-3', ['feat/pushed'], { origin_store: 'store-b', origin_seq: 9 });
      expect(db.query('SELECT origin_store, origin_seq FROM sessions WHERE seq = ?').values(noOrigin.seq)).toEqual([[null, null]]);

      expect(resolve(db, [noOrigin, own, other])).toEqual({ rows: [shared(noOrigin), shared(own), shared(other)], problem: null });
    });
  });

  it.each(Object.keys(VALUES))('answers a row of %s with its session', (table) => {
    withStore((db) => {
      plantSession(db, 's-main', ['main']);
      const row = plant(db, table, { session_id: 's-main', ...VALUES[table] });

      expect(resolve(db, [row]).rows).toEqual([shared(row)]);
    });
  });

  it('covers every table that follows its session', () => {
    const following = Object.entries(ROW_SCOPE)
      .filter(([, entry]) => entry.by === 'session')
      .map(([table]) => table);

    expect(Object.keys(VALUES).sort()).toEqual(following.sort());
  });

  it('answers a receipt of a public session, and holds one of no session', () => {
    withStore((db) => {
      plantSession(db, 's-main', ['main']);
      const asked = plant(db, 'consultations', { ...VALUES.consultations, session_id: 's-main' });
      const outside = plant(db, 'consultations', { ...VALUES.consultations, session_id: NO_SESSION });

      expect(resolve(db, [asked, outside])).toEqual({ rows: [shared(asked), held(outside)], problem: null });
    });
  });

  it.each<[string, Readonly<Record<string, SQLQueryBindings>>]>([
    ['devices', { device_id: 'device-one', name: 'laptop', first_seen_at: AT }],
    ['store_devices', { store_id: 'store-a', device_id: 'device-one', first_seen_at: AT }],
  ])('answers a row of %s, with no ref public, whichever store wrote it', (table, values) => {
    withStore((db) => {
      const own = plant(db, table, values);
      const other = plant(db, table, { ...values, origin_store: 'store-b', origin_seq: 9 });

      expect(resolve(db, [own, other], [])).toEqual({ rows: [shared(own), shared(other)], problem: null });
    });
  });

  it('answers a commit that is a public tip and one a public tip reaches', () => {
    withStore((db) => {
      const tip = plantCommit(db, repo.tip);
      const root = plantCommit(db, repo.root);

      expect(resolve(db, [tip, root])).toEqual({ rows: [shared(tip), shared(root)], problem: null });
    });
  });

  it('answers a commit reached from any tip its branch was seen at', () => {
    withStore((db) => {
      const row = plantCommit(db, repo.local);
      const forced = [{ ref: 'feat/forced', tipOid: repo.local }, { ref: 'feat/forced', tipOid: repo.root }];

      expect(resolve(db, [row], forced).rows).toEqual([shared(row)]);
    });
  });

  it('answers a calibration whose every commit is a public tip or reached from one', () => {
    withStore((db) => {
      const rows = [[repo.tip], [repo.root], [repo.root, repo.tip]].map((shas) => plantCalibration(db, shas));

      expect(resolve(db, rows)).toEqual({ rows: rows.map(shared), problem: null });
    });
  });

  it('answers a calibration naming no commit, with no ref public', () => {
    withStore((db) => {
      const row = plantCalibration(db, []);

      expect(resolve(db, [row], [])).toEqual({ rows: [shared(row)], problem: null });
    });
  });

  it('answers a plan_ci reading, and a supersede naming one, with no ref public', () => {
    withStore((db) => {
      const reading = plantReading(db, AT);
      const supersede = plantSupersede(db, `[7,"sha-a","${AT}"]`);

      expect(resolve(db, [supersede, reading], [])).toEqual({ rows: [shared(supersede), shared(reading)], problem: null });
    });
  });
});

describe('the answer as a whole', () => {
  it('answers one entry per row asked about, in the order asked, a row named twice included', () => {
    withStore((db) => {
      const main = plantSession(db, 's-main', ['main']);
      const local = plantSession(db, 's-local', ['spike/local']);
      const change = plantChange(db, 's-local');
      const commit = plantCommit(db, repo.root);

      expect(resolve(db, [change, commit, local, main, change]).rows).toEqual([
        held(change, 'spike/local'), shared(commit), held(local, 'spike/local'), shared(main), held(change, 'spike/local'),
      ]);
    });
  });

  it('answers nothing for no rows', () => {
    withStore((db) => {
      expect(resolve(db, [])).toEqual({ rows: [], problem: null });
    });
  });

  it('writes nothing', () => {
    withStore((db) => {
      const rows = [plantSession(db, 's-1', ['spike/local']), plantChange(db, 's-1'), plantCommit(db, repo.local), plantPreflight(db)];
      const changes = (): unknown => db.query('SELECT total_changes()').values();
      const before = changes();

      resolve(db, rows);

      expect(changes()).toEqual(before);
    });
  });
});

/** `db` with every run of a statement counted; a statement run any way but `all` throws. */
function counted(db: Database): { readonly db: Database; readonly runs: () => number } {
  let runs = 0;
  const query = (sql: string): unknown => ({
    all: (...values: SQLQueryBindings[]) => {
      runs += 1;
      return db.query(sql).all(...values);
    },
  });
  return { db: { query } as unknown as Database, runs: () => runs };
}

/** A reader that logs the tips it was asked for, and reads the scratch repository. */
function loggedReader(): { readonly read: ReachableCommitsReader; readonly asked: (readonly string[])[] } {
  const asked: (readonly string[])[] = [];
  return {
    asked,
    read: (cwd, tips) => {
      asked.push(tips);
      return readReachableCommits(cwd, tips);
    },
  };
}

describe('what a call reads', () => {
  it('runs as many queries for sixty sessions and their rows as for one', () => {
    const runsFor = (count: number): number => withStore((db) => {
      const ids = Array.from({ length: count }, (_value, index) => `s-${String(index)}`);
      const rows = ids.flatMap((id) => [plantSession(db, id, ['main']), plantChange(db, id), plantChange(db, id, 'another')]);
      const watched = counted(db);

      expect(resolve(watched.db, rows).rows).toEqual(rows.map(shared));
      return watched.runs();
    });

    expect(runsFor(60)).toBe(runsFor(1));
  });

  it('reads the sessions two tables lead to once', () => {
    withStore((db) => {
      plantSession(db, 's-1', ['main']);
      const change = plantChange(db, 's-1');
      const dispatch = plant(db, 'dispatches', { session_id: 's-1', ...VALUES.dispatches });
      const one = counted(db);
      const two = counted(db);

      resolve(one.db, [change]);
      resolve(two.db, [change, dispatch]);

      // The second table adds the query that finds its sessions, and none that reads them.
      expect([one.runs(), two.runs()]).toEqual([2, 3]);
    });
  });

  it('asks git once for many commits, naming every public tip', () => {
    withStore((db) => {
      const rows = [plantCommit(db, repo.root), plantCommit(db, repo.tip), plantCommit(db, repo.local)];
      const { read, asked } = loggedReader();

      const answer = resolveRowScopes(db, rows, { refs: [{ ref: 'main', tipOid: repo.root }, { ref: 'main', tipOid: repo.tip }], cwd: repo.cwd }, read);

      expect(asked).toEqual([[repo.root, repo.tip]]);
      expect(answer.rows.map((row) => row.held)).toEqual([false, false, true]);
    });
  });

  it('asks git once for calibrations, alone and beside commits', () => {
    withStore((db) => {
      const calibrations = [plantCalibration(db, [repo.root, repo.tip]), plantCalibration(db, [repo.local])];
      const commit = plantCommit(db, repo.local);
      const { read, asked } = loggedReader();
      const main = { refs: [{ ref: 'main', tipOid: repo.tip }], cwd: repo.cwd };

      const alone = resolveRowScopes(db, calibrations, main, read);
      const beside = resolveRowScopes(db, [commit, ...calibrations], main, read);

      expect(asked).toEqual([[repo.tip], [repo.tip]]);
      expect(alone.rows.map((row) => row.held)).toEqual([false, true]);
      expect(beside.rows.map((row) => row.held)).toEqual([true, false, true]);
    });
  });

  it('does not ask git when no row is a commit or names one', () => {
    withStore((db) => {
      plantCommit(db, repo.tip);
      const rows = [
        plantSession(db, 's-1', ['main']),
        plantChange(db, 's-1'),
        plantReading(db, AT),
        plantSupersede(db, `[7,"sha-a","${AT}"]`),
        plantPreflight(db),
      ];
      const { read, asked } = loggedReader();

      const answer = resolveRowScopes(db, rows, { refs: REFS, cwd: join(scope, 'nowhere') }, read);

      expect(asked).toEqual([]);
      expect(answer.problem).toBeNull();
    });
  });
});
