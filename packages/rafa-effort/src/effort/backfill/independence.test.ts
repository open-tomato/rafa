/**
 * The method reads no gold. One store is read twice, with its
 * `task_reports` and `sessions` rows in place and then deleted: the links
 * the method finds stay the same while the scores move, so the rows did
 * reach the gold. A provider that throws when asked stops the gold and
 * leaves the links as they were.
 */
import type { ReportedPlan, GoldProvider } from './gold.js';
import type { RegimeScore } from './score.js';
import type { CommitEffortRow, SessionEffortRow } from '@open-tomato/rafa/store/types';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { writeTaskReport } from '@open-tomato/rafa/store/reports';
import { openSqliteStore, sqliteStorePath } from '@open-tomato/rafa/store/sqlite';
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { commitIssues } from './commit-issue.js';
import { loopPlanStubs, readGold } from './gold.js';
import { scoreRegimes } from './score.js';

const REPOSITORY = 'open-tomato/rafa';
const STUB = 'rafa-20-pr-commands';
const EPOCH = { from: '2026-12-01T00:00:00Z', to: '2026-12-31T23:59:59Z' };

/** A stored commit of the epoch, its hash one letter repeated. */
function commit(letter: string, subject: string): CommitEffortRow {
  return {
    sha: letter.repeat(40),
    timestamp: '2026-12-10T12:00:00Z',
    subject,
    author: 'A Person',
    branch: null,
    filesChanged: 1,
    insertions: 1,
    deletions: 0,
    parentCount: 1,
    minutesSincePrevious: null,
  };
}

/** One commit linked rightly, one with a link too many, one the method misses. */
const COMMITS = [
  commit('a', 'rafa-20: a'),
  commit('b', 'rafa-20: b (#31)'),
  commit('c', 'chore: c'),
];

/** One squash-merged pull request per commit, from the loop's branch, each closing issue 20. */
const PROVIDER: GoldProvider = {
  listMergedWithCloses: () => Promise.resolve(COMMITS.map(({ sha }, index) => ({
    number: 31 + index,
    headRefName: `feat/${STUB}`,
    isCrossRepository: false,
    repository: REPOSITORY,
    body: '',
    mergeCommitOid: sha,
    closes: [{ number: 20, repository: REPOSITORY, url: `https://github.com/${REPOSITORY}/issues/20` }],
  }))),
  commitOids: () => Promise.reject(new Error('no squash merge has a commit list to read')),
};

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rafa-backfill-independence-'));
  const store = openSqliteStore(root);
  store.append('commits', COMMITS);
  store.append('sessions', [{ sessionId: 's1' } as SessionEffortRow]);
  writeTaskReport(root, {
    dispatch: { sessionId: 's1', planStub: STUB, taskLine: 'Add the pr commands' },
    outcome: 'done',
    report: { status: 'done' },
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Runs `use` on the store's file, opened apart from the store port. */
function onStoreFile<T>(use: (db: Database) => T): T {
  const db = new Database(sqliteStorePath(root), { readwrite: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** Deletes every row the gold's regime is read from. */
function emptyGoldTables(): void {
  onStoreFile((db) => {
    db.run('DELETE FROM task_reports');
    db.run('DELETE FROM sessions');
  });
}

/** How many rows the two gold tables hold, to show a case read what it says it read. */
function goldRowCounts(): { readonly reports: number; readonly sessions: number } {
  const reports = onStoreFile((db) => db.query('SELECT * FROM task_reports').all().length);
  return { reports, sessions: openSqliteStore(root).read('sessions').length };
}

/** What the method links each stored commit to, by the commit's hash. */
function storedLinks(): Readonly<Record<string, readonly number[]>> {
  return Object.fromEntries(openSqliteStore(root).read('commits')
    .map(({ sha, subject, branch }) => (
      [sha, commitIssues({ subject, body: null, branch })]
    )));
}

/** The scores of the method over the store, its regimes read from the store's two tables. */
async function storedScores(provider: GoldProvider): Promise<readonly RegimeScore[]> {
  const reports = onStoreFile((db) => db
    .query<ReportedPlan, []>('SELECT session_id AS sessionId, plan_stub AS planStub FROM task_reports')
    .all());
  const store = openSqliteStore(root);
  const sessionIds = new Set(store.read('sessions').map(({ sessionId }) => sessionId));
  const gold = await readGold({
    commits: store.read('commits'),
    epoch: EPOCH,
    loopStubs: loopPlanStubs(reports, sessionIds),
    provider,
    closedIssuesIn: () => [],
  });
  return scoreRegimes(gold, commitIssues);
}

const LINKS = {
  ['a'.repeat(40)]: [20],
  ['b'.repeat(40)]: [20, 31],
  ['c'.repeat(40)]: [],
};

/** The counts of the three commits, whichever regime they are scored under. */
const SCORE = {
  status: 'measured',
  sampleSize: 3,
  truePositives: 2,
  falsePositives: 1,
  falseNegatives: 1,
} as const;

describe('the method reads no gold', () => {
  test('finds the same links with task_reports and sessions filled and emptied, while the scores change', async () => {
    expect(goldRowCounts()).toEqual({ reports: 1, sessions: 1 });
    const filledLinks = storedLinks();
    const filledScores = await storedScores(PROVIDER);

    emptyGoldTables();

    expect(goldRowCounts()).toEqual({ reports: 0, sessions: 0 });
    expect(storedLinks()).toEqual(filledLinks);
    expect(filledLinks).toEqual(LINKS);
    expect(filledScores).toMatchObject([
      { regime: 'loop', ...SCORE },
      { regime: 'hand', status: 'uncalibrated' },
    ]);
    expect(await storedScores(PROVIDER)).toMatchObject([
      { regime: 'loop', status: 'uncalibrated' },
      { regime: 'hand', ...SCORE },
    ]);
  });

  test('finds the same links with a provider that throws when asked, which only the scores ask', async () => {
    let asked = 0;
    const refuse = (): never => {
      asked += 1;
      throw new Error('the provider was asked');
    };
    const throwing: GoldProvider = { listMergedWithCloses: refuse, commitOids: refuse };

    expect(storedLinks()).toEqual(LINKS);
    expect(asked).toBe(0);
    await expect(storedScores(throwing)).rejects.toThrow('the provider was asked');
    expect(asked).toBe(1);
  });
});
