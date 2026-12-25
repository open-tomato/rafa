/**
 * `rafa ci rerun --branch=<branch> [--workflow=<name>] [--dry-run]`:
 * reruns the failed jobs of every workflow run on a branch's head commit
 * whose newest attempt failed, through `gh run rerun <id> --failed`, and
 * leaves every other run alone. Starts no Claude session and declares no
 * `spends`.
 *
 * ## What it reads, in order
 *
 * The line first: no word, `--branch` required and not blank,
 * `--workflow` not blank when given, `--dry-run` taking no value. So a
 * line refused for its words makes no `gh` runner. Then the runs, as
 * `rafa ci status` (`./status.ts`) reads them, every call through one
 * {@link GhRunner} made for the project root, the seam a case replaces:
 *
 * - Without `--workflow`, every run of the head commit through
 *   `readHeadRuns` (`src/ci/runs.ts`), the head commit being the
 *   `headSha` of the branch's newest run, and of those the newest run of
 *   each workflow (`newestPerWorkflow`, `src/ci/status-reading.ts`).
 * - With `--workflow`, the head commit through `readNewestRun`, then that
 *   workflow's newest run on that commit, `--commit` and `--workflow`
 *   sent together. Unlike `ci status --workflow`, which reads the
 *   workflow's newest run on the branch, a run of an older commit is
 *   never rerun: rerunning it would not touch the head.
 *
 * ## Which runs it reruns
 *
 * Each counted line whose run `verdictOf` reads `red`: a finished run
 * whose conclusion is not `success`, `skipped` or `neutral`, so the runs
 * `ci status` reads as red are the ones this reruns. A run still going,
 * the rerun of an earlier call included, and a green one are left alone.
 *
 * A run `ci status` leaves out of the verdict is left alone too, by the
 * same rule (`readUncountedRuns`, `src/ci/status-reading.ts`, one `gh run
 * view <id> --json event,jobs` per `startup_failure` line): a
 * `startup_failure` that started no job, of a `pull_request_target`
 * workflow, such as every `Release bot fragment` run of stretch 119 and
 * 120. Its line says `<workflow>: startup_failure, not counted (run
 * <id>)`. Before #1760 such a run was rerun with the rest, and a run
 * that started no job has no failed job to rerun. So a head whose only
 * failed runs are `verify` and that fragment reruns `verify` alone, and
 * one whose `verify` is green says nothing is left to rerun. Any other
 * `startup_failure`, one whose job started or one on a `push`, is rerun.
 *
 * A rerun keeps its run's id and adds an attempt, and `gh run list`
 * answers the newest attempt's status and conclusion. Read off `gh`
 * 2.103.3 on 2026-11-30 against `open-tomato/rafa`, read-only: run
 * 46095108352 of `verify` listed `completed` and `success` at attempt 2,
 * while `gh api .../runs/46095108352/attempts/1` answered `failure`. So
 * an already-rerun run reads by its newest attempt: running while the
 * rerun goes, green once it passed, and red, rerun again, only once the
 * rerun failed too.
 *
 * The reruns are started one after another, in the order of the lines,
 * newest first. `--dry-run` reads the same runs and prints the same lines
 * under a headline saying nothing was started, and sends no `gh run
 * rerun`.
 *
 * ## Exit codes
 *
 * 0 once every rerun it needed is started, none needed included: a green
 * head, a running one and a branch with no run all exit 0 with a line
 * saying so. Every refusal and every `gh` failure is exit code 4, as for
 * `ci status`; a rerun `gh` refuses names the reruns started before it.
 * With `--output=json` the {@link CiRerunReading} is the terminal
 * result's data.
 */
import type { BranchRun } from '../../ci/runs.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { GhRunner } from '@open-tomato/rafa-board';

import { createGhRunner, readNonBlankFlag, readRequiredFlag } from '@open-tomato/rafa-board';

import { readSwitch, requireProject } from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';

import { readHeadRuns, readNewestRun } from '../../ci/runs.js';
import { newestPerWorkflow, notCountedLine, readUncountedRuns, SHORT_COMMIT_LENGTH, verdictOf } from '../../ci/status-reading.js';

/** The usage line every refusal names. */
export const CI_RERUN_USAGE = 'rafa ci rerun --branch=<branch> [--workflow=<name>] [--dry-run]';

/** The exit code of a refusal and of a `gh` failure, as for `ci status`. */
export const CI_RERUN_FAILED_EXIT = 4;

/** How the command reaches `gh`. */
export interface CiRerunSeams {
  /** The runner `gh` is spawned through, made for the project root. */
  readonly gh: (root: string) => GhRunner;
}

/** The seams the command ships with: the real `gh`, run at the project root. */
export const DEFAULT_CI_RERUN_SEAMS: CiRerunSeams = Object.freeze({
  gh: (root: string): GhRunner => createGhRunner({ cwd: root }),
});

/** One workflow on the head commit: its newest run, and whether that run is (or would be) rerun. */
export interface CiRerunLine {
  readonly workflow: string;
  readonly run: BranchRun;
  /** False for a run `ci status` leaves out of the verdict, which is never rerun; see the module note. */
  readonly counted: boolean;
  /** True when the run is counted and its newest attempt failed, so its failed jobs are rerun. */
  readonly rerun: boolean;
}

/** What one call read and did; json mode's data. */
export interface CiRerunReading {
  readonly branch: string;
  /** The workflow the line named, or null for every workflow. */
  readonly workflow: string | null;
  /** The full sha of the head commit, or null when the branch has no run. */
  readonly commit: string | null;
  /** True under `--dry-run`: nothing was started. */
  readonly dryRun: boolean;
  /** One line per workflow on the head commit, newest first. */
  readonly workflows: readonly CiRerunLine[];
  /** The ids of the runs rerun, or that would be under `--dry-run`, in the order they were started. */
  readonly rerun: readonly number[];
}

/** The line's flags, read. */
interface RerunLine {
  readonly branch: string;
  readonly workflow: string | undefined;
  readonly dryRun: boolean;
}

/** A refusal of the line, with the usage. */
function refusal(problem: string): CommandExit {
  return new CommandExit(CI_RERUN_FAILED_EXIT, `❌ rafa ci rerun: ${problem}\nUsage: ${CI_RERUN_USAGE}`);
}

/** The line's flags, refusing a stray word, a missing or blank flag and a valued `--dry-run`. */
function readLine(context: RafaContext): RerunLine {
  if (context.args.length > 0) {
    throw refusal(`expected no argument, got ${String(context.args.length)}: ${context.args.join(' ')}`);
  }
  try {
    const branch = readRequiredFlag(context.flags, 'branch', CI_RERUN_USAGE);
    const workflow = readNonBlankFlag(context.flags, 'workflow', CI_RERUN_USAGE);
    const dryRun = readSwitch('dry-run', context.flags['dry-run'], `Usage: ${CI_RERUN_USAGE}`);
    return { branch, workflow, dryRun };
  } catch (error) {
    if (error instanceof CommandExit) throw new CommandExit(CI_RERUN_FAILED_EXIT, error.message);
    throw error;
  }
}

/** The head commit and each workflow's newest run on it, or null when the branch has no run. */
async function readHeadLines(gh: GhRunner, branch: string, workflow: string | undefined): Promise<{ commit: string; runs: BranchRun[] } | null> {
  if (workflow === undefined) {
    const head = await readHeadRuns(gh, branch);
    return head === null
      ? null
      : { commit: head.commit, runs: newestPerWorkflow(head.runs) };
  }
  const newest = await readNewestRun(gh, { branch });
  if (newest === null) return null;
  const run = await readNewestRun(gh, { branch, commit: newest.commit, workflow });
  return {
    commit: newest.commit,
    runs: run === null
      ? []
      : [run],
  };
}

/** Starts a rerun of run `id`'s failed jobs, or throws naming the reruns `started` before it. */
async function startRerun(gh: GhRunner, id: number, started: readonly number[]): Promise<void> {
  const args = ['run', 'rerun', String(id), '--failed'];
  const result = await gh(args);
  if (result.ok) return;
  const detail = result.stderr.trim() || result.stdout.trim() || 'it exited non-zero and wrote nothing';
  const before = started.length === 0
    ? 'no rerun was started before it'
    : `started before it: ${started.join(', ')}`;
  throw new Error(`gh ${args.join(' ')} failed: ${detail}; ${before}`);
}

/** Reads the head commit's runs and reruns each whose newest attempt failed; see the module note. */
export async function rerunCi(context: RafaContext, seams: CiRerunSeams): Promise<CiRerunReading> {
  const { branch, workflow, dryRun } = readLine(context);
  const project = requireProject(context, 'rafa ci rerun');
  const gh = seams.gh(project.root);
  try {
    const head = await readHeadLines(gh, branch, workflow);
    const runs = head?.runs ?? [];
    const uncounted = await readUncountedRuns(gh, runs);
    const workflows = runs.map((run) => {
      const counted = !uncounted.includes(run.id);
      return { workflow: run.workflow, run, counted, rerun: counted && verdictOf(run) === 'red' };
    });
    const rerun = workflows.filter((line) => line.rerun).map((line) => line.run.id);
    const toStart = dryRun
      ? []
      : rerun;
    const started: number[] = [];
    for (const id of toStart) {
      await startRerun(gh, id, started);
      started.push(id);
    }
    return { branch, workflow: workflow ?? null, commit: head?.commit ?? null, dryRun, workflows, rerun };
  } catch (error) {
    throw new CommandExit(CI_RERUN_FAILED_EXIT, `❌ rafa ci rerun: ${messageOf(error)}`);
  }
}

/** Where a reading looked: the branch, and the workflow when one was named. */
function whereOf(reading: CiRerunReading): string {
  return reading.workflow === null
    ? reading.branch
    : `${reading.branch} (${reading.workflow})`;
}

/** The headline: what was started, or would be, on which commit. */
function headlineOf(reading: CiRerunReading, commit: string): string {
  const where = whereOf(reading);
  const count = reading.workflows.length;
  const noun = count === 1
    ? 'workflow'
    : 'workflows';
  const left = count - reading.workflows.filter((line) => line.counted).length;
  const tail = left === 0
    ? ''
    : `, ${String(left)} not counted`;
  if (reading.rerun.length === 0) return `✅ ${where}: nothing to rerun on ${commit}, no newest attempt of ${String(count)} ${noun} failed${tail}.`;
  const verb = reading.dryRun
    ? 'would rerun'
    : 'reran';
  const dry = reading.dryRun
    ? ' (dry run: nothing started)'
    : '';
  return `🔁 ${where}: ${verb} the failed jobs of ${String(reading.rerun.length)} of ${String(count)} ${noun} on ${commit}${tail}${dry}.`;
}

/** One workflow's line: its run, its state, and what was done with it. */
function workflowLine(line: CiRerunLine, dryRun: boolean): string {
  const { run } = line;
  const head = `${line.workflow} run ${String(run.id)}`;
  if (!line.counted) return `   ⚪ ${notCountedLine(line.workflow, run.id)}: left alone.`;
  if (line.rerun) {
    const done = dryRun
      ? 'would be rerun'
      : 'rerun';
    return `   🔁 ${head} is ${run.conclusion ?? 'completed'}: ${done}.`;
  }
  if (run.state !== 'completed') return `   ⏳ ${head} is ${run.state}: left running.`;
  return `   ✅ ${head} is ${run.conclusion ?? 'completed'}: left alone.`;
}

/** Every line text mode prints: a headline, then one line per workflow. */
export function renderCiRerun(reading: CiRerunReading): string[] {
  if (reading.commit === null) return [`⚪ No run on ${whereOf(reading)}: nothing to rerun.`];
  const commit = reading.commit.slice(0, SHORT_COMMIT_LENGTH);
  return [headlineOf(reading, commit), ...reading.workflows.map((line) => workflowLine(line, reading.dryRun))];
}

/** The command, reaching `gh` through `seams`; see the module note. */
export function createCiRerunCommand(seams: CiRerunSeams = DEFAULT_CI_RERUN_SEAMS): RafaCommand {
  const command: RafaCommand = {
    name: 'ci rerun',
    subject: 'ci',
    action: 'rerun',
    summary: 'rerun the failed jobs of each CI workflow whose newest attempt failed on a branch\'s head commit',
    description: 'Reads every GitHub Actions run of the head commit of `--branch` (the commit of its newest'
      + ' run), takes each workflow\'s newest run on that commit, and for each one whose newest attempt failed'
      + ' (finished with a conclusion other than success, skipped or neutral) runs `gh run rerun <id> --failed`,'
      + ' one after another. A run still going, an earlier rerun included, and a green run are left alone, as is'
      + ' a startup_failure run that started no job, of a pull_request_target workflow, which `ci status` names'
      + ' `<workflow>: startup_failure, not counted` and leaves out of its verdict. With'
      + ' `--workflow` it reads only that workflow\'s newest run on the head commit, and never a run of an older'
      + ' commit. With `--dry-run` it prints the runs it would rerun and starts none. Exit code 0 once every'
      + ' rerun it needed is started, none needed included; 4 for a line it refuses and for any `gh` failure,'
      + ' naming the reruns started before it. With `--output=json` the branch, the workflow, the commit, the'
      + ' lines with their runs and the ids rerun are the data of the terminal result. Starts no session.',
    args: [],
    flags: [
      { name: 'branch', description: 'The branch whose head commit\'s failed runs are rerun.', type: 'string' },
      { name: 'workflow', description: 'Rerun only this workflow\'s newest run on the head commit, named as `gh run list --workflow` takes it.', type: 'string' },
      { name: 'dry-run', description: 'Print the runs that would be rerun, and start none of them.', type: 'boolean' },
    ],
    examples: [
      {
        cmd: 'rafa ci rerun --branch=stretch/9 --dry-run',
        note: 'Prints the workflows on the head commit of stretch/9 whose failed jobs would be rerun.',
      },
      {
        cmd: 'rafa ci rerun --branch=stretch/9 --workflow=verify.yml',
        note: 'Reruns the failed jobs of the newest verify run on the head commit of stretch/9, if it failed.',
      },
    ],
    outputs: ['text', 'json'],
    run: async (context) => {
      const reading = await rerunCi(context, seams);
      if (context.outputMode === 'json') {
        context.output.result(reading);
        return;
      }
      for (const line of renderCiRerun(reading)) context.output.info(line);
    },
  };
  return Object.freeze(command);
}

const command: RafaCommand = createCiRerunCommand();
export default command;
