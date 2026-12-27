/**
 * The scores of a method per regime: first a regime with nothing to
 * measure and a measure with nothing to divide by, then the counts of a
 * sample counted by hand, then which mismatches are named and in what
 * order.
 */
import type { CommitGold, EpochGold } from './gold.js';
import type { MeasuredRegime } from './score.js';
import type { CalibrationRegime } from '@open-tomato/rafa/store/calibrations';
import type { CommitEffortRow } from '@open-tomato/rafa/store/types';

import { describe, expect, test } from 'bun:test';

import { commitIssues } from './commit-issue.js';
import { scoreRegimes, WORST_MISMATCHES_LIMIT } from './score.js';

const NOON = '2026-12-10T12:00:00Z';

/** A full commit hash, one per hex digit. */
const sha = (digit: string): string => digit.repeat(40);

/** A stored commit, its subject being all the method reads of it here. */
function commit(digit: string, subject: string, timestamp = NOON): CommitEffortRow {
  return {
    sha: sha(digit),
    timestamp,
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

/** A commit of `regime` truly linked to `issues`. */
function linked(regime: CalibrationRegime, of: CommitEffortRow, issues: readonly number[]): CommitGold {
  return { commit: of, pullRequest: 900, regime, issues };
}

/** The gold of an epoch whose provider was asked. */
function goldOf(measured: readonly CommitGold[], unmeasured: readonly CommitEffortRow[] = []): EpochGold {
  return { asked: true, measured, unmeasured };
}

/** The `hand` score of `measured`, which has to be a measured one. */
function handScore(measured: readonly CommitGold[]): MeasuredRegime {
  const score = scoreRegimes(goldOf(measured), commitIssues).find(({ regime }) => regime === 'hand');
  if (score?.status !== 'measured') throw new Error('the hand regime was not measured');
  return score;
}

/** The first digit of each worst mismatch's hash, in the order named. */
function worstDigits(measured: readonly CommitGold[]): string {
  return handScore(measured).worstMismatches.map(({ sha: id }) => id.charAt(0)).join('');
}

describe('scoreRegimes, with nothing to measure', () => {
  test('answers both regimes as uncalibrated, with no measure, when no provider was asked', () => {
    const gold: EpochGold = { asked: false, measured: [], unmeasured: [commit('a', 'fix: read it (#7)')] };

    expect(scoreRegimes(gold, commitIssues)).toEqual([
      { regime: 'loop', status: 'uncalibrated', reason: 'no-provider' },
      { regime: 'hand', status: 'uncalibrated', reason: 'no-provider' },
    ]);
  });

  test('answers a regime with no commit in the sample as uncalibrated beside a measured one', () => {
    const gold = goldOf([linked('hand', commit('a', 'fix: #7'), [7])], [commit('b', 'rafa-20: b')]);
    const [loop, hand] = scoreRegimes(gold, commitIssues);

    expect(loop).toEqual({ regime: 'loop', status: 'uncalibrated', reason: 'no-commits' });
    expect(hand).toMatchObject({ regime: 'hand', status: 'measured', sampleSize: 1, precision: 1, recall: 1 });
  });

  test('answers a null precision when the method found nothing', () => {
    expect(handScore([linked('hand', commit('a', 'fix: a'), [7])])).toEqual({
      regime: 'hand',
      status: 'measured',
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 1,
      sampleSize: 1,
      precision: null,
      recall: 0,
      worstMismatches: [{ sha: sha('a'), found: [], expected: [7] }],
    });
  });

  test('answers a null recall when the gold names no issue', () => {
    const score = handScore([linked('hand', commit('a', 'fix: a (#7)'), [])]);

    expect(score).toMatchObject({ falsePositives: 1, sampleSize: 1, precision: 0, recall: null });
  });
});

describe('scoreRegimes, over a sample counted by hand', () => {
  /*
   * | Commit | Regime | Found    | Expected | TP | FP | FN |
   * | a      | loop   | 20, 31   | 20       | 1  | 1  | 0  |
   * | b      | loop   | 20       | 20       | 1  | 0  | 0  |
   * | c      | loop   | none     | none     | 0  | 0  | 0  |
   * | d      | loop   | 20       | 20, 21   | 1  | 0  | 1  |
   * | 1      | hand   | 40, 41   | 42       | 0  | 2  | 1  |
   * | 2      | hand   | 42       | 42       | 1  | 0  | 0  |
   * | 3      | hand   | 43       | none     | 0  | 1  | 0  |
   */
  const gold = goldOf([
    linked('loop', commit('a', 'rafa-20: a (#31)'), [20]),
    linked('hand', commit('1', 'fix: #40, #41'), [42]),
    linked('loop', commit('b', 'rafa-20: b, closes #20'), [20]),
    linked('loop', commit('c', 'chore: c'), []),
    linked('hand', commit('2', 'fix: #42'), [42]),
    linked('loop', commit('d', 'rafa-20: d'), [20, 21]),
    linked('hand', commit('3', 'chore: #43'), []),
  ], [commit('e', 'fix: #1, #2, #3')]);

  test('counts each regime alone, unlinked commits in the sample and unmeasured ones in nothing', () => {
    expect(scoreRegimes(gold, commitIssues)).toEqual([
      {
        regime: 'loop',
        status: 'measured',
        truePositives: 3,
        falsePositives: 1,
        falseNegatives: 1,
        sampleSize: 4,
        precision: 0.75,
        recall: 0.75,
        worstMismatches: [
          { sha: sha('a'), found: [20, 31], expected: [20] },
          { sha: sha('d'), found: [20], expected: [20, 21] },
        ],
      },
      {
        regime: 'hand',
        status: 'measured',
        truePositives: 1,
        falsePositives: 3,
        falseNegatives: 1,
        sampleSize: 3,
        precision: 0.25,
        recall: 0.5,
        worstMismatches: [
          { sha: sha('1'), found: [40, 41], expected: [42] },
          { sha: sha('3'), found: [43], expected: [] },
        ],
      },
    ]);
  });

  test('counts a link once when the method names it twice', () => {
    const [loop] = scoreRegimes(goldOf([linked('loop', commit('a', 'a'), [20])]), () => [20, 20, 31, 31]);

    expect(loop).toMatchObject({ truePositives: 1, falsePositives: 1, falseNegatives: 0 });
  });

  test('gives the method the subject, a null body and the branch, and nothing else', () => {
    const given: unknown[] = [];
    const stored = { ...commit('a', 'fix: a'), branch: 'feat/rafa-20-a' };
    scoreRegimes(goldOf([linked('hand', stored, [])]), (input) => {
      given.push(input);
      return [];
    });

    expect(given).toEqual([{ subject: 'fix: a', body: null, branch: 'feat/rafa-20-a' }]);
  });
});

describe('scoreRegimes, naming the worst mismatches', () => {
  test('puts the most wrong links first, found and missed ones together, whatever the dates', () => {
    expect(worstDigits([
      linked('hand', commit('1', 'fix: #1', '2026-12-12T12:00:00Z'), []),
      linked('hand', commit('2', 'fix: #1', '2026-12-11T12:00:00Z'), [2, 3]),
      linked('hand', commit('3', 'fix: #1, #2'), []),
    ])).toBe('231');
  });

  test('breaks a tie by the newest as a time and not as text, then by the lowest hash', () => {
    expect(worstDigits([
      linked('hand', commit('c', 'fix: #1', '2026-12-10T11:00:00Z'), []),
      linked('hand', commit('b', 'fix: #1', '2026-12-10T13:00:00+02:00'), []),
      linked('hand', commit('d', 'fix: #1', '2026-12-10T10:30:00-02:00'), []),
    ])).toBe('dbc');
  });

  test('names ten of eleven mismatches, leaving out the oldest, and counts all eleven', () => {
    const eleven = [...'0123456789a'].map((digit, day) => (
      linked('hand', commit(digit, 'fix: #1', `2026-12-${String(day + 10)}T12:00:00Z`), [])
    ));

    expect(WORST_MISMATCHES_LIMIT).toBe(10);
    expect(worstDigits(eleven)).toBe('a987654321');
    expect(handScore(eleven)).toMatchObject({ falsePositives: 11, sampleSize: 11 });
  });
});
