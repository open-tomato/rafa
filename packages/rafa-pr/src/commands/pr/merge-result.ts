/**
 * What `rafa pr merge` answers with, built as the merge goes, and how a
 * failure after the provider merged carries it.
 *
 * {@link PrMergeResult} is json mode's `data`. `./merge.ts` starts it
 * with {@link stoppedMerge}, which is the whole answer of a merge the
 * question declined, and once the provider has merged keeps it in a
 * {@link MergeRecord}, adding what each thing after the merge came to as
 * soon as it came to it.
 *
 * ## A failure after the merge
 *
 * The pull request IS merged by then, so a refusal that said only what
 * failed would leave a program not knowing that, nor which clean-up steps
 * ran. {@link carryingResult} runs what follows the merge and rethrows a
 * `CommandExit` thrown out of it with the same exit code, message, cause
 * and unanswered question, and with the record's result as its
 * `answered`. The dispatcher writes that as `data` beside `error` in json
 * mode. `draw` is false, since text mode has printed the lines already,
 * so what a person reads is unchanged.
 *
 * The steps of a clean-up that failed are the refusal's own
 * (`CleanUpRefusal` in `./merge-cleanup.ts`), since the clean-up never
 * returned: they are the result's `steps`, the failed one last with `ok:
 * false`. A key read after the point of failure keeps the value it starts
 * with, null or empty, and `freed` is left out.
 *
 * An `answered` the refusal already holds is replaced: it is the answer
 * of a step the ending ran, and the invocation's one result is the
 * merge's. An error that is no `CommandExit` is thrown on as it is, and
 * the dispatcher writes no `data` for it.
 */
import type { MergeStepReport } from './merge-cleanup.js';
import type { FollowUp } from './merge-followups.js';
import type { FreedReport } from './merge-freed.js';
import type { MergeGuardReport } from './merge-guard.js';
import type { UncheckedMergeReport } from './merge-unchecked.js';
import type { PullSource } from './pr-context.js';
import type { MergeMethod } from '../../pr/index.js';
import type { RoadmapTickResult, UnblockReport } from '@open-tomato/rafa-board';

import { CommandExit } from '@open-tomato/rafa/core/command';

import { CleanUpRefusal } from './merge-cleanup.js';

/** What json mode gives as the terminal result's `data`. */
export interface PrMergeResult {
  readonly number: number;
  /** `argument` when `<n>` named it, `branch` when the checked-out branch did. */
  readonly source: PullSource;
  /** The head branch, which the clean-up deletes unless it keeps it; see {@link PrMergeResult.kept}. */
  readonly branch: string;
  /** The base branch, which the clean-up switches to and pulls. */
  readonly base: string;
  readonly method: MergeMethod;
  /** The line the question was asked under. */
  readonly summary: string;
  /** True when the provider merged it. */
  readonly merged: boolean;
  /** True when the question was answered with anything but yes. */
  readonly declined: boolean;
  /** What the provider said about the merge, empty when it said nothing. */
  readonly detail: string;
  /**
   * Each clean-up step that ran or was skipped, in order; empty for a
   * declined merge. Where the clean-up failed, the step that failed is the
   * last one, with `ok: false`, and the steps after it are not listed.
   */
  readonly steps: readonly MergeStepReport[];
  /** Why the clean-up keeps the head branch on both sides, or null when it is one to delete or nothing merged. */
  readonly kept: string | null;
  /** The follow-ups that apply, settle last; empty when neither does. */
  readonly followUps: readonly FollowUp[];
  /** What the tick of the first board in `roadmapTicks` came to, the default board's when it was ticked; null when none was. */
  readonly roadmapTick: RoadmapTickResult | null;
  /** What the tick of every board listing a closed issue came to, or null when the pull request closes no issue. */
  readonly roadmapTicks: readonly RoadmapTickResult[] | null;
  /** What the unblock reading came to, or null when the pull request closes no issue, the mode is `native` or a failure came first. */
  readonly unblocked: UnblockReport | null;
  /** What the freed-issue reading came to under `native`, null when it closes no issue; left out in `labels` and where a failure came first. */
  readonly freed?: FreedReport | null;
  /** What `--skip-checks` read and posted, or null when the flag was not given. */
  readonly unchecked: UncheckedMergeReport | null;
  /** What the release guard answered and how the merge met it, or null where the release does not run. */
  readonly guard: MergeGuardReport | null;
}

/** What is known of a merge once its question is answered; the rest of the result has not happened yet. */
export type MergeStart = Pick<
  PrMergeResult,
  'number' | 'source' | 'branch' | 'base' | 'method' | 'summary' | 'unchecked' | 'guard'
>;

/** The result of a merge that stops at its question: nothing merged, and nothing run after it. */
export function stoppedMerge(start: MergeStart): PrMergeResult {
  const { number, source, branch, base, method, summary, unchecked, guard } = start;
  return {
    number,
    source,
    branch,
    base,
    method,
    summary,
    merged: false,
    declined: true,
    detail: '',
    steps: [],
    kept: null,
    followUps: [],
    roadmapTick: null,
    roadmapTicks: null,
    unblocked: null,
    unchecked,
    guard,
  };
}

/** The result of one merge as far as it has got. */
export interface MergeRecord {
  /** The result with everything added so far. */
  readonly result: () => PrMergeResult;
  /** Sets the keys of `found` on the result. */
  readonly add: (found: Partial<PrMergeResult>) => void;
}

/** A record starting at `start`, which is left as it is. */
export function recordMerge(start: PrMergeResult): MergeRecord {
  let current = start;
  return {
    result: () => current,
    add: (found) => {
      current = { ...current, ...found };
    },
  };
}

/** `error` with `result` as its answer when it is a `CommandExit`, else `error` itself; see the module note. */
function withResult(error: unknown, result: PrMergeResult): unknown {
  if (!(error instanceof CommandExit)) return error;
  const soFar = error instanceof CleanUpRefusal
    ? { ...result, ...error.cleanUp }
    : result;
  return new CommandExit(error.exitCode, error.message, {
    // Left out rather than undefined, as `Error` keeps a `cause` key it is handed either way.
    ...('cause' in error
      ? { cause: error.cause }
      : {}),
    ...(error.question === null
      ? {}
      : { question: error.question }),
    answered: { answer: { result: soFar }, draw: false },
  });
}

/**
 * Runs `after`, which is what follows a merge the provider made, and
 * answers what it answers. A `CommandExit` it throws is rethrown carrying
 * the result `record` has by then; see the module note.
 */
export async function carryingResult<T>(record: MergeRecord, after: () => Promise<T>): Promise<T> {
  try {
    return await after();
  } catch (error) {
    throw withResult(error, record.result());
  }
}
