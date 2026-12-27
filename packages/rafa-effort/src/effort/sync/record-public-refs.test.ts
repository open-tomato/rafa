/**
 * `record-public-refs.ts` over real repositories, bare `origin`
 * included, and real stores, all under `tmpdir()`: first the failures,
 * then when the provider is not asked, then what is recorded. The
 * provider is a stub that counts its calls, and {@link asked} runs the
 * same project where it IS asked, so a count of 0 is a reading.
 */
import type { PullRequestHeadsReader, RecordPublicRefsInput } from './record-public-refs.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { recordPublicRefs } from './record-public-refs.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-record-public-refs-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const AT = new Date('2026-12-01T08:00:00.000Z');
const HEAD_OID = 'a'.repeat(40);
const TRACKED: RecordPublicRefsInput['config'] = { effortSync: 'service', effortSyncRefs: 'tracked' };

/** One row of `public_refs`, as the store holds it. */
interface RefRow {
  readonly ref: string;
  readonly tip_oid: string;
  readonly first_seen_at: string;
  readonly source: string;
}

/** Runs a fixture step, or throws with what git said. */
function must(git: GitRunner, ...args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A fresh folder of the suite's own. */
function freshDir(): string {
  return realpathSync(mkdtempSync(join(scope, 'dir-')));
}

/** A repository on `main` with one commit and no `origin`, and that commit. */
function plantRepo(): { readonly checkout: string; readonly git: GitRunner; readonly main: string } {
  const checkout = freshDir();
  const git = createGitRunner(checkout);
  must(git, 'init', '--quiet', '--initial-branch=main');
  must(git, 'config', 'user.name', 'rafa test');
  must(git, 'config', 'user.email', 'rafa@example.test');
  must(git, 'config', 'commit.gpgsign', 'false');
  must(git, 'commit', '--quiet', '--allow-empty', '-m', 'root');
  return { checkout, git, main: must(git, 'rev-parse', 'HEAD') };
}

/** The same with a bare `origin` that holds `main`. */
function plantPushed(): ReturnType<typeof plantRepo> {
  const repo = plantRepo();
  const bare = join(freshDir(), 'origin.git');
  must(repo.git, 'init', '--quiet', '--bare', bare);
  must(repo.git, 'remote', 'add', 'origin', bare);
  must(repo.git, 'push', '--quiet', 'origin', 'main');
  return repo;
}

/** A state root whose store holds one session per entry of `rows`, its `row_json`. */
function plantStore(...rows: readonly string[]): string {
  const stateRoot = freshDir();
  withSqliteStore(sqliteStorePath(stateRoot), 'write', true, (db) => {
    rows.forEach((json, index) => {
      db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)').run(`session-${String(index)}`, json);
    });
  });
  return stateRoot;
}

/** A session's `row_json`, recorded on `branches`. */
function on(...branches: readonly string[]): string {
  return JSON.stringify({ gitBranchCounts: Object.fromEntries(branches.map((branch) => [branch, 1])) });
}

/** What `public_refs` holds under `stateRoot`. */
function rowsOf(stateRoot: string): readonly RefRow[] {
  return withSqliteStore(sqliteStorePath(stateRoot), 'read', false, (db) => db
    .query<RefRow, []>('SELECT ref, tip_oid, first_seen_at, source FROM public_refs ORDER BY ref, tip_oid')
    .all());
}

/** Heads the stub answers unless a case hands its own. */
const answersGone: PullRequestHeadsReader = async () => [{ headRefName: 'feat/gone', headRefOid: HEAD_OID }];

/** One call of the function, with the provider's calls and the warnings counted. */
async function record(
  input: Pick<RecordPublicRefsInput, 'stateRoot' | 'checkout'> & Partial<RecordPublicRefsInput>,
): Promise<{ readonly calls: number; readonly warnings: readonly string[] }> {
  const { listHeads = answersGone, ...rest } = input;
  const warnings: string[] = [];
  let calls = 0;
  const counted: PullRequestHeadsReader | null = listHeads === null
    ? null
    : () => {
      calls += 1;
      return listHeads();
    };
  await recordPublicRefs({
    config: TRACKED,
    warn: (message) => warnings.push(message),
    now: () => AT,
    ...rest,
    listHeads: counted,
  });
  return { calls, warnings };
}

/** The control: the same project under `tracked`, where an unknown branch asks the provider once. */
async function asked(stateRoot: string, checkout: string): Promise<number> {
  return (await record({ stateRoot, checkout })).calls;
}

/** `main` as `origin` had it. */
function mainRow(tip: string): RefRow {
  return { ref: 'main', tip_oid: tip, first_seen_at: AT.toISOString(), source: 'origin' };
}

const GONE_ROW: RefRow = { ref: 'feat/gone', tip_oid: HEAD_OID, first_seen_at: AT.toISOString(), source: 'provider' };

describe('recordPublicRefs, when something fails', () => {
  it('writes no provider row and one warning line for a rejected answer', async () => {
    const { checkout, main } = plantPushed();
    const stateRoot = plantStore(on('feat/gone'));

    const { calls, warnings } = await record({
      stateRoot,
      checkout,
      listHeads: async () => {
        throw new Error('gh pr list failed: no network\nsecond line');
      },
    });

    expect(calls).toBe(1);
    expect(warnings).toEqual([
      'effort sync: the pull requests\' heads could not be read (gh pr list failed: no network);'
        + ' rows on a branch not known to be on origin stay held',
    ]);
    expect(rowsOf(stateRoot)).toEqual([mainRow(main)]);
  });

  it('warns once and asks nobody when git cannot read the checkout', async () => {
    const stateRoot = plantStore(on('feat/gone'));

    const { calls, warnings } = await record({ stateRoot, checkout: freshDir() });

    expect(calls).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith('effort sync: origin\'s branches could not be read (git for-each-ref failed');
    expect(rowsOf(stateRoot)).toEqual([]);
  });

  it('warns once and resolves when the store cannot be opened', async () => {
    const { checkout } = plantPushed();
    const stateRoot = plantStore();
    writeFileSync(sqliteStorePath(stateRoot), 'no database, and long enough to be read as one'.repeat(40));

    const { calls, warnings } = await record({ stateRoot, checkout });

    expect(calls).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith('effort sync: the refs seen on origin could not be recorded (');
  });

  it('leaves out a head that names no branch or no commit, and records the others', async () => {
    const { checkout, main } = plantPushed();
    const stateRoot = plantStore(on('feat/gone'));

    const { warnings } = await record({
      stateRoot,
      checkout,
      listHeads: async () => [
        { headRefName: 'HEAD', headRefOid: HEAD_OID },
        { headRefName: 'feat/no-commit', headRefOid: '' },
        { headRefName: 'feat/gone', headRefOid: HEAD_OID },
      ],
    });

    expect(warnings).toEqual([]);
    expect(rowsOf(stateRoot)).toEqual([GONE_ROW, mainRow(main)]);
  });
});

describe('recordPublicRefs, when there is nothing to read', () => {
  it('ends quietly in a repository with no origin, asking nobody', async () => {
    const { checkout } = plantRepo();
    const stateRoot = plantStore(on('feat/gone'));

    expect(await record({ stateRoot, checkout })).toEqual({ calls: 0, warnings: [] });
    expect(rowsOf(stateRoot)).toEqual([]);
    expect(await asked(stateRoot, plantPushed().checkout)).toBe(1);
  });

  it('ends quietly for a store file that does not exist yet, and creates none', async () => {
    const { checkout } = plantPushed();
    const stateRoot = freshDir();

    expect(await record({ stateRoot, checkout })).toEqual({ calls: 0, warnings: [] });
    expect(existsSync(dirname(sqliteStorePath(stateRoot)))).toBe(false);
  });
});

describe('recordPublicRefs, when the provider is not asked', () => {
  it.each<RecordPublicRefsInput['config']>([
    { effortSync: 'local', effortSyncRefs: 'tracked' },
    { effortSync: 'file', effortSyncRefs: 'tracked' },
    { effortSync: 'service', effortSyncRefs: 'all' },
  ])('records origin alone under %p', async (config) => {
    const { checkout, main } = plantPushed();
    const stateRoot = plantStore(on('feat/gone'));

    expect(await record({ stateRoot, checkout, config })).toEqual({ calls: 0, warnings: [] });
    expect(rowsOf(stateRoot)).toEqual([mainRow(main)]);
    expect(await asked(stateRoot, checkout)).toBe(1);
  });

  it('asks nobody when every stored branch is on origin, HEAD and a blank name not counted', async () => {
    const { checkout } = plantPushed();
    const stateRoot = plantStore(on('main', 'HEAD', ' '), on(), '{"gitBranchCounts":["feat/x"]}', '{"gitBranchCounts":"feat/x"}', '{}', 'no json');

    expect(await record({ stateRoot, checkout })).toEqual({ calls: 0, warnings: [] });
    expect(await asked(plantStore('no json', on('main', 'HEAD', 'feat/gone')), checkout)).toBe(1);
  });

  it('asks nobody again once the provider named the branch', async () => {
    const { checkout, main } = plantPushed();
    const stateRoot = plantStore(on('feat/gone'));

    expect(await asked(stateRoot, checkout)).toBe(1);
    expect(await asked(stateRoot, checkout)).toBe(0);
    expect(rowsOf(stateRoot)).toEqual([GONE_ROW, mainRow(main)]);
  });

  it('asks nobody about a branch recorded before origin lost it', async () => {
    const { checkout, git, main } = plantPushed();
    must(git, 'push', '--quiet', 'origin', 'main:feat/gone');
    const stateRoot = plantStore(on('feat/gone'));
    await record({ stateRoot, checkout, config: { effortSync: 'local', effortSyncRefs: 'tracked' } });
    must(git, 'push', '--quiet', 'origin', '--delete', 'feat/gone');

    expect(await record({ stateRoot, checkout })).toEqual({ calls: 0, warnings: [] });
    expect(rowsOf(stateRoot)).toEqual([{ ...mainRow(main), ref: 'feat/gone' }, mainRow(main)]);
    expect(await asked(plantStore(on('feat/gone')), checkout)).toBe(1);
  });

  it('records origin and gives no line when there is no provider', async () => {
    const { checkout, main } = plantPushed();
    const stateRoot = plantStore(on('feat/gone'));

    expect(await record({ stateRoot, checkout, listHeads: null })).toEqual({ calls: 0, warnings: [] });
    expect(rowsOf(stateRoot)).toEqual([mainRow(main)]);
  });
});

describe('recordPublicRefs, when the provider answers', () => {
  it('records every head beside origin\'s branches, a branch the store never named among them', async () => {
    const { checkout, main } = plantPushed();
    const stateRoot = plantStore(on('feat/gone'));

    const { calls, warnings } = await record({
      stateRoot,
      checkout,
      listHeads: async () => [
        { headRefName: 'feat/gone', headRefOid: HEAD_OID },
        { headRefName: 'feat/other', headRefOid: HEAD_OID },
        { headRefName: 'main', headRefOid: main },
      ],
    });

    expect({ calls, warnings }).toEqual({ calls: 1, warnings: [] });
    expect(rowsOf(stateRoot)).toEqual([GONE_ROW, { ...GONE_ROW, ref: 'feat/other' }, mainRow(main)]);
  });
});
