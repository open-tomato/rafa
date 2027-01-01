/**
 * What the loop says once its last task is done: the wrap-up session, the
 * release fragment, what the pull request body holds, the pull request
 * itself and the wait for its CI. The words are in
 * `messages-wrap-up.en.ts`, and `messages.ts` beside it says what a
 * message's `summary` is for.
 *
 * ## The live line of CI
 *
 * {@link loopCiStarted} opens {@link LOOP_CI}, each {@link loopCiPolled}
 * redraws it, and {@link loopCiGreen} or {@link loopPullRequestMerged}
 * settles it. All four are said through `sayLive` in `live.ts`. A red PR,
 * one with no checks, a conflict and the deadline are `warn` lines, and a
 * provider that could not be asked is an `error` line: {@link ciEnded}
 * answers the row the live line is left with there. The checks of a green
 * PR are a message of their own, printed under the settled line.
 */
import type { PrProvider } from '@open-tomato/rafa/core/config/sections';
import type { Line, LinePart, Message } from '@open-tomato/rafa/ports';
import type { CheckRow, ChecksVerdict } from '@open-tomato/rafa/store/check-rows';

import { issueRef, line, marked } from '@open-tomato/rafa/core/output';

import { belowBlank, messageOfParts, words } from './message-parts.js';

/** The live line of the wait for CI. */
export const LOOP_CI = 'loop.ci';

/** How many characters of a commit's name the loop prints. */
const SHORT_SHA_LENGTH = 7;

/** The data of a message that names no value. */
type NoData = Readonly<Record<string, never>>;

/** A pull request's number, as a part. */
function pullRef(number: number): LinePart {
  return issueRef(number, 'pr');
}

/** An address, as a part that leads to it. */
function linked(url: string): LinePart {
  return { text: url, href: url };
}

/** `message` as the last one of the live line of CI. */
function settling<M extends Message>(message: M): M {
  return { ...message, live: LOOP_CI, settled: true };
}

/** Every task is done and the wrap-up starts. It draws a blank line first. */
export function loopTasksCompleted(): Message<'loop.tasks-completed', NoData> {
  return messageOfParts('loop.tasks-completed', {}, belowBlank(words('loop.tasks-completed')));
}

/** How many tasks a run passed over. */
export type PassedOverCount = { readonly count: number };

/** The wrap-up starts with tasks left open, as `--force-wrap-up` asks. It draws a blank line first. */
export function loopWrapUpForced(data: PassedOverCount): Message<'loop.wrap-up-forced', PassedOverCount> {
  const { count } = data;
  return messageOfParts('loop.wrap-up-forced', { count }, belowBlank(words('loop.wrap-up-forced', { tasks: count })));
}

/** The wrap-up session is about to run. */
export function loopWrapUpStarted(): Message<'loop.wrap-up-started', NoData> {
  return messageOfParts('loop.wrap-up-started', {}, words('loop.wrap-up-started'));
}

/** What to expect of the wrap-up session, and of interrupting it. */
export function loopWrapUpQuiet(): Message<'loop.wrap-up-quiet', NoData> {
  return messageOfParts('loop.wrap-up-quiet', {}, words('loop.wrap-up-quiet'));
}

/** What was read once the wrap-up session ended: the run's provider, and the branch's open pull request, null when there is none or none was looked up. */
export type ProgressPreserved = { readonly provider: PrProvider; readonly number: number | null };

/** The sentence for what was read once the wrap-up session ended. */
function progressWords(provider: PrProvider, number: number | null): readonly LinePart[] {
  if (provider === 'none') return words('loop.progress-preserved-no-provider');
  return number === null
    ? words('loop.progress-preserved-no-pull-request')
    : words('loop.progress-preserved', { pull: pullRef(number) });
}

/** The wrap-up session ended well. It draws a blank line first. */
export function loopProgressPreserved(data: ProgressPreserved): Message<'loop.progress-preserved', ProgressPreserved> {
  const { provider, number } = data;
  return messageOfParts('loop.progress-preserved', { provider, number }, belowBlank(progressWords(provider, number)));
}

/** A retry of the wrap-up session ended well. It draws a blank line first. */
export function loopWrapUpRetried(): Message<'loop.wrap-up-retried', NoData> {
  return messageOfParts('loop.wrap-up-retried', {}, belowBlank(words('loop.wrap-up-retried')));
}

/** A wrap-up session ended well, in `sentence`, the words its caller gave. */
export function loopWrapUpSessionEnded(sentence: string): Message<'loop.wrap-up-session-ended', NoData> {
  return messageOfParts('loop.wrap-up-session-ended', {}, [{ text: sentence }]);
}

/** Why something was not done, in the words the pull request body holds too. */
export type ReleaseReason = { readonly reason: string };

/** No release fragment is prepared ahead of the wrap-up session. It draws a blank line first. */
export function loopReleaseNotPrepared(data: ReleaseReason): Message<'loop.release-not-prepared', ReleaseReason> {
  const { reason } = data;
  return messageOfParts('loop.release-not-prepared', { reason }, belowBlank(words('loop.release-not-prepared', { reason })));
}

/** A release fragment: its file, the level it carries, and the plan it is for. */
export type PreparedFragment = { readonly fragment: string; readonly level: string; readonly plan: string };

/** The release fragment is written. It draws a blank line first. */
export function loopReleaseFragmentPrepared(data: PreparedFragment): Message<'loop.release-fragment-prepared', PreparedFragment> {
  const { fragment, level, plan } = data;
  const drawn = words('loop.release-fragment-prepared', { fragment: marked('file', fragment), level, plan });
  return messageOfParts('loop.release-fragment-prepared', { fragment, level, plan }, belowBlank(drawn));
}

/** What happens to the fragment next. */
export function loopReleaseFragmentNext(): Message<'loop.release-fragment-next', NoData> {
  return messageOfParts('loop.release-fragment-next', {}, words('loop.release-fragment-next'));
}

/** The wrap-up session is over, and there was no fragment to finish. It draws a blank line first. */
export function loopReleaseSkipped(data: ReleaseReason): Message<'loop.release-skipped', ReleaseReason> {
  const { reason } = data;
  return messageOfParts('loop.release-skipped', { reason }, belowBlank(words('loop.release-skipped', { reason })));
}

/** The commit of a fragment. `sha` is its whole name, or null when git did not answer it. */
export type FragmentCommit = { readonly fragment: string; readonly subject: string; readonly sha: string | null };

/** The release fragment is committed. It draws a blank line first. */
export function loopReleaseCommitted(data: FragmentCommit): Message<'loop.release-committed', FragmentCommit> {
  const { subject, sha } = data;
  const fragment = marked('file', data.fragment);
  const drawn = sha === null
    ? words('loop.release-committed-unnamed', { subject, fragment })
    : words('loop.release-committed', { subject, sha: marked('commit', sha.slice(0, SHORT_SHA_LENGTH)), fragment });
  return messageOfParts('loop.release-committed', { fragment: data.fragment, subject, sha }, belowBlank(drawn));
}

/** The branch the run pushes to. */
export type PushedBranch = { readonly branch: string };

/** The commit of the release fragment is pushed. */
export function loopReleasePushed(data: PushedBranch): Message<'loop.release-pushed', PushedBranch> {
  const { branch } = data;
  return messageOfParts('loop.release-pushed', { branch }, words('loop.release-pushed', { branch: marked('branch', branch) }));
}

/**
 * What the branch would release if it merged now: the ref it is read
 * against, that ref's version and how many fragments wait there. With no
 * forecast, `problem` says why and the two readings are null.
 */
export type ReleaseForecast = {
  readonly ref: string;
  readonly baseVersion: string | null;
  readonly waiting: number | null;
  readonly problem: string | null;
};

/** What the branch would release. `sentence` is the line `forecastLine` of `@open-tomato/rafa-release` words for the same reading. */
export function loopReleaseForecast(data: ReleaseForecast, sentence: string): Message<'loop.release-forecast', ReleaseForecast> {
  const { ref, baseVersion, waiting, problem } = data;
  return messageOfParts('loop.release-forecast', { ref, baseVersion, waiting, problem }, [{ text: `   ${sentence}.` }]);
}

/** Lines meant for a pull request body, by how many there are. */
export type BodyLines = { readonly number: number; readonly count: number };

/** The body of a pull request holds the lines already. */
export function loopBodyAlreadyWritten(data: BodyLines): Message<'loop.body-already-written', BodyLines> {
  const { number, count } = data;
  return messageOfParts('loop.body-already-written', { number, count }, words('loop.body-already-written', { count, pull: pullRef(number) }));
}

/** The lines are now in the body of a pull request. */
export function loopBodyWritten(data: BodyLines): Message<'loop.body-written', BodyLines> {
  const { number, count } = data;
  return messageOfParts('loop.body-written', { number, count }, words('loop.body-written', { count, pull: pullRef(number) }));
}

/** Lines that reach no pull request body, and why. */
export type UnwrittenLines = { readonly lines: readonly string[]; readonly reason: string };

/** The run's provider has no pull request, so the lines are printed here alone. */
export function loopBodyNotWritten(data: UnwrittenLines): Message<'loop.body-not-written', UnwrittenLines> {
  const { lines, reason } = data;
  const drawn = words('loop.body-not-written', { lines: JSON.stringify(lines.join(' ')), reason });
  return messageOfParts('loop.body-not-written', { lines, reason }, drawn);
}

/** A pull request the loop opened itself. */
export type OpenedPull = { readonly number: number; readonly branch: string; readonly url: string };

/** The loop opened the pull request, since no session did. It draws a blank line first. */
export function loopPullRequestOpened(data: OpenedPull): Message<'loop.pull-request-opened', OpenedPull> {
  const { number, branch, url } = data;
  const drawn = words('loop.pull-request-opened', { pull: pullRef(number), branch: marked('branch', branch), url: linked(url) });
  return messageOfParts('loop.pull-request-opened', { number, branch, url }, belowBlank(drawn));
}

/** A draft pull request, and how many passed-over tasks its body lists. */
export type DraftedPull = { readonly number: number; readonly count: number };

/** The pull request of a forced wrap-up is a draft now. */
export function loopPullRequestDrafted(data: DraftedPull): Message<'loop.pull-request-drafted', DraftedPull> {
  const { number, count } = data;
  return messageOfParts('loop.pull-request-drafted', { number, count }, words('loop.pull-request-drafted', { pull: pullRef(number), tasks: count }));
}

/** A branch pushed with no pull request, and where that was decided: the config, or the address of `origin`. */
export type BranchPushing = { readonly branch: string; readonly source: 'config' | 'remote' };

/** The branch is about to be pushed under a `none` provider. It draws a blank line first. */
export function loopBranchPushing(data: BranchPushing): Message<'loop.branch-pushing', BranchPushing> {
  const { branch, source } = data;
  const drawn = words(`loop.branch-pushing-${source}`, { branch: marked('branch', branch) });
  return messageOfParts('loop.branch-pushing', { branch, source }, belowBlank(drawn));
}

/** The branch is on `origin`. It draws a blank line first. */
export function loopBranchPushed(data: PushedBranch): Message<'loop.branch-pushed', PushedBranch> {
  const { branch } = data;
  return messageOfParts('loop.branch-pushed', { branch }, belowBlank(words('loop.branch-pushed', { branch: marked('branch', branch) })));
}

/** Where a person opens the pull request. */
export type CompareUrl = { readonly url: string };

/** The page that opens a pull request for the pushed branch. */
export function loopCompareUrl(data: CompareUrl): Message<'loop.compare-url', CompareUrl> {
  const { url } = data;
  return messageOfParts('loop.compare-url', { url }, words('loop.compare-url', { url: linked(url) }));
}

/** The pull request whose checks are waited on, and the longest the wait takes. */
export type CiStarted = { readonly number: number; readonly minutes: number };

/** The wait for CI starts. It draws a blank line first, and opens the live line of CI. */
export function loopCiStarted(data: CiStarted): Message<'loop.ci-started', CiStarted> {
  const { number, minutes } = data;
  const drawn = belowBlank(words('loop.ci-started', { pull: pullRef(number), minutes }));
  return { ...messageOfParts('loop.ci-started', { number, minutes }, drawn), live: LOOP_CI };
}

/** One poll of the checks: how long the wait has run, what the poll read, and over how many checks. */
export type CiPolled = { readonly seconds: number; readonly verdict: ChecksVerdict; readonly checks: number };

/** The checks were read once more. It redraws the live line of CI. */
export function loopCiPolled(data: CiPolled): Message<'loop.ci-polled', CiPolled> {
  const { seconds, verdict, checks } = data;
  return { ...messageOfParts('loop.ci-polled', { seconds, verdict, checks }, words('loop.ci-polled', { seconds, verdict, checks })), live: LOOP_CI };
}

/** A pull request, by its number. */
export type PullNamed = { readonly number: number };

/** Every check passed. It draws a blank line first, and settles the live line of CI. */
export function loopCiGreen(data: PullNamed): Message<'loop.ci-green', PullNamed> {
  const { number } = data;
  return settling(messageOfParts('loop.ci-green', { number }, belowBlank(words('loop.ci-green', { pull: pullRef(number) }))));
}

/** The checks of a pull request, as they were last read. */
export type CiChecks = { readonly checks: readonly Readonly<CheckRow>[] };

/** The checks of a green pull request, one row each. `table` is the text `formatRows` of `@open-tomato/rafa-pr` makes of them. */
export function loopCiChecks(data: CiChecks, table: string): Message<'loop.ci-checks', CiChecks> {
  const checks = data.checks.map(({ name, state, link, outcome }) => ({ name, state, link, outcome }));
  return messageOfParts('loop.ci-checks', { checks }, [{ text: table }]);
}

/** The pull request merged while the loop waited. It draws a blank line first, and settles the live line of CI. */
export function loopPullRequestMerged(data: PullNamed): Message<'loop.pull-request-merged', PullNamed> {
  const { number } = data;
  return settling(messageOfParts('loop.pull-request-merged', { number }, belowBlank(words('loop.pull-request-merged', { pull: pullRef(number) }))));
}

/** A way the wait for CI ends other than green or merged. */
export type CiEnding = 'conflict' | 'no-checks' | 'red' | 'timeout' | 'unread';

/**
 * The row the live line of CI is left with when the wait on pull request
 * `number` ended as `ending`, for `settleLive`. It is no message: a `warn`
 * or `error` line of the loop tells a pipe and a program the same.
 */
export function ciEnded(ending: CiEnding, number: number): Line {
  return line(words(`loop.ci-ended-${ending}`, { pull: pullRef(number) }));
}
