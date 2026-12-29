/**
 * What the loop says when a task ends in another way than done: the last
 * row of its live line, `loop.task` (`output/live.ts`), and the two lines
 * `src/start.ts` halts with. `dispatch.ts` opens that live line, and the
 * done message of `commit.ts` settles it. Each has the time it is said at
 * (`output/milestone.ts`).
 */
import type { TaskEnding } from '../output/messages.js';

import { activeOutput } from '@open-tomato/rafa/core/output';

import { settleLive } from '../output/live.js';
import { LOOP_TASK, taskEnded } from '../output/messages.js';
import { milestoneRow, milestoneText } from '../output/milestone.js';

/**
 * Settles, on a terminal alone, the line of `task`, which ended as
 * `ending`, with the time it did. It comes ahead of the retry or the
 * decision that may go on from there, and says nothing when no line is up.
 */
export function taskEnds(ending: TaskEnding, task: string): void {
  settleLive(activeOutput(), LOOP_TASK, milestoneRow(taskEnded(ending, task)));
}

/** Says the run halts on a task whose session exited `exitCode`, neither retried nor decided on. */
export function announceTaskFailed(exitCode: number): void {
  activeOutput().error(milestoneText(`\n❌ Task failed (exit ${exitCode}). Marked as blocked. Run again to retry.`));
}

/** Says the run halts after a done task whose report the store did not take. */
export function announceReportNotStored(): void {
  activeOutput().error(milestoneText('   Stopping here. The task stays ticked, so the next run starts after it.'));
}
