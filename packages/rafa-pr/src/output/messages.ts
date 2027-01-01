/**
 * What `rafa pr merge` says while it works: one function per message, each
 * taking the message's data and answering the typed message to say. The
 * words are in `messages.en.ts`, but for the lines another module writes
 * whole: a tick's, which the board package words, and the four that are
 * handed in as `sentence` or as the reading's own `message`.
 *
 * A message's `summary` is the string the json output writes as a `log`
 * record's `message`, which a reader outside this repository matches on.
 * So it is the lines the message draws, joined by a newline. English is the
 * only language {@link words} is given, so the summary is English in every
 * output language.
 *
 * One message is one record there. A heading and the rows under it, the
 * freed issues' and the follow-ups', are a message each for that reason:
 * the heading has a name of its own beside the row's.
 */
import type { MergeMethod, MergeStepId } from '../pr/index.js';
import type { Line, LinePart, Message } from '@open-tomato/rafa/ports';
import type { EpicTickResult, RoadmapTickResult, UnblockOutcome } from '@open-tomato/rafa-board';

import { createTranslator, issueRef, line, marked, plainLine, statusMark } from '@open-tomato/rafa/core/output';
import { epicTickSentence, NATIVE_MODE, ROADMAP_LABEL, tickSentence } from '@open-tomato/rafa-board';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words. */
const words = createTranslator(MESSAGES_EN);

/** The message `name` that draws `lines`, its summary being their text, one row each. */
function messageOfLines<const N extends string, D>(name: N, data: D, ...lines: readonly Line[]): Message<N, D> {
  return { name, data, summary: lines.map(plainLine).join('\n'), text: () => lines };
}

/** The message `name` that draws `sentence` as it was written, one row for each of its own. */
function messageOfSentence<const N extends string, D>(name: N, data: D, sentence: string): Message<N, D> {
  return messageOfLines(name, data, ...sentence.split('\n').map((row) => line(row)));
}

/** `#20, #33`, as one part. */
function issuesPart(issues: readonly number[]): LinePart {
  return { text: issues.map((issue) => `#${issue}`).join(', '), mark: 'issue', tone: 'issue' };
}

/** The pull request about to be merged, its branches and the method: the line the question is asked under. */
export function prMergeSummary(data: {
  readonly number: number;
  readonly title: string;
  readonly branch: string;
  readonly base: string;
  readonly method: MergeMethod;
}): Message<'pr.merge-summary', { number: number; title: string; branch: string; base: string; method: MergeMethod }> {
  const { number, branch, base, method } = data;
  const title = data.title.trim();
  const slots = { pull: issueRef(number, 'pr'), branch: marked('branch', branch), base: marked('branch', base), method };
  const drawn = title === ''
    ? line(words('pr.merge-summary-untitled', slots))
    : line(words('pr.merge-summary', { ...slots, title: marked('title', title) }));
  return messageOfLines('pr.merge-summary', { number, title, branch, base, method }, drawn);
}

/** The provider merged the pull request. */
export function prMerged(data: {
  readonly number: number;
  readonly base: string;
  readonly method: MergeMethod;
}): Message<'pr.merged', { number: number; base: string; method: MergeMethod }> {
  const { number, base, method } = data;
  const drawn = line(words('pr.merged', { pull: issueRef(number, 'pr'), base: marked('branch', base), method }));
  return messageOfLines('pr.merged', { number, base, method }, drawn);
}

/** A question was answered no, so nothing was merged. */
export function prNotMerged(): Message<'pr.not-merged', Readonly<Record<string, never>>> {
  return messageOfLines('pr.not-merged', {}, line(words('pr.not-merged')));
}

/** The comment `--skip-checks` leaves was posted, at `url`. */
export function prCommented(data: {
  readonly number: number;
  readonly url: string;
}): Message<'pr.commented', { number: number; url: string }> {
  const { number, url } = data;
  const drawn = line(words('pr.commented', { pull: issueRef(number, 'pr'), url: { text: url, href: url } }));
  return messageOfLines('pr.commented', { number, url }, drawn);
}

/** What the tick of one board came to, in the board package's words. A failed tick is a warning and never said here. */
export function prRoadmapTicked(tick: RoadmapTickResult): Message<
  'pr.roadmap-ticked',
  Pick<RoadmapTickResult, 'roadmap' | 'status' | 'ticked' | 'already' | 'absent'>
> {
  const { roadmap, status, ticked, already, absent } = tick;
  return messageOfSentence('pr.roadmap-ticked', { roadmap, status, ticked, already, absent }, tickSentence(tick));
}

/** What the tick of one epic's checklist came to, in the board package's words. A failed tick is a warning and never said here. */
export function prEpicTicked(tick: EpicTickResult): Message<
  'pr.epic-ticked',
  { epic: number; status: EpicTickResult['status']; members: readonly number[] }
> {
  const { issue: epic, status, members } = tick;
  return messageOfSentence('pr.epic-ticked', { epic, status, members }, epicTickSentence(tick));
}

/** Labelled boards exist, and none lists one of `issues`. */
export function prNoBoard(data: { readonly issues: readonly number[] }): Message<'pr.no-board', { issues: readonly number[] }> {
  const { issues } = data;
  const drawn = line(words('pr.no-board', { label: ROADMAP_LABEL, issues: issuesPart(issues) }));
  return messageOfLines('pr.no-board', { issues }, drawn);
}

/** A clean-up step finished. */
export function prStepDone(data: {
  readonly step: MergeStepId;
  readonly label: string;
}): Message<'pr.step-done', { step: MergeStepId; label: string }> {
  const { step, label } = data;
  return messageOfLines('pr.step-done', { step, label }, line(words('pr.step-done', { mark: statusMark('ok', '✓'), step: label })));
}

/** A clean-up step that had nothing to do, and why. */
export function prStepSkipped(data: {
  readonly step: MergeStepId;
  readonly label: string;
  readonly why: string;
}): Message<'pr.step-skipped', { step: MergeStepId; label: string; why: string }> {
  const { step, label, why } = data;
  return messageOfLines('pr.step-skipped', { step, label, why }, line(words('pr.step-skipped', { step: label, why })));
}

/** A clean-up step is tried once more, after `command`. */
export function prStepRetried(data: {
  readonly step: MergeStepId;
  readonly label: string;
  readonly command: string;
}): Message<'pr.step-retried', { step: MergeStepId; label: string; command: string }> {
  const { step, label, command } = data;
  const drawn = line(words('pr.step-retried', { step: label, command: marked('command', command) }));
  return messageOfLines('pr.step-retried', { step, label, command }, drawn);
}

/** Where the base ended up: checked out here, or pulled in the worktree at `heldAt`. */
function basePulled(base: string, heldAt: string | null): readonly LinePart[] {
  return heldAt === null
    ? words('pr.base-here', { base: marked('branch', base) })
    : words('pr.base-elsewhere', { base: marked('branch', base), path: marked('file', heldAt) });
}

/** The clean-up finished and kept the head branch on both sides, and why. */
export function prBranchKept(data: {
  readonly base: string;
  readonly branch: string;
  readonly remote: string;
  readonly why: string;
  /** The worktree the base was pulled in, or null when it is checked out here. */
  readonly heldAt: string | null;
}): Message<'pr.branch-kept', { base: string; branch: string; remote: string; why: string; heldAt: string | null }> {
  const { base, branch, remote, why, heldAt } = data;
  const drawn = line(basePulled(base, heldAt), words('pr.branch-kept', { branch: marked('branch', branch), remote, why }));
  return messageOfLines('pr.branch-kept', { base, branch, remote, why, heldAt }, drawn);
}

/** What each side held of the head branch, as the pattern the clean-up's last line ends with. */
function goneKey(local: boolean, onRemote: boolean): 'pr.ready-both-gone' | 'pr.ready-local-gone' | 'pr.ready-remote-gone' | 'pr.ready-none-left' {
  if (local) {
    return onRemote
      ? 'pr.ready-both-gone'
      : 'pr.ready-local-gone';
  }
  return onRemote
    ? 'pr.ready-remote-gone'
    : 'pr.ready-none-left';
}

/** The clean-up finished: where the base is, and on which sides the head branch was deleted. */
export function prReadyOnBase(data: {
  readonly base: string;
  readonly branch: string;
  readonly remote: string;
  /** True when the clean-up deleted the local branch, false when there was none. */
  readonly local: boolean;
  /** True when the clean-up deleted the branch on `remote`, false when it was gone already. */
  readonly onRemote: boolean;
  /** The worktree the base was pulled in, or null when it is checked out here. */
  readonly heldAt: string | null;
}): Message<
  'pr.ready-on-base',
  { base: string; branch: string; remote: string; local: boolean; onRemote: boolean; heldAt: string | null }
> {
  const { base, branch, remote, local, onRemote, heldAt } = data;
  const drawn = line(basePulled(base, heldAt), words(goneKey(local, onRemote), { branch: marked('branch', branch), remote }));
  return messageOfLines('pr.ready-on-base', { base, branch, remote, local, onRemote, heldAt }, drawn);
}

/** The heading over the `count` issues the merge freed by closing `closed`, under `board.relationships: native`. */
export function prFreed(data: {
  readonly closed: readonly number[];
  readonly count: number;
}): Message<'pr.freed', { closed: readonly number[]; count: number }> {
  const { closed, count } = data;
  return messageOfLines('pr.freed', { closed, count }, line(words('pr.freed', { mode: NATIVE_MODE, count, closed: issuesPart(closed) })));
}

/** One issue the merge freed, a row under {@link prFreed}. */
export function prFreedIssue(data: {
  readonly issue: number;
  readonly title: string;
}): Message<'pr.freed-issue', { issue: number; title: string }> {
  const { issue } = data;
  const title = data.title.trim();
  const drawn = title === ''
    ? line(words('pr.freed-issue-untitled', { issue: issueRef(issue) }))
    : line(words('pr.freed-issue', { issue: issueRef(issue), title: marked('title', title) }));
  return messageOfLines('pr.freed-issue', { issue, title }, drawn);
}

/** The heading over the follow-ups. */
export function prFollowUps(): Message<'pr.follow-ups', Readonly<Record<string, never>>> {
  return messageOfLines('pr.follow-ups', {}, line(words('pr.follow-ups')));
}

/** One command that follows the merge and why it applies, a row under {@link prFollowUps}. */
export function prFollowUp(data: {
  readonly id: string;
  readonly command: string;
  readonly why: string;
}): Message<'pr.follow-up', { id: string; command: string; why: string }> {
  const { id, command, why } = data;
  const drawn = line(words('pr.follow-up', { command: marked('command', command), why }));
  return messageOfLines('pr.follow-up', { id, command, why }, drawn);
}

/** The ended loop worktree at `path` was freed ahead of the merge, in the words of `freeLoopWorktree`. */
export function prWorktreeFreed(
  sentence: string,
  data: { readonly path: string; readonly branch: string },
): Message<'pr.worktree-freed', { path: string; branch: string }> {
  const { path, branch } = data;
  return messageOfSentence('pr.worktree-freed', { path, branch }, sentence);
}

/** The untracked paths the merge leaves in place, in the words of `untrackedLeftLine`, which names only the first of many. */
export function prUntrackedLeft(
  sentence: string,
  data: { readonly paths: readonly string[] },
): Message<'pr.untracked-left', { paths: readonly string[] }> {
  const { paths } = data;
  return messageOfSentence('pr.untracked-left', { paths }, sentence);
}

/** One line of the release guard over pull request `number`, in the guard's words; the result's `guard` holds its answer. */
export function prGuard(sentence: string, data: { readonly number: number }): Message<'pr.guard', { number: number }> {
  const { number } = data;
  return messageOfSentence('pr.guard', { number }, sentence);
}

/** What the unblock reading came to for one issue, in that reading's words. */
export function prUnblocked(outcome: UnblockOutcome): Message<
  'pr.unblocked',
  Pick<UnblockOutcome, 'issue' | 'status' | 'blockers' | 'open'>
> {
  const { issue, status, blockers, open, message } = outcome;
  return messageOfSentence('pr.unblocked', { issue, status, blockers, open }, message);
}
