/**
 * `rafa loop start`: the task loop over a plan, run by the phase 0
 * command in `src/start.ts`.
 *
 * The command is aliased `start`, so the phase 0 spelling
 * `rafa start --plan=<file>` still runs it, after one deprecation line on
 * stderr. `src/start.ts`, `packages/rafa-run/src/start/run-config.ts` and
 * `packages/rafa-run/src/start/run-setup.ts` read its flags, and the ones declared here
 * are those they read. The CI defaults are the loop's own constants, so
 * the help cannot drift from them.
 *
 * `-d|--detached` is declared so the help does not change when detached
 * runs arrive in phase 6, and `start/run-config.ts` refuses it until
 * then, before anything else is read.
 *
 * `--create-branch` is read by `packages/rafa-run/src/start/run-setup.ts` ahead of its
 * branch guard, and only on `main` or `master` or with no branch checked
 * out: it answers yes to the question the run would otherwise ask a
 * terminal (`start/branch.ts`). It is declared beside `--any-branch`
 * because the two are the pair an operator on the base chooses between —
 * leave the base, or stay on it deliberately — and `--any-branch`
 * outranks it there. With no branch checked out `--any-branch` waives
 * nothing, and the run is refused without the other. Its description
 * names what staying in this checkout costs: a task's commit stages the
 * whole tree, so edits made here during the run go into task commits,
 * and every run without `--as-worktree` prints one line saying so before
 * its first task (`noteSharedCheckout`, `start/run-setup.ts`, #1607).
 *
 * `--as-worktree` is declared beside them for the same reason: it is
 * the third answer to that question, the plan's branch in a worktree
 * of its own (`start/worktree.ts`), and `start/run-setup.ts` refuses it
 * beside `--create-branch` before anything else is read but
 * `-d|--detached`.
 *
 * `--hint` is read by none of them, and by nothing before the run: it is
 * this tree's own ({@link HINT_FLAG_SPEC}), and `endingWith` reads it
 * once `start` has returned, to end a finished run by naming the one
 * step that follows — with the pull request pushed, the wait on its
 * checks (`packages/rafa-run/src/next/ending.ts`). A run that refused or was interrupted
 * throws out of the inner run and ends with no hint.
 *
 * `--retry=<n>` is read by `packages/rafa-run/src/start/run-setup.ts` with the other flags
 * `start()` reads itself, and refused there, before the run is deferred
 * or its session record opened, for anything but a whole number from 1
 * to 3. It declares no default: what it outranks is `loop.retries`,
 * `false` unless a config names a count, and the help says so. The
 * count is of retries in a row (`packages/rafa-run/src/start/retry-budget.ts`).
 *
 * `--continue`, `--decide=<strategy>`, `--approach=<text>`,
 * `--after=<line>` and `--force-wrap-up` are read by
 * `packages/rafa-run/src/start/continue-args.ts`, through `readRunArgs`, and every
 * combination it refuses is refused there, before the run is deferred
 * or its session record opened. Under `--continue` the retries a run
 * opens without `--retry` are `loop.retriesOnContinue`'s, and the spend
 * line counts the one decision session each decision may start.
 *
 * `--runtime=<path|version>` is read by `start/runtime.ts`, right after
 * that refusal. A `--runtime` typed ahead of the subject is read by the
 * dispatcher into the context's `flags` and left out of its `argv`, the
 * words `start` is handed, so the command refuses it before it runs
 * `start` rather than let the run go on in this runtime.
 *
 * Right after that refusal, and so still before `start` runs — before
 * any config load, deferral (`--start-at`), session record, preflight
 * or session — the command reads the `tsc` row of `rafa doctor`
 * ({@link refuseTscCannotStart}, over `readDoctorTsc` of
 * `../doctor-tsc.ts`) for the project root and the environment the
 * command was handed. A tsc that exits 126 or 127 (`cannot-start`) is
 * one the type step could not start, which would halt the loop on its
 * first task with a changed test file, so the run is refused with exit
 * code 1 and `doctor`'s own refusal text (`tscRefusal`), which names the
 * interpreter the script's first line asks for. Every other reading —
 * no `tsconfig.json`, no tsc, `ok`, another exit, a spawn that throws —
 * goes on to `start` as before, and a context with no project skips the
 * read and is refused by the wrapped run as before.
 * {@link loopStartCommand} builds the
 * command over any phase 0 function and tsc seam, so a test can stand
 * one in for `start`.
 */
import type { DoctorTscSeams } from '../doctor-tsc.js';
import type { CommandDeclaration, PhaseZeroCommand } from '../wrap.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';

import { DEFAULT_CI_ATTEMPTS, endingWith, refuseMisplacedRuntime } from '@open-tomato/rafa-run';

import { CommandExit, DEFAULT_CI_TIMEOUT_MIN, HINT_FLAG_SPEC } from '@open-tomato/rafa/core/command';

import start from '../../start.js';
import { readDoctorTsc, tscRefusal } from '../doctor-tsc.js';
import { wrapPhaseZeroCommand } from '../wrap.js';

/** The declaration of `loop start`: everything help and `describe` read. */
const DECLARATION: CommandDeclaration = {
  name: 'loop start',
  subject: 'loop',
  action: 'start',
  summary: 'run a plan task by task, then wrap up, open the PR and wait for CI',
  description: 'Walks the tracker of a plan one task at a time, each in a Claude Code session whose work'
    + ' is committed once it exits, and retries blocked tasks first. After the last task a wrap-up'
    + ' session promotes findings, syncs with main, pushes and opens or updates the PR, and the loop'
    + ' then waits on its checks, spending repair sessions on a red or conflicting PR. With no'
    + ' `--plan` it runs `PLAN.md` in `plan.dir`, `.rafa/plans` unless the config names another, or'
    + ' `PLAN.md` at the project root when that one does not exist. Before any session it checks the'
    + ' prerequisites the config and the plan\'s `PREREQUISITES-<stub>.md` name, halting when a required'
    + ' one fails and naming each failed optional one known-missing in every task prompt, and warns once'
    + ' for each migration the effort store holds that this rafa does not know and that is additive. It'
    + ' refuses to start while `RAFA_EFFORT_DIR` is set, since a loop records to the project\'s own'
    + ' store. It refuses too while that store is not joined to the hub `rafa.lock` requires; `rafa hub login`'
    + ' and `rafa hub adopt` join it. Started on'
    + ' `main` or `master`, or on a detached `HEAD`, it offers to create the plan\'s `feat/<stub>` from'
    + ' the latest `origin/<base>` and run there, `--create-branch` answering that without asking, and'
    + ' refuses the run when the offer is not taken. On a detached `HEAD` the base is `pr.base`, else'
    + ' the branch `origin/HEAD` names. `--as-worktree` runs the plan in a worktree of its own on'
    + ' that branch instead, leaving the main checkout as it is, and is refused beside'
    + ' `--create-branch`. Each run writes its session record to `.rafa/runs/<session-id>.json`:'
    + ' the plan, the branch, the pid, the start, the state and the running task, and under `--roadmap`'
    + ' the hop away, when one is. It refuses a plan whose'
    + ' record names another branch, and a plan a session is still running. `rafa loop stop`, `pause`,'
    + ' `resume`, `status` and `list` reach the run through that record. With `--retry` or'
    + ' `loop.retries` it goes back into its loop instead of stopping, at most that many times in a row,'
    + ' after a red suite step, a task session that exited nonzero, or one that left neither a report nor'
    + ' a commit; a later task done, neither the stopped one nor a repair, starts the count over. With `--continue` a stop that would end the run is handed to a decision instead: retry the'
    + ' task with a new approach, stop with exit code 20, jump over it or defer it until a later task is'
    + ' done; a run left with only passed-over tasks ends with exit code 22 and no wrap-up unless'
    + ' `--force-wrap-up`, and under `--output=json` a decision the line does not name ends the run with'
    + ' exit code 21 and the decision prompt. A run holds its terminal: until'
    + ' phase 6 it refuses `--detached`. With `--runtime` the whole run goes on in that installed rafa,'
    + ' never in a `src/` directory. It refuses to start, before the run is deferred or recorded, when the'
    + ' project holds a `tsconfig.json` and its `node_modules/.bin/tsc --version` exits 126 or 127,'
    + ' as `rafa doctor` would, naming the interpreter to put on the PATH.',
  args: [],
  flags: [
    {
      name: 'plan',
      description: 'The plan to run, relative to the project root. `PLAN-<stub>.md` is tracked in'
        + ' `PLAN_TRACKER-<stub>.md` beside it.',
      type: 'string',
    },
    {
      name: 'start-at',
      description: 'Waits until this local time of day, as `HH:MM`, before the first task.',
      type: 'string',
    },
    {
      name: 'inject',
      description: 'How much of the plan each task session is handed: `full`, `stage` or `task`.'
        + ' Outranks `plan.inject` in `.rafa/config.yaml`. The wrap-up is handed the whole plan.',
      type: 'string',
    },
    {
      name: 'skills-resolver',
      description: 'The resolver that picks the skills each task session is handed: `planner`, `tag`'
        + ' or `none`. Outranks `task.skills` in `.rafa/config.yaml` for this run only.',
      type: 'string',
    },
    {
      name: 'runtime',
      description: 'The installed rafa the run goes on in: a version under `~/.rafa/runtime/`, or a path'
        + ' against the working directory to a `cli.js` or the directory holding it. Refused inside the'
        + ' `src/` of the working directory or the project root. Typed after `loop start`.',
      type: 'string',
    },
    {
      name: 'ci-wait',
      description: 'Waits on the checks of the PR once it is pushed; `--no-ci-wait` finishes at the push.',
      type: 'boolean',
      default: true,
    },
    {
      name: 'ci-timeout',
      description: 'Minutes to wait for the checks to settle.',
      type: 'number',
      default: DEFAULT_CI_TIMEOUT_MIN,
    },
    {
      name: 'ci-attempts',
      description: 'Repair sessions to spend on a red or conflicting PR before escalating;'
        + ' 0 spends none and still reports the verdict.',
      type: 'number',
      default: DEFAULT_CI_ATTEMPTS,
    },
    {
      name: 'retry',
      description: 'Goes back into the loop instead of stopping, at most this many times in a row, 1 to 3,'
        + ' after a red suite step, a task session that exited nonzero but not on its budget, or one that'
        + ' left neither a report nor a commit. The count starts over once a later task is done, neither'
        + ' the stopped one nor a repair. A report that blocks its task, a refused commit, a moved'
        + ' checkout and an interrupt still stop the run. Outranks `loop.retries` in'
        + ' `.rafa/config.yaml`, `false` unless the config names a count; any other value is refused'
        + ' before the run starts.',
      type: 'number',
    },
    {
      name: 'continue',
      description: 'Hands a stop that would end the run to a decision instead: a report that holds its task at'
        + ' once, and a retry-safe stop once its retries are spent. One read-only decision session picks'
        + ' `retry` (with a new approach), `stop`, `jump` (pass the task over this run) or `defer` (pass'
        + ' it over until a later task is done), by the bundled criteria and `loop.continue.criteria`.'
        + ' The retries are `loop.retriesOnContinue` unless `--retry` names a count.',
      type: 'boolean',
    },
    {
      name: 'decide',
      description: 'Names the decision on the line, `retry`, `stop`, `jump` or `defer`, applied once to the first'
        + ' decision point the run meets, so no decision session is spawned for it. Needs `--continue`.',
      type: 'string',
    },
    {
      name: 'approach',
      description: 'The new approach a `--decide=retry` hands the task\'s next session; required by it and'
        + ' read beside nothing else.',
      type: 'string',
    },
    {
      name: 'after',
      description: 'The tracker line, counted from 1, of the task a `--decide=defer` waits on; required by it'
        + ' and read beside nothing else.',
      type: 'number',
    },
    {
      name: 'force-wrap-up',
      description: 'Wraps up a `--continue` run left with only passed-over tasks anyway, as a draft pull request'
        + ' listing them, once the pre-wrap-up suite step finds no more new failures than'
        + ' `loop.forceWrapUp.maxNewFailures` tolerates. Needs `--continue`.',
      type: 'boolean',
    },
    {
      name: 'create-branch',
      description: 'On `main` or `master`, or on a detached `HEAD`, creates `feat/<plan-stub>` from the'
        + ' latest `origin/<base>` and runs the plan there without asking, or switches to that branch'
        + ' when it already exists. On a detached `HEAD` the base is `pr.base`, else the branch'
        + ' `origin/HEAD` names. Refuses rather than move when a tracked file is modified, the fetch'
        + ' fails or, on `main` or `master`, the base has diverged from its remote. The run then works'
        + ' in this checkout, so edits made here while it runs go into its task commits; `--as-worktree`'
        + ' keeps them apart.',
      type: 'boolean',
    },
    {
      name: 'as-worktree',
      description: 'Runs the plan in a linked worktree of its own: `feat/<plan-stub>` from the latest'
        + ' `origin/<base>`, added at `<loop.worktreeDir>/<plan-stub>`, `.rafa/worktrees` unless the'
        + ' config names another. The main checkout keeps its branch and working tree. Refused beside'
        + ' `--create-branch`, which makes the same branch by switching the main checkout.',
      type: 'boolean',
    },
    {
      name: 'any-branch',
      description: 'Runs on `main` or `master`, which the loop otherwise refuses. Waives nothing on a'
        + ' detached `HEAD`: the run is offered `feat/<plan-stub>` from the latest `origin/<base>`, the'
        + ' base being `pr.base`, else the branch `origin/HEAD` names, and refused when the offer is'
        + ' not taken.',
      type: 'boolean',
    },
    {
      name: 'roadmap',
      description: 'Stamps the hop `rafa next --roadmap` is away on, when one is, on the session record as'
        + ' its `hop`: the hop record `.rafa/hop.json` holds, still `away` and its home still the'
        + ' position\'s. What `rafa next --roadmap` passes to the loop it starts.',
      type: 'boolean',
    },
    {
      name: 'detached',
      description: 'Runs the loop in the background. Refused until phase 6, before anything is read:'
        + ' until then a run holds the terminal it starts in.',
      type: 'boolean',
      aliases: ['d'],
    },
    HINT_FLAG_SPEC,
  ],
  examples: [
    {
      cmd: 'rafa loop start --plan=.rafa/plans/PLAN-my-feature.md',
      note: 'Runs the plan from its first open task, then opens the PR and waits on its checks.',
    },
    {
      cmd: 'rafa loop start --plan=.rafa/plans/PLAN-my-feature.md --start-at=23:00 --inject=task --no-ci-wait',
      note: 'Starts at 23:00, hands each task session the plan context and its own task line,'
        + ' and finishes at the push.',
    },
    {
      cmd: 'rafa loop start --plan=.rafa/plans/PLAN-my-feature.md --create-branch',
      note: 'Run from `main`, creates `feat/my-feature` from the latest `origin/main` without'
        + ' asking, and runs the plan there.',
    },
  ],
  aliases: ['start'],
  outputs: ['text', 'json', 'events'],
  spends: {
    when: 'always',
    what: 'one session per task, one for the wrap-up and up to `loop.wrapUp.retries` more when it opens no pull request,'
      + ' repair sessions while CI is red, the sessions of up to `--retry` (`loop.retries`) more passes of the loop'
      + ' in a row after the stops it retries, and under `--continue` one read-only decision session per decision',
  },
};

/**
 * Refuses the run with exit code 1 and `doctor`'s refusal text when the
 * `tsc` row for `root` under `env` reads `cannot-start`; resolves on
 * every other reading. See the module note.
 */
export async function refuseTscCannotStart(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  seams: DoctorTscSeams = {},
): Promise<void> {
  const refusal = tscRefusal(await readDoctorTsc(root, env, seams));
  if (refusal !== null) throw new CommandExit(1, refusal);
}

/**
 * `loop start` over `run`, refusing a `--runtime` its words do not carry
 * and a tsc that cannot start before `run` is called; see the module note.
 */
export function loopStartCommand(run: PhaseZeroCommand, seams: DoctorTscSeams = {}): RafaCommand {
  const wrapped = wrapPhaseZeroCommand(DECLARATION, run);
  return Object.freeze({
    ...wrapped,
    run: async (context: RafaContext) => {
      refuseMisplacedRuntime(context.flags, context.argv);
      if (context.project !== null) await refuseTscCannotStart(context.project.root, context.env, seams);
      return wrapped.run(context);
    },
  });
}

const command: RafaCommand = endingWith(loopStartCommand(start));
export default command;
