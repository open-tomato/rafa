/**
 * Integration test of the claims mark: `readStatusSections` over planted
 * claim branches and a planted device reading, then `renderStatus` and
 * `statusData` over what it read. Nothing opens a real store, git or `gh`.
 *
 * Four branches stand on `origin`: a claim this device's store owns, one
 * another store owns, one another store handed to this store, and one
 * released. A second reading plants a store that was not read.
 */
import type { StatusConfig, StatusSeams, StatusSections } from './sections.js';
import type { ClaimRecord } from '@open-tomato/rafa/claims/record';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';
import type { CleanupSeams } from '@open-tomato/rafa-run/cleanup/index';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { formatClaimMessage } from '@open-tomato/rafa/claims/record';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';

import { SCRATCH_NOW } from '../cleanup/scratch-repository.js';
import { BRANCH, plantDemoProject } from '../tests/loop-session-fixtures.js';

import { renderStatus, statusData } from './render.js';
import { readStatusSections } from './sections.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-claims-mark-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const MINE = 'store-mine';
const THEIRS = 'store-theirs';
const TIP_SECONDS = Math.floor(SCRATCH_NOW.getTime() / 1000) - 3_600;

const CONFIG: StatusConfig = {
  planDir: '.plans',
  prBase: 'main',
  prProvider: null,
  roadmapIssue: 31,
  claimsStaleAfter: '3d',
  cleanupKeep: [],
  cleanupStaleDays: 30,
  cleanupWorktreeIdleDays: 7,
  loopWorktreeDir: '.rafa/worktrees',
  namingBranch: 'feat/{stub}',
  store: 'sqlite',
};

const REFUSED: GitResult = { ok: false, stdout: '', stderr: 'fatal: not a git repository' };

interface PlantedBranch {
  readonly branch: string;
  readonly tip: string;
  readonly commits: readonly ClaimRecord[];
}

/** The claim branches planted on `origin`, in branch name order. */
const BRANCHES: readonly PlantedBranch[] = [
  { branch: 'feat/rafa-7-own', tip: 'a'.repeat(40), commits: [{ action: 'claim', issue: 7, store: MINE }] },
  { branch: 'feat/rafa-8-other', tip: 'b'.repeat(40), commits: [{ action: 'claim', issue: 8, store: THEIRS }] },
  {
    branch: 'feat/rafa-9-handed',
    tip: 'c'.repeat(40),
    commits: [{ action: 'claim', issue: 9, store: THEIRS }, { action: 'hand', issue: 9, store: THEIRS, to: MINE }],
  },
  {
    branch: 'feat/rafa-10-freed',
    tip: 'd'.repeat(40),
    commits: [{ action: 'claim', issue: 10, store: THEIRS }, { action: 'release', issue: 10, store: THEIRS }],
  },
];

/** A git listing {@link BRANCHES} and reading their claim commits. */
function plantedGit(): GitRunner {
  const ok = (stdout: string): GitResult => ({ ok: true, stdout, stderr: '' });
  return (args) => {
    const line = args.join(' ');
    if (line === 'rev-parse --abbrev-ref HEAD') return ok(`${BRANCH}\n`);
    if (args[0] === 'for-each-ref') return ok(BRANCHES.map((one) => `${one.branch}\n`).join(''));
    const one = BRANCHES.find((planted) => line.includes(planted.branch) || line.endsWith(planted.tip));
    if (one === undefined) return REFUSED;
    if (args[0] === 'rev-parse') return ok(`${one.tip}\n`);
    if (line === `log -1 --format=%ct ${one.tip}`) return ok(`${String(TIP_SECONDS)}\n`);
    return ok(one.commits.map((record, index) => `${one.tip}${String(index)}\n${formatClaimMessage(record)}\0`).join(''));
  };
}

function seams(deviceStore: StatusSeams['deviceStore']): StatusSeams {
  const refusing: GitRunner = () => REFUSED;
  return {
    openGit: () => plantedGit(),
    openGh: () => () => Promise.resolve({ ok: true, stdout: '[]', stderr: '' }),
    pullRequests: () => createPullRequestsDouble({ findOpen: () => Promise.resolve(null) }).pulls,
    listing: () => () => Promise.resolve([]),
    blockedIssues: () => Promise.resolve({ readings: [], faults: [], problem: null, unchecked: null }),
    readRemote: () => 'https://github.com/open-tomato/rafa.git',
    isAlive: () => false,
    cleanupSeams: (_cwd, pulls): CleanupSeams => ({
      git: refusing,
      gitAt: () => refusing,
      sessions: () => [],
      modifiedAt: () => null,
      realPath: (path) => path,
      pulls,
    }),
    now: () => SCRATCH_NOW,
    timeoutMs: 100,
    deviceStore,
  };
}

function read(deviceStore: StatusSeams['deviceStore']): Promise<StatusSections> {
  const project = plantDemoProject(tempBase);
  return readStatusSections({ root: project.root, home: project.home, config: CONFIG }, seams(deviceStore));
}

/** The rendered claim lines, one per branch, keyed by issue number. */
function claimLines(sections: StatusSections): Readonly<Record<number, string>> {
  const lines = renderStatus(sections).map((line) => line.text);
  return Object.fromEntries(
    BRANCHES.map((one) => [Number(/rafa-(\d+)/.exec(one.branch)?.[1]), lines.find((text) => text.includes(`\`${one.branch}\``)) ?? '']),
  );
}

describe('the claims mark, from the reading to the rendering', () => {
  it('marks the own claim, the handover to this store, and neither the other store\'s claim nor the released one', async () => {
    const sections = await read(() => ({ ok: true, storeId: MINE, replacedIds: [], mintedAt: '2026-01-01T00:00:00.000Z' }));

    const lines = claimLines(sections);
    expect(lines[7]).toContain(`owned by store ${MINE} (this store)`);
    expect(lines[8]).toContain(`owned by store ${THEIRS},`);
    expect(lines[8]).not.toContain('(this store)');
    expect(lines[9]).toContain(`owned by store ${THEIRS}, handing over to store ${MINE} (this store)`);
    expect(lines[9]).not.toContain(`owned by store ${THEIRS} (this store)`);
    expect(lines[10]).toContain(`released by store ${THEIRS}`);
    expect(lines[10]).not.toContain('(this store)');

    const data = statusData(sections);
    expect(data.claims.read && data.claims.claims.map((row) => [row.issue, row.mine, row.handingToMine])).toEqual([
      [10, false, false],
      [7, true, false],
      [8, false, false],
      [9, false, true],
    ]);
    expect(data.claims.read && data.claims.notes.some((note) => note.startsWith('this device'))).toBe(false);
  });

  it('marks nothing and prints the rows unmarked when the store was not read, with one note naming the cause', async () => {
    const sections = await read(() => ({ ok: false, cause: 'absent', reason: 'no store here' }));

    const lines = claimLines(sections);
    for (const text of Object.values(lines)) {
      expect(text).not.toBe('');
      expect(text).not.toContain('(this store)');
    }
    const data = statusData(sections);
    expect(data.claims.read && data.claims.claims.every((row) => !row.mine && !row.handingToMine)).toBe(true);
    expect(data.claims.read && data.claims.notes.filter((note) => note.startsWith('this device\'s store was not read (absent)'))).toHaveLength(1);
  });
});
