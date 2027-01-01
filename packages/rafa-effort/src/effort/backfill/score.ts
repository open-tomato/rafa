/**
 * How well a backfill method did over an epoch: what it answers for each
 * measured commit, held against that commit's gold and counted per regime.
 *
 * ## What is counted
 *
 * One link is a pair, a commit and an issue number, counted once however
 * often the method names it:
 *
 * | Count | The method | The gold |
 * | --- | --- | --- |
 * | `truePositives` | found it | names it |
 * | `falsePositives` | found it | does not name it |
 * | `falseNegatives` | did not find it | names it |
 *
 * `sampleSize` counts commits and not links, and a commit linked to no
 * issue is one of them: a link the method finds on it is a false positive.
 * Leaving such commits out would raise the precision. A commit with no
 * gold ({@link EpochGold.unmeasured}) is in no count, whatever the method
 * would answer for it.
 *
 * Precision and recall are `calibrationMeasures` of the three counts, the
 * function a stored record is computed with, so what is printed and what
 * is stored cannot differ. Each is null when it has nothing to divide by.
 *
 * ## A regime with no commit
 *
 * It is `uncalibrated`, with the reason, and carries no counts and no
 * measures at all: nothing was measured, which is not a measure of 0. The
 * reason is a word for the caller to phrase, as nothing here is printed.
 *
 * ## The worst mismatches
 *
 * At most {@link WORST_MISMATCHES_LIMIT} commits of each regime, from
 * those the method got wrong in any link. The most wrong links come
 * first, false positives and false negatives together, then the newest
 * commit by its author date, then the lowest hash. Dates are compared as
 * times, since a stored one keeps its author's UTC offset.
 *
 * ## What the method is given
 *
 * The three fields of {@link CommitIssueInput} and nothing else, so no
 * gold reaches it through here. The body is null: the store holds none.
 */
import type { CommitIssueInput } from './commit-issue.js';
import type { CommitGold, EpochGold } from './gold.js';
import type {
  CalibrationCounts,
  CalibrationMeasures,
  CalibrationMismatch,
  CalibrationRegime,
} from '@open-tomato/rafa/store/calibrations';

import { CALIBRATION_REGIMES, calibrationMeasures } from '@open-tomato/rafa/store/calibrations';

/** The most commits a regime's score names as its worst. */
export const WORST_MISMATCHES_LIMIT = 10;

/** A method that links commits to issues, as `commitIssues` does. */
export type CommitLinker = (commit: CommitIssueInput) => readonly number[];

/**
 * Why a regime was not measured: `no-provider` when there was no pull
 * request provider to ask, and `no-commits` when there was one and no
 * commit of the epoch has gold in the regime.
 */
export type UncalibratedReason = 'no-provider' | 'no-commits';

/** The score of a regime that holds at least one measured commit. */
export interface MeasuredRegime extends CalibrationCounts, CalibrationMeasures {
  readonly regime: CalibrationRegime;
  readonly status: 'measured';
  /** Commits measured, those linked to no issue included. Never 0. */
  readonly sampleSize: number;
  /** The commits the method got most wrong, worst first; see the module note. */
  readonly worstMismatches: readonly CalibrationMismatch[];
}

/** A regime with nothing to measure. */
export interface UncalibratedRegime {
  readonly regime: CalibrationRegime;
  readonly status: 'uncalibrated';
  readonly reason: UncalibratedReason;
}

/** What {@link scoreRegimes} says of one regime. */
export type RegimeScore = MeasuredRegime | UncalibratedRegime;

/** One measured commit with what the method found on it, and its links counted. */
interface ScoredCommit {
  readonly mismatch: CalibrationMismatch;
  readonly counts: CalibrationCounts;
  /** The links the method got wrong, found or missed. */
  readonly wrong: number;
  /** The author date as a time. */
  readonly at: number;
}

/** Holds what `linker` finds on one commit against its gold. */
function scoreCommit({ commit, issues }: CommitGold, linker: CommitLinker): ScoredCommit {
  const { sha, subject, branch, timestamp } = commit;
  const found = new Set(linker({ subject, body: null, branch }));
  const expected = new Set(issues);
  const truePositives = [...found].filter((issue) => expected.has(issue)).length;
  const falsePositives = found.size - truePositives;
  const falseNegatives = expected.size - truePositives;
  return {
    mismatch: { sha, found: [...found], expected: [...expected] },
    counts: { truePositives, falsePositives, falseNegatives },
    wrong: falsePositives + falseNegatives,
    at: Date.parse(timestamp),
  };
}

/** Orders two commits worst first; see the module note. No two commits share a hash. */
function byWorst(a: ScoredCommit, b: ScoredCommit): number {
  if (a.wrong !== b.wrong) return b.wrong - a.wrong;
  if (a.at !== b.at) return b.at - a.at;
  return a.mismatch.sha < b.mismatch.sha
    ? -1
    : 1;
}

/** One of the three counts, over every commit of a regime. */
function total(scored: readonly ScoredCommit[], count: keyof CalibrationCounts): number {
  return scored.reduce((sum, { counts }) => sum + counts[count], 0);
}

/** The score of a regime over its commits, of which there is at least one. */
function measuredRegime(regime: CalibrationRegime, scored: readonly ScoredCommit[]): MeasuredRegime {
  const counts: CalibrationCounts = {
    truePositives: total(scored, 'truePositives'),
    falsePositives: total(scored, 'falsePositives'),
    falseNegatives: total(scored, 'falseNegatives'),
  };
  return {
    regime,
    status: 'measured',
    ...counts,
    sampleSize: scored.length,
    ...calibrationMeasures(counts),
    worstMismatches: scored
      .filter(({ wrong }) => wrong > 0)
      .sort(byWorst)
      .slice(0, WORST_MISMATCHES_LIMIT)
      .map(({ mismatch }) => mismatch),
  };
}

/**
 * Scores `linker` against the gold of an epoch, one score per regime in
 * the order of `CALIBRATION_REGIMES`. Both regimes are always answered:
 * one that holds no measured commit is uncalibrated, with its reason.
 *
 * @param gold What `readGold` answered for the epoch.
 * @param linker The method to score, such as `commitIssues`.
 */
export function scoreRegimes(gold: EpochGold, linker: CommitLinker): readonly RegimeScore[] {
  return CALIBRATION_REGIMES.map((regime) => {
    const sample = gold.measured.filter((entry) => entry.regime === regime);
    if (sample.length > 0) return measuredRegime(regime, sample.map((entry) => scoreCommit(entry, linker)));
    return {
      regime,
      status: 'uncalibrated',
      reason: gold.asked
        ? 'no-commits'
        : 'no-provider',
    };
  });
}
