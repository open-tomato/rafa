/**
 * What the loop says about its checks: the suite steps with their baseline
 * and retakes, the lint and the type step. The words are in
 * `messages-checks.en.ts`, and `messages.ts` beside it says what a
 * message's `summary` is for.
 *
 * ## The live line of a check
 *
 * While a check runs a terminal shows {@link LOOP_CHECK}. It opens with
 * {@link checkStarted} or {@link fileStartedAlone}, which are rows for a
 * terminal alone, since the loop never printed a line there. A verdict and
 * a stop on SIGINT are messages that settle it, said through `sayLive` in
 * `live.ts`. A check that could not run is a `warn` line, and
 * {@link checkEnded} answers the row its live line is left with.
 */
import type { Line, Message } from '@open-tomato/rafa/ports';

import { issueRef, line, marked } from '@open-tomato/rafa/core/output';

import { messageOfParts, words } from './message-parts.js';

/** The live line of the check that runs. */
export const LOOP_CHECK = 'loop.check';

/** What every line of one step or check names it by, such as `suite baseline` or `lint step after "<task>"`. */
export type CheckLabel = { readonly label: string };

/** How many of something a line counts. */
export type CheckCount = { readonly count: number };

/** `message` as the last one of a check's live line. */
function settling<M extends Message>(message: M): M {
  return { ...message, live: LOOP_CHECK, settled: true };
}

/** A run of the test suite that a step reads: its command, and Bun's summary line, null when it printed none. */
export type SuiteVerdict = {
  readonly label: string;
  readonly command: string;
  readonly exitCode: number;
  readonly summary: string | null;
};

/** How a step's suite run ended. It settles the check's live line. */
export function loopSuiteVerdict(data: SuiteVerdict): Message<'loop.suite-verdict', SuiteVerdict> {
  const { label, exitCode, summary } = data;
  const command = marked('command', data.command);
  const drawn = summary === null
    ? words('loop.suite-verdict-no-summary', { label, command, exitCode })
    : words('loop.suite-verdict', { label, command, exitCode, summary });
  return settling(messageOfParts('loop.suite-verdict', { label, command: data.command, exitCode, summary }, drawn));
}

/** A suite step ended by SIGINT. It settles the check's live line. */
export function loopSuiteInterrupted(data: CheckLabel): Message<'loop.suite-interrupted', CheckLabel> {
  const { label } = data;
  return settling(messageOfParts('loop.suite-interrupted', { label }, words('loop.suite-interrupted', { label })));
}

/** A lint or a type step ended by SIGINT. It settles the check's live line. */
export function loopCheckInterrupted(data: CheckLabel): Message<'loop.check-interrupted', CheckLabel> {
  const { label } = data;
  return settling(messageOfParts('loop.check-interrupted', { label }, words('loop.check-interrupted', { label })));
}

/** How many failures of a run the baseline already held. */
export function loopKnownFailures(data: CheckCount): Message<'loop.known-failures', CheckCount> {
  const { count } = data;
  return messageOfParts('loop.known-failures', { count }, words('loop.known-failures', { known: count }));
}

/** A failing test: its file and its full name. */
export type FailingTest = { readonly file: string; readonly name: string };

/** One failure the baseline already held. */
export function loopKnownFailure(data: FailingTest): Message<'loop.known-failure', FailingTest> {
  const { file, name } = data;
  return messageOfParts('loop.known-failure', { file, name }, words('loop.known-failure', { file: marked('file', file), name }));
}

/** How many known failures are not listed. */
export function loopKnownFailuresMore(data: CheckCount): Message<'loop.known-failures-more', CheckCount> {
  const { count } = data;
  return messageOfParts('loop.known-failures-more', { count }, words('loop.known-failures-more', { more: count }));
}

/** No baseline is taken, since no entry of `checks.*` names a check. */
export function loopBaselineNotTaken(): Message<'loop.baseline-not-taken', Readonly<Record<string, never>>> {
  return messageOfParts('loop.baseline-not-taken', {}, words('loop.baseline-not-taken'));
}

/** A stored baseline: its file's name, when it was recorded, and how many failures it holds. */
export type StoredBaseline = { readonly file: string; readonly recordedAt: string; readonly known: number };

/** The plan's stored baseline is used again. */
export function loopBaselineReused(data: StoredBaseline): Message<'loop.baseline-reused', StoredBaseline> {
  const { file, recordedAt, known } = data;
  const drawn = words('loop.baseline-reused', { file: marked('file', file), recordedAt: marked('time', recordedAt), known });
  return messageOfParts('loop.baseline-reused', { file, recordedAt, known }, drawn);
}

/** A step with an empty entry: the entry, and the task's own `tests=` value it set aside, null when there is none. */
export type UnconfiguredCheck = { readonly label: string; readonly entry: string; readonly setAside: string | null };

/** A step ran nothing, since its entry of `checks.*` is empty. */
export function loopCheckNotConfigured(data: UnconfiguredCheck): Message<'loop.check-not-configured', UnconfiguredCheck> {
  const { label, entry, setAside } = data;
  const drawn = setAside === null
    ? words('loop.check-not-configured', { label, entry })
    : words('loop.check-not-configured-set-aside', { label, entry, setAside });
  return messageOfParts('loop.check-not-configured', { label, entry, setAside }, drawn);
}

/** A step, and the entry of `checks.*` it read. */
export type EntryCheck = { readonly label: string; readonly entry: string };

/** A step ran nothing, since the paths its entry names hold no test file. */
export function loopNoTestFile(data: EntryCheck): Message<'loop.no-test-file', EntryCheck> {
  const { label, entry } = data;
  return messageOfParts('loop.no-test-file', { label, entry }, words('loop.no-test-file', { label, entry }));
}

/** A stage step ran nothing, since what the stage changed reaches no test file. */
export function loopNoStageTestFile(data: CheckLabel): Message<'loop.no-stage-test-file', CheckLabel> {
  const { label } = data;
  return messageOfParts('loop.no-stage-test-file', { label }, words('loop.no-stage-test-file', { label }));
}

/** Why the plan has no `Owns:` folders to narrow by. */
export type StageFallback = { readonly reason: string };

/** Stage steps run the tests that the stage's changes reach. */
export function loopStageByChanges(data: StageFallback): Message<'loop.stage-by-changes', StageFallback> {
  const { reason } = data;
  return messageOfParts('loop.stage-by-changes', { reason }, words('loop.stage-by-changes', { reason }));
}

/** The folders an epic owns, and its issue number. */
export type OwnedFolders = { readonly epic: number; readonly folders: readonly string[] };

/** A step, and the changed packages outside the epic's `Owns:` folders whose tests it runs too. */
export type UnownedPackages = { readonly label: string; readonly folders: readonly string[] };

/** A step also runs the tests of changed packages no `Owns:` folder holds. */
export function loopUnownedPackages(data: UnownedPackages): Message<'loop.unowned-packages', UnownedPackages> {
  const { label, folders } = data;
  return messageOfParts('loop.unowned-packages', { label, folders }, words('loop.unowned-packages', { label, folders: folders.join(', ') }));
}

/** Stage steps run the tests of the folders the plan's epic owns. */
export function loopStageByOwns(data: OwnedFolders): Message<'loop.stage-by-owns', OwnedFolders> {
  const { epic, folders } = data;
  const drawn = words('loop.stage-by-owns', { epic: issueRef(epic, 'epic'), folders: folders.join(', ') });
  return messageOfParts('loop.stage-by-owns', { epic, folders }, drawn);
}

/** A facade's test, and the file whose new import reaches past that facade. */
export type FacadeCheck = { readonly test: string; readonly file: string };

/** A facade's test joins the task step. */
export function loopFacadeCheckAdded(data: FacadeCheck): Message<'loop.facade-check-added', FacadeCheck> {
  const { test, file } = data;
  const drawn = words('loop.facade-check-added', { test: marked('file', test), file: marked('file', file) });
  return messageOfParts('loop.facade-check-added', { test, file }, drawn);
}

/** The run stops, since SIGINT ended a step. */
export function loopStoppedOnSignal(): Message<'loop.stopped-on-signal', Readonly<Record<string, never>>> {
  return messageOfParts('loop.stopped-on-signal', {}, words('loop.stopped-on-signal'));
}

/** The loop goes back for the repair a red pre-wrap-up step inserted. */
export function loopRepairDispatched(): Message<'loop.repair-dispatched', Readonly<Record<string, never>>> {
  return messageOfParts('loop.repair-dispatched', {}, words('loop.repair-dispatched'));
}

/** How many test files a step read new failures in, and how many of them it runs alone. */
export type RetakeStarted = { readonly label: string; readonly files: number; readonly taken: number };

/** The newly red files of a step are about to run again, one at a time. */
export function loopRetakeStarted(data: RetakeStarted): Message<'loop.retake-started', RetakeStarted> {
  const { label, files, taken } = data;
  return messageOfParts('loop.retake-started', { label, files, taken }, words('loop.retake-started', { label, files, taken }));
}

/** How many files run alone read green, red again, or not at all. */
export type RetakeRead = { readonly green: number; readonly red: number; readonly unread: number };

/** What the files run alone read. */
export function loopRetakeRead(data: RetakeRead): Message<'loop.retake-read', RetakeRead> {
  const { green, red, unread } = data;
  return messageOfParts('loop.retake-read', { green, red, unread }, words('loop.retake-read', { green, red, unread }));
}

/** How many files green alone stay new failures, since they ran after a file the change touches. */
export function loopRetakeAfterTouched(data: CheckCount): Message<'loop.retake-after-touched', CheckCount> {
  const { count } = data;
  return messageOfParts('loop.retake-after-touched', { count }, words('loop.retake-after-touched', { files: count }));
}

/** How many newly red files were not run alone, and the most a step takes. */
export type RetakeLeft = { readonly count: number; readonly limit: number };

/** Newly red files past the limit were not run alone. */
export function loopRetakeLeft(data: RetakeLeft): Message<'loop.retake-left', RetakeLeft> {
  const { count, limit } = data;
  return messageOfParts('loop.retake-left', { count, limit }, words('loop.retake-left', { files: count, limit }));
}

/** A lint run over a task's files. `found` is what its report counts, or null when it printed none. */
export type LintVerdict = {
  readonly label: string;
  readonly command: string;
  readonly files: number;
  readonly exitCode: number;
  readonly found: { readonly errors: number; readonly files: number } | null;
};

/** How a task's lint ended. It settles the check's live line. */
export function loopLintVerdict(data: LintVerdict): Message<'loop.lint-verdict', LintVerdict> {
  const { label, files, exitCode, found } = data;
  const command = marked('command', data.command);
  const drawn = found === null
    ? words('loop.lint-verdict-no-report', { label, command, files, exitCode })
    : words('loop.lint-verdict', { label, command, files, exitCode, errors: found.errors, failing: found.files });
  return settling(messageOfParts('loop.lint-verdict', { label, command: data.command, files, exitCode, found }, drawn));
}

/** One error a check read, as it is listed: its place, its words and its rule or code. */
export type ListedError = { readonly error: string };

/** One error of a task's lint. */
export function loopLintError(data: ListedError): Message<'loop.lint-error', ListedError> {
  const { error } = data;
  return messageOfParts('loop.lint-error', { error }, words('loop.lint-error', { error }));
}

/** How many lint errors are not listed. */
export function loopLintErrorsMore(data: CheckCount): Message<'loop.lint-errors-more', CheckCount> {
  const { count } = data;
  return messageOfParts('loop.lint-errors-more', { count }, words('loop.lint-errors-more', { more: count }));
}

/** Nothing is linted, since the checkout has no ESLint config. */
export function loopLintNoConfig(data: CheckLabel): Message<'loop.lint-no-config', CheckLabel> {
  const { label } = data;
  return messageOfParts('loop.lint-no-config', { label }, words('loop.lint-no-config', { label }));
}

/** Where a checkout's own ESLint would be. */
export type MissingEslint = { readonly label: string; readonly bin: string };

/** Nothing is linted, since the checkout has a config and no ESLint. */
export function loopLintNotInstalled(data: MissingEslint): Message<'loop.lint-not-installed', MissingEslint> {
  const { label, bin } = data;
  return messageOfParts('loop.lint-not-installed', { label, bin }, words('loop.lint-not-installed', { label, bin: marked('file', bin) }));
}

/** Nothing is linted, since the task changed no file. */
export function loopLintNoFiles(data: CheckLabel): Message<'loop.lint-no-files', CheckLabel> {
  const { label } = data;
  return messageOfParts('loop.lint-no-files', { label }, words('loop.lint-no-files', { label }));
}

/** Nothing is type-checked, since the checkout has no tsconfig. */
export function loopTypesNoConfig(data: CheckLabel): Message<'loop.types-no-config', CheckLabel> {
  const { label } = data;
  return messageOfParts('loop.types-no-config', { label }, words('loop.types-no-config', { label }));
}

/** The ending of the files a type step reads. */
export type NoTypedFiles = { readonly label: string; readonly suffix: string };

/** Nothing is type-checked, since the task changed no test file. */
export function loopTypesNoFiles(data: NoTypedFiles): Message<'loop.types-no-files', NoTypedFiles> {
  const { label, suffix } = data;
  return messageOfParts('loop.types-no-files', { label, suffix }, words('loop.types-no-files', { label, suffix }));
}

/** Why tsc could not check a task's test files, as the task's blocker says it. */
export type TypesNotChecked = { readonly label: string; readonly reason: string };

/** tsc ran and could not check the task's test files, which is red. It settles the check's live line. */
export function loopTypesNotChecked(data: TypesNotChecked): Message<'loop.types-not-checked', TypesNotChecked> {
  const { label, reason } = data;
  return settling(messageOfParts('loop.types-not-checked', { label, reason }, words('loop.types-not-checked', { label, reason })));
}

/** A type check of a task's test files: every error it read, and how many of them the commit `base` did not hold. */
export type TypesVerdict = {
  readonly label: string;
  readonly files: number;
  readonly base: string;
  readonly errors: number;
  readonly added: number;
};

/** How a task's type check ended. It settles the check's live line. */
export function loopTypesVerdict(data: TypesVerdict): Message<'loop.types-verdict', TypesVerdict> {
  const { label, files, base, errors, added } = data;
  const drawn = errors === 0
    ? words('loop.types-verdict-clean', { label, files })
    : words('loop.types-verdict', { label, files, errors, held: errors - added, base: marked('commit', base), added });
  return settling(messageOfParts('loop.types-verdict', { label, files, base, errors, added }, drawn));
}

/** One type error the task's base did not hold. */
export function loopTypeError(data: ListedError): Message<'loop.type-error', ListedError> {
  const { error } = data;
  return messageOfParts('loop.type-error', { error }, words('loop.type-error', { error }));
}

/** How many new type errors are not listed. */
export function loopTypeErrorsMore(data: CheckCount): Message<'loop.type-errors-more', CheckCount> {
  const { count } = data;
  return messageOfParts('loop.type-errors-more', { count }, words('loop.type-errors-more', { more: count }));
}

/** The `tests.alwaysRun` files that took longer than `limit` seconds, slowest first. */
export type SlowSweeps = {
  readonly limit: number;
  readonly files: readonly { readonly file: string; readonly seconds: number }[];
};

/** Files that run in every task step were slow in this one. */
export function loopSlowSweeps(data: SlowSweeps): Message<'loop.slow-sweeps', SlowSweeps> {
  const { limit, files } = data;
  const named = files.map(({ file, seconds }) => `${file} (${seconds.toFixed(1)}s)`).join(', ');
  return messageOfParts('loop.slow-sweeps', { limit, files }, words('loop.slow-sweeps', { slow: files.length, limit, files: named }));
}

/** What a check runs: a step's own suite run, its second one over the `tests.alwaysRun` files, a lint, or a type check. */
export type CheckKind = 'suite' | 'always-run' | 'lint' | 'types';

/** The row a check's live line opens with. It is no message: a pipe and a program read the verdict alone. */
export function checkStarted(kind: CheckKind, label: string): Line {
  return line(words(`loop.check-started-${kind}`, { label }));
}

/** The row a check's live line shows while one newly red file runs alone. */
export function fileStartedAlone(file: string, label: string): Line {
  return line(words('loop.file-started-alone', { file: marked('file', file), label }));
}

/** The row a check's live line is left with when `file` could not run alone. */
export function fileEndedAlone(file: string): Line {
  return line(words('loop.file-ended-alone', { file: marked('file', file) }));
}

/** Why a check that started has no verdict: it could not run, or its base could not be read. */
export type CheckEnding = 'not-run' | 'no-base';

/**
 * The row the live line of a check that ended as `ending` is left with,
 * for `settleLive`. It is no message: a `warn` line of the loop tells a
 * pipe and a program the same.
 */
export function checkEnded(ending: CheckEnding, label: string): Line {
  return line(words(`loop.check-ended-${ending}`, { label }));
}
