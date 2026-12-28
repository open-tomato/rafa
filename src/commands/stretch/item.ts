/**
 * `rafa stretch item <issue> [--wait | --resume] [--refresh] [--checks-wait=<duration>] [--dry-run]`: takes one item of a
 * stretch from planning to a running loop (#816). It replaces the hand
 * steps the engineer operator took per item: `rafa plan create --issue`,
 * then a `setsid nohup` loop start with its events output redirected into
 * the stretch folder. What happens once `loop wait` has ended, the merge
 * of the loop's pull request into the integration branch, the wait for
 * CI on it, the ledger line and the pit-stop readings, is
 * `./item-merge.ts`'s. Finishing an item whose loop has ended, with
 * `--resume`, is `./item-resume.ts`'s.
 *
 * `stretch item` decides nothing: it runs the steps and prints what they
 * read. The pit-stop skill decides what to do with them.
 *
 * ## The steps
 *
 * Before any step runs it refuses, with exit code 1, each of:
 *
 *   - a line naming no issue, or a word that is no issue number;
 *   - `--resume` beside `--wait`: a resume waits on no loop;
 *   - `--refresh` beside `--resume`: a resume runs no plan create, so
 *     there is no line to pass it to;
 *   - `--checks-wait` with no value, or with one that is no wait
 *     duration ({@link readChecksWait}, `./item-checks.ts`);
 *   - a linked worktree, before any config is read (`refuseItemWorktree`,
 *     `./item-resume.ts`), naming the main checkout and the line to run there;
 *   - a config `loadConfig` refuses, a `stretch.checksWait` that is no
 *     wait duration among it;
 *   - a `pr.base` that names no `stretch/<n>` branch, the default branch
 *     and no `pr.base` at all included ({@link stretchOfBase}): an item
 *     merges into the integration branch, never the default branch;
 *   - two plans in `plan.dir` for the issue, `PLAN-rafa-<issue>-*.md`;
 *   - a loop of the issue's plan that already runs, by its session
 *     record (`readSessions`), so a second start never appends to the
 *     first one's log.
 *
 * Then the steps, in order, each printed as the line it runs:
 *
 *   1. `rafa plan create --issue=<issue>`, on this terminal, with the
 *      reference check as `plan create` keeps it: no `--accept-refs`. A
 *      plan of the issue already in `plan.dir` is kept instead, as after
 *      an item whose loop never started, and `keep <plan>` is printed. A
 *      plan create that ends non-zero ends the item with its own exit
 *      code, so a spec not ready (3) still reads as such. When the
 *      stretch folder holds a `rules.md` file ({@link rulesFilePath}),
 *      the line runs with `RAFA_STRETCH_RULES` set to its absolute path,
 *      printed in front of it, so `plan create` appends the stretch's
 *      working rules to the issue's snapshot; the line after it names
 *      the file appended. A kept plan runs no `plan create`, so its line
 *      names the file as not appended. With no `rules.md`, or a
 *      directory of that name, the line is the bare one. With
 *      `--refresh` the line ends in `--refresh`, so `plan create`
 *      rebuilds a saved copy of an issue amended since it was taken;
 *      a kept plan runs no `plan create`, so its line names the flag
 *      as not passed;
 *   2. under `--dry-run` or `--wait`, the `[start]` items of the plan's
 *      `PREREQUISITES-<stub>.md`: listed, or run when one is a scratch
 *      store copy, and refused otherwise (`./item-start-steps.ts`);
 *   3. `RAFA_OUTPUT=events rafa loop start --plan=<plan> --as-worktree
 *      --no-ci-wait`, started as a detached child in its own session,
 *      both its streams appended to `.rafa/stretch/<n>/loop-<issue>.log`
 *      ({@link itemLogPath}). The folder is made when it is not there,
 *      since an item needs no `stretch start` before it;
 *   4. the wait for the loop's session record: the newest record of the
 *      plan's stub started at or after the launch. A child that ends
 *      before writing one ends the item with exit code 2 and the log's
 *      last {@link LOG_TAIL_LINES} lines. Without `--wait` the item stops
 *      looking after {@link RECORD_WAIT_MS}, notes that the loop has
 *      written no record yet, and exits 0 with the log's path: the child
 *      is still running;
 *   5. with `--wait`, `rafa loop wait --session-id=<id>` on this
 *      terminal, then `./item-merge.ts`'s half: the waits for the pull
 *      request's mergeability and checks, the merge, the CI wait,
 *      the ledger line, `rafa effort collect` and the pit-stop readings
 *      (the effort and recheck readings among them) once the loop opened a
 *      pull request, else the reason it opened none and `loop wait`'s
 *      exit code, so a caller reads the same reason codes `loop wait`
 *      documents.
 *
 * ## `--resume`
 *
 * Once the stretch base is read, `--resume` runs `resumeItem` of
 * `./item-resume.ts` instead of the steps above: no plan create, no loop
 * line, no running-loop refusal and no `loop wait`. It reads the pull
 * request from the events file of the plan's newest session, else from the
 * item's log, and runs the merge half on it, skipping the merge of one merged
 * already. The refusals it adds are that module's.
 *
 * ## The checks wait
 *
 * The merge half waits for the pull request's checks, under `--wait`
 * and `--resume` alike, under two bounds. While no check has started it
 * waits for up to the first, which {@link checksBoundOf} of
 * `./item-checks.ts` reads: `--checks-wait=<duration>` when the line
 * gives it, else the `stretch.checksWait` config key (`20m` when no
 * layer names it, `packages/rafa/src/config-schema-stretch.ts`). Once
 * one has, it goes on while any runs, up to the ceiling `checksCeilingOf`
 * reads, the `stretch.checksCeiling` key (`90m` when no layer names it),
 * which no flag overrides and which is never shorter than the first
 * bound. All three take a wait duration, whole digits then `s`, `m` or
 * `h` (`90s`, `40m`, `1h`), read through core's `waitDurationMs`, so the
 * line and the file accept the same values. Each bound travels as a
 * `ChecksBound` naming what set it, which the dry run's checks line
 * quotes and a wait that reaches it names in its refusal.
 *
 * ## `--dry-run`
 *
 * Every step is printed, in the same order, and none is run: no plan
 * session, no folder, no log and no loop; with `--wait`, the merge half's
 * lines follow (`mergeDryRunLines`). The readings that decide which
 * steps there are still run: the config, `plan.dir`, the session
 * records, whether the stretch folder holds a `rules.md`, and the plan's
 * `PREREQUISITES-<stub>.md`, whose `[start]` items are listed with their
 * probes, none of them run. With no plan of the issue yet, the loop line names the plan
 * as `PLAN-rafa-<issue>-<slug>.md`, the slug being the issue title's,
 * which only the planning step reads. It starts no session, so `spends`
 * is declared `unless --dry-run`. With `--resume` the lines are
 * `resumeEventsDryRunLine` and `resumeDryRunLines`: the reads of the
 * events file and the log, and the merge half's lines,
 * and none of the steps above.
 *
 * ## Exit codes
 *
 * 0 for a loop started and a dry run, 1 for each refusal above, 2 when a
 * step failed or a reading of the session records did, `plan create`'s
 * own code when it ends non-zero, and under `--wait` the codes
 * `./item-merge.ts` names.
 *
 * Every process but the worktree read's git goes through
 * {@link StretchItemSeams}, so no test runs `rafa`, a planning session or a loop.
 */
import type { ChecksBound } from './item-checks.js';
import type { ItemMergeSeams, ItemRecheckConfig } from './item-merge.js';
import type { StartStepSeams } from './item-start-steps.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { PidProbe, SessionRecord } from '@open-tomato/rafa/core/loop';
import type { PlansDir } from '@open-tomato/rafa/core/plan';

import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

import { createGhRunner, createGithubTracker } from '@open-tomato/rafa-board';
import { readDashboard } from '@open-tomato/rafa-effort';

import { boardId } from '@open-tomato/rafa/board/naming';
import {
  expectOneArgument,
  readSwitch,
  requireProject,
  resolveProjectConfig,
} from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { isPidAlive, readSessions } from '@open-tomato/rafa/core/loop';
import { lendTerminal } from '@open-tomato/rafa/core/output';
import { plansDirAt, stubOfPlanFile } from '@open-tomato/rafa/core/plan';
import { runShellProbe } from '@open-tomato/rafa/preflight/run';
import { namedSecrets } from '@open-tomato/rafa/triage/filed-text';

import { stretchFolder } from '../../stretch/folder.js';
import { DEFAULT_RAFA_COMMAND, lineText } from '../../stretch/launch.js';
import { recheckBug } from '../bug/recheck-run.js';
import { STRETCH_RULES_ENV } from '../plan/stretch-rules.js';

import { CHECKS_WAIT_FLAG, checksBoundOf, checksCeilingOf, readChecksWait } from './item-checks.js';
import { afterLoopWait, mergeDryRunLines } from './item-merge.js';
import { refuseItemWorktree, resumeDryRunLines, resumeEventsDryRunLine, resumeItem } from './item-resume.js';
import { startSteps } from './item-start-steps.js';
import { PR_BASE_KEY, STRETCH_BRANCH_PREFIX } from './start.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa stretch item';

/** The usage line a refusal ends with. */
export const STRETCH_ITEM_USAGE = 'rafa stretch item <issue> [--wait | --resume] [--refresh] [--checks-wait=<duration>] [--dry-run]';

/** The flag passed on to `rafa plan create --issue`, so a stale saved copy of the issue is rebuilt. */
export const REFRESH_FLAG = 'refresh';

/** The flags the loop is started with: its own worktree, and no wait on CI, which the stretch reads itself. */
export const LOOP_FLAGS: readonly string[] = Object.freeze(['--as-worktree', '--no-ci-wait']);

/** The output mode the loop writes its log in. */
export const LOOP_OUTPUT = 'events';

/** How long apart two looks for the loop's session record are. */
export const RECORD_POLL_MS = 2_000;

/** How long an item without `--wait` looks for the loop's session record. */
export const RECORD_WAIT_MS: number = 5 * 60_000;

/** How many of the log's last lines a loop that ended early is shown by. */
export const LOG_TAIL_LINES = 20;

/** The exit code of a refusal. */
const REFUSED_EXIT = 1;

/** The exit code of a reading or step that failed. */
const FAILED_EXIT = 2;

/** An issue number: a whole number from 1. */
const ISSUE_NUMBER = /^[1-9]\d*$/;

/** A `stretch/<n>` branch, `<n>` a whole number from 1. */
const STRETCH_BASE = new RegExp(`^${STRETCH_BRANCH_PREFIX}([1-9]\\d*)$`);

/** A loop started detached: its pid, and its exit code once it has ended. */
export interface LaunchedLoop {
  readonly pid: number;
  /** The child's exit code, or null while it runs. */
  readonly exitCode: () => number | null;
}

/** The processes and clock the command reaches through, the merge half's among them; see the module note. */
export interface StretchItemSeams extends ItemMergeSeams, StartStepSeams {
  /** Starts a line detached in its own session, both streams appended to `logPath`; null when it could not start. */
  readonly launch: (argv: readonly string[], cwd: string, env: Readonly<Record<string, string>>, logPath: string) => LaunchedLoop | null;
  /** The pid probe the session records are read with. */
  readonly isAlive: PidProbe;
}

/** What one line asks for. */
export interface ItemLine {
  readonly issue: number;
  readonly wait: boolean;
  /** Whether to finish an item whose loop has ended, from the pull request its log names. */
  readonly resume: boolean;
  /** Whether `plan create` runs with `--refresh`. */
  readonly refresh: boolean;
  readonly dryRun: boolean;
  /** The checks wait `--checks-wait` names, in milliseconds, or null when the line gives none. */
  readonly checksWaitMs: number | null;
}

/** `<root>/.rafa/stretch/<n>/loop-<issue>.log`. */
export function itemLogPath(root: string, n: number, issue: number): string {
  return join(stretchFolder(root, n), `loop-${String(issue)}.log`);
}

/** The stretch's working rules, as the person and the stretch engineer write them at the bucket's approval. */
export const RULES_FILE = 'rules.md';

/** `<root>/.rafa/stretch/<n>/rules.md`. */
export function rulesFilePath(root: string, n: number): string {
  return join(stretchFolder(root, n), RULES_FILE);
}

/** The stretch's rules file when it is a file, else null: none there, or a directory of that name. */
export function stretchRulesFile(root: string, n: number): string | null {
  const path = rulesFilePath(root, n);
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true
    ? path
    : null;
}

/** The stretch number a `pr.base` names, or null for one naming no `stretch/<n>` branch. */
export function stretchOfBase(prBase: string | null): number | null {
  const word = prBase === null
    ? undefined
    : STRETCH_BASE.exec(prBase)?.[1];
  return word === undefined
    ? null
    : Number(word);
}

/** A refusal with exit code 1 naming `why`. */
function refusal(why: string): CommandExit {
  return new CommandExit(REFUSED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** A failure with exit code 2 naming `why`. */
function failure(why: string): CommandExit {
  return new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** Reads the line; see the module note. */
export function readItemLine(context: RafaContext): ItemLine {
  const word = expectOneArgument(context.args, STRETCH_ITEM_USAGE);
  if (!ISSUE_NUMBER.test(word) || !Number.isSafeInteger(Number(word))) {
    throw new CommandExit(REFUSED_EXIT, `❌ "${word}" is no issue number, expected a whole number from 1\nUsage: ${STRETCH_ITEM_USAGE}`);
  }
  const hint = `Usage: ${STRETCH_ITEM_USAGE}`;
  const line = {
    issue: Number(word),
    wait: readSwitch('wait', context.flags['wait'], hint),
    resume: readSwitch('resume', context.flags['resume'], hint),
    refresh: readSwitch(REFRESH_FLAG, context.flags[REFRESH_FLAG], hint),
    dryRun: readSwitch('dry-run', context.flags['dry-run'], hint),
    checksWaitMs: readChecksWait(context.flags[CHECKS_WAIT_FLAG], hint),
  };
  if (line.wait && line.resume) {
    throw new CommandExit(REFUSED_EXIT, '❌ --resume finishes an item whose loop has ended, and --wait waits on a loop it'
      + ` starts: pass one of them.\n${hint}`);
  }
  if (line.refresh && line.resume) {
    throw new CommandExit(REFUSED_EXIT, `❌ --${REFRESH_FLAG} is passed on to rafa plan create, and --resume runs no plan`
      + ` create: pass one of them. Nothing was run.\n${hint}`);
  }
  return line;
}

/** The stretch `pr.base` names; a refusal for one naming no `stretch/<n>` branch. */
function requireStretchBase(prBase: string | null): number {
  const n = stretchOfBase(prBase);
  if (n !== null) return n;
  const found = prBase === null
    ? 'not set, so pull requests open into the default branch'
    : `"${prBase}"`;
  throw refusal(`${PR_BASE_KEY} is ${found}, expected a ${STRETCH_BRANCH_PREFIX}<n> branch: an item merges into the`
    + ' integration branch, never the default branch. Run rafa stretch start, or push the branch and run'
    + ` rafa config set ${PR_BASE_KEY}=${STRETCH_BRANCH_PREFIX}<n>. Nothing was run.`);
}

/** The plans of `issue` in `plans`, as `plan.dir` spells them, by name. */
export function issuePlans(plans: PlansDir, issue: number): string[] {
  const prefix = `${boardId(issue)}-`;
  let names: string[];
  try {
    names = readdirSync(plans.path);
  } catch {
    return [];
  }
  return names
    .filter((name) => stubOfPlanFile(name)?.startsWith(prefix) === true)
    .sort()
    .map((name) => posix.join(plans.label, name));
}

/** The one plan of `issue` already there, null for none; a refusal for several. */
function existingPlan(plans: PlansDir, issue: number): string | null {
  const found = issuePlans(plans, issue);
  if (found.length > 1) {
    throw refusal([`${plans.label} holds ${String(found.length)} plans of #${String(issue)}, and an item runs one:`,
      ...found.map((plan) => `  ${plan}`),
      'Remove the ones not wanted. Nothing was run.'].join('\n'));
  }
  return found[0] ?? null;
}

/** The session records under the project, a reading that failed being exit code 2. */
function sessionRecords(root: string, isAlive: PidProbe): readonly SessionRecord[] {
  try {
    return readSessions(root, { isAlive });
  } catch (error) {
    throw failure(`the session records could not be read: ${messageOf(error)}`);
  }
}

/** Refuses while a loop of `stub` runs. */
function refuseRunningLoop(root: string, stub: string, isAlive: PidProbe): void {
  const running = sessionRecords(root, isAlive)
    .filter((record) => record.planStub === stub && (record.state === 'running' || record.state === 'paused'));
  const [first] = running;
  if (first === undefined) return;
  throw refusal(`a loop of ${stub} runs already: session ${first.sessionId} (pid ${String(first.pid)}, ${first.state}).`
    + ` Wait on it with rafa loop wait --session-id=${first.sessionId}. Nothing was run.`);
}

/** The words the loop is started with. */
function loopArgv(rafa: readonly string[], plan: string): string[] {
  return [...rafa, 'loop', 'start', `--plan=${plan}`, ...LOOP_FLAGS];
}

/** The loop line as printed: its environment, the line, and the redirect a shell would spell. */
function loopLineText(rafa: readonly string[], plan: string | null, placeholder: string, log: string): string {
  const words = plan === null
    ? `${lineText([...rafa, 'loop', 'start'])} --plan=${placeholder} ${lineText(LOOP_FLAGS)}`
    : lineText(loopArgv(rafa, plan));
  return `RAFA_OUTPUT=${LOOP_OUTPUT} ${words} >> ${lineText([log])} 2>&1 &`;
}

/** The environment a child runs with: the line's own, every unset name left out, and `extra` over it. */
export function childEnv(context: RafaContext, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(context.env)) {
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...extra };
}

/** What the plan step reads of the item. */
interface PlanStepInput {
  readonly root: string;
  readonly plans: PlansDir;
  readonly line: ItemLine;
  /** The stretch's rules file, absolute, or null for none. */
  readonly rules: string | null;
}

/** Step 1: the issue's plan, kept or made by `rafa plan create --issue`; null under a dry run with none. */
async function planStep(context: RafaContext, step: PlanStepInput, seams: StretchItemSeams): Promise<string | null> {
  const { root, plans, line, rules } = step;
  const info = (text: string): void => context.output.info(text);
  const kept = existingPlan(plans, line.issue);
  if (kept !== null) {
    info(`keep ${kept}, written by an earlier plan create`);
    if (rules !== null) info(`stretch rules: ${rules} is not appended, as no plan create runs for a kept plan`);
    if (line.refresh) info(`--${REFRESH_FLAG} is not passed, as no plan create runs for a kept plan`);
    return kept;
  }
  const argv = [...seams.rafa, 'plan', 'create', `--issue=${String(line.issue)}`, ...line.refresh
    ? [`--${REFRESH_FLAG}`]
    : []];
  const extra: Record<string, string> = rules === null
    ? {}
    : { [STRETCH_RULES_ENV]: rules };
  info(rules === null
    ? lineText(argv)
    : `${STRETCH_RULES_ENV}=${lineText([rules])} ${lineText(argv)}`);
  if (rules !== null) {
    info(`stretch rules: ${line.dryRun
      ? 'would append'
      : 'appends'} ${rules} to the snapshot`);
  }
  if (line.dryRun) return null;
  const exitCode = await seams.runRafa(argv, root, childEnv(context, extra));
  if (exitCode === null) throw failure(`${lineText(argv)} could not start. Nothing else was run.`);
  if (exitCode !== 0) {
    throw new CommandExit(exitCode, `❌ ${COMMAND_NAME}: ${lineText(argv)} ended with exit code ${String(exitCode)}; no loop was started.`);
  }
  const made = existingPlan(plans, line.issue);
  if (made === null) {
    throw failure(`${lineText(argv)} ended with exit code 0 and wrote no ${boardId(line.issue)}-* plan in ${plans.label}; no loop was started.`);
  }
  return made;
}

/** The size of `path`, or 0 when there is no file yet. */
function sizeOf(path: string): number {
  return statSync(path, { throwIfNoEntry: false })?.size ?? 0;
}

/** The last {@link LOG_TAIL_LINES} lines `log` gained past `offset`, each indented. */
function logTail(log: string, offset: number): string {
  let text: string;
  try {
    text = readFileSync(log)
      .subarray(offset)
      .toString('utf8');
  } catch (error) {
    return `  (the log could not be read: ${messageOf(error)})`;
  }
  const lines = text
    .split('\n')
    .filter((entry) => entry.trim() !== '')
    .slice(-LOG_TAIL_LINES);
  return lines.length === 0
    ? '  (the log is empty)'
    : lines.map((entry) => `  ${entry}`).join('\n');
}

/** The newest record of `stub` started at or after `since`. */
function launchedRecord(root: string, stub: string, since: number, isAlive: PidProbe): SessionRecord | null {
  const records = sessionRecords(root, isAlive)
    .filter((record) => record.planStub === stub && Date.parse(record.startedAt) >= since);
  return records.at(-1) ?? null;
}

/** What the record wait needs. */
interface RecordWait {
  readonly root: string;
  readonly stub: string;
  readonly since: number;
  readonly launched: LaunchedLoop;
  readonly log: string;
  readonly offset: number;
  /** Whether to look until the child ends, as `--wait` does, rather than for {@link RECORD_WAIT_MS}. */
  readonly patient: boolean;
}

/** Step 4: the loop's session record, or null once an impatient look has run out; see the module note. */
async function awaitRecord(context: RafaContext, wait: RecordWait, seams: StretchItemSeams): Promise<SessionRecord | null> {
  for (;;) {
    const record = launchedRecord(wait.root, wait.stub, wait.since, seams.isAlive);
    if (record !== null) return record;
    const exitCode = wait.launched.exitCode();
    if (exitCode !== null) {
      throw failure(`the loop (pid ${String(wait.launched.pid)}) ended with exit code ${String(exitCode)} before it`
        + ` wrote a session record. The last lines of ${wait.log}:\n${logTail(wait.log, wait.offset)}`);
    }
    if (!wait.patient && seams.now().getTime() - wait.since >= RECORD_WAIT_MS) return null;
    if (context.signal.aborted) {
      throw refusal(`stopped looking for the loop's session record; the loop (pid ${String(wait.launched.pid)}) still runs, logging to ${wait.log}`);
    }
    await seams.sleep(RECORD_POLL_MS);
  }
}

/** Step 3: the loop started detached, its streams appended to the item's log; answers the launch and the log's size before it. */
function launchStep(context: RafaContext, root: string, plan: string, log: string, seams: StretchItemSeams): { launched: LaunchedLoop; offset: number } {
  const folder = dirname(log);
  try {
    mkdirSync(folder, { recursive: true });
  } catch (error) {
    throw failure(`${folder} could not be made: ${messageOf(error)}; ${plan} is planned and no loop was started.`);
  }
  const offset = sizeOf(log);
  const launched = seams.launch(loopArgv(seams.rafa, plan), root, childEnv(context, { RAFA_OUTPUT: LOOP_OUTPUT }), log);
  if (launched === null) throw failure(`the loop could not start; ${plan} is planned and no loop runs.`);
  return { launched, offset };
}

/** What the wait step needs of the item. */
interface WaitInput {
  readonly root: string;
  readonly n: number;
  readonly issue: number;
  readonly stub: string;
  readonly record: SessionRecord;
  readonly log: string;
  /** What the recheck reading judges with. */
  readonly recheckConfig: ItemRecheckConfig;
  /** How long the merge half waits for the pull request's checks while none has started. */
  readonly checksBound: ChecksBound;
  /** How long the merge half waits while any check runs. */
  readonly checksCeiling: ChecksBound;
  /** The main checkout's `plan.dir`, where the merge half reads the plan and its tracker. */
  readonly plans: PlansDir;
}

/** Step 5: `rafa loop wait` on the session, then the merge half over its exit code. */
async function waitStep(context: RafaContext, wait: WaitInput, seams: StretchItemSeams): Promise<void> {
  const { root, record } = wait;
  const argv = [...seams.rafa, 'loop', 'wait', `--session-id=${record.sessionId}`];
  context.output.info(lineText(argv));
  const env = childEnv(context);
  const exitCode = await seams.runRafa(argv, root, env);
  if (exitCode === null) throw failure(`${lineText(argv)} could not start; the loop still runs.`);
  await afterLoopWait(context, {
    root,
    n: wait.n,
    issue: wait.issue,
    stub: wait.stub,
    sessionId: record.sessionId,
    startedAt: record.startedAt,
    log: wait.log,
    env,
    recheckConfig: wait.recheckConfig,
    checksBound: wait.checksBound,
    checksCeiling: wait.checksCeiling,
    plans: wait.plans,
  }, exitCode, seams);
}

/** What the resume step needs of the item. */
interface ResumeStepInput {
  readonly root: string;
  readonly n: number;
  readonly issue: number;
  readonly plans: PlansDir;
  readonly dryRun: boolean;
  /** What the recheck reading judges with. */
  readonly recheckConfig: ItemRecheckConfig;
  /** How long the merge waits for the pull request's checks while none has started. */
  readonly checksBound: ChecksBound;
  /** How long the merge waits while any check runs. */
  readonly checksCeiling: ChecksBound;
}

/** `--resume`: the merge half on the pull request the item's loop opened, or its lines under `--dry-run`; see the module note. */
async function resumeStep(context: RafaContext, step: ResumeStepInput, seams: StretchItemSeams): Promise<void> {
  const info = (text: string): void => context.output.info(text);
  const { root, n, issue } = step;
  const log = itemLogPath(root, n, issue);
  info(`stretch item #${String(issue)}: stretch ${String(n)} (${PR_BASE_KEY} ${STRETCH_BRANCH_PREFIX}${String(n)}), resumed${step.dryRun
    ? ', dry run: each step is printed and none is run'
    : ''}`);
  if (step.dryRun) {
    const lines = resumeDryRunLines(seams.rafa, root, n, log, step.checksBound, step.checksCeiling);
    for (const text of [resumeEventsDryRunLine(root, issue), ...lines]) info(text);
    info(`dry run: would resume #${String(issue)} for ${STRETCH_BRANCH_PREFIX}${String(n)}; nothing was run`);
    return;
  }
  await resumeItem(context, {
    root,
    n,
    issue,
    plans: issuePlans(step.plans, issue),
    plansDir: step.plans,
    log,
    env: childEnv(context),
    recheckConfig: step.recheckConfig,
    checksBound: step.checksBound,
    checksCeiling: step.checksCeiling,
  }, seams);
}

/** Runs the line; see the module note. */
export async function runStretchItem(context: RafaContext, seams: StretchItemSeams): Promise<void> {
  const line = readItemLine(context);
  const project = requireProject(context, COMMAND_NAME);
  const { root } = project;
  const names = ['wait', 'resume', REFRESH_FLAG, CHECKS_WAIT_FLAG, 'dry-run'];
  refuseItemWorktree(createGitRunner(root), { root, issue: line.issue, flags: context.flags, names });
  const warn = (text: string): void => context.output.warn(text);
  const config = await resolveProjectConfig(project, COMMAND_NAME, warn);
  const n = requireStretchBase(config.prBase);
  const plans = plansDirAt(project, config.planDir);
  const recheckConfig: ItemRecheckConfig = {
    bugsRecheckRuns: config.bugsRecheckRuns,
    bugsRecheckTimeoutSeconds: config.bugsRecheckTimeoutSeconds,
    trustAuthors: config.trustAuthors,
    secrets: namedSecrets(config, context.env),
  };
  const checksBound = checksBoundOf(line, config);
  const checksCeiling = checksCeilingOf(config);
  if (line.resume) {
    const step = { root, n, plans, dryRun: line.dryRun, issue: line.issue, recheckConfig, checksBound, checksCeiling };
    await resumeStep(context, step, seams);
    return;
  }
  const kept = existingPlan(plans, line.issue);
  const keptStub = kept === null
    ? null
    : stubOfPlanFile(posix.basename(kept));
  if (keptStub !== null) refuseRunningLoop(root, keptStub, seams.isAlive);

  const info = (text: string): void => context.output.info(text);
  const issue = String(line.issue);
  info(`stretch item #${issue}: stretch ${String(n)} (${PR_BASE_KEY} ${STRETCH_BRANCH_PREFIX}${String(n)})${line.dryRun
    ? ', dry run: each step is printed and none is run'
    : ''}`);
  const log = itemLogPath(root, n, line.issue);
  const plan = await planStep(context, { root, plans, line, rules: stretchRulesFile(root, n) }, seams);
  await startSteps(context, { root, plans, plan, issue: line.issue, wait: line.wait, dryRun: line.dryRun, env: childEnv(context) }, seams);
  const placeholder = posix.join(plans.label, `PLAN-${boardId(line.issue)}-<slug>.md`);
  info(loopLineText(seams.rafa, plan, placeholder, log));
  if (plan === null || line.dryRun) {
    if (line.wait) {
      info(`${lineText([...seams.rafa, 'loop', 'wait'])} --session-id=<session id>`);
      for (const step of mergeDryRunLines(seams.rafa, root, n, checksBound, checksCeiling)) info(step);
    }
    info(`dry run: would start the loop of #${issue} for ${STRETCH_BRANCH_PREFIX}${String(n)}; nothing was run`);
    return;
  }

  const stub = stubOfPlanFile(posix.basename(plan)) ?? '';
  if (keptStub === null) refuseRunningLoop(root, stub, seams.isAlive);
  const since = seams.now().getTime();
  const { launched, offset } = launchStep(context, root, plan, log, seams);
  const record = await awaitRecord(context, { root, stub, since, launched, log, offset, patient: line.wait }, seams);
  if (record === null) {
    info(`the loop (pid ${String(launched.pid)}) has written no session record yet; it still runs, logging to ${log}`);
    return;
  }
  info(`loop running: session ${record.sessionId}, pid ${String(record.pid)}, ${plan}`);
  info(`log: ${log}`);
  if (!line.wait) {
    info(`wait on it with: rafa loop wait --session-id=${record.sessionId}`);
    return;
  }
  await waitStep(context, { root, n, issue: line.issue, stub, record, log, recheckConfig, checksBound, checksCeiling, plans }, seams);
}

/** Runs `argv` on this terminal, lent to it while rafa draws there; null when it could not start. */
export async function spawnOnTerminal(argv: readonly string[], cwd: string, env: Readonly<Record<string, string>>): Promise<number | null> {
  return lendTerminal(async () => {
    try {
      const child = Bun.spawn([...argv], { cwd, env: { ...env }, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' });
      return await child.exited;
    } catch {
      return null;
    }
  });
}

/**
 * Starts `argv` in a session of its own, both streams appended to
 * `logPath`, and lets this process exit without it: measured on bun
 * 1.3.14, a `detached` child given the log's descriptor and unref'd
 * outlives its parent, and its `exitCode` is still read while the parent
 * runs. Null when it could not start.
 */
function spawnDetached(argv: readonly string[], cwd: string, env: Readonly<Record<string, string>>, logPath: string): LaunchedLoop | null {
  let fd: number;
  try {
    fd = openSync(logPath, 'a');
  } catch {
    return null;
  }
  try {
    const child = Bun.spawn([...argv], { cwd, env: { ...env }, stdin: 'ignore', stdout: fd, stderr: fd, detached: true });
    child.unref();
    return { pid: child.pid, exitCode: () => child.exitCode };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The real processes, pid probe, `gh`, tracker, effort dashboard, recheck runner, git and clock. */
export function defaultStretchItemSeams(): StretchItemSeams {
  return {
    runRafa: spawnOnTerminal,
    launch: spawnDetached,
    isAlive: isPidAlive,
    runProbe: runShellProbe,
    gh: (root) => createGhRunner({ cwd: root }),
    tracker: (gh) => createGithubTracker({ gh }),
    readDashboard,
    recheck: recheckBug,
    git: createGitRunner,
    sleep: (ms) => Bun.sleep(ms),
    now: () => new Date(),
    rafa: DEFAULT_RAFA_COMMAND,
  };
}

/** The command over `seams`, the real ones made when it runs unless a case hands its own. */
export function createStretchItemCommand(seams?: StretchItemSeams): RafaCommand {
  const command: RafaCommand = {
    name: 'stretch item',
    subject: 'stretch',
    action: 'item',
    summary: 'plan one issue of a stretch and start its loop, logging into the stretch folder',
    description: 'Takes the integration branch from `pr.base`, refusing one that names no `stretch/<n>`'
      + ' branch, then runs `rafa plan create --issue=<issue>` on this terminal, keeping a plan of the issue'
      + ' already in `plan.dir` instead, with `--refresh` passed on to it when the line gives it, and starts'
      + ' `rafa loop start --plan=<plan> --as-worktree --no-ci-wait`'
      + ' detached with `RAFA_OUTPUT=events`, its output appended to `.rafa/stretch/<n>/loop-<issue>.log`.'
      + ' Before the loop, `--dry-run` lists the `[start]` items of the plan\'s `PREREQUISITES-<stub>.md` with their'
      + ' probes, and `--wait` runs a failing one only when it is a `rafa effort copy` into `.rafa/scratch/`, refusing any other.'
      + ' It waits for the loop\'s session record and prints its id. With `--wait` it then runs'
      + ' `rafa loop wait --session-id=<id>`; once the loop has opened a pull request it refuses one whose base'
      + ' is not a `stretch/*` branch, waits for GitHub to compute its mergeability and for its checks to pass,'
      + ' runs `rafa pr merge <pr> --yes`, waits for the run on the merge commit to end, appends the item to'
      + ' `.rafa/stretch/<n>/items.ndjson`, runs `rafa effort collect` and prints the pit-stop readings: CI on the'
      + ' integration branch, the open bugs, the bugs filed since the last item, the item\'s effort against the'
      + ' effort store\'s baseline, a recheck of each bug filed since, judged as `rafa bug recheck` judges it, the review'
      + ' notes (the `Design note for review` and `Out of lane` bullets of the plan\'s tracker) and the lane check (the'
      + ' merged pull request\'s changed files that the spec\'s `## Lane` does not name), which decide nothing.'
      + ' `--output=json` adds one `stretch-item-closed` event carrying every reading.'
      + ' A loop that opened no pull request has its reason printed, merges nothing and exits with'
      + ' `loop wait`\'s code. With `--resume` instead of `--wait` it starts no planning session and no loop: it'
      + ' finishes an item whose loop has ended from the last `pr` event of its loop\'s events file, or the last'
      + ' `rafa· pr #<n> opened` line of its log when that file names none, skipping'
      + ' the merge of a pull request merged already, and refuses an issue the ledger holds; `--refresh` is refused'
      + ' beside it.'
      + ' The wait for the checks runs for up to `stretch.checksWait` (20m when no config names it),'
      + ' or `--checks-wait` over it, while no check has started, then goes on while any runs, up to'
      + ' `stretch.checksCeiling` (90m when no config names it, and never shorter than the first bound);'
      + ' a wait that reaches either bound names what set it.'
      + ' `--dry-run` prints every step in order and runs none.'
      + ' Every line runs from the main checkout: in a linked worktree, as a loop\'s, `--resume`, `--wait` and'
      + ' `--dry-run` alike are refused before any config is read, naming the main checkout and the line to run there.'
      + ' Exit code 1 for a refusal,'
      + ' 2 for a step that failed, and the code of `plan create`, `loop wait` or `pr merge` when it fails.',
    args: [
      { name: 'issue', description: 'The number of the `type:spec` issue to plan and run.', type: 'string', required: true },
    ],
    flags: [
      {
        name: 'wait',
        description: 'Wait on the loop through `rafa loop wait`, then wait for its pull request\'s checks, merge it into'
          + ' the integration branch, wait for CI and print the pit-stop readings.',
        type: 'boolean',
      },
      {
        name: 'resume',
        description: 'Finish an item whose loop has ended: read its pull request from its loop\'s events file or its log, merge it unless it is'
          + ' merged already, wait for CI, append the ledger line and print the pit-stop readings. Refused beside `--wait`.',
        type: 'boolean',
      },
      {
        name: REFRESH_FLAG,
        description: 'Pass `--refresh` on to `rafa plan create --issue=<issue>`, so a saved copy of an issue amended since'
          + ' it was taken is rebuilt. A plan of the issue already in `plan.dir` runs no plan create. Refused beside `--resume`.',
        type: 'boolean',
      },
      {
        name: CHECKS_WAIT_FLAG,
        description: 'How long the merge waits for the pull request\'s first check to start, such as 90s, 40m or 1h, under'
          + ' `--wait` or `--resume`. Overrides `stretch.checksWait`, which is 20m when no config names it. A started check'
          + ' is waited on up to `stretch.checksCeiling` (90m), or this bound when it is longer.',
        type: 'string',
      },
      { name: 'dry-run', description: 'Print every step in order, and run none of them.', type: 'boolean' },
    ],
    examples: [
      { cmd: 'rafa stretch item 812 --dry-run', note: 'Prints the plan create line and the detached loop line.' },
      { cmd: 'rafa stretch item 812 --wait', note: 'Plans #812, starts its loop, waits on it and on its pull request\'s checks, and merges it.' },
      { cmd: 'rafa stretch item 812 --wait --refresh', note: 'Plans #812 with `plan create --refresh`, rebuilding a copy of an amended issue.' },
      { cmd: 'rafa stretch item 812 --resume', note: 'Finishes #812 once its loop has ended, from the pull request its loop opened.' },
      { cmd: 'rafa stretch item 812 --resume --checks-wait=40m', note: 'Finishes #812, waiting up to 40 minutes for its first check to start.' },
    ],
    outputs: ['text', 'json'],
    spends: { when: 'unless', flag: '--dry-run', what: 'one planning session and the loop it starts' },
    run: async (context) => runStretchItem(context, seams ?? defaultStretchItemSeams()),
  };
  return Object.freeze(command);
}

const command: RafaCommand = createStretchItemCommand();
export default command;
