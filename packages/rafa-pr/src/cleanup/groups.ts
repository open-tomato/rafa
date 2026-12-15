/**
 * Sorting the branches `./branches.ts` read into the three branch
 * groups of `rafa cleanup` — Merged, Stale and Not pushed — each row
 * carrying the reason it is listed and whether it starts ticked.
 *
 * This module prints nothing and deletes nothing. It reaches git only
 * through the {@link GitRunner} it is handed and the pull request
 * provider only through {@link readProviderMerges}, so a unit test
 * scripts both.
 *
 * ## The groups
 *
 * The spec's Design table, applied to each branch in this order, the
 * first that holds deciding:
 *
 *   1. **Merged**, ticked unless a worktree that cannot be ticked holds
 *      it or the base does not reach a tip no pull request has (both
 *      below): `git branch --merged refs/heads/<base>` lists
 *      it; OR the provider answers a merged pull request whose head is
 *      the branch AND whose head commit is the branch's tip; OR its
 *      upstream reads `[gone]`. Every reading that holds is kept on the
 *      row ({@link MergedRow.mergedBy}) and in its reason, because the
 *      delete step picks `-d` or `-D` from them: a squash merge is not
 *      reachable, so `-d` refuses it, and `-D` is allowed only for the
 *      pull request whose head commit IS the tip, or for commits past
 *      its head that are release fragments the base holds (below).
 *   2. **Not pushed**, unticked: no upstream, or commits ahead of it.
 *      The row carries how many commits deleting it would lose
 *      ({@link NotPushedRow.commits}). It is decided before Stale so a
 *      stale branch holding commits no remote has goes through the
 *      question naming that count rather than past it.
 *   3. **Stale**, unticked: an upstream, and a last commit older than
 *      `cleanup.staleDays`.
 *
 * A branch none of them holds for — pushed, level with its upstream,
 * committed to recently — is somebody's current work and is not listed.
 *
 * ## A branch its worktree holds
 *
 * Git refuses to delete a branch a worktree has checked out (`error:
 * cannot delete branch 'w' used by worktree at '<path>'`, `./steps.ts`).
 * A ticked worktree is removed first and its branch's delete waits for
 * it. A listed worktree that cannot be ticked (`./worktrees.ts`: dirty,
 * locked, an island, current, a live session, recent or unreadable) is never
 * removed, so a branch it holds, in any of the three groups, starts
 * UNticked, carries the holder (its row's `heldBy`), and its
 * reason ends with `checked out in <worktree name> (<blocker>)`: the
 * name is the last part of the worktree's path, the blocker every
 * {@link WorktreeBlockKind} that holds for it, comma-joined. A held
 * Merged row is unticked whatever else holds for it; a Stale or
 * Not-pushed row starts unticked anyway, and the rule names the holder,
 * which `./steps.ts` reads to withhold the delete when the row is
 * ticked regardless (#852). A worktree the cleanup does not list is
 * somebody's own checkout and holds nothing here.
 * {@link holdBranchRows} applies the rule, and {@link classifyBranches}
 * applies it to every group over the worktrees
 * {@link GroupSettings.worktrees} names; `./index.ts` reads the
 * worktrees after the groups (they need the Merged names to tick a
 * clean one), so it applies {@link holdBranchRows} to each group after.
 *
 * ## A Merged branch the base does not reach (#710, #149)
 *
 * A row Merged by its `[gone]` upstream alone — the base does not reach
 * its tip and no merged pull request has that tip as its head — starts
 * UNticked: `git branch -d` refuses a branch the base does not reach,
 * and nothing read says what it holds is merged. Its reason says why:
 *
 *   - when a merged pull request naming the branch has a head commit
 *     the tip descends from (`readPastHead` of `./past-head.ts`, over
 *     the pull requests in the provider's order, the first that
 *     descends deciding), the reason ends
 *     `<n> commits past #<pr>'s head: <subjects>`, the subjects
 *     comma-joined oldest first ({@link pastHeadReason}), and the row
 *     carries the reading ({@link MergedRow.pastHead}): the delete step
 *     answers `-D` only when every commit past the head is a release
 *     fragment the base already holds, and withholds the delete
 *     otherwise. The wrap-up's release fragment, committed after the
 *     pull request's head was taken and never pushed, is that shape.
 *   - otherwise it ends `<base> does not reach its tip`, or, when the
 *     base could not be read, `whether <base> reaches its tip could
 *     not be read`.
 *
 * Which files are release fragments, and where the receipts are read,
 * come from {@link GroupSettings.release}, `release.fragments` and
 * `release.changelog`. A past-head reading git refuses is a note
 * ({@link pastHeadUnreadNote}), not a failure: the row keeps the second
 * reason and no {@link MergedRow.pastHead}, so its delete stays `-d`,
 * which git refuses for a tip nothing reaches.
 *
 * ## The provider's reading, and its two absences
 *
 * The tip must equal the pull request's head commit because a pull
 * request names its head by BRANCH NAME, and a name is reused: a new
 * `feature` started after an old `feature` merged would otherwise read
 * as merged and be ticked. When a merged pull request names the branch
 * at another commit, the row stays where git puts it and its reason
 * says so.
 *
 * With no provider (`pr.provider: none`), every Stale and Not-pushed
 * row says {@link MERGED_STATE_UNKNOWN}: those are exactly the rows a
 * squash merge would have moved to Merged. With a provider that could
 * not be read, the rows say nothing more and the reading carries ONE
 * note, {@link unreachableNote}, so the command still runs from git
 * alone and says so once.
 *
 * ## The commit count
 *
 * `git rev-list --count refs/heads/<b> --not --remotes refs/heads/<base>`:
 * the commits on the branch that no remote-tracking branch and not the
 * base hold. Measured on git 2.50.1 (Apple Git-155), 2026-09-24, in a
 * clone whose local `main` was one commit past `origin/main`: a branch
 * merged into that local `main` counted 1 without the base and 0 with
 * it, so the base is excluded — the command never deletes the base, so
 * a commit on it is not lost. The count is NOT the upstream's `ahead`:
 * a commit another remote branch already holds is not lost either.
 *
 * ## When the base cannot be read
 *
 * `git branch --merged refs/heads/nope` exits 128 with
 * `fatal: malformed object name refs/heads/nope` (same reading). That is
 * an ordinary state — `origin/HEAD` unset, the base falling back to a
 * `main` a `master` repository lacks — so it is a note, not a failure:
 * no branch is Merged by reachability, the count runs without the base,
 * and every other reading still applies. Both directions of that are
 * the safe one: a merged branch lands unticked.
 *
 * Any other git failure answers {@link BranchGroupsUnread}, the shape
 * `./branches.ts` answers, so `rafa doctor` prints a row rather than
 * crashing.
 */
import type { BranchesRead, BranchesUnread, LocalBranch } from './branches.js';
import type { WorktreeBlockKind, WorktreeRow } from './worktrees.js';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';
import type { MergedPullRequest, PullRequests } from '@open-tomato/rafa/pr/types';
import type { PastHeadRead, PastHeadReading, PastHeadSettings } from '@open-tomato/rafa-release';

import { basename } from 'node:path';

import { RELEASE_DEFAULTS } from '@open-tomato/rafa/config-schema-release';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { gitSaid } from '@open-tomato/rafa/core/git';
import { readPastHead } from '@open-tomato/rafa-release';

/** The wording every Stale and Not-pushed row carries when no provider is configured. */
export const MERGED_STATE_UNKNOWN = 'merged state unknown';

/** `release.fragments` and `release.changelog`, as `./past-head.ts` reads them. */
export type ReleasePaths = Omit<PastHeadSettings, 'base'>;

/** The release paths {@link classifyBranches} reads when its settings name none: the config's defaults. */
export const DEFAULT_RELEASE_PATHS: ReleasePaths = Object.freeze({
  fragments: RELEASE_DEFAULTS.releaseFragments,
  changelog: RELEASE_DEFAULTS.releaseChangelog,
});

/** Milliseconds in one of the days `cleanup.staleDays` counts. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Which of the three branch groups a row is in. */
export type BranchGroup = 'merged' | 'stale' | 'not-pushed';

/**
 * One reading that makes a branch Merged: reachable from the base, a
 * merged pull request at its tip, or an upstream that is gone.
 */
export type MergedBy = 'base' | 'pull-request' | 'gone';

/** What every branch row carries. */
interface RowFields {
  /** The branch as `./branches.ts` read it. */
  readonly branch: LocalBranch;
  /** Why it is listed, one line, without the name or the date. */
  readonly reason: string;
  /** The listed worktree that cannot be ticked and holds the branch; absent when none does. */
  readonly heldBy?: BranchHolder;
}

/** The listed worktree that cannot be ticked and holds a listed branch; see the module note. */
export interface BranchHolder {
  /** The worktree's path, as git resolved it. */
  readonly path: string;
  /** The last part of {@link path}, the name its reason shows. */
  readonly name: string;
  /** Every rule that blocks it, in the worktree row's order; never empty. */
  readonly blockers: readonly WorktreeBlockKind[];
}

/**
 * A branch in Merged: ticked by default, unless a worktree that cannot
 * be ticked holds it or the base does not reach a tip no pull request
 * has; see the module note.
 */
export interface MergedRow extends RowFields {
  readonly group: 'merged';
  /** False when {@link heldBy} names a holder or {@link mergedBy} is `gone` alone; true otherwise. */
  readonly ticked: boolean;
  /** Every reading that holds, in the order of {@link MergedBy}; never empty. */
  readonly mergedBy: readonly MergedBy[];
  /** The merged pull request whose head commit is the tip, or null when none is. */
  readonly pullRequest: MergedPullRequest | null;
  /**
   * For a row Merged by `gone` alone, the commits its tip holds past
   * the head of the merged pull request it descends from; absent when
   * no such pull request was read. See the module note.
   */
  readonly pastHead?: PastHeadRead;
}

/** A branch in Stale: unticked by default. */
export interface StaleRow extends RowFields {
  readonly group: 'stale';
  readonly ticked: false;
  /** Whole days since its last commit. */
  readonly idleDays: number;
}

/** A branch in Not pushed: unticked by default, and asked about again when ticked. */
export interface NotPushedRow extends RowFields {
  readonly group: 'not-pushed';
  readonly ticked: false;
  /** The commits deleting it would lose; see the module note. */
  readonly commits: number;
}

/** One listed branch. */
export type BranchRow = MergedRow | StaleRow | NotPushedRow;

/**
 * What the pull request provider said about merges: nothing configured,
 * configured but unreadable, or the merged pull requests it answered.
 */
export type ProviderMerges =
  | { readonly state: 'none' }
  | { readonly state: 'unreachable'; readonly detail: string }
  | { readonly state: 'read'; readonly pullRequests: readonly MergedPullRequest[] };

/** What {@link classifyBranches} needs besides git and the provider. */
export interface GroupSettings {
  /** `cleanup.staleDays`. */
  readonly staleDays: number;
  /** The clock, read once by the caller. */
  readonly now: Date;
  /** The listed worktrees, whose untickable ones hold the branches they have checked out; none when left out. */
  readonly worktrees?: readonly WorktreeRow[];
  /** `release.fragments` and `release.changelog`; {@link DEFAULT_RELEASE_PATHS} when left out. */
  readonly release?: ReleasePaths;
}

/** The three branch groups, each in the order the branches were read. */
export interface BranchGroups {
  readonly ok: true;
  /** The base the groups were read against. */
  readonly base: string;
  readonly merged: readonly MergedRow[];
  readonly stale: readonly StaleRow[];
  readonly notPushed: readonly NotPushedRow[];
  /** One-line notes about readings that could not be taken; empty when all were. */
  readonly notes: readonly string[];
}

/** Git failed in a way the groups cannot be read past. */
export type BranchGroupsUnread = BranchesUnread;

/** What {@link classifyBranches} answers. Never a throw. */
export type BranchGroupsReading = BranchGroups | BranchGroupsUnread;

/** The one line saying the provider could not be read and git alone decided. */
export function unreachableNote(detail: string): string {
  return `pull request provider unreachable (${detail}); merged pull requests not read, grouped from git alone`;
}

/** The one line saying which branches are merged into the base could not be read. */
export function baseUnreadNote(base: string, detail: string): string {
  return `could not read which branches are merged into ${base} (${detail}); none is listed as merged into it`;
}

/** The one line saying what `branch` holds past `#<pr>`'s head could not be read. */
export function pastHeadUnreadNote(branch: string, pullRequest: number, detail: string): string {
  return `could not read the commits ${branch} holds past #${String(pullRequest)}'s head (${detail}); its delete is not forced`;
}

/** `<n> commits past #<pr>'s head: <subjects>`, the subjects comma-joined oldest first. */
export function pastHeadReason(reading: PastHeadRead): string {
  const subjects = reading.commits.map((commit) => commit.subject).join(', ');
  return `${plural(reading.count, 'commit')} past #${String(reading.pullRequest.number)}'s head: ${subjects}`;
}

/**
 * Asks `pulls` for its merged pull requests. Null — no provider
 * configured — answers `none`; a provider that throws answers
 * `unreachable` with the first line of what it said. Never rejects.
 */
export async function readProviderMerges(pulls: PullRequests | null): Promise<ProviderMerges> {
  if (pulls === null) {
    return { state: 'none' };
  }
  try {
    return { state: 'read', pullRequests: await pulls.listMerged() };
  } catch (error) {
    return { state: 'unreachable', detail: firstLine(messageOf(error)) };
  }
}

/** The reason a held branch row's reason ends with: `checked out in <name> (<blockers>)`. */
export function heldReason(holder: BranchHolder): string {
  return `checked out in ${holder.name} (${holder.blockers.join(', ')})`;
}

/**
 * `rows`, of any one branch group, with every branch a listed worktree
 * that cannot be ticked holds unticked, its holder kept and named in its
 * reason; see the module note. A row no such worktree holds is returned
 * as it came.
 */
export function holdBranchRows<Row extends BranchRow>(rows: readonly Row[], worktrees: readonly WorktreeRow[]): Row[] {
  const holders = new Map<string, BranchHolder>();
  for (const row of worktrees) {
    if (row.tickable || row.branch === null) {
      continue;
    }
    const blockers = [...new Set(row.blockers.map((blocker) => blocker.kind))];
    holders.set(row.branch, { path: row.path, name: basename(row.path), blockers });
  }
  return rows.map((row) => {
    const holder = holders.get(row.branch.name);
    return holder === undefined
      ? row
      : { ...row, ticked: false, heldBy: holder, reason: `${row.reason}; ${heldReason(holder)}` };
  });
}

/**
 * Sorts `read`'s branches into Merged, Stale and Not pushed by the
 * rules in the module note, running `git branch --merged` once, a tip
 * read when a merged pull request names a listed branch, a
 * `./past-head.ts` reading per pull request naming a branch Merged by
 * `gone` alone, and one `rev-list --count` per Not-pushed branch. A
 * branch an untickable worktree of `settings.worktrees` holds starts
 * unticked naming it, as does a Merged branch Merged by `gone` alone.
 */
export function classifyBranches(
  git: GitRunner,
  read: BranchesRead,
  provider: ProviderMerges,
  settings: GroupSettings,
): BranchGroupsReading {
  const notes: string[] = provider.state === 'unreachable'
    ? [unreachableNote(provider.detail)]
    : [];

  const baseRef = `refs/heads/${read.base}`;
  const mergedRead = git(['branch', '--merged', baseRef, '--format=%(refname:lstrip=2)']);
  const reachable = new Set(mergedRead.ok
    ? lines(mergedRead.stdout)
    : []);
  if (!mergedRead.ok) {
    notes.push(baseUnreadNote(read.base, failure('git branch --merged', mergedRead)));
  }

  const named = provider.state === 'read'
    ? namedPullRequests(provider.pullRequests, read.branches)
    : new Map<string, readonly MergedPullRequest[]>();
  const tips = readTips(git, named);
  if (typeof tips === 'string') {
    return { ok: false, detail: tips };
  }

  const merged: MergedRow[] = [];
  const stale: StaleRow[] = [];
  const notPushed: NotPushedRow[] = [];
  const context: RowContext = {
    unknown: provider.state === 'none',
    exclude: mergedRead.ok
      ? [baseRef]
      : [],
  };
  const unreached: UnreachedContext = {
    git,
    base: read.base,
    baseRead: mergedRead.ok,
    release: settings.release ?? DEFAULT_RELEASE_PATHS,
    notes,
  };
  for (const branch of read.branches) {
    const pulls = named.get(branch.name) ?? [];
    const atTip = pulls.find((pull) => pull.headRefOid === tips.get(branch.name)) ?? null;
    const mergedBy = mergedReadings(branch, reachable.has(branch.name), atTip);
    if (mergedBy.length > 0) {
      const row = mergedRow(branch, mergedBy, atTip, read.base);
      merged.push(mergedBy.includes('base') || atTip !== null
        ? row
        : unreachedRow(unreached, row, pulls));
      continue;
    }
    const suffix = rowSuffix(context, pulls[0] ?? null);
    if (branch.upstream === null || (branch.ahead ?? 0) > 0) {
      const commits = countLost(git, branch.name, context.exclude);
      if (typeof commits === 'string') {
        return { ok: false, detail: commits };
      }
      notPushed.push(notPushedRow(branch, commits, suffix));
      continue;
    }
    const age = settings.now.getTime() - branch.lastCommit.getTime();
    if (age > settings.staleDays * MS_PER_DAY) {
      const idleDays = Math.floor(age / MS_PER_DAY);
      stale.push({ group: 'stale', branch, ticked: false, idleDays, reason: `no commit in ${plural(idleDays, 'day')}${suffix}` });
    }
  }
  const worktrees = settings.worktrees ?? [];
  return {
    ok: true,
    base: read.base,
    merged: holdBranchRows(merged, worktrees),
    stale: holdBranchRows(stale, worktrees),
    notPushed: holdBranchRows(notPushed, worktrees),
    notes,
  };
}

/** What every unmerged row's reason and count read from. */
interface RowContext {
  /** True when no provider is configured, so the merged state is unknown. */
  readonly unknown: boolean;
  /** The refs whose commits a Not-pushed count does not count as lost. */
  readonly exclude: readonly string[];
}

/** What {@link unreachedRow} reads through, and the notes it adds to. */
interface UnreachedContext {
  readonly git: GitRunner;
  readonly base: string;
  /** False when `git branch --merged` could not read the base. */
  readonly baseRead: boolean;
  readonly release: ReleasePaths;
  /** The reading's notes, which a refused past-head reading is pushed onto. */
  readonly notes: string[];
}

/**
 * `row`, Merged by `gone` alone, unticked with its reason saying why;
 * see the module note. `pulls` are the merged pull requests naming the
 * branch, read in order until one's head is an ancestor of the tip.
 */
function unreachedRow(context: UnreachedContext, row: MergedRow, pulls: readonly MergedPullRequest[]): MergedRow {
  const settings: PastHeadSettings = { base: context.base, ...context.release };
  for (const pull of pulls) {
    const reading: PastHeadReading = readPastHead(context.git, row.branch.name, pull, settings);
    if (reading.kind === 'past-head') {
      return { ...row, ticked: false, pastHead: reading, reason: `${row.reason}; ${pastHeadReason(reading)}` };
    }
    if (reading.kind === 'unread') {
      context.notes.push(pastHeadUnreadNote(row.branch.name, pull.number, firstLine(reading.detail)));
      break;
    }
  }
  const why = context.baseRead
    ? `${context.base} does not reach its tip`
    : `whether ${context.base} reaches its tip could not be read`;
  return { ...row, ticked: false, reason: `${row.reason}; ${why}` };
}

/** The merged pull requests naming each listed branch, newest created first. */
function namedPullRequests(
  pullRequests: readonly MergedPullRequest[],
  branches: readonly LocalBranch[],
): Map<string, readonly MergedPullRequest[]> {
  const listed = new Set(branches.map((branch) => branch.name));
  const named = new Map<string, readonly MergedPullRequest[]>();
  for (const pull of pullRequests) {
    if (listed.has(pull.headRefName)) {
      named.set(pull.headRefName, [...(named.get(pull.headRefName) ?? []), pull]);
    }
  }
  return named;
}

/**
 * The tip of every branch a merged pull request names, from one
 * `for-each-ref` call, or why it could not be read. Runs no git when no
 * branch is named.
 */
function readTips(
  git: GitRunner,
  named: ReadonlyMap<string, readonly MergedPullRequest[]>,
): Map<string, string> | string {
  const tips = new Map<string, string>();
  if (named.size === 0) {
    return tips;
  }
  const result = git(['for-each-ref', '--format=%(refname:lstrip=2)%09%(objectname)', 'refs/heads']);
  if (!result.ok) {
    return failure('git for-each-ref', result);
  }
  for (const line of lines(result.stdout)) {
    const [name = '', oid = ''] = line.split('\t');
    tips.set(name, oid);
  }
  return tips;
}

/** The readings that make `branch` Merged, in {@link MergedBy} order. */
function mergedReadings(
  branch: LocalBranch,
  reachable: boolean,
  atTip: MergedPullRequest | null,
): MergedBy[] {
  const readings: MergedBy[] = [];
  if (reachable) {
    readings.push('base');
  }
  if (atTip !== null) {
    readings.push('pull-request');
  }
  if (branch.gone) {
    readings.push('gone');
  }
  return readings;
}

/** A Merged row, its reason naming every reading that holds. */
function mergedRow(
  branch: LocalBranch,
  mergedBy: readonly MergedBy[],
  pullRequest: MergedPullRequest | null,
  base: string,
): MergedRow {
  const reasons = mergedBy.map((by) => {
    if (by === 'base') {
      return `merged into ${base}`;
    }
    if (by === 'pull-request') {
      return `pull request #${String(pullRequest?.number)} merged`;
    }
    return `upstream ${String(branch.upstream)} is gone`;
  });
  return { group: 'merged', branch, ticked: true, mergedBy, pullRequest, reason: reasons.join('; ') };
}

/** A Not-pushed row, its reason naming why and how many commits would be lost. */
function notPushedRow(branch: LocalBranch, commits: number, suffix: string): NotPushedRow {
  const why = branch.upstream === null
    ? 'no upstream'
    : `${String(branch.ahead)} ahead of ${branch.upstream}`;
  const reason = `${why}; ${plural(commits, 'commit')} not on any remote${suffix}`;
  return { group: 'not-pushed', branch, ticked: false, commits, reason };
}

/**
 * What an unmerged row's reason ends with: the merged state being
 * unknown, or a merged pull request naming the branch at another commit.
 */
function rowSuffix(context: RowContext, elsewhere: MergedPullRequest | null): string {
  if (context.unknown) {
    return `; ${MERGED_STATE_UNKNOWN}`;
  }
  if (elsewhere !== null) {
    return `; pull request #${String(elsewhere.number)} merged at another commit`;
  }
  return '';
}

/** The commits on `name` no remote and no excluded ref holds, or why git could not say. */
function countLost(git: GitRunner, name: string, exclude: readonly string[]): number | string {
  const result = git(['rev-list', '--count', `refs/heads/${name}`, '--not', '--remotes', ...exclude, '--']);
  const count = Number(result.stdout.trim());
  if (!result.ok || result.stdout.trim() === '' || !Number.isInteger(count)) {
    return failure(`git rev-list --count ${name}`, result);
  }
  return count;
}

/** `git <what> failed`, with what git said when it said anything. */
function failure(what: string, result: GitResult): string {
  const said = firstLine(gitSaid(result));
  return said === ''
    ? `${what} failed`
    : `${what} failed: ${said}`;
}

/** `1 day`, `2 days`. */
function plural(count: number, noun: string): string {
  return count === 1
    ? `1 ${noun}`
    : `${String(count)} ${noun}s`;
}

/** The non-empty lines of `text`. */
function lines(text: string): string[] {
  return text.split('\n').filter((line) => line !== '');
}

/** The first non-empty line of `text`, trimmed, so a note stays one line. */
function firstLine(text: string): string {
  return text.split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? '';
}
