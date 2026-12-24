/**
 * The plan one `rafa pr triage --resolve` attempt runs, filled, and the
 * `--dry-run` that prints it in place of running it.
 *
 * ## One fill for the attempt and the dry run
 *
 * {@link fillResolvePlan} is the one place an attempt's plan text is
 * made: the pinned plan for the assessment's class
 * (`../../pr/plans/load.ts`), filled from a triage block built from the
 * assessment in hand, the pull request's `baseRefName`, the failing log
 * capped by `excerptLines` (`../../pr/triage/follow-up.ts`) and the
 * cases a `ci-test` gate read as reached, then its task lines capped at
 * `pr.resolveBudget` (`../../pr/plans/budget.ts`). `./triage-resolve.ts`
 * writes that text out for the loop, and a dry run prints it, so the
 * plan a dry run shows is the plan the first attempt would write, from
 * the same code and not a copy of it.
 *
 * ## What a dry run does, and what it leaves undone
 *
 * `./triage-resolve.ts` takes every step a run takes ahead of its first
 * attempt — the author's trust, the pinned-plan check, the
 * cross-repository refusal, the head config's trust and the `ci-test`
 * gate, which runs the failing cases alone — and then answers one of
 * the three readings here in place of the attempt: the plan the first
 * attempt would run ({@link dryRunPlanLines}), the attempt guard that
 * would stop the run before any attempt ({@link dryRunStopLine}), or a
 * `conflict-version` conversion, which has no plan
 * ({@link dryRunConversionLine}). Each ends on exit 0, having added no
 * worktree, written no plan file, opened no loop, pushed nothing and
 * written no comment; `./triage.ts` assesses a dry run as `--no-comment`
 * does, so its assessment writes none either.
 */
import type { PullRequestDetail } from '../../pr/index.js';
import type { FailingCase } from '../../pr/plans/load.js';
import type { AttemptReading } from '../../pr/triage/attempts.js';
import type { TriageAssessment } from '../../pr/triage/classify.js';
import type { FailedLogEvidence } from '../../pr/triage/evidence.js';

import { withTaskBudget } from '../../pr/plans/budget.js';
import { loadPinnedPlan } from '../../pr/plans/load.js';
import { excerptLines } from '../../pr/triage/follow-up.js';

/** What every dry-run line opens with, so it reads as nothing done. */
const DRY_RUN_MARK = '🔍 --dry-run:';

/** What a dry run says it left undone, the same words on every reading. */
export const DRY_RUN_UNDONE = 'no loop was opened, nothing was pushed and no comment was written';

/** What one attempt's plan is filled from. */
export interface ResolvePlanFill {
  /** The pull request, for its head and its base. */
  readonly detail: PullRequestDetail;
  /** The assessment the attempt runs the plan of. */
  readonly assessment: TriageAssessment;
  /** The log that assessment was read from, or undefined when none was read. */
  readonly evidence: FailedLogEvidence | undefined;
  /** The cases a `ci-test` gate read as reached, or undefined outside that route. */
  readonly failingCases?: readonly FailingCase[] | undefined;
  /** The instant the triage block is stamped with, ISO 8601. */
  readonly at: string;
  /** The attempt number, counted from 1, which the block carries. */
  readonly attempt: number;
  /** `pr.resolveBudget`, in US dollars, written into every task line. */
  readonly budgetUsd: number;
}

/** The filled plan text one attempt runs; see the module note. */
export function fillResolvePlan(fill: ResolvePlanFill): string {
  const { assessment, detail } = fill;
  const block = {
    head: detail.headRefOid,
    at: fill.at,
    class: assessment.triageClass,
    simple: assessment.simple,
    attempts: fill.attempt,
    files: assessment.files,
  };
  const excerpt = fill.evidence === undefined
    ? undefined
    : excerptLines(fill.evidence);
  const plan = loadPinnedPlan(assessment.triageClass, {
    base: detail.baseRefName,
    block,
    excerpt,
    failingCases: fill.failingCases,
  });
  return withTaskBudget(plan, fill.budgetUsd);
}

/** The lines a dry run prints for the attempt `guard` lets go ahead: one headline, then the plan. */
export function dryRunPlanLines(
  number: number,
  assessment: Pick<TriageAssessment, 'triageClass'>,
  guard: Pick<AttemptReading, 'reason'>,
  plan: string,
): readonly string[] {
  return [
    `${DRY_RUN_MARK} #${String(number)} is \`${assessment.triageClass}\`, and ${guard.reason} would run the plan`
      + ` below; ${DRY_RUN_UNDONE}.`,
    plan,
  ];
}

/** The line a dry run prints when the attempt guard would stop the run before any attempt. */
export function dryRunStopLine(number: number, guard: Pick<AttemptReading, 'reason'>): string {
  return `${DRY_RUN_MARK} no attempt on #${String(number)} would run, ${guard.reason}; ${DRY_RUN_UNDONE}.`;
}

/** The line a dry run prints for a class converted in code, which has no plan to print. */
export function dryRunConversionLine(number: number, assessment: Pick<TriageAssessment, 'triageClass'>): string {
  return `${DRY_RUN_MARK} #${String(number)} is \`${assessment.triageClass}\`, which --resolve converts in code`
    + ` with no plan and no session; nothing was converted, ${DRY_RUN_UNDONE}.`;
}
