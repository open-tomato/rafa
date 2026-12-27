/**
 * What `rafa effort calibrate commit-issue` has to answer over the store
 * `calibration-store.ts` plants, counted by hand: for each commit the
 * issues the method finds on it and the issues its pull request closes,
 * and for each regime the counts, the precision and the recall.
 *
 * Every number is spelled. Nothing here is computed from another number
 * or read from the builder, so a wrong sum in the scorer and a wrong
 * plant in the builder both disagree with it. A change to a planted
 * subject or pull request is counted again here, by hand.
 *
 * A commit is named by its number in the fixture, which `calibrationSha`
 * turns into its hash. `found` is in the order the method reads the
 * numbers, and `expected` lowest first, as a stored mismatch holds them.
 * For one commit, a number in both is a true positive, one in `found`
 * alone a false positive and one in `expected` alone a false negative.
 *
 * | Regime | Commits | Right | Wrong | Missed | Precision | Recall |
 * | --- | --- | --- | --- | --- | --- | --- |
 * | `loop` | 40 | 28 | 12 | 22 | 28 of 40 | 28 of 50 |
 * | `hand` | 20 | 7 | 13 | 21 | 7 of 20 | 7 of 28 |
 *
 * Commits whose two lists differ: 26 in `loop` and 17 in `hand`.
 */
import type { CalibrationRegime } from '@open-tomato/rafa/store/calibrations';

/** One measured commit: what the method finds on it, and what is true of it. */
export interface CountedCommit {
  readonly commit: number;
  readonly found: readonly number[];
  readonly expected: readonly number[];
}

/** One regime's counts and measures. */
export interface CountedRegime {
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly sampleSize: number;
  readonly precision: number;
  readonly recall: number;
}

/** The measured commits of each regime, in the order committed. */
export const COUNTED_COMMITS: Readonly<Record<CalibrationRegime, readonly CountedCommit[]>> = {
  loop: [
    // Squash merges. The first seven carry the pull request's own number.
    { commit: 1, found: [101, 501], expected: [101] },
    { commit: 2, found: [102, 502], expected: [102] },
    { commit: 3, found: [103, 503], expected: [103] },
    { commit: 4, found: [104, 504], expected: [104] },
    { commit: 5, found: [105, 505], expected: [105] },
    { commit: 6, found: [106, 506], expected: [106] },
    { commit: 7, found: [107, 507], expected: [107] },
    { commit: 8, found: [108], expected: [108] },
    { commit: 9, found: [109], expected: [109] },
    { commit: 10, found: [110], expected: [110] },
    { commit: 11, found: [111], expected: [111] },
    { commit: 12, found: [112], expected: [112] },
    { commit: 13, found: [], expected: [] },
    { commit: 14, found: [514], expected: [] },
    { commit: 15, found: [515], expected: [115] },
    { commit: 16, found: [], expected: [] },
    // Listed by pull request 529, then its merge commit.
    { commit: 17, found: [129], expected: [129, 130] },
    { commit: 18, found: [129], expected: [129, 130] },
    { commit: 19, found: [130], expected: [129, 130] },
    { commit: 20, found: [], expected: [129, 130] },
    { commit: 21, found: [129, 130], expected: [129, 130] },
    { commit: 22, found: [], expected: [129, 130] },
    { commit: 23, found: [], expected: [129, 130] },
    { commit: 24, found: [129, 130], expected: [129, 130] },
    { commit: 25, found: [], expected: [129, 130] },
    { commit: 26, found: [], expected: [129, 130] },
    { commit: 27, found: [129], expected: [129, 130] },
    { commit: 28, found: [130], expected: [129, 130] },
    { commit: 29, found: [529, 129], expected: [129, 130] },
    // Listed by pull request 540, then its merge commit.
    { commit: 30, found: [140], expected: [140] },
    { commit: 31, found: [140], expected: [140] },
    { commit: 32, found: [140], expected: [140] },
    { commit: 33, found: [], expected: [140] },
    { commit: 34, found: [5000], expected: [140] },
    { commit: 35, found: [], expected: [140] },
    { commit: 36, found: [140], expected: [140] },
    { commit: 37, found: [], expected: [140] },
    { commit: 38, found: [140], expected: [140] },
    { commit: 39, found: [], expected: [140] },
    { commit: 40, found: [540, 140], expected: [140] },
  ],
  hand: [
    // Squash merges.
    { commit: 41, found: [541], expected: [141] },
    { commit: 42, found: [542], expected: [142] },
    { commit: 43, found: [143], expected: [143, 243] },
    { commit: 44, found: [144, 544], expected: [144] },
    { commit: 45, found: [545], expected: [] },
    { commit: 46, found: [], expected: [] },
    { commit: 47, found: [], expected: [] },
    { commit: 48, found: [], expected: [148] },
    { commit: 49, found: [549], expected: [149] },
    { commit: 50, found: [150, 250, 550], expected: [150, 250] },
    // Listed by pull request 559, then its merge commit.
    { commit: 51, found: [4], expected: [151, 152] },
    { commit: 52, found: [151], expected: [151, 152] },
    { commit: 53, found: [], expected: [151, 152] },
    { commit: 54, found: [151, 152], expected: [151, 152] },
    { commit: 55, found: [7], expected: [151, 152] },
    { commit: 56, found: [12], expected: [151, 152] },
    { commit: 57, found: [8], expected: [151, 152] },
    { commit: 58, found: [9], expected: [151, 152] },
    { commit: 59, found: [559], expected: [151, 152] },
    // One more squash merge.
    { commit: 60, found: [560], expected: [160] },
  ],
};

/** Each regime's counts, precision and recall. */
export const COUNTED_REGIMES: Readonly<Record<CalibrationRegime, CountedRegime>> = {
  loop: { truePositives: 28, falsePositives: 12, falseNegatives: 22, sampleSize: 40, precision: 0.7, recall: 0.56 },
  hand: { truePositives: 7, falsePositives: 13, falseNegatives: 21, sampleSize: 20, precision: 0.35, recall: 0.25 },
};

/** The commits no pull request brought in, which are in no count. */
export const COUNTED_UNMEASURED: readonly number[] = [61, 62];
