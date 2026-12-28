/**
 * What the loop says about what a task or a run left behind: the bugs a
 * report named, the plan's follow-up issue, the conventions and lessons
 * its pull request names, the stale documentation, and how a `--continue`
 * run goes on. The words are in `messages-follow-up.en.ts`, and
 * `messages.ts` beside it says what a message's `summary` is for. None of
 * them has a live line.
 *
 * A session's own text reaches some of these messages, and `data` holds
 * it as the sentence does. So a caller hands in text it has redacted
 * already, as it did when each line was one string.
 */
import type { LinePart, Message } from '@open-tomato/rafa/ports';

import { issueRef, marked } from '@open-tomato/rafa/core/output';

import { belowBlank, messageOfParts, words } from './message-parts.js';

/** A pull request's number, as a part. */
function pullRef(number: number): LinePart {
  return issueRef(number, 'pr');
}

/** An issue on a tracker: its URL, null or left out when the tracker has none, or else its kind and id name it. */
export type TrackedIssue = {
  readonly kind: string;
  readonly externalId: string;
  readonly url?: string | null | undefined;
};

/** How a line names an issue: its URL, or its kind and id when it has none. */
function issueName(issue: TrackedIssue): string {
  return issue.url ?? `${issue.kind} issue ${issue.externalId}`;
}

/** An issue's name as a part, which leads to it when it is a URL. */
function issuePart(issue: TrackedIssue): LinePart {
  const text = issueName(issue);
  return typeof issue.url === 'string'
    ? { text, href: issue.url }
    : { text };
}

/** The tracker a run's public bugs go to, and the kinds of the ones passed over ahead of it. */
export type TriageTracker = { readonly tracker: string; readonly passedOver: readonly string[] };

/** The tracker of the run's public bugs was resolved. */
export function loopTriageTracker(data: TriageTracker): Message<'loop.triage-tracker', TriageTracker> {
  const { tracker, passedOver } = data;
  const drawn = passedOver.length === 0
    ? words('loop.triage-tracker', { tracker })
    : words('loop.triage-tracker-fallback', { tracker, passedOver: passedOver.map((kind) => `\`${kind}\``).join(', ') });
  return messageOfParts('loop.triage-tracker', { tracker, passedOver }, drawn);
}

/** One line of what triage did, as `describeStartTriage` words it. */
export type TriageNote = { readonly note: string };

/** What triage did with a blocker, a bug or a stale doc line of a report. */
export function loopTriageNote(data: TriageNote): Message<'loop.triage-note', TriageNote> {
  const { note } = data;
  return messageOfParts('loop.triage-note', { note }, words('loop.triage-note', { note }));
}

/** An issue a line is about, by its name, and its title. */
export type NamedIssue = { readonly issue: string; readonly title: string };

/** What a line about an issue is made from. */
export type IssueTitled = { readonly issue: TrackedIssue; readonly title: string };

/** An issue and how many lines were written to it. */
export type IssueLines = { readonly issue: string; readonly title: string; readonly count: number };

/** The plan's follow-up issue was opened. */
export function loopFollowUpsOpened(input: IssueTitled & { readonly count: number }): Message<'loop.follow-ups-opened', IssueLines> {
  const { issue, title, count } = input;
  const drawn = words('loop.follow-ups-opened', { issue: issuePart(issue), title, count });
  return messageOfParts('loop.follow-ups-opened', { issue: issueName(issue), title, count }, drawn);
}

/** The lines the plan's follow-up issue lacked were added to it. */
export function loopFollowUpsAdded(input: IssueTitled & { readonly count: number }): Message<'loop.follow-ups-added', IssueLines> {
  const { issue, title, count } = input;
  const drawn = words('loop.follow-ups-added', { issue: issuePart(issue), title, count });
  return messageOfParts('loop.follow-ups-added', { issue: issueName(issue), title, count }, drawn);
}

/** The plan's follow-up issue holds every line already. */
export function loopFollowUpsHeld(input: IssueTitled): Message<'loop.follow-ups-held', NamedIssue> {
  const { issue, title } = input;
  const drawn = words('loop.follow-ups-held', { issue: issuePart(issue), title });
  return messageOfParts('loop.follow-ups-held', { issue: issueName(issue), title }, drawn);
}

/** The title an issue would have had, and why no tracker holds it. */
export type FollowUpsUntracked = { readonly title: string; readonly reason: string };

/** No tracker can hold the follow-up issue. Its lines are printed below, a {@link loopFollowUpsLine} each. */
export function loopFollowUpsUntracked(data: FollowUpsUntracked): Message<'loop.follow-ups-untracked', FollowUpsUntracked> {
  const { title, reason } = data;
  return messageOfParts('loop.follow-ups-untracked', { title, reason }, words('loop.follow-ups-untracked', { title, reason }));
}

/** One line of an issue. */
export type IssueLine = { readonly line: string };

/** One line of a follow-up issue no tracker can hold. */
export function loopFollowUpsLine(data: IssueLine): Message<'loop.follow-ups-line', IssueLine> {
  const { line } = data;
  return messageOfParts('loop.follow-ups-line', { line }, words('loop.follow-ups-line', { line }));
}

/** A pull request whose body was read or written. */
export type PullWritten = { readonly number: number };

/** The body of the pull request holds every convention line already. */
export function loopConventionsHeld(data: PullWritten): Message<'loop.conventions-held', PullWritten> {
  const { number } = data;
  return messageOfParts('loop.conventions-held', { number }, words('loop.conventions-held', { pull: pullRef(number) }));
}

/** A pull request, and how many lines its body was given. */
export type ConventionsAdded = { readonly number: number; readonly count: number };

/** The plan's convention lines are in the body of the pull request. */
export function loopConventionsAdded(data: ConventionsAdded): Message<'loop.conventions-added', ConventionsAdded> {
  const { number, count } = data;
  return messageOfParts('loop.conventions-added', { number, count }, words('loop.conventions-added', { count, pull: pullRef(number) }));
}

/** A lesson, by its id, and the file it was promoted to. */
export type LessonPromoted = { readonly lesson: string; readonly path: string };

/** A lesson's promotion was checked and recorded. */
export function loopLessonPromoted(data: LessonPromoted): Message<'loop.lesson-promoted', LessonPromoted> {
  const { lesson, path } = data;
  return messageOfParts('loop.lesson-promoted', { lesson, path }, words('loop.lesson-promoted', { lesson, path: marked('file', path) }));
}

/** The pull request names the lessons it does not carry already. */
export function loopUnpromotedHeld(data: PullWritten): Message<'loop.unpromoted-held', PullWritten> {
  const { number } = data;
  return messageOfParts('loop.unpromoted-held', { number }, words('loop.unpromoted-held', { pull: pullRef(number) }));
}

/** The lessons the pull request does not carry are now named in its body. */
export function loopUnpromotedWritten(data: PullWritten): Message<'loop.unpromoted-written', PullWritten> {
  const { number } = data;
  return messageOfParts('loop.unpromoted-written', { number }, words('loop.unpromoted-written', { pull: pullRef(number) }));
}

/** An issue, its title, and the stale doc line it was asked to hold. */
export type StaleDocIssue = { readonly issue: string; readonly title: string; readonly line: string };

/** What a line about a stale doc line on an issue is made from. */
export type StaleDocInput = IssueTitled & IssueLine;

/** An issue was opened holding the stale doc line. */
export function loopStaleDocOpened(input: StaleDocInput): Message<'loop.stale-doc-opened', StaleDocIssue> {
  const { issue, title, line } = input;
  const drawn = words('loop.stale-doc-opened', { issue: issuePart(issue), title, line });
  return messageOfParts('loop.stale-doc-opened', { issue: issueName(issue), title, line }, drawn);
}

/** The stale doc line was added to the open issue. */
export function loopStaleDocAdded(input: StaleDocInput): Message<'loop.stale-doc-added', StaleDocIssue> {
  const { issue, title, line } = input;
  const drawn = words('loop.stale-doc-added', { issue: issuePart(issue), title, line });
  return messageOfParts('loop.stale-doc-added', { issue: issueName(issue), title, line }, drawn);
}

/** The open issue holds the stale doc line already. */
export function loopStaleDocHeld(input: StaleDocInput): Message<'loop.stale-doc-held', StaleDocIssue> {
  const { issue, title, line } = input;
  const drawn = words('loop.stale-doc-held', { issue: issuePart(issue), title, line });
  return messageOfParts('loop.stale-doc-held', { issue: issueName(issue), title, line }, drawn);
}

/** A stale doc line, and why no tracker holds it. */
export type StaleDocKept = { readonly reason: string; readonly line: string };

/** The stale doc line is kept, to be printed when the run ends. */
export function loopStaleDocKept(data: StaleDocKept): Message<'loop.stale-doc-kept', StaleDocKept> {
  const { reason, line } = data;
  return messageOfParts('loop.stale-doc-kept', { reason, line }, words('loop.stale-doc-kept', { reason, line }));
}

/** An issue and the stale doc line looked for in it. */
export type StaleDocTick = { readonly issue: string; readonly line: string };

/** What a line about ticking a stale doc line is made from. */
export type StaleDocTickInput = { readonly issue: TrackedIssue; readonly line: string };

/** The stale doc line is ticked in its issue. */
export function loopStaleDocTicked(input: StaleDocTickInput): Message<'loop.stale-doc-ticked', StaleDocTick> {
  const { issue, line } = input;
  const drawn = words('loop.stale-doc-ticked', { issue: issuePart(issue), line });
  return messageOfParts('loop.stale-doc-ticked', { issue: issueName(issue), line }, drawn);
}

/** The issue holds no unticked item of the stale doc line. */
export function loopStaleDocAbsent(input: StaleDocTickInput): Message<'loop.stale-doc-absent', StaleDocTick> {
  const { issue, line } = input;
  const drawn = words('loop.stale-doc-absent', { issue: issuePart(issue), line });
  return messageOfParts('loop.stale-doc-absent', { issue: issueName(issue), line }, drawn);
}

/** No tracker can hold the issue, so the stale doc line is not ticked. */
export function loopStaleDocUnticked(data: StaleDocKept): Message<'loop.stale-doc-unticked', StaleDocKept> {
  const { reason, line } = data;
  return messageOfParts('loop.stale-doc-unticked', { reason, line }, words('loop.stale-doc-unticked', { reason, line }));
}

/** The title of an issue no tracker can hold. */
export type StaleDocsUntracked = { readonly title: string };

/** The run ends with stale doc lines no tracker can hold. They are printed below, a {@link loopStaleDocsLine} each. */
export function loopStaleDocsUntracked(data: StaleDocsUntracked): Message<'loop.stale-docs-untracked', StaleDocsUntracked> {
  const { title } = data;
  return messageOfParts('loop.stale-docs-untracked', { title }, words('loop.stale-docs-untracked', { title }));
}

/** One stale doc line no tracker can hold, as the unticked item its issue would have had. */
export function loopStaleDocsLine(data: IssueLine): Message<'loop.stale-docs-line', IssueLine> {
  const { line } = data;
  return messageOfParts('loop.stale-docs-line', { line }, words('loop.stale-docs-line', { line }));
}

/** How many tasks the plan's last `--continue` run passed over. */
export type PassedOverTasks = { readonly count: number };

/** Tasks passed over by the last run are open again, so this run takes them. */
export function loopPassedOverReturned(data: PassedOverTasks): Message<'loop.passed-over-returned', PassedOverTasks> {
  const { count } = data;
  return messageOfParts('loop.passed-over-returned', { count }, words('loop.passed-over-returned', { tasks: count }));
}

/** Tasks passed over by the last run are still blocked, so this run passes over them too. */
export function loopPassedOverKept(data: PassedOverTasks): Message<'loop.passed-over-kept', PassedOverTasks> {
  const { count } = data;
  return messageOfParts('loop.passed-over-kept', { count }, words('loop.passed-over-kept', { tasks: count }));
}

/** The tracker line a run stopped on, counted from 1. */
export type DecisionStarted = { readonly line: number };

/** A decision session is about to run. It draws a blank line first. */
export function loopDecisionStarted(data: DecisionStarted): Message<'loop.decision-started', DecisionStarted> {
  const { line } = data;
  return messageOfParts('loop.decision-started', { line }, belowBlank(words('loop.decision-started', { line })));
}

/** The strategy `--decide` named, and the tracker line it is for, counted from 1. */
export type DecisionApplied = { readonly strategy: string; readonly line: number };

/** The decision named on the command line is taken. It draws a blank line first. */
export function loopDecisionApplied(data: DecisionApplied): Message<'loop.decision-applied', DecisionApplied> {
  const { strategy, line } = data;
  return messageOfParts('loop.decision-applied', { strategy, line }, belowBlank(words('loop.decision-applied', { strategy, line })));
}
