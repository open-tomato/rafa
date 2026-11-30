/**
 * `rafa ci status --branch=<branch> [--workflow=<name>] [--wait
 * [--timeout=<duration>]]`: every workflow that ran on a branch's head
 * commit, one line each with its newest run's state, the verdict the
 * worst of theirs, and for each red one the bun cases it failed by file
 * and case; with `--wait`, once every workflow has ended. Starts no
 * Claude session and declares no `spends`.
 *
 * This is the command half: the line it reads, the `gh` seam, the json
 * event and the command. Its library half, `src/ci/status-reading.ts`,
 * holds the reading's shape, the verdict, the exit code of each verdict,
 * the failed-log reader and the text lines.
 *
 * ## What it reads, in order
 *
 * The line first: no word, `--branch` required and not blank,
 * `--workflow` not blank when given, `--wait` taking no value, and
 * `--timeout` only beside `--wait`, a wait duration (`90s`, `20m`, `1h`)
 * read through core's `waitDurationMs`. So a line refused for its words
 * spawns no `gh`. Then the runs:
 *
 * - Without `--workflow`, every run of the head commit through
 *   `readHeadRuns` (`src/ci/runs.ts`), the head commit being the
 *   `headSha` of the branch's newest run. Each workflow's line is its
 *   newest run on that commit, so a skipped run of one workflow, newer
 *   than a failed run of another, no longer hides the failure.
 * - With `--workflow`, that workflow's newest run on the branch through
 *   `readNewestRun`, one line or none.
 *
 * Then, only for each red line, `gh run view <id> --log-failed`, read by
 * `readFailedCases` (`src/ci/failed-cases.ts`). Every call goes through
 * one {@link GhRunner} made for the project root, the seam a case
 * replaces.
 *
 * ## The wait
 *
 * With `--wait` the runs are read through `pollCi`
 * (`packages/rafa/src/pr/ci-poll.ts`) every `CI_POLL_INTERVAL_MS`, the
 * head commit read again on each poll, until the newest run of every
 * workflow among them has completed, or for up to the bound: `--timeout`
 * when the line gives it, else the `ci.waitTimeout` config key (`20m`
 * when no layer names it), read only then. A branch with no run has no
 * workflow left going and ends the wait on its first poll. Each poll
 * prints how many workflows have ended. The wait then makes the one-shot
 * reading of the last poll's runs, failed logs included, and prints it
 * with its exit code, as the line without `--wait` does. A wait that
 * reached its bound prints one more line after the reading, naming the
 * bound, what set it (`ci.waitTimeout` or `--timeout`), and each
 * workflow still going, so a wait cut short reads where to lengthen it;
 * its exit code is the reading's, 3 with only running lines beside green
 * ones and 1 when one of the ended ones is red. The clock and the sleep
 * are {@link CiStatusSeams} too, so no case sleeps.
 *
 * ## The verdict
 *
 * On each line, as `verdictOf` reads its run: `running` before it
 * completes, `green` on `success`, `skipped` or `neutral`, `red` on any
 * other conclusion or none. The command's verdict is the worst of its
 * lines, `red` before `running` before `green`, and `none` when there
 * is no line (no run on the branch, or none of that workflow).
 *
 * A red run whose log `gh` no longer holds (`log not found` on stderr,
 * the reading `packages/rafa-pr/src/pr/gh.ts` keeps for an old run) is still red; its
 * failed cases read as null and the text says the log is gone. A red run
 * with no bun `(fail)` line, a set-up step that failed, reads an empty
 * list and says so.
 *
 * ## Exit codes
 *
 * 0 green, 1 red, 2 no run, 3 running. Every refusal (a config the
 * wait cannot read included) and every `gh` failure (a workflow `gh`
 * does not know, a run list it would not answer, a log it would not give
 * for another reason) is exit code 4, so no failure to read is mistaken
 * for a red run. With `--output=json` the {@link CiStatusReading} is
 * written as a named `ci-status` event on every verdict, since the
 * dispatcher drops a result's payload on a non-zero exit, and is the
 * terminal result's data when it is green; with `--wait` it carries the
 * wait's {@link CiWaitReading} as `wait`.
 */
import type { BranchRun } from '../../ci/runs.js';
import type { CiBranchReading } from '../../ci/status-reading.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';
import type { GhRunner } from '@open-tomato/rafa-board';

import { createGhRunner, readNonBlankFlag, readRequiredFlag } from '@open-tomato/rafa-board';

import { readSwitch, requireProject, resolveProjectConfig } from '@open-tomato/rafa/commands/plan/plan-files';
import { CI_WAIT_TIMEOUT_KEY } from '@open-tomato/rafa/config-schema-ci';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf, WAIT_DURATION_EXPECTED, waitDurationMs } from '@open-tomato/rafa/core/config/sections';
import { CI_POLL_INTERVAL_MS, pollCi } from '@open-tomato/rafa/pr/ci-poll';

import { readHeadRuns, readNewestRun } from '../../ci/runs.js';
import { branchReading, newestPerWorkflow, readWorkflowReadings, renderCiBranch } from '../../ci/status-reading.js';

/** The usage line every refusal names. */
export const CI_STATUS_USAGE = 'rafa ci status --branch=<branch> [--workflow=<name>] [--wait [--timeout=<duration>]]';

/** The name of the json event every reading is written as. */
export const CI_STATUS_EVENT = 'ci-status';

/** The exit code of a refusal and of a `gh` failure: apart from every verdict. */
export const CI_STATUS_FAILED_EXIT = 4;

/** The flag that overrides `ci.waitTimeout` for one line. */
export const CI_TIMEOUT_FLAG = 'timeout';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa ci status';

/** How the command reaches `gh` and the clock. */
export interface CiStatusSeams {
  /** The runner `gh` is spawned through, made for the project root. */
  readonly gh: (root: string) => GhRunner;
  /** The wait's clock, in milliseconds; `Date.now` when left out. */
  readonly now?: () => number;
  /** Waits `ms` milliseconds between two polls; a real timer when left out. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** The seams the command ships with: the real `gh`, run at the project root, on the real clock. */
export const DEFAULT_CI_STATUS_SEAMS: CiStatusSeams = Object.freeze({
  gh: (root: string): GhRunner => createGhRunner({ cwd: root }),
});

/** How long the wait runs, as written, and what set it. */
export interface CiWaitBound {
  /** The bound, in milliseconds. */
  readonly ms: number;
  /** The bound as the flag or the key wrote it, such as `20m`. */
  readonly written: string;
  /** What set it: `ci.waitTimeout`, or `--timeout` when the line's flag overrode the key. */
  readonly setBy: string;
}

/** How a `--wait` went; json mode's `wait`. */
export interface CiWaitReading {
  /** Whether every workflow had ended; false when the bound cut the wait. */
  readonly settled: boolean;
  /** How many times the runs were read. */
  readonly polls: number;
  /** Milliseconds from the first read to the last. */
  readonly elapsedMs: number;
  /** The bound, as written. */
  readonly bound: string;
  /** What set the bound. */
  readonly setBy: string;
  /** The workflows still going when the wait ended, in the reading's order. */
  readonly running: readonly string[];
}

/** A branch reading, and how the wait before it went when the line asked for one. */
export type CiStatusReading = CiBranchReading & { readonly wait?: CiWaitReading };

/** The line: its branch and workflow, whether it waits, and the `--timeout` it gives. */
interface CiStatusLine {
  readonly branch: string;
  readonly workflow: string | undefined;
  readonly wait: boolean;
  /** The bound `--timeout` sets, or null when the line gives none. */
  readonly timeout: CiWaitBound | null;
}

/** A refusal of the line, with the usage. */
function refusal(problem: string): CommandExit {
  return new CommandExit(CI_STATUS_FAILED_EXIT, `❌ ${COMMAND_NAME}: ${problem}\nUsage: ${CI_STATUS_USAGE}`);
}

/** The bound `--timeout` sets, or null when the line gives none; a refusal for a value no wait duration spells. */
function readTimeout(value: string | boolean | undefined): CiWaitBound | null {
  if (value === undefined) return null;
  const ms = waitDurationMs(value);
  if (typeof value === 'string' && ms !== null) return { ms, written: value, setBy: `--${CI_TIMEOUT_FLAG}` };
  const read = typeof value === 'string'
    ? `"${value}"`
    : 'no value';
  throw refusal(`--${CI_TIMEOUT_FLAG} is ${read}, expected ${WAIT_DURATION_EXPECTED}.`);
}

/** The line, refusing a stray word, a missing or blank flag, and `--timeout` without `--wait`. */
function readLine(context: RafaContext): CiStatusLine {
  if (context.args.length > 0) refuseWords(context.args);
  let line: Omit<CiStatusLine, 'timeout'>;
  try {
    line = {
      branch: readRequiredFlag(context.flags, 'branch', CI_STATUS_USAGE),
      workflow: readNonBlankFlag(context.flags, 'workflow', CI_STATUS_USAGE),
      wait: readSwitch('wait', context.flags['wait'], `Usage: ${CI_STATUS_USAGE}`),
    };
  } catch (error) {
    if (error instanceof CommandExit) throw new CommandExit(CI_STATUS_FAILED_EXIT, error.message);
    throw error;
  }
  const timeout = readTimeout(context.flags[CI_TIMEOUT_FLAG]);
  if (timeout !== null && !line.wait) throw refusal(`--${CI_TIMEOUT_FLAG} bounds --wait, and the line gives no --wait.`);
  return { ...line, timeout };
}

/** Refuses words the line should not hold. */
function refuseWords(args: readonly string[]): never {
  throw refusal(`expected no argument, got ${String(args.length)}: ${args.join(' ')}`);
}

/**
 * The wait's bound: `--timeout` when the line gives it, else
 * `ci.waitTimeout` off the project's config, read only then. A config
 * that cannot be read, or a key value no wait duration spells, is exit 4.
 */
async function waitBoundOf(context: RafaContext, project: ProjectFound, line: CiStatusLine): Promise<CiWaitBound> {
  if (line.timeout !== null) return line.timeout;
  let written: string;
  try {
    written = (await resolveProjectConfig(project, COMMAND_NAME, (text) => context.output.warn(text))).ciWaitTimeout;
  } catch (error) {
    if (error instanceof CommandExit) throw new CommandExit(CI_STATUS_FAILED_EXIT, error.message);
    throw error;
  }
  const ms = waitDurationMs(written);
  if (ms === null) throw new CommandExit(CI_STATUS_FAILED_EXIT, `❌ ${COMMAND_NAME}: ${CI_WAIT_TIMEOUT_KEY} is "${written}", which no config accepts.`);
  return { ms, written, setBy: CI_WAIT_TIMEOUT_KEY };
}

/** The runs the line's lines are read from, newest first: the head commit's, or one workflow's newest. */
async function readLineRuns(gh: GhRunner, branch: string, workflow: string | undefined): Promise<readonly BranchRun[]> {
  if (workflow === undefined) return (await readHeadRuns(gh, branch))?.runs ?? [];
  const run = await readNewestRun(gh, { branch, workflow });
  return run === null
    ? []
    : [run];
}

/** The workflows whose newest run among `runs` has not completed, newest first. */
function runningWorkflows(runs: readonly BranchRun[]): string[] {
  return newestPerWorkflow(runs)
    .filter((run) => run.state !== 'completed')
    .map((run) => run.workflow);
}

/** Polls the line's runs until every workflow has ended or the bound is reached; see "The wait". */
async function waitForRuns(
  context: RafaContext,
  gh: GhRunner,
  line: CiStatusLine,
  bound: CiWaitBound,
  seams: CiStatusSeams,
): Promise<{ runs: readonly BranchRun[]; wait: CiWaitReading }> {
  context.output.info(`⏳ waiting for the workflows on ${line.branch}, up to ${bound.written} (${bound.setBy})`);
  const polled = await pollCi({
    read: () => readLineRuns(gh, line.branch, line.workflow),
    settled: (runs) => runningWorkflows(runs).length === 0,
    timeoutMs: bound.ms,
    intervalMs: CI_POLL_INTERVAL_MS,
    ...seams.now === undefined
      ? {}
      : { now: seams.now },
    ...seams.sleep === undefined
      ? {}
      : { sleep: seams.sleep },
    onPoll: (runs, elapsedMs) => {
      const count = newestPerWorkflow(runs).length;
      const ended = count - runningWorkflows(runs).length;
      context.output.info(`   [${String(Math.round(elapsedMs / 1_000))}s] ${String(ended)} of ${String(count)} workflows ended`);
    },
  });
  const wait: CiWaitReading = {
    settled: polled.settled,
    polls: polled.polls,
    elapsedMs: polled.elapsedMs,
    bound: bound.written,
    setBy: bound.setBy,
    running: runningWorkflows(polled.reading),
  };
  return { runs: polled.reading, wait };
}

/** Reads every workflow on the line's branch and the failed cases of each red one, waiting first under `--wait`; see the module note. */
export async function readCiStatus(context: RafaContext, seams: CiStatusSeams): Promise<CiStatusReading> {
  const line = readLine(context);
  const project = requireProject(context, COMMAND_NAME);
  const bound = line.wait
    ? await waitBoundOf(context, project, line)
    : null;
  const gh = seams.gh(project.root);
  try {
    const waited = bound === null
      ? null
      : await waitForRuns(context, gh, line, bound, seams);
    const runs = waited?.runs ?? await readLineRuns(gh, line.branch, line.workflow);
    const lines = await readWorkflowReadings(gh, runs);
    const reading = branchReading(line.branch, line.workflow ?? null, lines);
    return waited === null
      ? reading
      : { ...reading, wait: waited.wait };
  } catch (error) {
    throw new CommandExit(CI_STATUS_FAILED_EXIT, `❌ ${COMMAND_NAME}: ${messageOf(error)}`);
  }
}

/** The line a wait cut by its bound ends with, or null for a reading with no such wait; see "The wait". */
export function boundLine(reading: CiStatusReading): string | null {
  const { wait } = reading;
  if (wait === undefined || wait.settled) return null;
  return `⏳ ${COMMAND_NAME}: the workflows on ${reading.branch} had not ended after ${wait.bound}, the bound ${wait.setBy} sets;`
    + ` still going: ${wait.running.join(', ')}.`;
}

/** Every line text mode prints for `reading`: the one-shot reading, then the bound line of a wait cut short. */
export function renderCiStatus(reading: CiStatusReading): string[] {
  const cut = boundLine(reading);
  return cut === null
    ? renderCiBranch(reading)
    : [...renderCiBranch(reading), cut];
}

/** The command, reaching `gh` through `seams`; see the module note. */
export function createCiStatusCommand(seams: CiStatusSeams = DEFAULT_CI_STATUS_SEAMS): RafaCommand {
  const command: RafaCommand = {
    name: 'ci status',
    subject: 'ci',
    action: 'status',
    summary: 'every CI workflow on a branch\'s head commit: its state, the commit and the cases it failed',
    description: 'Reads every GitHub Actions run of the head commit of `--branch` (the commit of its newest'
      + ' run) and prints one line per workflow, its newest run on that commit and its state, under a headline'
      + ' with the verdict and the short commit; with `--workflow` it reads only that workflow\'s newest run on'
      + ' the branch. For each red line it also reads the run\'s failed log and prints the bun cases that failed,'
      + ' by file and case, each once. Success, skipped and neutral are green, and the verdict is the worst of'
      + ' the lines: one red workflow makes the branch red. Exit code 0 when it is green, 1 when it is red, 2'
      + ' when there is no run and 3 while a run is not finished; 4 for a line it refuses and for any `gh`'
      + ' failure, a workflow `gh` does not know included. With `--output=json` the branch, the workflow, the'
      + ' commit, the verdict, the lines with their runs and failed cases, and the exit code are written as a'
      + ' `ci-status` event on every verdict, and are the data of the terminal result when it is green.'
      + ' With `--wait` it reads the runs again every 20 seconds until every workflow has ended, for up to'
      + ' `--timeout`, or the `ci.waitTimeout` config key over it (20m when no config names it), then prints'
      + ' the reading with its exit code; a wait that reaches the bound names it, what set it and each'
      + ' workflow still going, and the json reading carries the wait as `wait`. Starts no session.',
    args: [],
    flags: [
      { name: 'branch', description: 'The branch whose head commit\'s runs are read.', type: 'string' },
      { name: 'workflow', description: 'Read only this workflow\'s newest run, named as `gh run list --workflow` takes it.', type: 'string' },
      { name: 'wait', description: 'Read the runs again every 20 seconds until every workflow has ended, then print the reading.', type: 'boolean' },
      {
        name: CI_TIMEOUT_FLAG,
        description: 'How long --wait waits, such as 90s, 20m or 1h. Overrides `ci.waitTimeout`, which is 20m when no config names it.',
        type: 'string',
      },
    ],
    examples: [
      {
        cmd: 'rafa ci status --branch=stretch/9',
        note: 'Prints every workflow on the head commit of stretch/9 and the cases each red one failed.',
      },
      {
        cmd: 'rafa ci status --branch=main --workflow=verify.yml --output=json',
        note: 'Writes the newest verify run on main as a ci-status event.',
      },
      {
        cmd: 'rafa ci status --branch=stretch/9 --wait --timeout=40m',
        note: 'Waits up to 40 minutes for every workflow on the head commit of stretch/9 to end, then prints them.',
      },
    ],
    outputs: ['text', 'json'],
    run: async (context) => {
      const reading = await readCiStatus(context, seams);
      const lines = renderCiStatus(reading);
      if (context.outputMode === 'json') {
        context.output.emit({
          type: 'event',
          name: CI_STATUS_EVENT,
          summary: lines[0] ?? '',
          data: reading as unknown as Readonly<Record<string, unknown>>,
          ts: new Date().toISOString(),
        });
        if (reading.exitCode === 0) context.output.result(reading);
        else throw new CommandExit(reading.exitCode, lines.join('\n'));
        return;
      }
      for (const line of lines) context.output.info(line);
      if (reading.exitCode !== 0) throw new CommandExit(reading.exitCode);
    },
  };
  return Object.freeze(command);
}

const command: RafaCommand = createCiStatusCommand();
export default command;
