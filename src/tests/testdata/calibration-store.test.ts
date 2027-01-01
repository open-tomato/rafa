/**
 * The calibration fixture held against its own hand-counted table: what
 * `calibration-store.ts` plants is measured by the real gold, method and
 * scorer, through the real `gh` provider over the stand-in the builder
 * writes, and every number has to be the one spelled in
 * `calibration-table.ts`.
 */
import type { CountedCommit } from './calibration-table.js';
import type { CalibrationRegime } from '@open-tomato/rafa/store/calibrations';
import type { EpochGold, MeasuredRegime } from '@open-tomato/rafa-effort';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { closedIssuesIn, createGhRunner } from '@open-tomato/rafa-board';
import { commitIssues, loopPlanStubs, readGold, scoreRegimes } from '@open-tomato/rafa-effort';
import { createGhPullRequests } from '@open-tomato/rafa-pr';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { readReportedSkills } from '@open-tomato/rafa/store/reports';
import { openSqliteStore } from '@open-tomato/rafa/store/sqlite';

import {
  CALIBRATION_EPOCH_WINDOW,
  CALIBRATION_OBSERVED,
  calibrationSha,
  plantCalibrationGh,
  plantCalibrationStore,
} from './calibration-store.js';
import { COUNTED_COMMITS, COUNTED_REGIMES, COUNTED_UNMEASURED } from './calibration-table.js';

const REGIMES: readonly CalibrationRegime[] = ['loop', 'hand'];

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-calibration-store-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const root = join(scope, 'project');
const bin = join(scope, 'bin');

let gold: EpochGold;
let asked: readonly string[];

beforeAll(async () => {
  plantCalibrationStore(root);
  const standIn = plantCalibrationGh(bin);
  const store = openSqliteStore(root);
  const sessionIds = new Set(store.read('sessions').map(({ sessionId }) => sessionId));
  gold = await readGold({
    commits: store.read('commits'),
    epoch: CALIBRATION_EPOCH_WINDOW,
    loopStubs: loopPlanStubs(readReportedSkills(root), sessionIds),
    provider: createGhPullRequests({ gh: createGhRunner({ cwd: scope, command: standIn.command }) }),
    closedIssuesIn,
  });
  asked = standIn.calls();
});

/** The rows of `entries` by their commit's hash, each without its number. */
function bySha(entries: readonly CountedCommit[]): Map<string, Omit<CountedCommit, 'commit'>> {
  return new Map(entries.map(({ commit, found, expected }) => [calibrationSha(commit), { found, expected }]));
}

describe('the planted store', () => {
  it('holds 40 loop commits with a session and a report each, 20 hand commits and two more', () => {
    const store = openSqliteStore(root);

    expect(store.read('commits')).toHaveLength(62);
    expect(store.read('sessions')).toHaveLength(40);
    expect(readReportedSkills(root)).toHaveLength(40);
    expect(COUNTED_COMMITS.loop).toHaveLength(40);
    expect(COUNTED_COMMITS.hand).toHaveLength(20);
    expect(COUNTED_UNMEASURED).toHaveLength(2);
  });

  it('has its sessions start across the span it names', () => {
    const starts = openSqliteStore(root).read('sessions')
      .map(({ firstTimestamp }) => firstTimestamp ?? '')
      .sort();

    expect([starts[0], starts.at(-1)]).toEqual([CALIBRATION_OBSERVED.from, CALIBRATION_OBSERVED.to]);
  });

  it('holds no body and no branch on any commit', () => {
    const commits = openSqliteStore(root).read('commits');

    expect(commits.filter(({ branch }) => branch !== null)).toEqual([]);
    expect(commits.filter((commit) => 'body' in commit)).toEqual([]);
  });
});

describe('the stand-in gh', () => {
  it('answers one list and the commit list of each regime\'s merge commit', () => {
    expect(asked.map((line) => line.split(' --json ')[0])).toEqual([
      'pr list --state merged --limit 5000',
      'pr view 559',
      'pr view 540',
      'pr view 529',
    ]);
  });
});

describe.each(REGIMES)('the %s regime against the hand-counted table', (regime) => {
  it('brings in the table\'s commits, each with the links it names', () => {
    const measured = gold.measured.filter((entry) => entry.regime === regime);

    const read = new Map(measured.map(({ commit, issues }) => [
      commit.sha,
      { found: commitIssues({ subject: commit.subject, body: null, branch: commit.branch }), expected: issues },
    ]));

    expect(read).toEqual(bySha(COUNTED_COMMITS[regime]));
  });

  it('scores to the table\'s counts, precision and recall', () => {
    const score = scoreRegimes(gold, commitIssues).find((entry) => entry.regime === regime) as MeasuredRegime;

    const { truePositives, falsePositives, falseNegatives, sampleSize, precision, recall } = score;

    expect({ truePositives, falsePositives, falseNegatives, sampleSize, precision, recall })
      .toEqual(COUNTED_REGIMES[regime]);
  });

  it('holds a commit linked to nothing, a merge commit with listed commits and more than ten mismatches', () => {
    const rows = COUNTED_COMMITS[regime];
    const merges = openSqliteStore(root).read('commits')
      .filter(({ parentCount }) => parentCount === 2);
    const shas = new Set(rows.map(({ commit }) => calibrationSha(commit)));
    const differing = rows.filter(({ found, expected }) => found.join() !== expected.join());

    expect(rows.some(({ found, expected }) => found.length === 0 && expected.length === 0)).toBe(true);
    expect(merges.some(({ sha }) => shas.has(sha))).toBe(true);
    expect(differing.length).toBeGreaterThan(10);
  });
});

describe('the commits no pull request brought in', () => {
  it('are the table\'s unmeasured ones, and each would have found a link', () => {
    expect(gold.unmeasured.map(({ sha }) => sha)).toEqual(COUNTED_UNMEASURED.map(calibrationSha));
    for (const { subject } of gold.unmeasured) {
      expect(commitIssues({ subject, body: null, branch: null })).not.toEqual([]);
    }
  });
});
