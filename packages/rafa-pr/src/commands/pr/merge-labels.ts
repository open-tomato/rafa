/**
 * The stage labels `rafa pr merge` takes off after a merge went
 * through (`open-tomato/rafa#872`): `rafa:in-development` and
 * `rafa:claimed`, off the issue whose claim branch was merged.
 *
 * ## Which issue
 *
 * The one the pull request's head branch names as a claim branch under
 * `naming.branch` (`claimBranchIssue`), and no other: not the other
 * issues its `Closes` lines name, which an integration branch's pull
 * request carries by the dozen and whose own claims may still be open.
 * A head branch that is no claim branch takes nothing off and sends
 * nothing.
 *
 * ## Why here
 *
 * Both ways a merge is made reach this: `rafa pr merge` typed by hand,
 * and the `merge` and `merge-unchecked` steps of `rafa next`, which call
 * this command's own function (`packages/rafa-run/src/next/actions.ts`).
 * So the labels come off once per merge, whichever way it was made.
 * `rafa-pr` may not import `rafa-run`, where the other stage-label
 * writes live (`packages/rafa-run/src/claims/labels.ts`); the removal
 * here sends the same two commands that module's `unlabelMerged` would,
 * in the same order, and words its warnings the same way.
 *
 * ## Nothing here fails the merge
 *
 * The removal is two `removeLabel` writes, the second sent even when the
 * first failed, so one failure costs one label and not both. Each
 * failure is one warning line, naming the issue, the label and what the
 * board said; nothing is thrown, and the merge's exit code is the
 * merge's. A label is only a reading of how far a claim went, for the
 * people looking at the board; the claim itself lives in git.
 */
import type { IssueBoard } from '@open-tomato/rafa-board';

import { claimBranchIssue } from '@open-tomato/rafa/claims/git';
import { CLAIMED_LABEL, IN_DEVELOPMENT_LABEL } from '@open-tomato/rafa/claims/stale';
import { messageOf } from '@open-tomato/rafa/core/config/sections';

/** The stage labels a merge takes off, in the order they are sent. */
export const MERGED_STAGE_LABELS: readonly string[] = Object.freeze([IN_DEVELOPMENT_LABEL, CLAIMED_LABEL]);

/** What {@link unlabelMergedClaim} is handed. */
export interface MergeLabelOptions {
  /** The merged pull request's head branch. */
  readonly headRefName: string;
  /** `naming.branch`, the template the head branch is read as a claim branch under. */
  readonly branchTemplate: string;
  /** The board the labels come off. */
  readonly board: IssueBoard;
  /** Takes each warning line. */
  readonly warn: (line: string) => void;
}

/** What {@link unlabelMergedClaim} did, for the issue its head branch names. */
export interface MergeLabelReport {
  /** The issue the head branch names as a claim branch. */
  readonly issue: number;
  /** The labels the board took off, in the order they were sent. */
  readonly removed: readonly string[];
  /** The labels it would not take off, each with one warning line. */
  readonly failed: readonly string[];
}

/**
 * Takes the stage labels off the issue the merged head branch names;
 * see the module note. Answers null, sending nothing, for a head branch
 * that is no claim branch. Never throws.
 */
export async function unlabelMergedClaim(options: MergeLabelOptions): Promise<MergeLabelReport | null> {
  const { headRefName, branchTemplate, board, warn } = options;
  const issue = claimBranchIssue(headRefName, branchTemplate);
  if (issue === null) return null;

  const removed: string[] = [];
  const failed: string[] = [];
  for (const label of MERGED_STAGE_LABELS) {
    try {
      await board.removeLabel(issue, label);
      removed.push(label);
    } catch (error) {
      failed.push(label);
      warn(`⚠️  claim labels: #${String(issue)} was not unlabelled ${label} on merge: ${messageOf(error)};`
        + ' the claim stands in git');
    }
  }
  return Object.freeze({ issue, removed: Object.freeze(removed), failed: Object.freeze(failed) });
}
