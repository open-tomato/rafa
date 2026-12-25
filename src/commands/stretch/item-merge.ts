/**
 * The after-pull-request half of `rafa stretch item` (#816): what runs
 * once `rafa loop wait` has ended on the item's loop. `./item.ts` owns
 * the half before it, from planning to the running loop, and calls
 * {@link afterLoopWait} with `loop wait`'s exit code.
 *
 * Like the first half it decides nothing: it merges, waits for CI, writes
 * the ledger line and prints the pit-stop readings. The pit-stop skill
 * decides what to do with them.
 *
 * ## The loop's ending
 *
 * The pull request is read from the run's events file
 * (`.rafa/runs/<session-id>.events.ndjson`, `packages/rafa-run/src/loop/events-file.ts`):
 * the first `pr`, `no-pr`, `halt` or `error` event in file order, the
 * order `loop wait` reads them in ({@link readLoopEnding}). A `pr` event
 * carries the pull request's number. When `loop wait` ended non-zero, or
 * the file holds no `pr` event, the loop ended without a pull request:
 * the item prints that event's reason ({@link noPullRequestLine}), names
 * the log, merges nothing and exits with `loop wait`'s code, or 2 when
 * `loop wait` ended 0 and the file holds no `pr` event.
 *
 * ## The steps, in order
 *
 *   1. `gh pr view <pr> --json ...` reads the pull request (`viewPull`,
 *      `./item-pull.ts`). Its base must be a `stretch/*` branch: an item
 *      merges into an integration branch, never the default branch or
 *      any other base, so another base is refused with exit 1 and
 *      nothing merged. A pull request that is not open is refused the
 *      same way. Then the two waits of `./item-checks.ts`, each refused
 *      with exit 1 naming `rafa stretch item <issue> --resume`: the
 *      mergeability, read again while GitHub answers `UNKNOWN` (#1191),
 *      then the pull request's checks, since every pull request reports
 *      the `fragment` check and `verify`'s jobs, and `pr merge` refuses
 *      one whose checks have not passed (#1255). The checks wait runs for
 *      up to the item's {@link WaitedItem} `checksBound` while no check
 *      has started: the `stretch.checksWait` key, or `--checks-wait`
 *      over it. Once one has, it goes on while any runs, up to the
 *      item's `checksCeiling`, the `stretch.checksCeiling` key, never
 *      shorter than the first bound. The dry run's line quotes both
 *      bounds and what set each.
 *   2. `rafa pr merge <pr> --yes` on this terminal: the `pr merge` logic,
 *      which frees the loop worktree holding the head branch and cleans
 *      up after the merge. No `--skip-checks`: `pr merge` refuses it
 *      where the pull request reports any check. Its exit code is kept
 *      for step 3 rather than ending the item, since a clean-up that
 *      fails after the merge went through ends `pr merge` non-zero too
 *      (#1171). A line that could not start ends the item with exit 2.
 *   3. `gh pr view <pr> --json ...` again, up to {@link MERGED_READ_TRIES}
 *      times every {@link MERGED_POLL_MS}, until it reads `MERGED` with a
 *      merge commit: the new head of the integration branch. Measured on
 *      `gh` 2.102.0 against `open-tomato/rafa`: a merged pull request
 *      answers `"mergeCommit":{"oid":"<sha>"}` and `"state":"MERGED"`, an
 *      open one `"mergeCommit":null`. Read merged, steps 4 to 6 run
 *      whatever `pr merge`'s code, and a code that was not 0 prints one
 *      warning naming it: the clean-up is what failed, and `rafa cleanup`
 *      finishes it. Not merged after the reads, the item ends with
 *      `pr merge`'s code when it was not 0, else 2, and nothing after
 *      runs.
 *   4. The run on the merge commit, read through `readNewestRun`
 *      (`src/ci/runs.ts`) by the base and that commit every
 *      {@link CI_POLL_MS}, until it is completed, red or green. A push
 *      to the base after the merge starts a run of its own, listed first
 *      on the branch; asked for by commit, it is never the row read
 *      (#1029). The wait gives up after {@link CI_WAIT_MS}, after
 *      {@link CI_READ_TRIES} failed reads in a row, or on an interrupt,
 *      each with a warning, and the item goes on: the merge is done, so
 *      its ledger line is written either way. The {@link CI_WAIT_MS}
 *      warning says which of two things the last read that answered
 *      found: no run on the commit, or a run on it that had not ended.
 *      Step 6 still reads every workflow on the head commit of the base,
 *      which after such a push is not the commit this step waited on.
 *   5. One line appended to the item ledger, `.rafa/stretch/<n>/items.ndjson`
 *      (`src/stretch/items.ts`): the issue, the plan stub, the pull
 *      request, the merge commit, a `Closes #<n>` line per issue the body
 *      closes by GitHub's keywords (`closedIssuesIn`), and the time. A
 *      merge into a branch other than the default closes no issue, so
 *      `rafa stretch end` carries these lines into the pull request that
 *      does.
 *   6. The pit-stop readings (`src/stretch/pit-readings.ts`) for the base,
 *      bugs counted as new from the last ledger line written BEFORE this
 *      one, else the `startedAt` of `.rafa/stretch/<n>/stretch.json`, else
 *      the loop's own start. They are CI, the open bugs, the bugs filed
 *      since, the item's effort and a recheck of each bug filed since.
 *      For the effort, `rafa effort collect` runs through `runRafa` in the
 *      project root with the item's environment, its line printed as it
 *      starts, and the effort dashboard is read through the
 *      `readDashboard` seam for the item's stub and root. Its
 *      `collectLine`, the exit code and the seconds it took, is printed
 *      after it and before the readings' lines. A collect that could not
 *      start or did not end 0 leaves the `Effort:` line not read, and the
 *      other readings are still printed. The rechecks are `judgeBugs`
 *      (`../bug/recheck-judge.ts`) over the bugs filed since, as
 *      `rafa bug recheck` judges them and with no comment posted. The
 *      judge runs under {@link FinishInput}'s `recheckConfig` (the runs,
 *      the deadline, `trust.authors` and the named secrets, which
 *      `./item.ts` reads from the config and the line's environment),
 *      with the project root as the checkout and the item's environment
 *      as the base one. It weighs authors by a `ghBoardTrust` over the
 *      item's `gh`, built on its first use, whose repository label is
 *      read through the `git` seam; and it runs each runnable reference
 *      through the `recheck` seam.
 *
 *      After the rechecks come the review notes and the lane check
 *      (#1734), read from {@link FinishInput}'s `review`, which
 *      {@link itemReviewQuery} builds in the main checkout's `plan.dir`
 *      (the item's `plans`), never in a loop worktree: the tracker
 *      `PLAN_TRACKER-<stub>.md`, read for its `Design note for review`
 *      and `Out of lane` bullets, and the spec the plan `PLAN-<stub>.md`
 *      names in its `rafa:plan` block's `spec:` field, resolved from the
 *      project root, whose Lane the merged pull request's changed files
 *      are held to. They are read through one `gh pr view <pr> --json
 *      files`. A plan that is missing reads the lane as not read, the
 *      plan's path named as missing. Neither reading decides anything,
 *      and neither changes the exit code.
 *
 *      Last comes the base reading (#1770, `src/stretch/pit-base.ts`),
 *      sent through the `git` seam: where the default branch stands
 *      against the stretch, from the `branch`, `defaultBranch` and
 *      `startedAt` of `.rafa/stretch/<n>/stretch.json`
 *      ({@link stretchBaseQuery}). A record that is missing or lacks one
 *      of them prints `Base: not read, <reason>` and sends no git command.
 *      It changes no exit code either.
 *
 * ## `--output=json`
 *
 * In json mode {@link finishItem} also emits one named event,
 * {@link STRETCH_ITEM_CLOSED_EVENT}, once the readings are printed. Its
 * `data` carries the issue, the plan's stub, the pull request, the base
 * and the merge commit beside every reading: `ci`, `openBugs`,
 * `filedSince`, `effort`, `rechecks`, `reviewNotes`, `lane` and
 * `baseReading`, each a `{ ok, value }` or `{ ok, reason }` reading as
 * `pit-readings.ts` holds it; `reviewNotes` and `lane` are left out for an
 * input that carries no `review`. `base` is the branch the pull request
 * merged into, and `baseReading` the base reading. The text output emits
 * no event.
 *
 * ## `--dry-run`
 *
 * {@link mergeDryRunLines} are the lines the two waits and steps 2 to 6
 * print in a dry run with `--wait`; the pull request's number is not
 * known before the loop opens it, so the lines name it `<pr>`, and the
 * merge commit is not known before the merge, so the `gh run list` line
 * names it `--commit <merge-commit>`, as the files read names `<pr>`.
 *
 * Steps 1 to 3 are {@link mergePull} and steps 4 to 6 {@link finishItem},
 * so an item resumed after its loop has ended runs the same two.
 *
 * Every process goes through {@link ItemMergeSeams}, so no test runs
 * `rafa`, reaches GitHub, reads the effort store, runs a recheck or
 * sleeps.
 */
import type { ChecksBound, WaitSeams } from './item-checks.js';
import type { ViewedPull } from './item-pull.js';
import type { BranchRun } from '../../ci/runs.js';
import type { BaseQuery } from '../../stretch/pit-base.js';
import type { PitEffortSeams } from '../../stretch/pit-effort.js';
import type { PitReadings, PitReviewQuery, Reading } from '../../stretch/pit-readings.js';
import type { PitJudge } from '../../stretch/pit-recheck.js';
import type { RecheckBugOptions, RecheckRun } from '../bug/recheck-run.js';
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { PlansDir } from '@open-tomato/rafa/core/plan';
import type { Tracker } from '@open-tomato/rafa/ports';
import type { NamedSecret } from '@open-tomato/rafa/triage/filed-text';
import type { BoardTrust, GhRunner } from '@open-tomato/rafa-board';

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { boardRepoLabel, closedIssuesIn, ghBoardTrust } from '@open-tomato/rafa-board';
import { eventsFileOf, readEventsFrom } from '@open-tomato/rafa-run';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { describeValue, isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';
import { parsePlan, planFileName } from '@open-tomato/rafa/core/plan';

import { readNewestRun, runListArgs } from '../../ci/runs.js';
import { appendItem, itemsPath, lastItemTime } from '../../stretch/items.js';
import { lineText } from '../../stretch/launch.js';
import { collectLine } from '../../stretch/pit-effort.js';
import { prFilesArgs, readPitReadings, renderPitReadings } from '../../stretch/pit-readings.js';
import { judgeBugs, MS_PER_SECOND } from '../bug/recheck-judge.js';

import {
  awaitChecks,
  awaitMergeability,
  CHECKS_POLL_MS,
  checksBoundsText,
  MERGEABILITY_POLL_MS,
  MERGEABILITY_WAIT_MS,
} from './item-checks.js';
import { viewPull } from './item-pull.js';
import { STRETCH_BRANCH_PREFIX, stretchRecordPath } from './start.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa stretch item';

/** How long apart two reads of the run on the merge commit are. */
export const CI_POLL_MS = 30_000;

/** How long the item waits for the run on the merge commit to end. */
export const CI_WAIT_MS: number = 90 * 60_000;

/** How many reads of the run on the merge commit may fail in a row before the wait gives up. */
export const CI_READ_TRIES = 3;

/** The flags the merge runs with: no question, the checks already waited on. */
export const MERGE_FLAGS: readonly string[] = Object.freeze(['--yes']);

/** How many times step 3 reads the pull request for its merge commit. */
export const MERGED_READ_TRIES = 5;

/** How long apart two reads of step 3 are. */
export const MERGED_POLL_MS = 5_000;

/** The events that end a loop's wait for its pull request, as `loop wait` reads them. */
const ENDING_EVENTS = ['pr', 'no-pr', 'halt', 'error'] as const;

/** The exit code of a refusal. */
const REFUSED_EXIT = 1;

/** The exit code of a reading or step that failed. */
const FAILED_EXIT = 2;

/** How many characters of a commit a line shows. */
const SHORT_SHA = 7;

/** What a dry run's line shows where the merge commit will be. */
const MERGE_COMMIT_PLACEHOLDER = '<merge-commit>';

/**
 * The sha a dry run builds its `gh run list` line with, shown as
 * {@link MERGE_COMMIT_PLACEHOLDER}: `runListArgs` refuses a commit that is
 * not a full sha, and the placeholder is not one.
 */
const STAND_IN_SHA = '0'.repeat(40);

/** The pull request a dry run builds its files read with, shown as `<pr>`. */
const STAND_IN_PR = 0;

/** The named event {@link finishItem} emits in json mode; see the module note. */
export const STRETCH_ITEM_CLOSED_EVENT = 'stretch-item-closed';

/** The processes, `gh` and clock this half reaches through; see the module note. */
export interface ItemMergeSeams extends WaitSeams {
  /** Runs a rafa line on this terminal and answers its exit code, or null when it could not start. */
  readonly runRafa: (argv: readonly string[], cwd: string, env: Readonly<Record<string, string>>) => Promise<number | null>;
  /** The `gh` runner for the project root. */
  readonly gh: (root: string) => GhRunner;
  /**
   * The tracker the open bugs and the bugs filed since the cut-off are
   * read from, and the one the recheck judge reads its kind and each
   * runnable bug's author from.
   */
  readonly tracker: (gh: GhRunner) => Pick<Tracker, 'kind' | 'get' | 'editable' | 'openIssues' | 'filedIssues'>;
  /** The effort dashboard the item's effort is read from: the facade's `readDashboard` in production. */
  readonly readDashboard: PitEffortSeams['readDashboard'];
  /** Reruns one runnable bug for the recheck reading: `recheckBug` in production. */
  readonly recheck: (options: RecheckBugOptions) => Promise<RecheckRun>;
  /** The git runner for the project root: the base reading, and the repository label a trust refusal names. */
  readonly git: (root: string) => GitRunner;
  /** The program words that run rafa. */
  readonly rafa: readonly string[];
}

/** What the recheck reading judges each bug with, read from the config and the line's environment by `./item.ts`. */
export interface ItemRecheckConfig extends Pick<RafaConfig, 'bugsRecheckRuns' | 'bugsRecheckTimeoutSeconds' | 'trustAuthors'> {
  /** The named secrets left out of a recheck's environment, as `namedSecrets` answers them. */
  readonly secrets: readonly NamedSecret[];
}

/** The item whose loop `loop wait` waited on. */
export interface WaitedItem {
  readonly root: string;
  /** The stretch `pr.base` names. */
  readonly n: number;
  readonly issue: number;
  /** The plan's stub, as the ledger keeps it. */
  readonly stub: string;
  readonly sessionId: string;
  /** When the loop's session started, ISO 8601: the last cut-off for new bugs. */
  readonly startedAt: string;
  /** The item's log, named when the loop ended without a pull request. */
  readonly log: string;
  /** The environment a rafa child runs with. */
  readonly env: Readonly<Record<string, string>>;
  /** What the recheck reading of step 6 judges with. */
  readonly recheckConfig: ItemRecheckConfig;
  /** How long step 1 waits for the pull request's checks while none has started, and what set it. */
  readonly checksBound: ChecksBound;
  /** How long step 1 waits while any check runs, and what set it: `stretch.checksCeiling`. */
  readonly checksCeiling: ChecksBound;
  /** The main checkout's `plan.dir`, where the plan and its tracker are read for step 6. */
  readonly plans: PlansDir;
}

/** What steps 1 to 3 need of the item: where it runs, its issue, the environment a rafa child runs with, and the checks bounds. */
export type MergeInput = Pick<WaitedItem, 'root' | 'issue' | 'env' | 'checksBound' | 'checksCeiling'>;

/** What steps 4 to 6 need of the item, the cut-off new bugs are counted from among it. */
export interface FinishInput {
  readonly root: string;
  /** The stretch `pr.base` names. */
  readonly n: number;
  readonly issue: number;
  /** The plan's stub, as the ledger keeps it. */
  readonly stub: string;
  /** The cut-off new bugs are counted from. */
  readonly since: Date;
  /** The environment `rafa effort collect` runs with, and the base one of each recheck. */
  readonly env: Readonly<Record<string, string>>;
  /** What the recheck reading judges with. */
  readonly recheckConfig: ItemRecheckConfig;
  /** The plan, tracker and spec paths and the pull request the review notes and the lane are read from; left out, neither is read. */
  readonly review?: PitReviewQuery;
}

/** A pull request read merged, its merge commit known. */
export interface MergedPull extends ViewedPull {
  readonly mergeCommit: string;
}

/** How the loop ended, as its events file says. */
export type LoopEnding =
  | { readonly kind: 'pr'; readonly number: number }
  | { readonly kind: 'no-pr' | 'halt' | 'error'; readonly reason: string }
  | { readonly kind: 'none'; readonly reason: string };

/** A refusal with exit code 1 naming `why`. */
function refusal(why: string): CommandExit {
  return new CommandExit(REFUSED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** A failure with exit code 2 naming `why`. */
function failure(why: string): CommandExit {
  return new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** The first commit characters of `sha`. */
function short(sha: string): string {
  return sha.slice(0, SHORT_SHA);
}

/** The text an ending event's data holds under `field`, else its summary. */
function reasonOf(data: Readonly<Record<string, unknown>>, field: string, summary: string): string {
  const value = data[field];
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : summary;
}

/** How the loop of `sessionId` ended, read from its events file; see the module note. */
export function readLoopEnding(root: string, sessionId: string): LoopEnding {
  const file = eventsFileOf(root, { sessionId });
  let read;
  try {
    read = readEventsFrom(file, 0);
  } catch (error) {
    return { kind: 'none', reason: `its events file ${file} could not be read: ${messageOf(error)}` };
  }
  if (read.kind === 'absent') return { kind: 'none', reason: `it wrote no events file (${file})` };
  const event = read.events.find((line) => (ENDING_EVENTS as readonly string[]).includes(line.name));
  if (event === undefined) return { kind: 'none', reason: `it wrote no pr, no-pr, halt or error event to ${file}` };
  if (event.name === 'pr') {
    const number = event.data['number'];
    return typeof number === 'number' && Number.isSafeInteger(number) && number > 0
      ? { kind: 'pr', number }
      : { kind: 'none', reason: `its pr event names no pull request number: ${describeValue(number)}` };
  }
  if (event.name === 'error') return { kind: 'error', reason: reasonOf(event.data, 'message', event.summary) };
  return { kind: event.name === 'halt'
    ? 'halt'
    : 'no-pr', reason: reasonOf(event.data, 'reason', event.summary) };
}

/** The line a loop that ended without a pull request is reported by. */
export function noPullRequestLine(issue: number, ending: Exclude<LoopEnding, { kind: 'pr' }>): string {
  const how = ending.kind === 'none'
    ? 'ended without a pull request'
    : `ended on ${ending.kind}`;
  return `the loop of #${String(issue)} ${how}: ${ending.reason}`;
}

/** Refuses a pull request that is not open or whose base is not a `stretch/*` branch. */
function refuseUnmergeable(pull: ViewedPull): void {
  if (!pull.base.startsWith(STRETCH_BRANCH_PREFIX) || pull.base === STRETCH_BRANCH_PREFIX) {
    throw refusal(`#${String(pull.number)} opens into ${pull.base}, not a ${STRETCH_BRANCH_PREFIX}* branch: an item`
      + ' merges into an integration branch, never the default branch. Nothing was merged.');
  }
  if (pull.state !== 'OPEN') {
    throw refusal(`#${String(pull.number)} is ${pull.state}, not open. Nothing was merged.`);
  }
}

/** The `merge` line's words. */
function mergeArgv(rafa: readonly string[], number: number): string[] {
  return [...rafa, 'pr', 'merge', String(number), ...MERGE_FLAGS];
}

/** The `effort collect` line's words. */
function collectArgv(rafa: readonly string[]): string[] {
  return [...rafa, 'effort', 'collect'];
}

/** The lines a dry run with `--wait` prints for steps 2 to 6, the checks wait quoting `checks` and `ceiling`; see the module note. */
export function mergeDryRunLines(rafa: readonly string[], root: string, n: number, checks: ChecksBound, ceiling: ChecksBound): string[] {
  const base = `${STRETCH_BRANCH_PREFIX}${String(n)}`;
  const runList = lineText(['gh', ...runListArgs({ branch: base, commit: STAND_IN_SHA })]).replace(STAND_IN_SHA, MERGE_COMMIT_PLACEHOLDER);
  const filesRead = lineText(['gh', ...prFilesArgs(STAND_IN_PR)]).replace(` ${String(STAND_IN_PR)} `, ' <pr> ');
  return [
    `wait for GitHub to compute the mergeability of <pr>  (again every ${String(MERGEABILITY_POLL_MS / 1_000)}s while it reads`
      + ` UNKNOWN, up to ${String(MERGEABILITY_WAIT_MS / 60_000)} minutes)`,
    `wait for the checks of <pr> to pass  (again every ${String(CHECKS_POLL_MS / 1_000)}s,`
      + ` ${checksBoundsText(checks, ceiling)})`,
    `${lineText([...rafa, 'pr', 'merge'])} <pr> ${lineText(MERGE_FLAGS)}`,
    `${runList}  (again every ${String(CI_POLL_MS / 1_000)}s until the run on the merge commit ends)`,
    `append the item to ${itemsPath(root, n)}`,
    lineText(collectArgv(rafa)),
    `print the pit-stop readings of ${base}`,
    'recheck each bug filed since the last item, as rafa bug recheck judges it, posting no comment',
    `${filesRead}  (the changed files held to the spec's Lane, after the plan's review notes)`,
    `git fetch origin ${base}, then the default branch  (the base reading, which merges nothing)`,
  ];
}

/**
 * The spec the plan at `planFile` names in its `spec:` field, resolved
 * from `root`; null when it names none, and the plan's own path when it
 * cannot be read, so the lane reads that path as missing.
 */
function specPathOf(root: string, planFile: string): string | null {
  let text: string;
  try {
    text = readFileSync(planFile, 'utf8');
  } catch {
    return planFile;
  }
  const spec = parsePlan(text).header.spec;
  return spec === null
    ? null
    : resolve(root, spec);
}

/**
 * What the review notes and the lane of the item `stub` are read from
 * once pull request `pullRequest` has merged: its plan and tracker in
 * `plans`, the main checkout's `plan.dir`, and the spec the plan names;
 * see the module note's step 6.
 */
export function itemReviewQuery(root: string, plans: PlansDir, stub: string, pullRequest: number): PitReviewQuery {
  const planFile = join(plans.path, planFileName(stub, false));
  const trackerPath = join(plans.path, planFileName(stub, true));
  return { planFile, trackerPath, specPath: specPathOf(root, planFile), pullRequest };
}

/** The field `name` of `record` when it is text that is not blank, else a throw naming what it holds. */
function recordText(record: Readonly<Record<string, unknown>>, name: string): string {
  const value = record[name];
  if (typeof value === 'string' && value.trim() !== '') return value;
  throw new Error(`holds ${name} ${describeValue(value)}, expected text`);
}

/**
 * What the base is read for, from the stretch's `stretch.json`, or why it
 * could not be read, the file named: missing, no JSON object, or a field
 * that is no text. Whether `startedAt` is a time is the reader's check.
 */
export function stretchBaseQuery(root: string, n: number): Reading<BaseQuery> {
  const path = stretchRecordPath(root, n);
  if (!existsSync(path)) return { ok: false, reason: `${path} is missing` };
  try {
    const record = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (!isMapping(record)) throw new Error(`holds ${describeValue(record)}, expected an object`);
    const value = {
      branch: recordText(record, 'branch'),
      defaultBranch: recordText(record, 'defaultBranch'),
      startedAt: recordText(record, 'startedAt'),
    };
    return { ok: true, value };
  } catch (error) {
    return { ok: false, reason: `${path} could not be read: ${messageOf(error)}` };
  }
}

/** The `startedAt` of the stretch's `stretch.json`, or null when there is none to read. */
export function stretchStartedAt(root: string, n: number): Date | null {
  let record: unknown;
  try {
    record = JSON.parse(readFileSync(stretchRecordPath(root, n), 'utf8')) as unknown;
  } catch {
    return null;
  }
  const at = isMapping(record)
    ? record['startedAt']
    : undefined;
  const time = typeof at === 'string'
    ? Date.parse(at)
    : Number.NaN;
  return Number.isNaN(time)
    ? null
    : new Date(time);
}

/** The cut-off new bugs are counted from; see the module note's step 6. */
function bugCutOff(item: WaitedItem): Date {
  return lastItemTime(item.root, item.n) ?? stretchStartedAt(item.root, item.n) ?? new Date(item.startedAt);
}

/** What the run wait needs. */
interface RunWait {
  readonly gh: GhRunner;
  readonly branch: string;
  readonly commit: string;
}

/** What the wait's bound says of the last read that answered: no run at `at`, or `found`, which had not ended. */
function unendedText(found: BranchRun | null, at: string): string {
  return found === null
    ? `no run on ${at} was found`
    : `run ${String(found.id)} (${found.workflow}) on ${at} had not ended`;
}

/** Step 4: waits until the run on the merge commit, read by branch and commit, is completed; see the module note. */
async function awaitRun(context: RafaContext, wait: RunWait, seams: ItemMergeSeams): Promise<void> {
  const at = `${wait.branch} at ${short(wait.commit)}`;
  const since = seams.now().getTime();
  let failedReads = 0;
  let found: BranchRun | null = null;
  context.output.info(`waiting for the run on ${at} to end`);
  for (;;) {
    try {
      const run = await readNewestRun(wait.gh, { branch: wait.branch, commit: wait.commit });
      failedReads = 0;
      found = run;
      if (run !== null && run.state === 'completed') {
        context.output.info(`run ${String(run.id)} (${run.workflow}) on ${at} ended: ${run.conclusion ?? 'no conclusion'}`);
        return;
      }
    } catch (error) {
      failedReads += 1;
      if (failedReads >= CI_READ_TRIES) {
        context.output.warn(`stopped waiting for the run on ${at}: ${String(failedReads)} reads failed in a row, the last: ${messageOf(error)}`);
        return;
      }
    }
    if (seams.now().getTime() - since >= CI_WAIT_MS) {
      context.output.warn(`${unendedText(found, at)} within ${String(CI_WAIT_MS / 60_000)} minutes`);
      return;
    }
    if (context.signal.aborted) {
      context.output.warn(`stopped waiting for the run on ${at}: interrupted`);
      return;
    }
    await seams.sleep(CI_POLL_MS);
  }
}

/** Step 2: `rafa pr merge <pr> --yes`, answering its exit code; a failure, exit 2, when the line could not start. */
async function mergeStep(context: RafaContext, item: MergeInput, number: number, seams: ItemMergeSeams): Promise<number> {
  const argv = mergeArgv(seams.rafa, number);
  context.output.info(lineText(argv));
  const exitCode = await seams.runRafa(argv, item.root, item.env);
  if (exitCode === null) throw failure(`${lineText(argv)} could not start; #${String(number)} is not merged.`);
  return exitCode;
}

/** Whether `pull` reads merged with a merge commit. */
function isMerged(pull: ViewedPull): pull is MergedPull {
  return pull.state === 'MERGED' && pull.mergeCommit !== null;
}

/** Step 3: reads the pull request until it reads merged, up to {@link MERGED_READ_TRIES} times; the last read. */
async function readMerged(gh: GhRunner, number: number, seams: ItemMergeSeams): Promise<ViewedPull> {
  let pull = await viewPull(gh, number);
  for (let read = 1; read < MERGED_READ_TRIES && !isMerged(pull); read += 1) {
    await seams.sleep(MERGED_POLL_MS);
    pull = await viewPull(gh, number);
  }
  return pull;
}

/**
 * Steps 1 to 3 for pull request `number`: the base guard, the two waits,
 * the merge and the read of its merge commit; see the module note.
 * Answers the pull request read merged, or ends the item.
 */
export async function mergePull(context: RafaContext, item: MergeInput, number: number, seams: ItemMergeSeams): Promise<MergedPull> {
  const gh = seams.gh(item.root);
  refuseUnmergeable(await viewPull(gh, number));
  const target = { issue: item.issue, number };
  await awaitMergeability(context, gh, target, seams);
  await awaitChecks(context, gh, target, seams, item.checksBound, item.checksCeiling);

  const exitCode = await mergeStep(context, item, number, seams);
  const line = lineText(mergeArgv(seams.rafa, number));
  const pull = await readMerged(gh, number, seams);
  const reads = `after ${String(MERGED_READ_TRIES)} reads`;
  if (!isMerged(pull)) {
    const how = `#${String(number)} reads ${pull.state} with no merge commit ${reads}`;
    if (exitCode !== 0) {
      throw new CommandExit(exitCode, `❌ ${COMMAND_NAME}: ${line} ended with exit code ${String(exitCode)}, and ${how};`
        + ' no CI wait, ledger line or pit-stop reading followed.');
    }
    throw failure(`${line} ended 0, and ${how}.`);
  }
  if (exitCode !== 0) {
    context.output.warn(`${line} ended with exit code ${String(exitCode)}, and #${String(number)} is merged: the clean-up`
      + ' after the merge is what failed; finish it with rafa cleanup.');
  }
  context.output.info(`merged #${String(number)} into ${pull.base} at ${short(pull.mergeCommit)}`);
  return pull;
}

/**
 * The judge of the recheck reading: `judgeBugs` over the item's tracker,
 * a board trust built on its first use, the project root as the checkout
 * and the item's environment; see the module note's step 6.
 */
function itemJudge(context: RafaContext, item: FinishInput, gh: GhRunner, tracker: ReturnType<ItemMergeSeams['tracker']>, seams: ItemMergeSeams): PitJudge {
  const config = item.recheckConfig;
  let board: BoardTrust | undefined;
  const trust = (): BoardTrust => {
    board ??= ghBoardTrust({ gh, trustedAuthors: config.trustAuthors, repo: boardRepoLabel(seams.git(item.root)) });
    return board;
  };
  return (bugs) => judgeBugs(bugs, {
    tracker,
    trust,
    checkout: item.root,
    env: item.env,
    secrets: config.secrets,
    runs: config.bugsRecheckRuns,
    timeoutMs: config.bugsRecheckTimeoutSeconds * MS_PER_SECOND,
    recheck: seams.recheck,
    warn: (text) => context.output.warn(text),
  });
}

/** Steps 4 to 6 for the merged pull request: the CI wait, the ledger line and the readings; see the module note. */
export async function finishItem(context: RafaContext, item: FinishInput, merged: MergedPull, seams: ItemMergeSeams): Promise<void> {
  const info = (text: string): void => context.output.info(text);
  const gh = seams.gh(item.root);
  await awaitRun(context, { gh, branch: merged.base, commit: merged.mergeCommit }, seams);

  const closes = [...new Set(closedIssuesIn(merged.body))].map((issue) => `Closes #${String(issue)}`);
  appendItem(item.root, item.n, {
    issue: String(item.issue),
    plan: item.stub,
    pullRequest: merged.number,
    mergeCommit: merged.mergeCommit,
    closes,
    at: seams.now().toISOString(),
  });
  info(`ledger: #${String(item.issue)} appended to ${itemsPath(item.root, item.n)}${closes.length === 0
    ? ', closing no issue'
    : `, ${closes.join(', ')}`}`);

  const tracker = seams.tracker(gh);
  const collect = collectArgv(seams.rafa);
  const runCollect = (): Promise<number | null> => {
    info(lineText(collect));
    return seams.runRafa(collect, item.root, item.env);
  };
  const readings = await readPitReadings(
    {
      gh,
      git: seams.git(item.root),
      tracker,
      runCollect,
      readDashboard: seams.readDashboard,
      now: seams.now,
      judge: itemJudge(context, item, gh, tracker, seams),
    },
    {
      branch: merged.base,
      since: item.since,
      root: item.root,
      stub: item.stub,
      base: stretchBaseQuery(item.root, item.n),
      ...(item.review === undefined
        ? {}
        : { review: item.review }),
    },
  );
  info(collectLine(readings.effort.collect));
  for (const line of renderPitReadings(readings)) info(line);
  if (context.outputMode === 'json') emitClosed(context, item, merged, readings, seams.now());
}

/** The {@link STRETCH_ITEM_CLOSED_EVENT} of the closed item, carrying every reading; see the module note. */
function emitClosed(context: RafaContext, item: FinishInput, merged: MergedPull, readings: PitReadings, at: Date): void {
  const pullRequest = merged.number;
  context.output.emit({
    type: 'event',
    name: STRETCH_ITEM_CLOSED_EVENT,
    summary: `#${String(item.issue)} closed: #${String(pullRequest)} merged into ${merged.base} at ${short(merged.mergeCommit)}`,
    data: { issue: item.issue, stub: item.stub, pullRequest, base: merged.base, mergeCommit: merged.mergeCommit, ...readings },
    ts: at.toISOString(),
  });
}

/** Steps 1 to 6 for pull request `number`, new bugs counted from {@link bugCutOff}; see the module note. */
async function mergeItem(context: RafaContext, item: WaitedItem, number: number, seams: ItemMergeSeams): Promise<void> {
  const since = bugCutOff(item);
  const merged = await mergePull(context, item, number, seams);
  const review = itemReviewQuery(item.root, item.plans, item.stub, merged.number);
  const finish = { root: item.root, n: item.n, issue: item.issue, stub: item.stub, since, env: item.env, recheckConfig: item.recheckConfig, review };
  await finishItem(context, finish, merged, seams);
}

/**
 * What follows `rafa loop wait` on the item's loop, which ended with
 * `waitExit`: the merge, the CI wait, the ledger line and the readings
 * when the loop opened a pull request, else its reason and the exit code;
 * see the module note.
 */
export async function afterLoopWait(context: RafaContext, item: WaitedItem, waitExit: number, seams: ItemMergeSeams): Promise<void> {
  const ending = readLoopEnding(item.root, item.sessionId);
  if (waitExit === 0 && ending.kind === 'pr') {
    await mergeItem(context, item, ending.number, seams);
    return;
  }
  if (ending.kind !== 'pr') context.output.info(noPullRequestLine(item.issue, ending));
  context.output.info(`log: ${item.log}`);
  const code = waitExit === 0
    ? FAILED_EXIT
    : waitExit;
  throw new CommandExit(code, `❌ ${COMMAND_NAME}: rafa loop wait --session-id=${item.sessionId} ended with exit code`
    + ` ${String(waitExit)} and no pull request to merge; nothing was merged.`);
}
