/**
 * The gold a backfill method is measured against: for each stored commit
 * of an epoch, the regime it was made under and the issues it is truly
 * linked to, and the commits nobody can say that about.
 *
 * Gold comes through the pull request that brought a commit in, in both
 * regimes. The method under measurement reads none of what is read here.
 *
 * ## Which pull request brought a commit in
 *
 *   1. The merged pull requests are read in one list, without their
 *      commits: GitHub refuses a list of 500 that asks for them.
 *   2. A commit that is a pull request's merge commit belongs to it. That
 *      is the whole of a squash merge.
 *   3. Where the stored merge commit has two parents or more, the pull
 *      request's own commit list is read, one call each, and the commits
 *      on it belong to it too.
 *
 * A commit two pull requests brought in belongs to the one it is the
 * merge commit of, and otherwise to the lowest number, so the answer does
 * not depend on the order the provider lists them in.
 *
 * Merge commits are looked for among every stored commit and not only the
 * epoch's, since a pull request merged after an epoch's end can hold
 * commits made inside it. A merge made before the epoch is not asked
 * about: what it brought in was made before it.
 *
 * ## The issues, and the unmeasured
 *
 * The issues of a commit are those its pull request closes: the
 * provider's references, without those to another repository's issues,
 * joined with what the body closes by keyword. The references alone miss
 * most of them where a pull request is merged into a branch other than
 * the default one: of 180 merged into this repository's `stretch/<n>`
 * branches by 26 December 2026, GitHub had linked 2, and 178 closed an
 * issue by keyword.
 *
 * A pull request that closes nothing is a known answer: its commits are
 * measured, and linked to no issue. A commit no pull request brought in
 * has no gold and is answered in {@link EpochGold.unmeasured}, for the
 * caller to count and keep out of its scores. So is every commit of the
 * epoch when there is no provider to ask. Of a rebase merge only the one
 * commit the provider names as the merge commit is measured: it has one
 * parent, so no commit list is read for it.
 *
 * ## The regime
 *
 * It is the pull request's, so a commit has the regime of whoever made
 * the pull request. It is `loop` when the head branch, split by
 * `attributeBranch`, names a plan a loop ran ({@link loopPlanStubs}) and
 * the head is no fork's: a fork can give its branch any name. Any other
 * is `hand`, a branch with no type before the stub among them.
 *
 * ## A reading that fails
 *
 * Rejects with the provider's own reason. A list left unread would turn
 * its commits into unmeasured ones and change the scores in silence.
 */
import type { MergedPullRequestWithCloses, PullRequests } from '@open-tomato/rafa/pr/types';
import type { CalibrationRegime, CalibrationWindow } from '@open-tomato/rafa/store/calibrations';
import type { CommitEffortRow } from '@open-tomato/rafa/store/types';

import { attributeBranch } from '@open-tomato/rafa/store/plan-stubs';

/** The two reads the gold asks a pull request provider for. */
export type GoldProvider = Pick<PullRequests, 'listMergedWithCloses' | 'commitOids'>;

/** What {@link readGold} reads. */
export interface GoldInput {
  /** Every commit the store holds, those outside the epoch included; see the module note. */
  readonly commits: readonly CommitEffortRow[];
  /** The epoch, both ends inside it. A commit is in it by its author date. */
  readonly epoch: CalibrationWindow;
  /** The plans a loop ran, as {@link loopPlanStubs} answers them. */
  readonly loopStubs: ReadonlySet<string>;
  /** The pull request provider, or null where the project has none. */
  readonly provider: GoldProvider | null;
  /** The issues a pull request's body closes by keyword, each of the pull request's own repository. */
  readonly closedIssuesIn: (body: string) => readonly number[];
}

/** One commit whose true links are known. */
export interface CommitGold {
  readonly commit: CommitEffortRow;
  /** The pull request that brought it in. */
  readonly pullRequest: number;
  readonly regime: CalibrationRegime;
  /** The issues it is truly linked to, each once, lowest first. Empty for a commit linked to none. */
  readonly issues: readonly number[];
}

/** The gold of an epoch. Its two lists hold each commit of the epoch once, in the order stored. */
export interface EpochGold {
  /** False when there was no provider to ask, so no commit could be measured. */
  readonly asked: boolean;
  readonly measured: readonly CommitGold[];
  /** The commits with no gold, which count in no score. */
  readonly unmeasured: readonly CommitEffortRow[];
}

/** What is read of a stored task report: its session, and the plan it was dispatched under. */
export interface ReportedPlan {
  readonly sessionId: string;
  readonly planStub: string | null;
}

/** A plan stub that names a board issue: `rafa-20`, `rafa-20-pr-commands`. */
const BOARD_PLAN_STUB = /^rafa-[1-9]\d*(?:-|$)/;

/** The fewest parents of a commit that merged a branch in with its commits. */
const MERGE_PARENTS = 2;

/**
 * The plans a loop ran: the `rafa-<n>` plan stubs that a task report
 * names for a session the store holds.
 *
 * @param reports The stored task reports.
 * @param sessionIds The ids of the stored sessions.
 */
export function loopPlanStubs(
  reports: readonly ReportedPlan[],
  sessionIds: ReadonlySet<string>,
): ReadonlySet<string> {
  return new Set(reports.flatMap(({ sessionId, planStub }) => (
    planStub !== null && BOARD_PLAN_STUB.test(planStub) && sessionIds.has(sessionId)
      ? [planStub]
      : []
  )));
}

/** An epoch's two ends as times, or a refusal of one that would hold no commit whatever the store has. */
function epochSpan({ from, to }: CalibrationWindow): { readonly from: number; readonly to: number } {
  const span = { from: Date.parse(from), to: Date.parse(to) };
  if (span.from <= span.to) return span;
  throw new TypeError(`effort backfill: the epoch from ${from} to ${to} names no span of time; no gold read`);
}

/** The commits each pull request of `merges` lists as its own, asked for one at a time. */
async function listedCommits(
  provider: GoldProvider,
  merges: readonly MergedPullRequestWithCloses[],
): Promise<readonly (readonly [string, MergedPullRequestWithCloses])[]> {
  const listed: (readonly [string, MergedPullRequestWithCloses])[] = [];
  for (const pull of merges) {
    const oids = await provider.commitOids(pull.number);
    listed.push(...oids.map((oid) => [oid, pull] as const));
  }
  return listed;
}

/**
 * The pull request each commit belongs to, by the commit's hash.
 *
 * A later entry of a `Map` replaces an earlier one, so the entries go
 * from the weakest claim to the strongest: listed before merged, and the
 * highest number first within each.
 */
async function pullRequestsByCommit(
  provider: GoldProvider,
  commits: readonly CommitEffortRow[],
  epochFrom: number,
): Promise<ReadonlyMap<string, MergedPullRequestWithCloses>> {
  const pulls = [...await provider.listMergedWithCloses()].sort((a, b) => b.number - a.number);
  const mergesToRead = new Set(commits
    .filter(({ parentCount, timestamp }) => parentCount >= MERGE_PARENTS && Date.parse(timestamp) >= epochFrom)
    .map(({ sha }) => sha));
  const listed = await listedCommits(provider, pulls.filter((pull) => mergesToRead.has(pull.mergeCommitOid)));
  return new Map([...listed, ...pulls.map((pull) => [pull.mergeCommitOid, pull] as const)]);
}

/** Whether two `owner/name` spell one repository: GitHub reads them in any case. */
function isSameRepository(one: string, other: string): boolean {
  return one.toLowerCase() === other.toLowerCase();
}

/** The issues of its own repository a pull request closes, each once, lowest first. */
function closedIssues(pull: MergedPullRequestWithCloses, closedIssuesIn: GoldInput['closedIssuesIn']): readonly number[] {
  const referenced = pull.closes
    .filter(({ repository }) => isSameRepository(repository, pull.repository))
    .map(({ number }) => number);
  return [...new Set([...referenced, ...closedIssuesIn(pull.body)])].sort((a, b) => a - b);
}

/** The regime a pull request was made under; see the module note. */
function regimeOf(pull: MergedPullRequestWithCloses, loopStubs: ReadonlySet<string>): CalibrationRegime {
  const { stub } = attributeBranch(pull.headRefName);
  return stub !== null && loopStubs.has(stub) && !pull.isCrossRepository
    ? 'loop'
    : 'hand';
}

/**
 * The regime and the true issues of each stored commit of an epoch, and
 * the commits that have no gold; see the module note.
 *
 * With a null provider every commit of the epoch is unmeasured, whichever
 * regime it was made under.
 *
 * @throws TypeError, before the provider is asked, for an epoch that names
 *   no span of time.
 * @throws What the provider's read rejected with, when one failed.
 */
export async function readGold(input: GoldInput): Promise<EpochGold> {
  const { commits, epoch, loopStubs, provider, closedIssuesIn } = input;
  const span = epochSpan(epoch);
  const inside = commits.filter(({ timestamp }) => {
    const at = Date.parse(timestamp);
    return span.from <= at && at <= span.to;
  });
  if (provider === null) return { asked: false, measured: [], unmeasured: inside };

  const broughtInBy = await pullRequestsByCommit(provider, commits, span.from);
  const measured = inside.flatMap((commit) => {
    const pull = broughtInBy.get(commit.sha);
    return pull === undefined
      ? []
      : [{
        commit,
        pullRequest: pull.number,
        regime: regimeOf(pull, loopStubs),
        issues: closedIssues(pull, closedIssuesIn),
      }];
  });
  return { asked: true, measured, unmeasured: inside.filter(({ sha }) => !broughtInBy.has(sha)) };
}
