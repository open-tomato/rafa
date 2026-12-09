/**
 * The `[start]` steps of `rafa stretch item` (#1663): the `[start]` items
 * of the plan's `PREREQUISITES-<stub>.md`, read before the loop step.
 *
 * A `[start]` item names the state a loop begins from, and the loop's
 * preflight probes it on the plan's first dispatch
 * (`packages/rafa/src/preflight/prerequisites-md.ts`). The state is often
 * one only the operator makes by hand, most often a scratch copy of the
 * effort store, so an item started without it halts in its preflight.
 * This module reads those items through that module's
 * `parsePrerequisites`, so the item reads them as the loop does, and
 * either lists them or makes the scratch store copy before the loop runs.
 *
 * ## What counts as a scratch store copy
 *
 * An item's text, its probe left out, is a scratch store copy when it
 * holds exactly one of the two copy forms, written plain or in
 * backticks:
 *
 *     rafa effort copy --to=.rafa/scratch/<name>
 *     bun src/rafa.ts effort copy --to=.rafa/scratch/<name>
 *
 * `<name>` is one path segment of letters, digits, `.`, `_` and `-`,
 * opening with a letter or a digit, so the copy lands in
 * `.rafa/scratch/` under the project root and nowhere else. A sentence's
 * full stop, comma, semicolon or closing bracket after the path is not
 * part of it. A copy to any other path, a third form, or two copies in
 * one item is no scratch store copy ({@link startStepOf}).
 *
 * Nothing of the item's text reaches a shell. The copy runs as a fixed
 * argument list through `runRafa` in the project root: the `rafa` form as
 * `[...rafa, 'effort', 'copy', '--to=<path>']`, the program words every
 * other rafa line of the item runs with, and the `bun` form as
 * `bun src/rafa.ts effort copy --to=<path>`, as written.
 *
 * ## `--dry-run`
 *
 * Each `[start]` item is listed by its line in the file, with its text,
 * its probe, and what `--wait` does with it, and nothing is run, the
 * probe included. A plan with no such file, or a file with no `[start]`
 * item, prints one line saying so. With no plan yet the file is named by
 * the plan's placeholder, as the loop line names the plan.
 *
 * ## `--wait`
 *
 * Before the loop starts, so before its preflight, each `[start]` item
 * is taken in file order:
 *
 *   1. An item with no probe is malformed, and the loop would refuse it:
 *      the item stops with exit code 1, naming it as `rafa doctor` does
 *      (`malformedPrerequisiteLines`). Nothing is run.
 *   2. Its probe runs, through `runProbe` in the project root, under the
 *      preflight's own `PROBE_TIMEOUT_MS`. A probe that passes means the
 *      state is there already, as after an earlier run of the item, so
 *      nothing is run for it.
 *   3. A failing probe on an item that is no scratch store copy stops the
 *      item with exit code 1, printing the item to run by hand. Nothing is
 *      run for it, and no loop is started.
 *   4. A failing probe on a scratch store copy runs the copy, printed as
 *      its line. A copy that cannot start or ends non-zero stops the item
 *      with exit code 2. The probe then runs again, and one still failing
 *      stops the item with exit code 2.
 *
 * Without `--wait` or `--dry-run` nothing here runs: the loop's own
 * preflight probes the items as it always has.
 *
 * A file that is there and cannot be read stops the item with exit code
 * 2 under `--wait` and `--dry-run` alike.
 */
import type { ItemMergeSeams } from './item-merge.js';
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { PlansDir } from '@open-tomato/rafa/core/plan';
import type { MarkdownPrerequisite } from '@open-tomato/rafa/preflight/prerequisites-md';
import type { ProbeRun, ProbeRunner } from '@open-tomato/rafa/preflight/run';

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { boardId } from '@open-tomato/rafa/board/naming';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import {
  malformedPrerequisiteLines,
  parsePrerequisites,
  prerequisitesPathForPlan,
} from '@open-tomato/rafa/preflight/prerequisites-md';
import { firstLineOf, PROBE_TIMEOUT_MS } from '@open-tomato/rafa/preflight/run';

import { lineText } from '../../stretch/launch.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa stretch item';

/** The exit code of a refusal. */
const REFUSED_EXIT = 1;

/** The exit code of a step that failed. */
const FAILED_EXIT = 2;

/** The folder a scratch store copy lands in, relative to the project root. */
export const SCRATCH_DIR = '.rafa/scratch/';

/** The program words of the `bun` copy form. */
export const BUN_RAFA: readonly string[] = Object.freeze(['bun', 'src/rafa.ts']);

/** Either copy form and the path it names; the lookbehind keeps `xrafa` or `/rafa` from reading as `rafa`. */
const COPY_FORM = /(?<![\w./-])(bun src\/rafa\.ts|rafa) effort copy --to=([^\s`]+)/g;

/** What a sentence may set after the path, which is not part of it. */
const TRAILING_PUNCTUATION = /[.,;:)\]]+$/;

/** A scratch store copy's target: one segment under `.rafa/scratch/`. */
const SCRATCH_TARGET = /^\.rafa\/scratch\/[A-Za-z0-9][\w.-]*$/;

/** The probe span ending an item, as the parser reads it. */
const PROBE_SPAN = /:\s+`[^`]+`\s*$/;

/** The processes the `[start]` steps reach through: the item's own rafa runner, and a probe runner. */
export interface StartStepSeams extends Pick<ItemMergeSeams, 'runRafa' | 'rafa'> {
  /** Runs one probe: `runShellProbe` in production. */
  readonly runProbe: ProbeRunner;
}

/** A `[start]` item, read for what `--wait` does with it. */
export interface StartStep {
  /** Its first line in the file, counted from 1. */
  readonly line: number;
  /** Its text, the probe span ending it left out. */
  readonly text: string;
  /** Its probe, or null for a malformed item. */
  readonly probe: string | null;
  /** The copy `--wait` runs when the probe fails, without the program words of the `rafa` form; null for none. */
  readonly copy: ScratchCopy | null;
  /** Why the item is no scratch store copy; null for one that is. */
  readonly why: string | null;
}

/** A scratch store copy an item names. */
export interface ScratchCopy {
  /** Which form it is written in. */
  readonly form: 'rafa' | 'bun';
  /** The path after `--to=`, under `.rafa/scratch/`. */
  readonly to: string;
}

/** What the steps read of the item. */
export interface StartStepsInput {
  readonly root: string;
  readonly plans: PlansDir;
  /** The plan, as `plan.dir` spells it; null under a dry run with none yet. */
  readonly plan: string | null;
  readonly issue: number;
  readonly wait: boolean;
  readonly dryRun: boolean;
  /** The environment the copy and each probe run with. */
  readonly env: Readonly<Record<string, string>>;
}

/** A refusal with exit code 1 naming `why`. */
function refusal(why: string): CommandExit {
  return new CommandExit(REFUSED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** A failure with exit code 2 naming `why`. */
function failure(why: string): CommandExit {
  return new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: ${why}`);
}

/** The words a copy runs as; see the module note. */
export function copyArgv(copy: ScratchCopy, rafa: readonly string[]): string[] {
  const program = copy.form === 'rafa'
    ? rafa
    : BUN_RAFA;
  return [...program, 'effort', 'copy', `--to=${copy.to}`];
}

/** The copy forms `text` holds, each target with a sentence's trailing punctuation dropped. */
function copyFormsOf(text: string): ScratchCopy[] {
  return [...text.matchAll(COPY_FORM)].map((match) => ({
    form: match[1] === 'rafa'
      ? 'rafa'
      : 'bun',
    to: (match[2] ?? '').replace(TRAILING_PUNCTUATION, ''),
  }));
}

/** A parsed `[start]` item as a step; see "What counts as a scratch store copy". */
export function startStepOf(item: MarkdownPrerequisite): StartStep {
  const text = item.description.replace(PROBE_SPAN, '').trim();
  const base = { line: item.lineIndex + 1, text, probe: item.probe };
  const forms = copyFormsOf(text);
  const [only] = forms;
  if (only === undefined) return { ...base, copy: null, why: 'it names no rafa effort copy' };
  if (forms.length > 1) return { ...base, copy: null, why: `it names ${String(forms.length)} copies, and a step runs one` };
  if (!SCRATCH_TARGET.test(only.to)) {
    return { ...base, copy: null, why: `its copy goes to ${only.to}, outside ${SCRATCH_DIR}` };
  }
  return { ...base, copy: only, why: null };
}

/** The `[start]` items of a PREREQUISITES file's text, as steps, in file order. */
export function startStepsIn(content: string): StartStep[] {
  return parsePrerequisites(content)
    .filter((item) => item.tag === 'start')
    .map(startStepOf);
}

/** The text at `path`, or null when nothing is there; a file that cannot be read is exit code 2. */
function readIfPresent(path: string, label: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const isAbsent = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
    if (isAbsent) return null;
    throw failure(`${label} could not be read: ${messageOf(error)}. No loop was started.`);
  }
}

/** How a probe run that did not pass ended. */
function endingOf(run: ProbeRun): string {
  const first = firstLineOf(run.stderr);
  const how = run.timedOut
    ? `timed out after ${String(PROBE_TIMEOUT_MS / 1000)}s`
    : run.exitCode === null
      ? 'could not be run'
      : `exited ${String(run.exitCode)}`;
  return first === null
    ? how
    : `${how}: ${first}`;
}

/** Whether a probe run passed. */
function passed(run: ProbeRun): boolean {
  return run.exitCode === 0 && !run.timedOut;
}

/** The dry run's lines for one step. */
function dryRunLines(step: StartStep, label: string, rafa: readonly string[]): string[] {
  const head = `[start] line ${String(step.line)} of ${label}: ${step.text}`;
  if (step.probe === null) return [head, '  probe: none, so the item is malformed; with --wait it stops the item'];
  const then = step.copy === null
    ? `stops the item, running nothing, as ${step.why ?? 'it is no scratch store copy'}`
    : `runs ${lineText(copyArgv(step.copy, rafa))}, then the probe again`;
  return [head, `  probe: ${step.probe}`, `  with --wait, when the probe fails: ${then}`];
}

/** One step under `--wait`; see the module note. */
async function runStep(context: RafaContext, step: StartStep, input: StartStepsInput, label: string, seams: StartStepSeams): Promise<void> {
  const info = (text: string): void => context.output.info(text);
  const at = `the [start] line ${String(step.line)} of ${label}`;
  if (step.probe === null) {
    const malformed = [{ description: step.text, tag: 'start' as const, line: step.line }];
    throw refusal([...malformedPrerequisiteLines(label, malformed), 'No loop was started.'].join('\n'));
  }
  const probe = async (): Promise<ProbeRun> => seams.runProbe(step.probe ?? '', { cwd: input.root, env: input.env, timeoutMs: PROBE_TIMEOUT_MS });
  const before = await probe();
  if (passed(before)) {
    info(`[start] line ${String(step.line)}: probe ${step.probe} passed; nothing to run`);
    return;
  }
  if (step.copy === null) {
    throw refusal(`${at} fails its probe ${step.probe} (${endingOf(before)}), and ${step.why ?? 'it is no scratch store copy'},`
      + ` so it is not run:\n  ${step.text}\nRun it by hand, then this line again. Nothing was run and no loop was started.`);
  }
  const argv = copyArgv(step.copy, seams.rafa);
  info(lineText(argv));
  const exitCode = await seams.runRafa(argv, input.root, input.env);
  if (exitCode !== 0) {
    const ended = exitCode === null
      ? 'could not start'
      : `ended with exit code ${String(exitCode)}`;
    throw failure(`${lineText(argv)}, ${at}, ${ended}. No loop was started.`);
  }
  const after = await probe();
  if (!passed(after)) {
    throw failure(`${at} still fails its probe ${step.probe} after ${lineText(argv)}: ${endingOf(after)}. No loop was started.`);
  }
  info(`[start] line ${String(step.line)}: probe ${step.probe} passed`);
}

/** The PREREQUISITES file of the item's plan, as read: its label, its text, and its `[start]` steps. */
interface ReadSteps {
  /** The file as `plan.dir` spells it, or null for a plan not named `PLAN-<stub>.md`. */
  readonly label: string | null;
  /** Its text, or null when it is not there. */
  readonly content: string | null;
  readonly steps: readonly StartStep[];
}

/** Reads the PREREQUISITES file beside `plan`; see the module note. */
function readSteps(plans: PlansDir, plan: string): ReadSteps {
  const name = posix.basename(plan);
  const path = prerequisitesPathForPlan(join(plans.path, name));
  if (path === null) return { label: null, content: null, steps: [] };
  const label = posix.join(plans.label, posix.basename(path));
  const content = readIfPresent(path, label);
  const steps = content === null
    ? []
    : startStepsIn(content);
  return { label, content, steps };
}

/** The dry run's line for a plan with no `[start]` step. */
function noStepsLine(plan: string, read: ReadSteps): string {
  if (read.label === null) return `[start] steps: none, as ${plan} is not named PLAN-<stub>.md`;
  return read.content === null
    ? `[start] steps: none, as ${read.label} is not there`
    : `[start] steps: none in ${read.label}`;
}

/**
 * The `[start]` steps of the item's plan: listed under `--dry-run`, run
 * under `--wait`, and nothing otherwise; see the module note.
 */
export async function startSteps(context: RafaContext, input: StartStepsInput, seams: StartStepSeams): Promise<void> {
  if (!input.dryRun && !input.wait) return;
  const info = (text: string): void => context.output.info(text);
  if (input.plan === null) {
    info(`[start] steps: read from ${posix.join(input.plans.label, `PREREQUISITES-${boardId(input.issue)}-<slug>.md`)}`
      + ' once plan create writes it');
    return;
  }
  const read = readSteps(input.plans, input.plan);
  const label = read.label ?? '';
  if (input.dryRun) {
    if (read.steps.length === 0) info(noStepsLine(input.plan, read));
    for (const step of read.steps) for (const text of dryRunLines(step, label, seams.rafa)) info(text);
    return;
  }
  for (const step of read.steps) await runStep(context, step, input, label, seams);
}
