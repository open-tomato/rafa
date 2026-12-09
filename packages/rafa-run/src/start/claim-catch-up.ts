/**
 * Whether the run's existing `feat/<stub>` may catch up with
 * `origin/<base>` before the first task: it holds only claim commits,
 * and how far it is behind.
 *
 * A claim is taken on the branch the loop will run on (`../claims/`),
 * so a plan claimed days before its run starts finds `feat/<stub>` cut
 * from a base that has moved since. A branch that carries nothing but
 * claims has no work a merge could disturb, and the run merges the base
 * into it; a branch with work is never merged, only reported, and the
 * claim check refuses a run that has committed no task of its plan on
 * it (`./preflight-claim.ts`). This module only READS which of the two
 * it is. It merges nothing, fetches nothing and prints nothing: the
 * caller fetches `origin/<base>` when it wants a fresh one, runs the
 * `git merge` in the run's worktree, and says what it did.
 *
 * ## The reading
 *
 * {@link readClaimCatchUp} reads the LOCAL branch, `refs/heads/<branch>`,
 * against the remote-tracking `refs/remotes/origin/<base>` as it stands:
 *
 * | The branch | Reading |
 * |---|---|
 * | not behind `origin/<base>`, whatever it holds | `current` |
 * | behind, every commit past `origin/<base>` a claim commit | `catch-up` |
 * | behind, any other commit past `origin/<base>` | `behind` |
 * | a ref git does not know, no shared history, a git failure | `unreadable` |
 *
 * `current` reads none of the branch's commits: a branch at or ahead of
 * the base has nothing to take. A branch with no commits of its own is
 * `catch-up`, every one of its none being a claim; its merge is a
 * fast-forward.
 *
 * ## What counts as a claim commit
 *
 * The commits read are those on the branch and not on `origin/<base>`
 * (`origin/<base>..<branch>`), which past one shared merge base are the
 * ones the stage calls "past its merge base". Each is one of:
 *
 *  - a CLAIM commit, whose subject matches `claim(rafa-<n>): <action>`
 *    exactly as `../claims/record.ts`'s `CLAIM_SUBJECT` reads it. The
 *    subject decides here, not the trailers: a claim commit is empty, so
 *    what the merge has to fear is a subject that hides work, and a work
 *    commit someone titled as a claim is the one case this cannot see;
 *  - a CATCH-UP MERGE, a merge commit every parent of which past the
 *    first `origin/<base>` already holds. It is what an earlier catch-up
 *    left: measured on git 2.53.0 (2026-10-05), a claim branch merged
 *    with `origin/main` and then left behind again lists that merge
 *    commit in `origin/main..<branch>`, subject `Merge remote-tracking
 *    branch …`, so reading subjects alone would refuse every second
 *    catch-up. A parent is held when `git merge-base <parent> <base tip>`
 *    answers the parent itself; a merge of anything else is work, since
 *    the side it brings in is not the base;
 *  - WORK, anything else, counted in `behind`'s `workCommits`. The
 *    reading names the first of them as `git log` lists the range,
 *    newest first, as `firstWork`: past it the branch holds only claims
 *    and catch-up merges.
 *
 * A `behind` reading also names its CLAIM commits, the single-parent
 * ones of the first kind, oldest first, as `claimCommits`: the recut the
 * claim check prints (`./preflight-claim.ts`) picks every one of them
 * onto the base, those made before a work commit included, and leaves
 * the catch-up merges behind, the base holding all they brought.
 *
 * A merge commit's own changes, a conflict resolved by hand, are not
 * read: a catch-up merge of a claim-only branch cannot conflict, its
 * claim commits being empty.
 *
 * ## What git said, as measured
 *
 * On git 2.53.0 under Linux with `LC_ALL=C` (2026-10-05): `rev-parse
 * --verify --quiet <ref>^{commit}` of an absent ref exited 1 writing
 * nothing; `rev-list --count` and `log` over a range naming an absent
 * ref exited 128 with `fatal: ambiguous argument …`; `merge-base` of two
 * commits with no shared history exited 1 writing nothing. The runner
 * does not hand the exit code on (`../core/git/git.ts`), so an absent
 * ref is asked about first and named in the reason, and an empty failed
 * `merge-base` reads as no shared history.
 *
 * ## Work older than the run's claim
 *
 * {@link readOlderWork} answers a narrower question for the wrap-up: may
 * the session merge `origin/<base>` into a branch the run has worked on?
 * There the run's own task commits sit past the base, so
 * {@link readClaimCatchUp} reads every such branch whose base moved as
 * `behind` (#1712). What a merge must not carry into the pull request is
 * an OLDER stretch's work, the commits below the run's claim commit: the
 * non-claim commits of `origin/<base>..<claim commit>`, each judged by
 * the same claim-or-catch-up-merge rule as above.
 *
 * The run's CLAIM COMMIT is the newest commit of
 * `origin/<base>..<branch>` that `../claims/record.ts`'s
 * `parseClaimMessage` reads as an ownership record, any action, whose
 * `Rafa-Claim-Store:` names this device's store id or one it replaced,
 * as `../claims/device.ts`'s `holdsClaim` decides. A claim commit of
 * another store is passed over, and so is one whose trailers do not
 * parse. It takes the store ids, not the store: the caller reads them
 * with `readDeviceStoreId` from the project root and hands `null` when
 * the store has none (NDJSON, absent or unminted).
 *
 * | The branch | Reading |
 * |---|---|
 * | not behind `origin/<base>` | `current` |
 * | behind, no claim commit of this store past the base, or no store id | `no-claim` |
 * | behind, only claims and catch-up merges below its claim commit | `own-only` |
 * | behind, one or more other commits below its claim commit | `older-work` |
 * | what {@link readClaimCatchUp} reads as `unreadable`, or a failed listing | `unreadable` |
 *
 * Only `older-work` keeps the session from merging. It carries the
 * `behind` {@link ClaimCatchUpReading} of the same branch as `catchUp`,
 * so the recut line `./preflight-claim.ts`'s `recutLine` words reads the
 * same claim commits it would for the claim check's refusal.
 */
import type { DeviceStoreIds } from '../claims/device.js';
import type { GitRunner } from '@open-tomato/rafa-pr';

import { CLAIM_SUBJECT, parseClaimMessage } from '@open-tomato/rafa/claims/record';
import { localRef, REMOTE, remoteTrackingRef } from '@open-tomato/rafa/start/branch-decision';
import { gitSaid } from '@open-tomato/rafa-pr';

import { holdsClaim } from '../claims/device.js';

/** The fields every reading names: which branch, read against which base. */
interface ReadingOf {
  /** The branch read, `feat/<stub>`. */
  readonly branch: string;
  /** The base it was read against, without `origin/`. */
  readonly base: string;
}

/** Where the branch and `origin/<base>` stand, read when the branch is behind. */
interface BehindReading extends ReadingOf {
  /** Commits `origin/<base>` holds that the branch does not, at least one. */
  readonly behind: number;
  /** Commits the branch holds that `origin/<base>` does not. */
  readonly ahead: number;
  /** The best common ancestor of the branch and `origin/<base>`. */
  readonly mergeBase: string;
  /** The commit `origin/<base>` names. */
  readonly baseTip: string;
}

/** What {@link readClaimCatchUp} read; see the module note. */
export type ClaimCatchUpReading =
  | ({ readonly kind: 'current' } & ReadingOf)
  | ({ readonly kind: 'catch-up' } & BehindReading)
  | ({
    readonly kind: 'behind';
    /** The branch's commits past `origin/<base>` that are neither claims nor catch-up merges. */
    readonly workCommits: number;
    /**
     * The first of those commits as `git log` lists them, newest first:
     * every commit after it on the branch is a claim or a catch-up merge.
     */
    readonly firstWork: WorkCommit;
    /** The shas of the branch's claim commits past `origin/<base>`, catch-up merges left out, oldest first. */
    readonly claimCommits: readonly string[];
  } & BehindReading)
  | ({ readonly kind: 'unreadable'; readonly reason: string } & ReadingOf);

/** A commit of the branch that is not a claim, named by its sha and subject. */
export interface WorkCommit {
  readonly sha: string;
  readonly subject: string;
}

/** One commit of the branch past `origin/<base>`, as the `log` capture lists it. */
interface OwnCommit {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly subject: string;
}

/** The `log` format of an {@link OwnCommit}: sha, parents and subject, tab-separated. */
const OWN_COMMIT_FORMAT = '--format=%H%x09%P%x09%s';

/** The commit `ref` names, or null when git does not know it. */
function commitAt(git: GitRunner, ref: string): string | null {
  const read = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const sha = read.stdout.trim();
  return read.ok && sha !== ''
    ? sha
    : null;
}

/** The commits of an {@link OWN_COMMIT_FORMAT} capture, newest first as git lists them. */
function ownCommitsOf(stdout: string): readonly OwnCommit[] {
  return stdout
    .split('\n')
    .filter((entry) => entry.trim() !== '')
    .map((entry) => {
      const [sha = '', parents = '', ...subject] = entry.split('\t');
      return {
        sha,
        parents: parents.split(' ').filter((parent) => parent !== ''),
        subject: subject.join('\t'),
      };
    });
}

/** True when `origin/<base>` at `baseTip` already holds `commit`. */
function baseHolds(git: GitRunner, commit: string, baseTip: string): boolean {
  const read = git(['merge-base', commit, baseTip]);
  return read.ok && read.stdout.trim() === commit;
}

/** True for a claim commit or a catch-up merge; see the module note. */
function isClaimOnly(git: GitRunner, commit: OwnCommit, baseTip: string): boolean {
  if (commit.parents.length > 1) {
    return commit.parents.slice(1).every((parent) => baseHolds(git, parent, baseTip));
  }
  return CLAIM_SUBJECT.test(commit.subject.trim());
}

/**
 * Reads whether the local `branch` holds only claim commits past
 * `origin/<base>` and how far it is behind it, through `git`, which runs
 * in any checkout of the repository. Never throws on what git answers:
 * a ref git does not know, a branch sharing no history with the base and
 * a failed read are each an `unreadable` reading naming why. See the
 * module note for the four readings and what counts as a claim commit.
 */
export function readClaimCatchUp(git: GitRunner, branch: string, base: string): ClaimCatchUpReading {
  const named = { branch, base };
  const remoteBase = `${REMOTE}/${base}`;
  const unreadable = (reason: string): ClaimCatchUpReading => ({ kind: 'unreadable', ...named, reason });
  const baseRef = remoteTrackingRef(base);
  const branchRef = localRef(branch);

  const baseTip = commitAt(git, baseRef);
  if (baseTip === null) return unreadable(`${remoteBase} is not known here`);
  if (commitAt(git, branchRef) === null) return unreadable(`${branch} is not known here`);

  const counted = git(['rev-list', '--count', `${branchRef}..${baseRef}`]);
  const behind = Number(counted.stdout.trim());
  if (!counted.ok || counted.stdout.trim() === '' || !Number.isInteger(behind)) {
    return unreadable(`could not count how far ${branch} is behind ${remoteBase}: ${gitSaid(counted)}`);
  }
  if (behind === 0) return { kind: 'current', ...named };

  const shared = git(['merge-base', branchRef, baseRef]);
  const mergeBase = shared.stdout.trim();
  if (!shared.ok || mergeBase === '') {
    const said = gitSaid(shared);
    return unreadable(said === ''
      ? `${branch} shares no history with ${remoteBase}`
      : `could not read where ${branch} left ${remoteBase}: ${said}`);
  }

  const listed = git(['log', OWN_COMMIT_FORMAT, `${baseRef}..${branchRef}`]);
  if (!listed.ok) {
    return unreadable(`could not list ${branch}'s commits past ${remoteBase}: ${gitSaid(listed)}`);
  }
  const own = ownCommitsOf(listed.stdout);
  const claimOnly = own.map((commit) => isClaimOnly(git, commit, baseTip));
  const work = own.filter((_commit, at) => claimOnly[at] !== true);
  const standing = { ...named, behind, ahead: own.length, mergeBase, baseTip };
  const [first] = work;
  if (first === undefined) return { kind: 'catch-up', ...standing };
  const claimCommits = own
    .filter((commit, at) => claimOnly[at] === true && commit.parents.length <= 1)
    .map((commit) => commit.sha)
    .reverse();
  return {
    kind: 'behind',
    ...standing,
    workCommits: work.length,
    firstWork: { sha: first.sha, subject: first.subject },
    claimCommits,
  };
}

/** The `behind` reading of {@link readClaimCatchUp}. */
type BehindCatchUp = Extract<ClaimCatchUpReading, { kind: 'behind' }>;

/** This device's store ids, as `readDeviceStoreId` answers them; null for a store with none. */
export type DeviceClaimStores = Pick<DeviceStoreIds, 'storeId' | 'replacedIds'> | null;

/** What {@link readOlderWork} read; see "Work older than the run's claim" in the module note. */
export type OlderWorkReading =
  | ({ readonly kind: 'current' | 'no-claim' } & ReadingOf)
  | ({
    readonly kind: 'own-only';
    /** The sha of the run's claim commit, the newest of this store's past `origin/<base>`. */
    readonly claimCommit: string;
  } & ReadingOf)
  | ({
    readonly kind: 'older-work';
    /** The sha of the run's claim commit, the newest of this store's past `origin/<base>`. */
    readonly claimCommit: string;
    /** The commits of `origin/<base>..<claim commit>` that are neither claims nor catch-up merges, at least one. */
    readonly olderWork: number;
    /** The same branch's `behind` reading, the one `recutLine` words. */
    readonly catchUp: BehindCatchUp;
  } & ReadingOf)
  | ({ readonly kind: 'unreadable'; readonly reason: string } & ReadingOf);

/** Ends one commit's fields in a {@link CLAIM_MESSAGE_FORMAT} capture. */
const FIELD_END = '\x1f';

/** Ends one commit in a {@link CLAIM_MESSAGE_FORMAT} capture. */
const COMMIT_END = '\x1e';

/** The `log` format of a commit's sha and full message, ended by {@link COMMIT_END}. */
const CLAIM_MESSAGE_FORMAT = '--format=%H%x1f%B%x1e';

/** The sha of the newest commit in a {@link CLAIM_MESSAGE_FORMAT} capture that is `device`'s claim commit, or null. */
function newestDeviceClaim(stdout: string, device: NonNullable<DeviceClaimStores>): string | null {
  for (const entry of stdout.split(COMMIT_END)) {
    const [sha = '', message = ''] = entry.replace(/^\n/, '').split(FIELD_END);
    const read = parseClaimMessage(message);
    if (read.kind === 'ownership' && holdsClaim(device, read.record.store)) return sha;
  }
  return null;
}

/**
 * Reads whether the local `branch` holds work commits older than the
 * run's claim commit past `origin/<base>`, through `git`, which runs in
 * any checkout of the repository; `device` is this device's store ids,
 * or null when its store has none. Read-only like
 * {@link readClaimCatchUp}, which it calls first, and never throws on
 * what git answers. See "Work older than the run's claim" in the module
 * note for the five readings.
 */
export function readOlderWork(
  git: GitRunner,
  branch: string,
  base: string,
  device: DeviceClaimStores,
): OlderWorkReading {
  const named = { branch, base };
  const remoteBase = `${REMOTE}/${base}`;
  const catchUp = readClaimCatchUp(git, branch, base);
  if (catchUp.kind === 'unreadable') return { kind: 'unreadable', ...named, reason: catchUp.reason };
  if (catchUp.kind === 'current') return { kind: 'current', ...named };
  if (device === null) return { kind: 'no-claim', ...named };

  const baseRef = remoteTrackingRef(base);
  const messages = git(['log', CLAIM_MESSAGE_FORMAT, `${baseRef}..${localRef(branch)}`]);
  if (!messages.ok) {
    return { kind: 'unreadable', ...named, reason: `could not read ${branch}'s claim commits past ${remoteBase}: ${gitSaid(messages)}` };
  }
  const claimCommit = newestDeviceClaim(messages.stdout, device);
  if (claimCommit === null) return { kind: 'no-claim', ...named };
  if (catchUp.kind === 'catch-up') return { kind: 'own-only', ...named, claimCommit };

  const below = git(['log', OWN_COMMIT_FORMAT, `${baseRef}..${claimCommit}`]);
  if (!below.ok) {
    return { kind: 'unreadable', ...named, reason: `could not list ${branch}'s commits below its claim commit: ${gitSaid(below)}` };
  }
  const olderWork = ownCommitsOf(below.stdout)
    .filter((commit) => !isClaimOnly(git, commit, catchUp.baseTip))
    .length;
  return olderWork === 0
    ? { kind: 'own-only', ...named, claimCommit }
    : { kind: 'older-work', ...named, claimCommit, olderWork, catchUp };
}
