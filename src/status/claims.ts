/**
 * The claims section of `rafa status`: each claim branch on the remote,
 * with the store that owns its claim, the stage label on its issue and
 * its stale state (`.rafa/plans/rafa-324-claim-issue-so-two`). The
 * reader lives here, and `./sections.ts` only wires it in.
 *
 * ## What is read, and what is not
 *
 * The claim branches are the `naming.branch` template's
 * `refs/remotes/origin/<claimBranchGlob>` refs AS LAST FETCHED,
 * `refs/remotes/origin/feat/rafa-*` under the default `feat/{stub}`:
 * {@link readClaimBranches} lists them with one `for-each-ref`, keeps
 * the ones `claimBranchIssue` reads an issue off under the same
 * template, and reads each with `readClaimBranch` (`packages/rafa/src/claims/git.ts`),
 * which reads the remote-tracking ref and runs no fetch. Only the
 * template given is read: under `work/{stub}`, `feat/rafa-7-x` is no
 * claim, and under the default `work/rafa-7-x` is none either. `rafa status` fetches nothing, so this is a local reading,
 * read with the branch and the loops before any `gh` is spawned. What
 * moves those refs is the claim commands, `plan create`'s and
 * `loop start`'s claim pushes, and the fetch a refused wrap-up push runs
 * (`packages/rafa-run/src/claims/lost.ts`), so a clone that lost its claim reads the new
 * owner here. A claim commit waiting on a LOCAL branch with no upstream
 * is not a claim yet and is not listed.
 *
 * A branch that carries no ownership commit is no claim and is passed
 * over: it stays taken as a branch does, which is not this section's
 * to say. A branch git cannot read is a note, and the others are listed.
 *
 * ## The row
 *
 * | Field | From |
 * |---|---|
 * | `owner` | the store the latest ownership commit names, null once released |
 * | `handingTo` | a pending handover's receiver, null when none is pending |
 * | `releasedBy` | the store that released it, null while held |
 * | `mine` | whether `owner` is this device's store; false once released, and for every row when the store was not read |
 * | `handingToMine` | whether `handingTo` is this device's store; false when no handover is pending, and when the store was not read |
 * | `stage` | the stage labels on the issue, `rafa:claimed` and `rafa:in-development`; null when they were not read |
 * | `state` | `readClaimState` (`packages/rafa/src/claims/stale.ts`) over the ownership, the tip's committer date, the labels, `claims.staleAfter` and the clock |
 * | `idleMs` | the clock less the tip's committer date, never below 0 |
 *
 * ## The labels
 *
 * The stage labels come from the board listing `./sections.ts` already
 * reads once for the board section (`gh issue list --state all`), so
 * this section costs no `gh` command of its own. They are read under the
 * network deadline, and a listing that failed, timed out, or a provider
 * that is not `gh` leaves every `stage` null, with one note saying why;
 * an issue the listing does not hold leaves its own `stage` null, named
 * in a note too. Labels that were not read are passed to
 * `readClaimState` as none, which reads a stale claim as in development,
 * as `rafa claim take` does: a label that could not be read never makes
 * a claim a takeover candidate.
 *
 * ## This device's store
 *
 * Whether a row's owner, or the receiver of its pending handover, is the
 * store of this checkout is read against the device store id
 * `readDeviceStoreId` (`packages/rafa-run/src/claims/device.ts`) answers,
 * given as {@link ClaimsInput}'s `device`. A holder is this store's when
 * it is the store's id or one of the ids the store replaced, the same
 * comparison as `holdsClaim` in that file, which the `rafa-run` facade
 * does not export, so {@link isThisStore} repeats it here.
 *
 * The mark is optional. A store that was not read leaves every row's
 * `mine` and `handingToMine` false, and adds one note naming its cause
 * and the reason: `ndjson`, `unminted` or `absent` as `readDeviceStoreId`
 * answers them, or `unreadable` when the read threw, which
 * {@link readClaimsDevice} catches. It never fails the section. As for
 * the labels, the note is asked for only when a claim branch was found,
 * since with no row there is nothing the store would have marked. With
 * no `device` at all, the rows read as they did before the mark existed:
 * unmarked, and no note.
 */
import type { ClaimBranchReading } from '@open-tomato/rafa/claims/git';
import type { ClaimOwnership, ClaimStateName } from '@open-tomato/rafa/claims/stale';
import type { ClaimsStaleAfter } from '@open-tomato/rafa/core/config/sections';
import type { BoardIssue } from '@open-tomato/rafa-board';
import type { GitRunner } from '@open-tomato/rafa-pr';
import type { readDeviceStoreId } from '@open-tomato/rafa-run';

import { gitSaid } from '@open-tomato/rafa-pr';
import { STAGE_LABELS } from '@open-tomato/rafa-run';

import { claimBranchGlob, claimBranchIssue, readClaimBranch } from '@open-tomato/rafa/claims/git';
import { readClaimState } from '@open-tomato/rafa/claims/stale';
import { DEFAULT_BRANCH_TEMPLATE } from '@open-tomato/rafa/core/config/sections';
import { REMOTE } from '@open-tomato/rafa/start/branch-decision';

/** One claim branch as `rafa status` shows it; see the module note's table. */
export interface ClaimRow {
  /** The branch: the template with the stub, `feat/rafa-<n>-<slug>` by default. */
  readonly branch: string;
  /** The issue the branch claims. */
  readonly issue: number;
  /** The store that owns the claim, or null once it was released. */
  readonly owner: string | null;
  /** The store a pending handover is offered to, or null. */
  readonly handingTo: string | null;
  /** The store that released the claim, or null while it is held. */
  readonly releasedBy: string | null;
  /** Whether `owner` is this device's store; false when it was not read. */
  readonly mine: boolean;
  /** Whether `handingTo` is this device's store; false when it was not read. */
  readonly handingToMine: boolean;
  /** The stage labels on the issue, in `STAGE_LABELS` order, or null when they were not read. */
  readonly stage: readonly string[] | null;
  /** Whether the claim stands, as `readClaimState` answers it. */
  readonly state: ClaimStateName;
  /** The committer date of the branch's tip on the remote, ISO 8601. */
  readonly tipCommittedAt: string;
  /** How long the tip has stood, in milliseconds. */
  readonly idleMs: number;
}

/** The claims section's reading. */
export interface ClaimsReading {
  /** Every claim branch on the remote as last fetched, in branch name order. */
  readonly claims: readonly ClaimRow[];
  /** What was read around: a branch not read, stage labels not read, this device's store not read. */
  readonly notes: readonly string[];
}

/**
 * A claim branch found carrying at least one ownership commit, with the
 * issue read off its name under the template it was listed under.
 */
export type FoundClaim = Extract<ClaimBranchReading, { readonly state: 'found' }> & {
  readonly ownership: ClaimOwnership;
  readonly issue: number;
};

/** What {@link readClaimBranches} read: the claim branches, and the ones it could not. */
export interface ClaimBranches {
  readonly found: readonly FoundClaim[];
  readonly notes: readonly string[];
}

/** The board listing's issues, or why they were not read. */
export type ClaimLabels =
  | { readonly read: true; readonly issues: readonly BoardIssue[] }
  | { readonly read: false; readonly problem: string };

/** What `readDeviceStoreId` answers: this device's store ids, or the cause and reason it has none. */
export type DeviceStoreReading = ReturnType<typeof readDeviceStoreId>;

/** Why this device's store was not read: `readDeviceStoreId`'s causes, or `unreadable` when the read threw. */
export type ClaimsDeviceCause = Extract<DeviceStoreReading, { readonly ok: false }>['cause'] | 'unreadable';

/** This device's store as the claims section read it; see the module note. */
export type ClaimsDevice =
  | Extract<DeviceStoreReading, { readonly ok: true }>
  | { readonly ok: false; readonly cause: ClaimsDeviceCause; readonly reason: string };

/** What {@link readClaims} weighs the branches against. */
export interface ClaimsInput {
  readonly branches: ClaimBranches;
  readonly labels: ClaimLabels;
  /** This device's store ids, or why they were not read; left out, no row is marked and no note is added. */
  readonly device?: ClaimsDevice;
  /** `claims.staleAfter`, as the config holds it. */
  readonly staleAfter: ClaimsStaleAfter;
  /** The clock the idle time is read against. */
  readonly now: Date;
}

/**
 * Every claim branch under `template` on the remote as last fetched,
 * read with no fetch; see the module note. `template` is the
 * `naming.branch` template, `config.namingBranch`, the default
 * `feat/{stub}` when left out. Throws, with what git said, when the
 * remote branches cannot be listed.
 */
export function readClaimBranches(git: GitRunner, template: string = DEFAULT_BRANCH_TEMPLATE): ClaimBranches {
  const listed = git(['for-each-ref', '--format=%(refname:lstrip=3)', `refs/remotes/${REMOTE}/${claimBranchGlob(template)}`]);
  if (!listed.ok) throw new Error(`the ${REMOTE} branches could not be listed: ${gitSaid(listed)}`);
  const branches = listed.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((name) => name !== '' && claimBranchIssue(name, template) !== null)
    .sort();
  let found: readonly FoundClaim[] = [];
  let notes: readonly string[] = [];
  for (const branch of branches) {
    const reading = readClaimBranch(git, branch, template);
    if (reading.state === 'unreadable') notes = [...notes, `the claim on ${branch} could not be read: ${reading.reason}`];
    const issue = claimBranchIssue(branch, template);
    if (isClaim(reading) && issue !== null) found = [...found, { ...reading, issue }];
  }
  return { found, notes };
}

/**
 * This device's store as `read` answers it, with a throw caught as the
 * `unreadable` cause and what it said as the reason, so a store the open
 * refuses never fails the section. See the module note.
 */
export function readClaimsDevice(read: () => DeviceStoreReading): ClaimsDevice {
  try {
    return read();
  } catch (error) {
    const said = error instanceof Error
      ? error.message
      : String(error);
    return { ok: false, cause: 'unreadable', reason: `the effort store could not be read: ${said}` };
  }
}

/** True for a branch found carrying an ownership commit: a claim, held or released. */
function isClaim(reading: ClaimBranchReading): reading is Omit<FoundClaim, 'issue'> {
  return reading.state === 'found' && reading.ownership.state !== 'none';
}

/** The stage labels among `labels`, in `STAGE_LABELS` order. */
function stageOf(labels: readonly string[]): readonly string[] {
  return STAGE_LABELS.filter((label) => labels.includes(label));
}

/** The labels of `issue` in `labels`, or null when they were not read or the listing lacks it. */
function labelsOf(labels: ClaimLabels, issue: number): readonly string[] | null {
  if (!labels.read) return null;
  return labels.issues.find((one) => one.number === issue)?.labels ?? null;
}

/**
 * Whether `holder` is the store `device` read: its id or one it replaced;
 * false for no holder and for a store not read. See the module note.
 */
function isThisStore(device: ClaimsDevice | undefined, holder: string | null): boolean {
  if (device === undefined || !device.ok || holder === null) return false;
  return holder === device.storeId || device.replacedIds.includes(holder);
}

/** One row for `reading`, weighed under `input`; see the module note. */
function rowOf(reading: FoundClaim, input: ClaimsInput): ClaimRow {
  const { ownership, tipCommittedAt, branch, issue } = reading;
  const labels = labelsOf(input.labels, issue);
  const state = readClaimState({ ownership, tipCommittedAt, labels: labels ?? [], staleAfter: input.staleAfter, now: input.now });
  const elapsed = input.now.getTime() - tipCommittedAt.getTime();
  const owner = ownership.state === 'held'
    ? ownership.owner
    : null;
  const handingTo = ownership.state === 'held'
    ? ownership.pending?.to ?? null
    : null;
  return {
    branch,
    issue,
    owner,
    handingTo,
    releasedBy: ownership.state === 'released'
      ? ownership.releasedBy
      : null,
    mine: isThisStore(input.device, owner),
    handingToMine: isThisStore(input.device, handingTo),
    stage: labels === null
      ? null
      : stageOf(labels),
    state: state.state,
    tipCommittedAt: tipCommittedAt.toISOString(),
    idleMs: Number.isFinite(elapsed)
      ? Math.max(0, elapsed)
      : 0,
  };
}

/** Why the stage labels of `rows` were not read, one note each; none when they all were. */
function labelNotes(rows: readonly ClaimRow[], labels: ClaimLabels): readonly string[] {
  if (rows.length === 0) return [];
  if (!labels.read) return [`the stage labels were not read: ${labels.problem}`];
  return rows
    .filter((row) => row.stage === null)
    .map((row) => `#${String(row.issue)} is not in the board listing, so its stage labels were not read`);
}

/** The one note for a device store that was not read, or none when it was, was not given, or no row could be marked. */
function deviceNotes(rows: readonly ClaimRow[], device: ClaimsDevice | undefined): readonly string[] {
  if (rows.length === 0 || device === undefined || device.ok) return [];
  return [`this device's store was not read (${device.cause}), so no claim is marked as this store's: ${device.reason}`];
}

/** The claims section's reading of `input`; see the module note. */
export function readClaims(input: ClaimsInput): ClaimsReading {
  const claims = input.branches.found.map((reading) => rowOf(reading, input));
  return { claims, notes: [...input.branches.notes, ...labelNotes(claims, input.labels), ...deviceNotes(claims, input.device)] };
}
