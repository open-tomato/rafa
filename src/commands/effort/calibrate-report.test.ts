/**
 * The lines `calibrateReport` draws for a result written out by hand. The
 * whole report of a run is held in `calibrate.test.ts`; these hold the
 * shapes no fixture there reaches: a measure that is null, no mismatch at
 * all, one commit against many, a commit of many issues, and a held
 * record with no precision.
 */
import type { CalibrateFacts, CalibrateResult, MeasuredRegimeResult } from './calibrate-report.js';
import type { CalibrationRow } from '@open-tomato/rafa/store/calibrations';

import { describe, expect, it } from 'bun:test';

import { plainLine } from '@open-tomato/rafa/core/output';

import { calibrateReport } from './calibrate-report.js';

const FACTS: CalibrateFacts = { recording: true, subjects: new Map(), held: new Map() };

/** A regime of one commit that links to nothing, on both sides. */
const NOTHING_FOUND: MeasuredRegimeResult = {
  regime: 'hand',
  status: 'measured',
  truePositives: 0,
  falsePositives: 0,
  falseNegatives: 0,
  sampleSize: 1,
  precision: null,
  recall: null,
  worstMismatches: [],
  record: null,
};

/** A result over `regimes`. */
function result(regimes: CalibrateResult['regimes'], unmeasured = 0): CalibrateResult {
  return {
    method: 'commit-issue',
    version: 1,
    factKind: 'commit-issue-link',
    epoch: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' },
    unmeasured,
    regimes,
  };
}

/** The rows of a report as a pipe reads them, after its head. */
function rows(value: CalibrateResult, facts: CalibrateFacts = FACTS): readonly string[] {
  return calibrateReport(value, { width: undefined, facts }).map(plainLine)
    .slice(1);
}

describe('calibrateReport', () => {
  it('says a null measure in words and prints no number for it', () => {
    expect(rows(result([NOTHING_FOUND]))).toEqual([
      '0 commits no pull request brought in, left out of every count.',
      '',
      'hand: 1 commit measured',
      '  precision none, since the method found no link',
      '  recall    none, since there was no true link to find',
    ]);
  });

  it('prints a measure of 0 as a number, told apart from none', () => {
    const missed = { ...NOTHING_FOUND, falsePositives: 1, falseNegatives: 1, precision: 0, recall: 0 };

    expect(rows(result([missed]))).toContain('  precision 0.000  (0 right of 1 found)');
    expect(rows(result([missed]))).toContain('  recall    0.000  (0 found of 1 true)');
  });

  it('prints the counts beside a measure rounded to 1.000', () => {
    const almost = { ...NOTHING_FOUND, truePositives: 9999, falsePositives: 1, precision: 0.9999, recall: 1 };

    expect(rows(result([almost]))).toContain('  precision 1.000  (9999 right of 10000 found)');
  });

  it('prints the first eight issues of a mismatch and counts the rest', () => {
    const mismatch = { sha: 'a'.repeat(40), found: [1, 2, 3, 4, 5, 6, 7, 8], expected: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
    const facts = { ...FACTS, subjects: new Map([[mismatch.sha, 'Stretch 4']]) };

    expect(rows(result([{ ...NOTHING_FOUND, worstMismatches: [mismatch] }]), facts).at(-1))
      .toBe('    aaaaaaaaaa  found #1, #2, #3, #4, #5, #6, #7, #8, expected #1, #2, #3, #4, #5, #6, #7, #8 and 2 more  Stretch 4');
  });

  it('names the numbers of a held record, a null one as none', () => {
    const held: CalibrationRow = {
      id: 'c0ffee',
      method: 'commit-issue',
      methodVersion: 1,
      factKind: 'commit-issue-link',
      regime: 'hand',
      epochFrom: '2026-12-01T00:00:00.000Z',
      epochTo: '2026-12-31T23:59:59.999Z',
      measuredAt: '2026-12-20T08:00:00.000Z',
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 3,
      sampleSize: 5,
      precision: null,
      recall: 0,
      worstMismatches: [],
    };
    const regime: MeasuredRegimeResult = { ...NOTHING_FOUND, record: { id: 'c0ffee', status: 'held' } };

    expect(rows(result([regime]), { ...FACTS, held: new Map([['c0ffee', held]]) }).slice(-2)).toEqual([
      '  Already recorded as c0ffee on 2026-12-20T08:00:00.000Z. The stored record stays, and nothing was written:',
      '    precision none, recall 0.000, 0 right, 0 wrong, 3 missed, sample 5',
    ]);
  });

  it('closes a run with nothing measured and no --record with no line of its own', () => {
    const regimes = [{ regime: 'loop', status: 'uncalibrated', reason: 'no-commits' }] as const;

    expect(rows(result(regimes, 2), { ...FACTS, recording: false })).toEqual([
      '2 commits no pull request brought in, left out of every count.',
      '',
      'loop: uncalibrated. No pull request of this regime brought in a commit of the epoch.',
    ]);
  });
});
