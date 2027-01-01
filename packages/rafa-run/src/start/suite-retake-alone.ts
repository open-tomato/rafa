/**
 * The retake a task, stage or pre-wrap-up step (`suite-step.ts`) makes of
 * each newly red test file, alone, before it settles: what tells a file
 * red on its own from one red only in the step's file order.
 *
 * ## Why a step reruns a red file alone
 *
 * `bun test` runs the files of one selection in one process, one after
 * another (`suite/run.ts`, "The order the files ran in"), so a
 * module-level value one test file leaves behind is read by every file
 * after it. A file failed that way is green from a shell and green in
 * the repair session that is handed it, which reruns it, changes nothing
 * and reports done, and the next step over the same selection is red
 * again. Issue 926 measured it: `src/utils/claude.test.ts` read 21 cases
 * red in the runner's task and stage steps only, each stopped by the
 * spend guard of `packages/rafa/src/core/loop/claude.ts` over a record another file had
 * left, and one run of 2026-10-10 inserted five repair tasks for it,
 * about 32 minutes of sessions that changed no file. The guard threw
 * at the time of that measurement; it has since been changed to warn
 * and start the session.
 *
 * ## The retake
 *
 * {@link retakeRedAlone} is called between the step's run and its
 * settling, after the retake on errors outside any test
 * ({@link takeRetakes}, below). It does nothing
 * when `tests.retakeRedAlone` is false, when the step was read as a stop
 * on SIGINT, or when the step holds no NEW failure: a failure the
 * baseline holds is never retaken. Else it takes the files of the new
 * failures in first-seen order (`failingFilesOf`, which leaves out a
 * blank name and one spelled as a directory: run as a path, `./` is the
 * whole project, so such a failure stays a new one with no file run for
 * it), the first {@link RETAKE_ALONE_MAX_FILES}
 * of them, and runs each as `bun test ./<file>`, one process per file,
 * through the same `runSuite` seam the step ran through, so with the
 * same directory, environment and reporter. Its JUnit file is
 * {@link aloneJunitFileFor}, `<kind>-alone-<n>.junit.xml` beside the
 * step's own, which it leaves as they were. Each retake reads as one of
 * three:
 *
 *   - **green alone**: a summary line, a JUnit file that read, no error
 *     outside any test, and no failure the baseline does not hold. The
 *     file was red only in the step ({@link AloneReading.stepOnly}),
 *     unless a file the step's own change touches ran before it (below).
 *     A file holding an inherited failure beside its new ones is green
 *     alone when only the inherited one is left.
 *   - **red alone**: a summary line and a JUnit file that read, with a
 *     failure the baseline does not hold or an error outside any test
 *     ({@link AloneReading.redAlone}).
 *   - **not read**: no summary line, no JUnit file, or a run that could
 *     not be spawned, which is warned about. The file stays a new
 *     failure, with nothing said of how it ran alone.
 *
 * A file past the cap is not run at all ({@link AloneReading.notRun})
 * and stays a new failure too. Nothing was learnt of it, so its blocker
 * says it was not run alone and may be order-dependent like the others;
 * and when every file that WAS run alone read red only in the step, it
 * names the first of those to go red and the files before it as where
 * the cause they likely share is (`suite-blocker.ts`).
 *
 * A retake ended by SIGINT, or returning after the runner received it,
 * ends the retakes and makes the step a stop
 * ({@link AloneReading.interrupted}), as the step's own run would.
 *
 * ## Green alone, after a file the step's own change touches
 *
 * A file green alone was failed by a file run before it, and that file
 * may be one the step is checking: a task that adds `a.test.ts`, which
 * leaves a value behind, reddens `b.test.ts` after it in every step
 * from then on, and reading `b` as red only in the step would let the
 * leak through each one, the pre-wrap-up step included. So a file green
 * alone is red only in the step unless a file run BEFORE it, anywhere
 * in the order of the process that ran it and not only among the
 * {@link STEP_ONLY_BEFORE} a `stepOnly` entry names, is in the step's
 * own diff: the task's since its base for a task step, the stage's for
 * a stage step, the plan's since the baseline's commit for the
 * pre-wrap-up step. The task step of a repair task reads the plan's
 * diff too: a repair that changed nothing has an empty diff of its own,
 * and the file it was handed would read red only in the step and tick
 * the repair. Such a file stays a new failure
 * ({@link AloneReading.afterTouched}), and its blocker names the changed
 * files run before it and the command that runs them and it in that
 * order (`suite-blocker.ts`).
 *
 * The diff is asked for through `readTouched`, once, and only when a
 * retake read green. Three cases are read as red only in the step,
 * since nothing says otherwise: a diff git would not answer (the step's
 * own reading of it has warned by then), a pre-wrap-up step whose
 * baseline holds no commit, and a file the step's file order does not
 * hold. A changed file run AFTER the file, the file itself, and a
 * changed file that is no test file of that process count for nothing:
 * only what ran before the file, in its process, can have left it state.
 *
 * ## What the step does with the reading
 *
 * `settleStep` takes the tests of every file red only in the step out
 * of the step's new failures ({@link withoutStepOnly}), so a step whose
 * every new failure was red only in the step is green: no blocker, no
 * repair task, no halt. The recorded step keeps them in `failures` and lists
 * each such file under `stepOnly` (`core/loop/sessions.ts`) with the names
 * of its tests, the error lines of the first, its place in the order its
 * process ran the files, and the {@link STEP_ONLY_BEFORE} files run just
 * before it, which is where the state it met came from. One warning per
 * file says the same ({@link announceStepOnly}), with the step's output
 * file. When other files stay red, the blocker (`suite-blocker.ts`)
 * names those as red again when run alone, and lists the files green
 * alone apart as not the repair's to fix.
 *
 * ## The order of a step's retakes
 *
 * A step takes two retakes, and {@link takeRetakes} is the one place
 * that orders them. First `retakeOnErrors` (`suite-step.ts`): a step
 * whose only red is errors outside any test is run once more. Then the
 * files alone, above. Then `retakeOnErrors` again, when it did not run
 * the first time and a file read red only in the step: the state one
 * file leaves behind can both fail a file after it and throw between
 * tests, and with the file's failures taken away such a step is red on
 * the error alone, the case that retake exists for. It rereads the step
 * with those files out of its new failures, records the first run with
 * them under `stepOnly`, and its retake keeps under `stepOnly` only the
 * files still red in it ({@link stillRedIn}), so the recorded step
 * never lists a file its own `failures` do not hold. The step's run is
 * taken again once at most: a step the first retake on errors already
 * reran gets no second.
 *
 * ## The cycle with `suite-step.ts`
 *
 * This module imports values back from `suite-step.ts`, which imports
 * it, as `suite-stage-step.ts` does: neither reads the other's bindings
 * at load, only inside its functions.
 */
import type { StepVerdict } from './suite-blocker.js';
import type { Settling, SuiteStepContext, SuiteStepSeams } from './suite-step.js';
import type { SuiteBaseline } from '../suite/baseline.js';
import type { SessionStepKind, SessionStepOnly } from '@open-tomato/rafa/core/loop';
import type { SuiteFailure, SuiteResult } from '@open-tomato/rafa/suite/run';

import { join, relative } from 'node:path';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { runsDir } from '@open-tomato/rafa/core/loop';
import { activeOutput, sayTo } from '@open-tomato/rafa/core/output';
import { failingFilesOf } from '@open-tomato/rafa/suite/failure-lines';
import { outputFileFor } from '@open-tomato/rafa/suite/run';

import { loopRetakeAfterTouched, loopRetakeLeft, loopRetakeRead, loopRetakeStarted } from '../output/messages.js';
import { splitFailures } from '../suite/baseline.js';

import { fileNotRunAlone, fileRunsAlone } from './check-lines.js';
import { alwaysRunJunitFileFor, isCheckInterrupted, isStepInterrupted, junitFileFor, retakeOnErrors, verdictOf } from './suite-step.js';

/** The most newly red files a step runs alone; the rest stay new failures. */
export const RETAKE_ALONE_MAX_FILES = 20;

/** The most files run just before a file that its `stepOnly` entry names. */
export const STEP_ONLY_BEFORE = 5;

/** A file green alone that ran after test files the step's own diff names. See the module note. */
export interface AfterTouched {
  readonly file: string;
  /** The files of the step's diff run before it in its process, in run order. */
  readonly touched: readonly string[];
}

/** What the retakes of one step read. See the module note. */
export interface AloneReading {
  /** The files green alone, in the order retaken. */
  readonly stepOnly: readonly SessionStepOnly[];
  /** The files red again alone, in the order retaken. */
  readonly redAlone: readonly string[];
  /** The files green alone that ran after files the step's diff names, in the order retaken; they stay new failures. */
  readonly afterTouched: readonly AfterTouched[];
  /** The newly red files past {@link RETAKE_ALONE_MAX_FILES}, which were not run alone; they stay new failures. */
  readonly notRun: readonly string[];
  /** How many files were run alone, whatever each read. */
  readonly taken: number;
  /** True when a retake was read as a stop on SIGINT. */
  readonly interrupted: boolean;
}

/** Where the `nth` retake of a `kind` step, counted from 1, has Bun write its JUnit file. */
export function aloneJunitFileFor(repoRoot: string, sessionId: string, kind: SessionStepKind, nth: number): string {
  return join(runsDir(repoRoot), sessionId, 'suite', `${kind}-alone-${nth}.junit.xml`);
}

/** How one retake read: see the module note. */
type AloneVerdict = 'green' | 'red' | 'unread';

/** Where a file ran: which of the step's processes, its place there from 1, the files just before it, and every file before it. */
interface FilePlace {
  /** The process's index in `SuiteResult.fileOrder`: 0 the step's own run, 1 its always-run run. */
  readonly run: number;
  readonly position: number;
  readonly before: readonly string[];
  /** Every file its process ran before it, in run order. */
  readonly prefix: readonly string[];
}

/** The place of `file` in the first of `orders` that holds it, or null when none does. */
function placeOf(file: string, orders: readonly (readonly string[])[]): FilePlace | null {
  for (const [run, order] of orders.entries()) {
    const at = order.indexOf(file);
    if (at >= 0) return { run, position: at + 1, before: order.slice(Math.max(0, at - STEP_ONLY_BEFORE), at), prefix: order.slice(0, at) };
  }
  return null;
}

/** The `stepOnly` entry of `file`, whose new failures in the step were `fresh`. */
function stepOnlyOf(file: string, fresh: readonly SuiteFailure[], result: SuiteResult): SessionStepOnly {
  const own = fresh.filter((failure) => failure.file === file);
  const place = placeOf(file, result.fileOrder ?? []);
  return {
    file,
    tests: own.map((failure) => failure.name),
    errorLines: own.find((failure) => failure.errorLines !== undefined)?.errorLines ?? [],
    position: place?.position ?? null,
    before: place?.before ?? [],
  };
}

/** How `retake`, one file's run alone, read against `baseline`; null is a run that could not be spawned. */
function aloneVerdict(retake: SuiteResult | null, baseline: SuiteBaseline | null): AloneVerdict {
  if (retake === null || retake.summary === null || retake.junit !== 'read') return 'unread';
  const fresh = splitFailures(retake.failures, baseline).fresh;
  return fresh.length === 0 && (retake.errors ?? 0) === 0
    ? 'green'
    : 'red';
}

/** Runs `file` alone as the `nth` retake of the step `label`, or answers null with a warning when the run throws. */
async function runAlone(context: SuiteStepContext, seams: Required<SuiteStepSeams>, { kind, label }: Pick<Settling, 'kind' | 'label'>, file: string, nth: number): Promise<SuiteResult | null> {
  fileRunsAlone(file, label);
  try {
    return await seams.runSuite({
      cwd: context.checkout,
      paths: [file],
      junitFile: aloneJunitFileFor(context.repoRoot, context.sessionId, kind, nth),
    });
  } catch (error) {
    fileNotRunAlone(file);
    activeOutput().warn(`⚠️  Could not run ${file} alone (${messageOf(error)}); it stays a new failure.`);
    return null;
  }
}

/** The files of `touched` that the process running `file` ran before it, in run order; none when its place was not read. */
function touchedBefore(file: string, result: SuiteResult, touched: ReadonlySet<string>): readonly string[] {
  return (placeOf(file, result.fileOrder ?? [])?.prefix ?? []).filter((before) => touched.has(before));
}

/** What {@link entered} reads a retake against: the step's new failures, its result, and its diff, asked for once. */
interface StepRead {
  readonly fresh: readonly SuiteFailure[];
  readonly result: SuiteResult;
  readonly touched: () => ReadonlySet<string>;
}

/**
 * `reading` with `file` entered as its retake read: red alone, green
 * alone after files the step's diff names, green alone and red only in
 * the step, or left out when not read.
 */
function entered(reading: AloneReading, how: AloneVerdict, file: string, step: StepRead): AloneReading {
  if (how === 'red') return { ...reading, redAlone: [...reading.redAlone, file] };
  if (how !== 'green') return reading;
  const touched = touchedBefore(file, step.result, step.touched());
  return touched.length > 0
    ? { ...reading, afterTouched: [...reading.afterTouched, { file, touched }] }
    : { ...reading, stepOnly: [...reading.stepOnly, stepOnlyOf(file, step.fresh, step.result)] };
}

/** `read`, asked at most once: the set of the paths it answers, empty when it answers none. */
function once(read: () => readonly string[] | null): () => ReadonlySet<string> {
  let held: ReadonlySet<string> | null = null;
  return () => {
    held ??= new Set(read() ?? []);
    return held;
  };
}

/** Says what the retakes of `taken` files read, and how many files past the cap were left as they were. */
function announceRetakes(reading: AloneReading, taken: number, left: number): void {
  const unread = taken - reading.stepOnly.length - reading.redAlone.length - reading.afterTouched.length;
  const out = activeOutput();
  sayTo(out, loopRetakeRead({ green: reading.stepOnly.length, red: reading.redAlone.length, unread }));
  if (reading.afterTouched.length > 0) sayTo(out, loopRetakeAfterTouched({ count: reading.afterTouched.length }));
  if (left > 0) sayTo(out, loopRetakeLeft({ count: left, limit: RETAKE_ALONE_MAX_FILES }));
}

/**
 * `settling` with what its newly red files read when run alone.
 * `readTouched` answers the paths of the step's own diff, or null when
 * it did not read. See the module note.
 */
export async function retakeRedAlone(context: SuiteStepContext, seams: Required<SuiteStepSeams>, settling: Settling, readTouched: () => readonly string[] | null): Promise<Settling> {
  const { label, result, baseline } = settling;
  if (!context.settings.testsRetakeRedAlone) return settling;
  if (isStepInterrupted(context, result) || isCheckInterrupted(settling)) return settling;
  const { fresh } = verdictOf(result, baseline);
  const files = failingFilesOf(fresh);
  if (files.length === 0) return settling;

  const taken = files.slice(0, RETAKE_ALONE_MAX_FILES);
  sayTo(activeOutput(), loopRetakeStarted({ label, files: files.length, taken: taken.length }));
  const step: StepRead = { fresh, result, touched: once(readTouched) };
  let reading: AloneReading = { stepOnly: [], redAlone: [], afterTouched: [], notRun: files.slice(RETAKE_ALONE_MAX_FILES), taken: taken.length, interrupted: false };
  for (const [index, file] of taken.entries()) {
    const retake = await runAlone(context, seams, settling, file, index + 1);
    if (isStepInterrupted(context, retake ?? { exitCode: 0 })) return { ...settling, alone: { ...reading, interrupted: true } };
    reading = entered(reading, aloneVerdict(retake, baseline), file, step);
  }
  announceRetakes(reading, taken.length, files.length - taken.length);
  return { ...settling, alone: reading };
}

/** `alone` with only the files red only in the step that `result` still holds a failure in. See the module note. */
export function stillRedIn(alone: AloneReading, result: SuiteResult): AloneReading {
  const red = new Set(result.failures.map((failure) => failure.file));
  return { ...alone, stepOnly: alone.stepOnly.filter((entry) => red.has(entry.file)) };
}

/**
 * `settling` after the retakes a step takes before it settles: the one
 * on errors outside any test by `rerun`, its newly red files alone, and
 * the one on errors again when the files alone left it nothing else
 * red. See the module note, "The order of a step's retakes".
 */
export async function takeRetakes(context: SuiteStepContext, seams: Required<SuiteStepSeams>, settling: Settling, rerun: () => Promise<SuiteResult>, readTouched: () => readonly string[] | null): Promise<Settling> {
  const first = await retakeOnErrors(context, seams, settling, rerun);
  const alone = await retakeRedAlone(context, seams, first, readTouched);
  const reran = first.result !== settling.result;
  return reran || (alone.alone?.stepOnly.length ?? 0) === 0
    ? alone
    : retakeOnErrors(context, seams, alone, rerun);
}

/** `verdict` without the new failures of the files `alone` read green alone. */
export function withoutStepOnly(verdict: StepVerdict, alone: AloneReading | undefined): StepVerdict {
  if (alone === undefined || alone.stepOnly.length === 0) return verdict;
  const green = new Set(alone.stepOnly.map((entry) => entry.file));
  return { ...verdict, fresh: verdict.fresh.filter((failure) => !green.has(failure.file)) };
}

/** Where `entry` ran, as the warning says it. */
function placeText(entry: SessionStepOnly): string {
  if (entry.position === null) return 'its place in the step\'s file order was not read';
  return entry.before.length === 0
    ? 'the first file of its run'
    : `file ${entry.position} of its run, after ${entry.before.join(', ')}`;
}

/** The output file of the process `file` ran in, relative to the project root: the step's own, or its always-run run's. */
function captureOf(context: SuiteStepContext, settling: Pick<Settling, 'kind' | 'result'>, file: string): string {
  const run = placeOf(file, settling.result.fileOrder ?? [])?.run ?? 0;
  const junitFile = run > 0 && (settling.kind === 'task' || settling.kind === 'stage')
    ? alwaysRunJunitFileFor(context.repoRoot, context.sessionId, settling.kind)
    : junitFileFor(context.repoRoot, context.sessionId, settling.kind);
  return relative(context.repoRoot, outputFileFor(junitFile));
}

/** Prints one warning for each file of `settling` that was red only in the step. */
export function announceStepOnly(context: SuiteStepContext, settling: Settling): void {
  for (const entry of settling.alone?.stepOnly ?? []) {
    const [first] = entry.errorLines;
    const error = first === undefined
      ? 'Bun printed no error line for it.'
      : `First error: "${first}".`;
    const count = `${entry.tests.length} ${entry.tests.length === 1
      ? 'test'
      : 'tests'}`;
    activeOutput().warn(`⚠️  Red only in the step: ${entry.file} read ${count} failing in the ${settling.label} and was green when run alone: ${placeText(entry)}. ${error} Capture: ${captureOf(context, settling, entry.file)}. It blocks nothing and gets no repair task.`);
  }
}
