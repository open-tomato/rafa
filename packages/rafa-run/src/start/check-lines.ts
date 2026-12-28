/**
 * What the loop's checks say while they run and once a suite run is read:
 * the live line `loop.check` (`output/live.ts`), and the lines of a suite
 * run that `suite-step.ts` settles.
 *
 * ## The live line of a check
 *
 * A check that starts opens the line with {@link checkRuns}: a step's suite
 * run and its second one over the `tests.alwaysRun` files, the lint and the
 * type step. A newly red file run alone shows itself there too
 * ({@link fileRunsAlone}). All of it is for a terminal alone.
 *
 * The line is one for all checks, so a check that starts while it is up
 * takes it over. A task step's suite run is read after its lint and its
 * type step, so on a terminal its line is taken over by theirs, and its
 * verdict is printed where the line has been settled already.
 *
 * It is settled by the check's verdict or by a stop on SIGINT, which are
 * messages every output gets. A check that ends in neither has said why
 * with a `warn` line, and {@link checkEnds} settles it on a terminal alone.
 */
import type { CheckEnding, CheckKind } from '../output/messages.js';
import type { SuiteFailure, SuiteResult } from '@open-tomato/rafa/suite/run';

import { activeOutput, sayTo } from '@open-tomato/rafa/core/output';

import { openLive, sayLive, settleLive } from '../output/live.js';
import {
  checkEnded,
  checkStarted,
  fileEndedAlone,
  fileStartedAlone,
  LOOP_CHECK,
  loopKnownFailure,
  loopKnownFailures,
  loopKnownFailuresMore,
  loopSuiteInterrupted,
  loopSuiteVerdict,
} from '../output/messages.js';
import { milestone } from '../output/milestone.js';

/** How many known failures a step lists by name before it counts the rest. */
const KNOWN_LISTED = 10;

/** Shows, on a terminal alone, that the check `label` runs. */
export function checkRuns(kind: CheckKind, label: string): void {
  openLive(activeOutput(), LOOP_CHECK, checkStarted(kind, label));
}

/** Shows, on a terminal alone, that `file` runs alone for the step `label`. */
export function fileRunsAlone(file: string, label: string): void {
  openLive(activeOutput(), LOOP_CHECK, fileStartedAlone(file, label));
}

/** Settles, on a terminal alone, the line of `file` that could not run alone. */
export function fileNotRunAlone(file: string): void {
  settleLive(activeOutput(), LOOP_CHECK, fileEndedAlone(file));
}

/** Settles, on a terminal alone, the line of a check that ended with no verdict. It says nothing when none is up. */
export function checkEnds(ending: CheckEnding, label: string): void {
  settleLive(activeOutput(), LOOP_CHECK, checkEnded(ending, label));
}

/** Says how the suite run of the step `label` ended. */
function sayVerdict(label: string, result: SuiteResult): void {
  const { command, exitCode, summary } = result;
  sayLive(activeOutput(), milestone(loopSuiteVerdict({ label, command: command.join(' '), exitCode, summary })));
}

/** Prints a step's verdict line and its known failures. */
export function announceRun(label: string, result: SuiteResult, known: readonly SuiteFailure[]): void {
  sayVerdict(label, result);
  if (known.length === 0) return;
  const out = activeOutput();
  sayTo(out, loopKnownFailures({ count: known.length }));
  for (const { file, name } of known.slice(0, KNOWN_LISTED)) sayTo(out, loopKnownFailure({ file, name }));
  if (known.length > KNOWN_LISTED) sayTo(out, loopKnownFailuresMore({ count: known.length - KNOWN_LISTED }));
}

/** Prints that SIGINT ended the step `label`, after its verdict line when it made the run `result`. */
export function announceStopped(label: string, result: SuiteResult | null): void {
  if (result !== null) sayVerdict(label, result);
  sayLive(activeOutput(), milestone(loopSuiteInterrupted({ label })));
}
