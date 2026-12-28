/**
 * What the run package says while it works: one function per message, each
 * taking the message's data and answering the typed message to hand to
 * `sayTo`. The words are in `messages.en.ts`.
 *
 * A message's `summary` is the string the json output writes as a `log`
 * record's `message`, which a reader outside this repository matches on.
 * So it is the lines the message draws, joined by a newline, a blank first
 * line included. English is the only language {@link words} is given, so
 * the summary is English in every output language.
 *
 * The three messages about a task's own line, {@link loopTaskStarted},
 * {@link loopTaskResumed} and {@link loopTaskDone}, share the live line
 * {@link LOOP_TASK} and are said through `sayLive` in `live.ts`. Every
 * other way a task ends is a `warn` or `error` line of the loop, and
 * {@link taskEnded} answers the row its live line is settled with.
 */
import type { Line, Message } from '@open-tomato/rafa/ports';
import type { RecordedReport } from '@open-tomato/rafa/report/record';

import { createTranslator, line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words. */
const words = createTranslator(MESSAGES_EN);

/** The live line of the task that runs. */
export const LOOP_TASK = 'loop.task';

/** How many characters of a commit's name the loop prints. */
const SHORT_SHA_LENGTH = 7;

/** The text of `lines`, one row each, as a summary holds it. */
function summaryOf(lines: readonly Line[]): string {
  return lines.map(plainLine).join('\n');
}

/** The message `name` that draws `lines`, its summary being their text. */
function messageOfLines<const N extends string, D>(name: N, data: D, ...lines: readonly Line[]): Message<N, D> {
  return { name, data, summary: summaryOf(lines), text: () => lines };
}

/** The run is held between two tasks. It draws a blank line first, to stand apart from the task before it. */
export function loopPaused(data: { readonly session: string }): Message<'loop.paused', { readonly session: string }> {
  const { session } = data;
  const lines = [line(), line(words('loop.paused', { session }))];
  return { name: 'loop.paused', data: { session }, summary: summaryOf(lines), text: () => lines };
}

/** A held run goes on with its next task. */
export function loopResumed(data: { readonly session: string }): Message<'loop.resumed', { readonly session: string }> {
  const { session } = data;
  const lines = [line(words('loop.resumed', { session }))];
  return { name: 'loop.resumed', data: { session }, summary: summaryOf(lines), text: () => lines };
}

/** What a message about one task holds: its sentence, the declaration taken off. */
export type TaskData = { readonly task: string };

/** A task's session is about to run. It draws a blank line first, and opens the task's live line. */
export function loopTaskStarted(data: TaskData): Message<'loop.task-started', TaskData> {
  const { task } = data;
  return { ...messageOfLines('loop.task-started', { task }, line(), line(words('loop.task-started', { task }))), live: LOOP_TASK };
}

/** A blocked task's session is about to run again. It draws a blank line first, and opens the task's live line. */
export function loopTaskResumed(data: TaskData): Message<'loop.task-resumed', TaskData> {
  const { task } = data;
  return { ...messageOfLines('loop.task-resumed', { task }, line(), line(words('loop.task-resumed', { task }))), live: LOOP_TASK };
}

/** What a task's declaration came to: the flags of its session, and the keys left to its agent. */
export type TaskRoute = { readonly flags: readonly string[]; readonly suppressed: readonly string[] };

/** The flags a task's session is spawned with. */
export function loopTaskRouted(data: TaskRoute): Message<'loop.task-routed', TaskRoute> {
  const { flags, suppressed } = data;
  const spelled = flags.join(' ');
  const drawn = suppressed.length === 0
    ? line(words('loop.task-routed', { flags: spelled }))
    : line(words('loop.task-routed-partly', { flags: spelled, suppressed: suppressed.join(', ') }));
  return messageOfLines('loop.task-routed', { flags, suppressed }, drawn);
}

/** A task is ticked. It settles the task's live line. */
export function loopTaskDone(data: TaskData): Message<'loop.task-done', TaskData> {
  const { task } = data;
  return { ...messageOfLines('loop.task-done', { task }, line(words('loop.task-done', { task }))), live: LOOP_TASK, settled: true };
}

/** A task's work is committed. `sha` is the commit's whole name, or null when git did not answer it. */
export function loopTaskCommitted(data: {
  readonly sha: string | null;
  readonly subject: string;
}): Message<'loop.task-committed', { sha: string | null; subject: string }> {
  const { sha, subject } = data;
  const drawn = sha === null
    ? line(words('loop.task-committed-unnamed', { subject }))
    : line(words('loop.task-committed', { sha: marked('commit', sha.slice(0, SHORT_SHA_LENGTH)), subject }));
  return messageOfLines('loop.task-committed', { sha, subject }, drawn);
}

/** A task changed no tracked file, so there is no commit. */
export function loopNothingToCommit(): Message<'loop.nothing-to-commit', Readonly<Record<string, never>>> {
  return messageOfLines('loop.nothing-to-commit', {}, line(words('loop.nothing-to-commit')));
}

/** What became of one list of a report: the entries stored, those the store held already, and those it refused. */
export type ReportListCounts = { readonly stored: number; readonly held: number; readonly refused: number };

/** What was stored of a report: the status it names, null when it names none, and each of its lists. */
export type StoredReport = {
  readonly status: string | null;
  readonly findings: ReportListCounts;
  readonly blockers: ReportListCounts;
  readonly outOfScopeBugs: ReportListCounts;
  readonly staleDocs: ReportListCounts;
  readonly changes: ReportListCounts;
};

/** The counts of one list, from what its writer answered. */
function listCounts(result: {
  readonly appended: number;
  readonly skipped: number;
  readonly rejected: readonly unknown[];
}): ReportListCounts {
  return { stored: result.appended, held: result.skipped, refused: result.rejected.length };
}

/** A task's report is stored. `note` is the sentence core words for `record`, drawn below the task's own line. */
export function loopReportStored(record: RecordedReport, note: string): Message<'loop.report-stored', StoredReport> {
  const { reading, findings, triage, staleDocs, changes } = record;
  const data: StoredReport = {
    status: reading.report.status ?? null,
    findings: listCounts(findings),
    blockers: listCounts(triage.blockers),
    outOfScopeBugs: listCounts(triage.outOfScopeBugs),
    staleDocs: listCounts(staleDocs),
    changes: listCounts(changes),
  };
  return messageOfLines('loop.report-stored', data, line(`   ${note}`));
}

/** The lessons handed to a learning adapter, and the rule each was decided by, in their order. */
export type LessonsPushed = { readonly count: number; readonly adapter: string; readonly rules: readonly string[] };

/** A report's lessons were pushed to the run's learning adapter. */
export function loopLessonsPushed(data: LessonsPushed): Message<'loop.lessons-pushed', LessonsPushed> {
  const { count, adapter, rules } = data;
  const drawn = line(words('loop.lessons-pushed', { count, adapter, rules: rules.join(', ') }));
  return messageOfLines('loop.lessons-pushed', { count, adapter, rules }, drawn);
}

/** A way a task ends other than done. A retry or a `--continue` decision comes after one of these. */
export type TaskEnding = 'budget' | 'checkout-moved' | 'commit-refused' | 'failed' | 'held' | 'interrupted' | 'nothing-left';

/**
 * The row the live line of a task that ended as `ending` is left with, for
 * `settleLive`. It is no message: the loop's `warn` and `error` lines tell
 * a pipe and a program the same.
 */
export function taskEnded(ending: TaskEnding, task: string): Line {
  return line(words(`loop.task-ended-${ending}`, { task }));
}
