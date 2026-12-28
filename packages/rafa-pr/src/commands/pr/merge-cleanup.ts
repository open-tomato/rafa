/**
 * The half of `rafa pr merge` that runs after the provider merged: the
 * clean-up's two branch probes, its steps walked and reported, the line
 * saying what is ready, and the follow-ups read once the base is pulled.
 *
 * `./merge.ts` decides WHEN each of these runs and holds the rest of the
 * command; what the clean-up IS, as data, is `cleanUpSteps` in
 * `packages/rafa-pr/src/pr/merge.ts`, and which follow-ups apply is `./merge-followups.ts`'s
 * pure rule. Nothing here asks a question or reaches the provider: every
 * function reads git through the {@link GitRunner} it is handed and
 * reports through the `info` and `warn` it is handed, so each is
 * measurable with a fake runner and two arrays. Beside `info` each takes
 * an optional `say`, which gets the line as a typed message instead
 * (`./merge-say.ts`); the messages are `packages/rafa-pr/src/output/messages.ts`'s.
 *
 * ## After the merge, nothing is undone
 *
 * A step that fails ends the command with exit code 1 carrying that
 * step, what git said, and the whole remaining tail as commands to
 * paste (`remainingFrom`, `commandLine`). It never reverts, resets or
 * re-pushes: the pull request IS merged by then, and the clean-up is
 * housekeeping the operator can finish by hand.
 *
 * The refusal is a {@link CleanUpRefusal}, which holds the report of each
 * step up to and including the one that failed, `ok: false` on that one,
 * and why the head branch is kept when it is. `./merge-result.ts` puts
 * them in the result a failed merge carries; nothing of them is printed.
 *
 * ## The one step tried twice
 *
 * A step carrying a `retry` (`pull-base` alone, `cleanUpSteps`' module
 * note) whose first try failed with the retry's `when` text in what git
 * said is tried once more: {@link runCleanUp} prints `<label>: retrying
 * after <fetch command>`, runs the retry's `before` argv, and runs the
 * step's argv again (`open-tomato/rafa#1171`). The step is reported
 * once, with the second try's `ok` and `retried: true`; every other
 * step reports `retried: false`. A `before` that fails is the step's
 * failure, quoting what the fetch said, and a second try that fails is
 * the step's failure too: either refuses as any failed step does, the
 * merge left alone and the tail from that step listed. A first failure
 * with any other text is not retried.
 *
 * ## The remote branch, and which remote
 *
 * Whether the remote branch is still there is read AFTER the merge, by
 * `git ls-remote --heads`, because a repository with GitHub's
 * "automatically delete head branches" turned on has none left by then
 * and the delete step would fail on a merge that went perfectly.
 * Measured on git 2.50.1 (2026-09-18): `ls-remote` exits 0 and writes
 * nothing for a branch the remote does not have, so the probe is "exit
 * 0 with a line", not "exit 0". A probe that FAILED is warned about and
 * read as absent, which drops one step from a clean-up that is about to
 * fail at `git pull` anyway, since every reason the probe cannot reach
 * the remote stops the pull first.
 *
 * ## The local branch, and a checkout that never had it
 *
 * Whether this checkout holds the head branch is read the same way,
 * after the merge, by `git show-ref --verify --quiet refs/heads/<name>`.
 * A branch pushed from another clone, or from a worktree under a
 * different local name (`git push -u origin HEAD:<name>`), has none
 * here, and `git branch -D` would fail with `branch '<name>' not found`
 * and stop the remote delete and the prune behind it. So an absent
 * branch makes the local delete a SKIPPED step, reported in its place,
 * and the rest run. Measured on git 2.50.1 (2026-09-28): `show-ref
 * --quiet` exits 1 and writes nothing for a branch that is not there,
 * and exits 128 with `fatal: not a git repository` outside a
 * repository. So the probe reads "failed and said nothing" as absent,
 * and "failed and said something" as a probe that failed: that is
 * warned about and read as PRESENT, so the delete runs and reports its
 * own failure the way it did before the probe existed. The refusal for
 * a head branch checked out in another worktree is untouched: a branch
 * git holds elsewhere is present, and `readMergeRefusal` refuses it
 * before anything is merged.
 *
 * ## The branches it keeps
 *
 * Before either probe, {@link keptBecause} reads whether the head
 * branch is one the clean-up never deletes: the branch `pr.base`
 * names, the branch the remote's `HEAD` names, `main` where `pr.base`
 * names none, a branch a `cleanup.keep` pattern names, or any branch
 * under `--keep-branch`. The first four are the set `rafa cleanup`
 * never lists, read through the same functions
 * (`packages/rafa-pr/src/cleanup/branches.ts`), so the two commands
 * agree on what a trunk is. A pull request from a trunk, such as
 * `integration` into `main` at a release, merged and then deleted the
 * trunk on both sides before this (`open-tomato/rafa#1266`). A kept
 * branch is probed on neither side and deleted on neither, and the
 * ready line says it was kept and why. The remote's `HEAD` is read off
 * the local `refs/remotes/origin/HEAD`, as `rafa cleanup` reads it, so
 * a clone where that ref is unset relies on `pr.base` alone.
 *
 * ## A base another worktree holds
 *
 * Before either probe too, {@link baseHeldElsewhere} reads whether
 * another checkout holds the base, from `git worktree list --porcelain`
 * and, only when some checkout holds it, `git rev-parse --show-toplevel`
 * for this one. Where one does, the base is pulled there and this
 * checkout detaches at it (`cleanUpSteps`' module note): a merge run
 * from a session worktree while the main checkout sat on `integration`
 * stopped at `git switch integration` before this, with every step left
 * to paste. A listing that failed is warned about and read as no other
 * holder, so the clean-up switches here and reports git's own refusal
 * if there is one. The ready line and the kept line then say where the
 * base was pulled.
 *
 * {@link REMOTE} is the one spelling of the remote here: the probe and
 * the delete step are handed the same word, where letting
 * `cleanUpSteps` fall back to its own default would leave the probe
 * naming a remote the delete might not.
 *
 * ## The follow-ups, and why they wait for the clean-up
 *
 * They are printed for a clean-up that finished, since what they turn
 * on — the version and the fragments now on the base — is only true
 * once the base has been pulled. {@link followUpsFor} gathers what
 * `readFollowUps` decides from: the version in the project's
 * `package.json`, whether that `package.json` names rafa, whether the
 * version is installed as a runtime under the home, and the settle dry
 * run (`readSettle`, `packages/rafa-release/src/release/settle.ts`) over `origin/<base>`,
 * which the pull has just updated. The dry run reads git objects only
 * and runs where the release does (`release.enabled`, read as the
 * wrap-up and the guard read it); only its `folded` answer names
 * settle.
 *
 * ## The library half
 *
 * That dry run's reading, `settleWaitingOn`, is in
 * `packages/rafa-pr/src/pr/settle-waiting.ts`, the library half of this file, since
 * `rafa next`'s settle step (`packages/rafa-run/src/next/settle-step.ts`) is decided by
 * the same reading. This file imports it and holds no re-export of it;
 * {@link FollowUpPlace} widens that file's `SettleWaitingPlace` with
 * the home and the pid probe the other follow-up reads.
 */
import type { FollowUp } from './merge-followups.js';
import type { MergeReport, SayMessage } from './merge-say.js';
import type { GitResult, GitRunner, MergeStep, MergeStepId, PullRequestDetail } from '../../pr/index.js';
import type { SettleWaitingPlace } from '../../pr/settle-waiting.js';
import type { PidProbe } from '@open-tomato/rafa/core/loop';

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { DEFAULT_BASE_BRANCH } from '@open-tomato/rafa/core/config/sections';
import { RUNTIME_SUBDIR } from '@open-tomato/rafa/core/runtime';
import { liveLoopsOf } from '@open-tomato/rafa/runtime/live-loops';

import { isKept, readRemoteHead } from '../../cleanup/branches.js';
import {
  prBranchKept,
  prFollowUp,
  prFollowUps,
  prReadyOnBase,
  prStepDone,
  prStepRetried,
  prStepSkipped,
} from '../../output/messages.js';
import {
  cleanUpSteps,
  commandLine,
  gitSaid,
  parseWorktrees,
  remainingFrom,
  worktreesHolding,
} from '../../pr/index.js';
import { settleWaitingOn } from '../../pr/settle-waiting.js';

import { readFollowUps, readPackageFacts } from './merge-followups.js';
import { sayMerge } from './merge-say.js';

/** The remote the branch is probed on and deleted from; see the module note. */
export const REMOTE = 'origin';

/** The indent a listed command or a quoted git line carries. */
export const INDENT = '   ';

/** Where a line goes: the command's output, one message at a time. */
type Report = (message: string) => void;

/** One clean-up step that ran, as the result carries it. */
export interface MergeStepReport {
  readonly id: MergeStepId;
  /** What was reported as it ran. */
  readonly label: string;
  /** The whole command it ran, ready to paste. */
  readonly command: string;
  /** True when git exited 0, and for a skipped step, which spawned nothing. */
  readonly ok: boolean;
  /** True when the step was reported as skipped rather than run. */
  readonly skipped: boolean;
  /** True when the first try failed with the step's `retry.when` and it was tried once more; see the module note. */
  readonly retried: boolean;
}

/** Which of the two branches the clean-up found to delete. */
export interface BranchesPresent {
  readonly local: boolean;
  readonly remote: boolean;
}

/** What decides whether the head branch is kept; see the module note. */
export interface KeepSettings {
  /** `pr.base`, or null when nobody has named one. */
  readonly base: string | null;
  /** `cleanup.keep`: glob patterns naming branches `rafa cleanup` never lists. */
  readonly keep: readonly string[];
  /** True when `--keep-branch` was given. */
  readonly keepBranch: boolean;
}

/** What the clean-up ran, and why the head branch was kept when it was. */
export interface CleanUpOutcome {
  /** Each step that ran or was skipped, in order. */
  readonly steps: readonly MergeStepReport[];
  /** Why the head branch was kept on both sides, or null when the clean-up deleted it. */
  readonly kept: string | null;
}

/** The refusal of a clean-up at the step that failed, exit code 1, with what the clean-up came to; see the module note. */
export class CleanUpRefusal extends CommandExit {
  /** Each step that ran or was skipped, the failed one last, and why the head branch is kept when it is. */
  readonly cleanUp: CleanUpOutcome;

  constructor(message: string, cleanUp: CleanUpOutcome) {
    super(1, message);
    this.cleanUp = cleanUp;
  }
}

/** What the clean-up reads off the merged pull request. */
export type MergedPull = Pick<PullRequestDetail, 'number' | 'headRefName' | 'baseRefName'>;

/** Where the follow-ups are read: the project root, its state root, the home, and the base the fragments wait on. */
export interface FollowUpPlace extends SettleWaitingPlace {
  /** The project root, whose `package.json` names the version. */
  readonly root: string;
  /** The project's state root, whose `.rafa/runs/` holds the live loops' records; {@link root} when left out. */
  readonly stateRoot?: string;
  /** The home, whose runtime directory says whether the version is installed. */
  readonly home: string;
  /** The merged pull request's base branch, read as `origin/<base>`. */
  readonly base: string;
  /** Whether a loop record's pid is alive, for the update follow-up. `isPidAlive` when left out. */
  readonly isAlive?: PidProbe;
}

/** Whether the remote still holds the branch; a probe that failed is warned about. See the module note. */
export function remoteHoldsBranch(git: GitRunner, branch: string, warn: Report): boolean {
  const probe = git(['ls-remote', '--heads', REMOTE, branch]);
  if (probe.ok) return probe.stdout.trim() !== '';
  warn(`${REMOTE} could not be asked whether it still holds ${branch}, so it is left alone: ${gitSaid(probe)}`);
  return false;
}

/** Whether this checkout holds the branch; a probe that failed is warned about and read as present. See the module note. */
export function localHoldsBranch(git: GitRunner, branch: string, warn: Report): boolean {
  const probe = git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  if (probe.ok) return true;
  const said = gitSaid(probe);
  if (said === '') return false;
  warn(`could not read whether this checkout holds a local branch ${branch}, so its delete runs: ${said}`);
  return true;
}

/**
 * The path of another worktree that holds `base`, or null when this
 * checkout holds it, none does, or the worktrees cannot be read, which
 * is warned about. See the module note.
 */
export function baseHeldElsewhere(git: GitRunner, base: string, warn: Report): string | null {
  const unread = (probe: GitResult): null => {
    warn(`could not read which worktree holds ${base}, so it is switched to here: ${gitSaid(probe)}`);
    return null;
  };
  const listed = git(['worktree', 'list', '--porcelain']);
  if (!listed.ok) return unread(listed);
  const worktrees = parseWorktrees(listed.stdout);
  if (!worktrees.some((entry) => entry.branch === base)) return null;
  const root = git(['rev-parse', '--show-toplevel']);
  if (!root.ok) return unread(root);
  return worktreesHolding(worktrees, base, root.stdout.trim())[0]?.path ?? null;
}

/**
 * Why `branch` is kept on both sides, or null when the clean-up deletes
 * it. Reads git only past `pr.base`, for the remote's `HEAD`; see the
 * module note.
 */
export function keptBecause(git: GitRunner, branch: string, settings: KeepSettings): string | null {
  if (settings.base !== null && branch === settings.base) return 'it is pr.base';
  if (branch === readRemoteHead(git)) return `it is ${REMOTE}'s default branch`;
  if (settings.base === null && branch === DEFAULT_BASE_BRANCH) {
    return `it is ${DEFAULT_BASE_BRANCH}, the base where pr.base names none`;
  }
  if (isKept(branch, settings.keep)) return 'a cleanup.keep pattern names it';
  return settings.keepBranch
    ? '--keep-branch was given'
    : null;
}

/** The line saying a kept branch is kept, and why. */
export function keptLine(base: string, branch: string, why: string, heldAt: string | null = null): string {
  return prBranchKept({ base, branch, remote: REMOTE, why, heldAt }).summary;
}

/** What is ready, which each delete having run changes. */
function readyMessage(
  base: string,
  branch: string,
  present: BranchesPresent,
  heldAt: string | null,
): ReturnType<typeof prReadyOnBase> {
  return prReadyOnBase({ base, branch, remote: REMOTE, local: present.local, onRemote: present.remote, heldAt });
}

/** The line saying what is ready, which each delete having run changes. */
export function readyLine(
  base: string,
  branch: string,
  present: BranchesPresent,
  heldAt: string | null = null,
): string {
  return readyMessage(base, branch, present, heldAt).summary;
}

/** What git said, each line indented, and nothing at all when it said nothing. */
function quotedLines(said: string): readonly string[] {
  return said === ''
    ? []
    : said.split('\n').map((line) => `${INDENT}${line}`);
}

/** What changes the steps besides the branches present: a kept branch, and a base held elsewhere. */
export interface CleanUpShape {
  readonly kept?: boolean;
  readonly baseHeldAt?: string | null;
  /** Why the head branch is kept, for the refusal of a step that fails; null when left out. */
  readonly keptWhy?: string | null;
}

/** What one step's run answered: the last result git gave, and whether the step was tried twice. */
interface StepRun {
  readonly result: GitResult;
  readonly retried: boolean;
}

/**
 * Runs one step, and runs its retry when the first try failed with the
 * retry's text: the `before` argv, then the step once more. A `before`
 * that fails answers its own result. See the module note.
 */
function runStep(git: GitRunner, step: MergeStep, report: MergeReport): StepRun {
  const first = git(step.argv.slice(1));
  const retry = step.retry;
  if (first.ok || retry === undefined || !gitSaid(first).includes(retry.when)) {
    return { result: first, retried: false };
  }
  sayMerge(report, prStepRetried({ step: step.id, label: step.label, command: retry.before.join(' ') }));
  const before = git(retry.before.slice(1));
  if (!before.ok) return { result: before, retried: true };
  return { result: git(step.argv.slice(1)), retried: true };
}

/** Runs the clean-up, reporting each step, and refuses at the first that failed; see the module note. */
export function runCleanUp(
  git: GitRunner,
  merged: MergedPull,
  present: BranchesPresent,
  info: Report,
  shape: CleanUpShape = {},
  say?: SayMessage,
): readonly MergeStepReport[] {
  const report: MergeReport = { info, say };
  const { keptWhy = null, ...planned } = shape;
  const steps = cleanUpSteps({
    branch: merged.headRefName,
    base: merged.baseRefName,
    remote: REMOTE,
    localBranchPresent: present.local,
    remoteBranchPresent: present.remote,
    ...planned,
  });
  const reports: MergeStepReport[] = [];
  for (const step of steps) {
    if (step.skip !== undefined) {
      reports.push({ id: step.id, label: step.label, command: commandLine(step), ok: true, skipped: true, retried: false });
      sayMerge(report, prStepSkipped({ step: step.id, label: step.label, why: step.skip }));
      continue;
    }
    const { result, retried } = runStep(git, step, report);
    reports.push({ id: step.id, label: step.label, command: commandLine(step), ok: result.ok, skipped: false, retried });
    if (result.ok) {
      sayMerge(report, prStepDone({ step: step.id, label: step.label }));
      continue;
    }
    throw new CleanUpRefusal([
      `❌ ${step.label}: failed`,
      ...quotedLines(gitSaid(result)),
      `#${merged.number} is merged, and the merge is left alone. Run the rest yourself:`,
      ...remainingFrom(steps, step.id).map((left) => `${INDENT}${commandLine(left)}`),
    ].join('\n'), { steps: reports, kept: keptWhy });
  }
  return reports;
}

/**
 * Reads whether the head branch is kept and where the base is held,
 * probes both branches when the head is not kept, walks the clean-up,
 * and reports what is ready: the whole clean-up `rafa pr merge` runs
 * after the provider merged. The remote is probed before the local
 * branch, so their warnings come in that order.
 */
export function cleanUpAfterMerge(
  git: GitRunner,
  merged: MergedPull,
  settings: KeepSettings,
  report: MergeReport & { readonly warn: Report },
): CleanUpOutcome {
  const kept = keptBecause(git, merged.headRefName, settings);
  const baseHeldAt = baseHeldElsewhere(git, merged.baseRefName, report.warn);
  if (kept !== null) {
    const steps = runCleanUp(git, merged, { local: false, remote: false }, report.info, { kept: true, keptWhy: kept, baseHeldAt }, report.say);
    sayMerge(report, prBranchKept({
      base: merged.baseRefName,
      branch: merged.headRefName,
      remote: REMOTE,
      why: kept,
      heldAt: baseHeldAt,
    }));
    return { steps, kept };
  }
  const present: BranchesPresent = {
    remote: remoteHoldsBranch(git, merged.headRefName, report.warn),
    local: localHoldsBranch(git, merged.headRefName, report.warn),
  };
  const steps = runCleanUp(git, merged, present, report.info, { baseHeldAt }, report.say);
  sayMerge(report, readyMessage(merged.baseRefName, merged.headRefName, present, baseHeldAt));
  return { steps, kept: null };
}

/** The text of a file, or the empty string when it cannot be read. */
function textOf(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/** The live loops' branches under the state root `root`, or null when a record cannot be read; see `merge-followups.ts`. */
function liveLoopBranchesOf(root: string, isAlive?: PidProbe): readonly string[] | null {
  try {
    return liveLoopsOf(root, isAlive).map((loop) => loop.branch);
  } catch {
    return null;
  }
}

/** The follow-ups that apply once the base has been pulled; see the module note and `merge-followups.ts`. */
export function followUpsFor(place: FollowUpPlace, git: GitRunner): readonly FollowUp[] {
  const facts = readPackageFacts(textOf(join(place.root, 'package.json')));
  return readFollowUps({
    version: facts.version,
    rafaCheckout: facts.rafaCheckout,
    runtimeInstalled: facts.version !== null && existsSync(join(place.home, RUNTIME_SUBDIR, facts.version)),
    settle: settleWaitingOn(place, git),
    liveLoopBranches: liveLoopBranchesOf(place.stateRoot ?? place.root, place.isAlive),
  });
}

/** Reads the follow-ups and prints them under `Follow-ups:`, printing nothing when none applies. */
export function reportFollowUps(
  place: FollowUpPlace,
  git: GitRunner,
  info: Report,
  say?: SayMessage,
): readonly FollowUp[] {
  const report: MergeReport = { info, say };
  const followUps = followUpsFor(place, git);
  if (followUps.length > 0) {
    sayMerge(report, prFollowUps());
    for (const followUp of followUps) sayMerge(report, prFollowUp(followUp));
  }
  return followUps;
}
