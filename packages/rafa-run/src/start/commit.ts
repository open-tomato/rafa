/**
 * What becomes of a task whose session returned 0: its work committed,
 * then its tracker line marked by what git answered and by what the
 * session's own report said.
 *
 * `start()` hands each such task to {@link finishCleanExit}, which reads
 * what the report holds the task back on ({@link readReportHolds}),
 * commits and marks through {@link commitFinishedTask}, and answers the
 * outcome the loop stores the report under. `start()` stops the run on
 * every outcome but `done`. The commit goes through
 * `core/git/commit.ts` unless the `commit` seam names another runner.
 *
 * A session that left NEITHER a report the loop could read NOR a commit
 * is held rather than ticked, on one hold line per absence; either
 * absence alone still ticks. See {@link commitFinishedTask}. When such a
 * session's final message names a command it left running in the
 * background (`start/background-wait.ts`), the report's hold line names
 * that wait in place of the bare "no report".
 *
 * What the operator is told goes through the active output
 * (`core/output/active.ts`): the done, commit and nothing-to-commit
 * lines as typed messages (`output/messages.ts`), and a refused commit
 * and what held a task through `error`. The done line settles the task's
 * live line; a refused commit and a hold settle it on a terminal alone,
 * ahead of their `error` lines (`output/live.ts`).
 */
import type { CommitAttempt, CommitOptions } from '@open-tomato/rafa/core/git';
import type { ReportPresent } from '@open-tomato/rafa/report/parse';
import type { FindingOutcome } from '@open-tomato/rafa/store/findings';
import type { TaskInfo } from '@open-tomato/rafa/utils/tracker';

import { commitTaskWork } from '@open-tomato/rafa/core/git';
import { activeOutput, sayTo } from '@open-tomato/rafa/core/output';
import { stripTaskDeclaration } from '@open-tomato/rafa/core/plan';
import { parseReport } from '@open-tomato/rafa/report/parse';
import { updateTrackerLine, writeTrackerBlocker } from '@open-tomato/rafa/utils/tracker';

import { sayLive } from '../output/live.js';
import { loopNothingToCommit, loopTaskCommitted, loopTaskDone } from '../output/messages.js';
import { milestone, milestoneText } from '../output/milestone.js';

import { readBackgroundWait } from './background-wait.js';
import { taskEnds } from './task-line.js';

/** How one git invocation is made on a finished task's behalf. */
export type TaskCommitRunner = (options: CommitOptions) => CommitAttempt;

/** What {@link commitFinishedTask} needs to commit and record one task. */
export interface FinishedTaskOptions {
  /** Tracker whose line is marked once git has answered. */
  trackerPath: string;
  /** The task whose session just returned 0. */
  taskInfo: TaskInfo;
  /**
   * Directory git stages and commits in: the run's checkout
   * (`start/checkout.ts`), the working tree the task session edited.
   * The project root unless the loop runs in a linked worktree.
   */
  repoRoot: string;
  /** Commit seam. Defaults to the real helper. */
  commit?: TaskCommitRunner;
  /**
   * What the task's own report holds it back on, as
   * {@link readReportHolds} answers it. A task with any is committed and
   * then marked `[BLOCKED]` rather than ticked. Defaults to none.
   */
  holds?: readonly string[];
  /**
   * Whether the session wrote a report the loop could read. `false`
   * beside a commit that answered `nothing-to-commit` holds the task on
   * both absences; see the note. Defaults to true, so a caller that
   * reads no report marks its task as it did before.
   */
  reported?: boolean;
  /**
   * The session's final message, read only for a task held on both
   * absences, to name a command it left running in the background; see
   * {@link noReportHold}. Absent, that task's report hold is the bare
   * {@link NO_REPORT_HOLD}.
   */
  output?: string;
}

/**
 * What {@link finishCleanExit} needs: the task, and its session's output.
 * The holds and whether a report was read are the output's to answer.
 */
export interface CleanExitOptions extends Omit<FinishedTaskOptions, 'holds' | 'reported' | 'output'> {
  /** Everything the session wrote to stdout, its report included. */
  output: string;
}

/** What the loop made of a task whose session returned 0. */
export type CleanExitOutcome = Exclude<FindingOutcome, 'failed'>;

/** What {@link finishCleanExit} did with one task. */
export interface FinishedTask {
  /** What git answered. */
  attempt: CommitAttempt;
  /**
   * What held the task back: what its report held it on, or one line per
   * absence for a session that reported and committed nothing. Empty when
   * nothing held it.
   */
  holds: readonly string[];
  /** `done` for a ticked task, `blocked` for one marked `[BLOCKED]`. */
  outcome: CleanExitOutcome;
}

/**
 * The field path the report parser gives a `blockers` entry it dropped,
 * as against `blockers[0].what` for a field of an entry it kept.
 */
const DROPPED_BLOCKER_FIELD = /^blockers\[\d+\]$/;

/** The hold naming the absent half a session was asked to write. */
const NO_REPORT_HOLD = 'no report: the session wrote no rafa:report block the loop could read';

/**
 * The opening of the hold that replaces {@link NO_REPORT_HOLD} for a
 * session that ended its turn waiting on a background command; the line
 * its final message named the wait on follows it.
 */
export const BACKGROUND_WAIT_HOLD
  = 'no report: the session ended its turn waiting on a command left running in the background:';

/** The hold naming the absent half its work was asked to leave behind. */
const NO_COMMIT_HOLD = 'no commit: the task changed no tracked file';

/**
 * The line a task held on both absences is printed under, its task's
 * text after a colon; the run's closing `halt` opens with it too
 * (`stopEventsOf` in `./continue-run.ts`), so `rafa loop wait` and
 * `rafa stretch item` name the same hold the text log does.
 */
export const TASK_HELD_NOTHING_LEFT = 'Task held: its session left neither a report nor a commit';

/** The blocker text a task held on both absences carries into its next dispatch. */
export const NOTHING_REPORTED_OR_COMMITTED
  = 'the session wrote no report block and changed no tracked file';

/**
 * True for a hold a session that left nothing behind is held on: the
 * missing report, bare or naming a background wait, the missing commit,
 * or the blocker text such a task carries into its next dispatch.
 */
function isNothingLeftBehindHold(hold: string): boolean {
  return hold === NO_REPORT_HOLD
    || hold === NO_COMMIT_HOLD
    || hold === NOTHING_REPORTED_OR_COMMITTED
    || hold.startsWith(`${BACKGROUND_WAIT_HOLD} `);
}

/**
 * True when a settled task is held, and held on nothing but what its
 * session failed to leave behind: no report the loop could read and no
 * commit, the no-report hold naming a background wait included. A
 * refused commit, a report saying `status: blocked` and a listed blocker
 * each answer false: the session or git decided those, and a blind
 * re-run repeats them, where a session that left nothing behind is the
 * shape a re-run with nothing changed was measured to pass. The loop's
 * retry reads this (`start/retry-budget.ts`).
 */
export function heldOnNothingLeftBehind(finished: Pick<FinishedTask, 'attempt' | 'holds'>): boolean {
  return finished.attempt.outcome !== 'failed'
    && finished.holds.length > 0
    && finished.holds.every(isNothingLeftBehindHold);
}

/** Indents every line, so a multi-line git message reads as one block. */
function indentBlock(text: string): string {
  return text
    .split('\n')
    .map((line) => `   ${line}`)
    .join('\n');
}

/**
 * What one session's output holds its task back on, one line each, or
 * none when nothing does.
 *
 * The last `rafa:report` block holds its task when it says `status:
 * blocked`, and when it lists a blocker whatever its status says. The
 * prompt pairs `done` with `blockers: []`, so a `done` beside a blocker
 * is a session that named something left undone and claimed the task
 * anyway, and the blocker is the more specific of the two.
 *
 * A blocker counts as listed when the session wrote an entry under
 * `blockers`, kept or not. The parser drops an entry that is not a
 * mapping, a bare string among them, and keeps one with no usable
 * `what`; either still says something stopped the task, and ticking the
 * task past it would pass while wrong, where holding it costs one re-run.
 * A `blockers` value that is not a list names no entry and holds nothing.
 *
 * An output with no report the parser can read holds nothing HERE, and
 * `report/record.ts` stores the absence. What becomes of that task is
 * the exit code's and the commit's to decide, and the two of them CAN
 * hold it: a clean exit whose work also changed no tracked file left
 * nothing behind for anyone to check, and {@link commitFinishedTask}
 * holds it on one line per absence rather than ticking it. Nor does a
 * status the parser could not read hold anything, `Blocked` included:
 * only the closed word does.
 *
 * Lines come in the order status, kept blockers, dropped blockers.
 */
export function readReportHolds(output: string): readonly string[] {
  const reading = parseReport(output);
  return reading.present
    ? holdsOf(reading)
    : [];
}

/** What one readable report holds its task back on; see {@link readReportHolds}. */
function holdsOf(reading: ReportPresent): readonly string[] {
  const { report, issues } = reading;
  const holds: string[] = [];
  if (report.status === 'blocked') holds.push('status: blocked');
  for (const blocker of report.blockers) {
    holds.push(`blocker: ${blocker.what ?? 'an entry with no usable what'}`);
  }
  for (const issue of issues) {
    if (!DROPPED_BLOCKER_FIELD.test(issue.field)) continue;
    holds.push(`blocker: ${issue.field}, an entry the report parser dropped`);
  }
  return holds;
}

/**
 * True for a clean exit that left neither a report the loop could read
 * nor a commit; see {@link commitFinishedTask}.
 */
function leftNothingBehind(attempt: CommitAttempt, reported: boolean): boolean {
  return !reported && attempt.outcome === 'nothing-to-commit';
}

/**
 * The hold naming a missing report: {@link BACKGROUND_WAIT_HOLD} and the
 * waiting line when `output` names a command left running in the
 * background, {@link NO_REPORT_HOLD} otherwise, an absent `output`
 * included.
 */
function noReportHold(output: string | undefined): string {
  const waiting = output === undefined
    ? null
    : readBackgroundWait(output);
  return waiting === null
    ? NO_REPORT_HOLD
    : `${BACKGROUND_WAIT_HOLD} ${waiting}`;
}

/**
 * The holds that stand once git has answered: what the report held, plus
 * one line per absence when the session left nothing behind at all.
 *
 * The output is read for a background wait only on that last shape, so
 * a reported or ticked task's message is never read here.
 */
function holdsAfterCommit(
  holds: readonly string[],
  silent: boolean,
  output: string | undefined,
): readonly string[] {
  return silent
    ? [...holds, noReportHold(output), NO_COMMIT_HOLD]
    : holds;
}

/**
 * Stages and commits one finished task, then marks its tracker line:
 * ticked, or `[BLOCKED]` when git refused or the report held the task.
 *
 * The commit runs BEFORE the mark because the mark depends on it:
 * `updateTrackerLine` turns `- [ ]` into `- [x]` and has no way back, so a
 * tick written first could not be retracted by a commit that then failed.
 *
 * `nothing-to-commit` marks the line exactly as `committed` does, unless
 * the session reported nothing either. A task whose whole output is a
 * `.rafa/plans/` edit, a `progress.txt` append or a `/tmp` capture changes no
 * tracked file and has still done what it was asked, and its report says
 * so; blocking it would stall a plan on its most ordinary shape. See
 * `core/git/commit.ts` for the rest of that reasoning.
 *
 * The two absences TOGETHER are the shape neither of those answers.
 * `reported: false` beside a `nothing-to-commit` attempt is a session
 * that left no report the loop could read and no change anyone can
 * review, so ticking it would pass while wrong; it is held instead, on
 * two lines naming the report and the commit, and its line is marked
 * `[BLOCKED]` carrying {@link NOTHING_REPORTED_OR_COMMITTED} as its
 * blocker comment (`writeTrackerBlocker` in `utils/tracker.ts`), so the
 * task's next dispatch reads what held it. A line that comment cannot go
 * on, being no open or blocked task line with text, is marked as every
 * other hold marks it. The report's line names the wait instead when
 * `output` ends on a command left running in the background
 * ({@link BACKGROUND_WAIT_HOLD}), the shape of a session that ended its
 * one `claude -p` turn to wait for a notification it never got; the
 * output is read on this shape alone. Either absence ALONE still
 * ticks: a report beside an empty commit is the ordinary shape above,
 * and a commit beside no report is a session that did the work and
 * skipped the block.
 *
 * A task its report holds is committed all the same, and then marked
 * `[BLOCKED]`. The partial work is kept in the history rather than left
 * in the tree, where the next task's commit would take it under that
 * task's subject; the re-run of this task starts from it.
 *
 * The declaration comes off the text first. A commit subject is derived
 * from the task sentence, so a block left on it would reach the git
 * history — where nothing here can ever go back and take it out. A
 * `rafa:*` block needs no strip here: `findNextTask` never answers a
 * task line inside a closed one, so none reaches `taskInfo`. Nor does a
 * blocker comment: `findNextTask` takes it off the task text, and the
 * tick takes it off the line.
 *
 * A blocked task stops the loop rather than moving on, however it came
 * to be blocked. It has to: `findNextTask` resumes a blocked task FIRST,
 * so carrying on would re-dispatch this same task immediately and
 * forever, and neither a rejected hook, a broken index nor a blocker the
 * session named is something the next task can fix. A refused commit
 * leaves the work STAGED — git does not unstage what a pre-commit hook
 * refused — so the next run sees the tree as the session left it.
 */
export function commitFinishedTask(options: FinishedTaskOptions): CommitAttempt {
  const { taskInfo, trackerPath } = options;
  const commit = options.commit ?? commitTaskWork;
  const reported = options.reported ?? true;
  const reportHolds = options.holds ?? [];
  const taskText = stripTaskDeclaration(taskInfo.task);

  const attempt = commit({ taskText, cwd: options.repoRoot });
  const out = activeOutput();

  if (attempt.outcome === 'failed') {
    updateTrackerLine(trackerPath, taskInfo.lineNum, 'blocked');
    taskEnds('commit-refused', taskText);
    out.error(milestoneText(`\n❌ Commit refused at the ${attempt.failedStep} step (exit ${attempt.exitCode}).`));
    if (attempt.message.length > 0) out.error(indentBlock(attempt.message));
    out.error('   The work is staged and still in the tree. Task marked as blocked.');
    out.error('   Fix the cause and run again to retry this task.');
    return attempt;
  }

  const silent = leftNothingBehind(attempt, reported);
  const holds = holdsAfterCommit(reportHolds, silent, options.output);
  const held = holds.length > 0;
  const marked = silent
    && writeTrackerBlocker(trackerPath, taskInfo.lineNum, NOTHING_REPORTED_OR_COMMITTED);
  if (!marked) {
    updateTrackerLine(trackerPath, taskInfo.lineNum, held
      ? 'blocked'
      : 'done');
  }
  if (held) {
    taskEnds(silent
      ? 'nothing-left'
      : 'held', taskText);
    out.error(milestoneText(silent
      ? `\n⛔ ${TASK_HELD_NOTHING_LEFT}: ${taskText}`
      : `\n⛔ Task blocked by its own report: ${taskText}`));
    for (const hold of holds) out.error(indentBlock(hold));
  } else {
    sayLive(out, milestone(loopTaskDone({ task: taskText })));
  }
  sayTo(out, attempt.outcome === 'committed'
    ? loopTaskCommitted({ sha: attempt.sha ?? null, subject: attempt.subject })
    : loopNothingToCommit());
  if (held) {
    out.error(silent
      ? '   Task marked as blocked. Run again to retry it, and end the session on its rafa:report block.'
      : '   Task marked as blocked. Resolve what its report names, then run again to resume it.');
  }

  return attempt;
}

/**
 * Settles a task whose session returned 0: reads what its report holds
 * it back on, commits and marks it, and answers the outcome its report
 * is stored under.
 *
 * `blocked` when git refused the commit, when the report held the task,
 * and when the session wrote no report the loop could read and changed
 * no tracked file either; `done` otherwise. The exit code alone decides
 * `failed`, so a clean exit never answers it, whatever the report says.
 *
 * {@link FinishedTask.holds} carries the holds that stood once git had
 * answered, so a task held on both absences answers the two lines naming
 * them, not the empty list its unreadable report held.
 */
export function finishCleanExit(options: CleanExitOptions): FinishedTask {
  const { output, ...task } = options;
  const reading = parseReport(output);
  const reported = reading.present;
  const reportHolds = reported
    ? holdsOf(reading)
    : [];
  const attempt = commitFinishedTask({ ...task, holds: reportHolds, reported, output });
  const holds = holdsAfterCommit(reportHolds, leftNothingBehind(attempt, reported), output);
  const blocked = attempt.outcome === 'failed' || holds.length > 0;
  return {
    attempt,
    holds,
    outcome: blocked
      ? 'blocked'
      : 'done',
  };
}
