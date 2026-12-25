/**
 * `rafa pr wait [<n>] [--timeout=<duration>]`: polls one pull request's
 * checks until they settle or the deadline passes, and answers what they
 * came to.
 *
 * ## It composes, and it writes nothing
 *
 * The poll is `packages/rafa-pr/src/pr/checks.ts`'s `waitForChecks` over
 * `PullRequests.checks`, the same pair the loop's own CI gate
 * (`packages/rafa-run/src/start/pr-lifecycle.ts`) and `pr triage --resolve` poll with, and
 * the deadline and the interval are that gate's own: the default
 * deadline is core's `DEFAULT_CI_TIMEOUT_MIN`, which the loop's
 * `--ci-timeout` defaults to, and the interval the gate's
 * `CI_POLL_INTERVAL_MS`, which both read from core's
 * `packages/rafa/src/pr/ci-poll.ts`, so one wait and the other agree
 * about what green means and about how often a pull request is asked.
 *
 * What it does NOT do is the rest of that gate: no repair session, no
 * comment, no label, no merge. `verifyPullRequest` keeps those, and this
 * command is READ-ONLY — the only provider members it reaches are
 * `findOpen`, for the branch that names no number, `get`, and `checks`.
 * A test reads that off the double's own call log rather than trusting
 * the sentence (`src/tests/pr-coupled/commands/pr/wait.test.ts`).
 *
 * ## The grace a young head gets, which that gate does not
 *
 * GitHub registers a push's runs some seconds after the push, so a wait
 * typed in that gap polls a pull request with zero checks whose checks
 * are about to appear. This command hands `waitForChecks` the head's
 * committed time (`PullRequestDetail.headCommittedAt`, read through
 * `get` ahead of the first poll), as the loop's gate and
 * `pr triage --resolve`'s wait after each attempt do: zero checks on a
 * head younger than `FIRST_CHECK_GRACE_MS` is polled again, at the same
 * interval, until a check registers, the grace has passed or the
 * deadline has.
 *
 * The time is the commit's own date, not the push's, so a commit made
 * an hour ago and pushed just now gets no grace; and a provider that
 * answers no date for the head (null, or a date that is no time) gets
 * none either. Both are the wait there was before. A pull request that
 * really has no checks waits the grace out once, and only while its
 * head is young.
 *
 * ## The reads, in the order `pr-context.ts` sets
 *
 * The line first — `--timeout` ahead of `<n>`, so a `--timeout` whose
 * value is no duration is refused for the flag rather than for a
 * number that was never read — then the config, then the provider, then
 * the pull request through `pickPullRequest`. So a line with a stray
 * word spawns no `gh`, and a repository whose `pr.provider` is not `gh`
 * is refused with exit 2 and the constant sentence, as the other six
 * are.
 *
 * `--timeout` TAKES a value, so `parseArgs` hands it the word after it
 * whatever that word is, and `rafa pr wait --timeout 41` is a wait of
 * forty-one minutes on the branch's own pull request rather than a wait
 * on #41. Nothing can tell those two apart, which is why the usage line
 * puts the flag after the number. The refusal names that order only for
 * a `--timeout` with no value, the one line it repairs: a value that was
 * typed and spells no duration is refused naming the value and what a
 * timeout takes.
 *
 * The value is a duration first, read through core's `waitDurationMs`
 * as `ci status --timeout` and `stretch.checksWait` are (`90s`, `40m`,
 * `1h`), and a plain whole number is minutes after, so `--timeout=40m`
 * and `--timeout=40` are one wait. A wait of whole minutes is reported
 * in minutes, any other in seconds.
 *
 * ## What it answers, and the exit code each answer carries
 *
 * {@link WAIT_EXIT_CODES} maps the verdict onto the code:
 *
 *   - `green`, exit 0: every check passed.
 *   - `red`, exit 1: one failed and none is still running.
 *   - `none`, exit 1: the pull request has no checks AT ALL once any
 *     grace has passed. Its headline says `no check registered yet`,
 *     since that is all zero checks can show: a head with no workflow
 *     matching it, a conflict, and a run GitHub is slow to register all
 *     read the same. `waitForChecks` answers it without waiting out the
 *     deadline, because past the grace no amount of waiting is known to
 *     turn it into a run. It is not green, so it is not exit 0.
 *
 *     What follows the rows is decided by ONE more `get`, made at this
 *     ending alone: a detail reading `conflicting` gets the line saying
 *     the pull request does not merge cleanly, which is why no run was
 *     scheduled — GitHub builds no merge ref for it. Every other reading
 *     (`mergeable`, `unknown`, a pull request the read does not find)
 *     gets the line naming `rafa pr wait <n>` to ask again and
 *     `rafa pr show <n>`, and says nothing about merging, because
 *     nothing was read that says so. The detail is read again rather
 *     than kept from the read ahead of the poll: GitHub answers
 *     `unknown` while it computes a fresh head's merge commit, which is
 *     exactly the head the grace waits on.
 *   - `timeout`, exit 3: the deadline passed with checks still running.
 *     Nothing failed, so it is not exit 1; 3 is the code this tree
 *     already gives a run that gave up rather than one that was refused
 *     (`pr triage --resolve`'s attempt guard). A deadline shorter than
 *     the grace can pass with no check registered at all, which is this
 *     ending too, its headline reading `not started`.
 *   - `pending`, exit 3: unreachable from {@link waitForChecks}, which
 *     turns a pending poll at the deadline into `timeout` and otherwise
 *     polls again. It is in the map because the verdict type carries it,
 *     and it is mapped with `timeout` because that is what it means:
 *     checks that have not settled.
 *
 * The report goes where a reader of that ending looks for it. A green
 * run writes it through the output — stdout in text mode, the terminal
 * result's `data` in json mode. Every other ending carries it as the
 * message of its `CommandExit`, because the dispatcher DROPS a
 * command's payload when it ends non-zero (`src/cli/dispatch.ts`
 * answers `payload: null` there): a report written through `result`
 * would be thrown away, and the ending would read `exit code 1` with
 * nothing under it. So text mode writes it to stderr and json mode
 * carries it as the terminal error's message, and it is written once
 * either way.
 *
 * A pull request that is not there at all is `pickPullRequest`'s own
 * refusal, exit 1: a branch with no open pull request names the branch
 * and points at `pr list`. A `<n>` the repository has no pull request
 * under is the provider's refusal, also exit 1, carrying `gh`'s words —
 * the `get` ahead of the poll answers null for it and is NOT what
 * refuses: a null detail is a head with no time, and the checks read
 * that follows answers in `gh`'s own words, as it did before that read
 * existed. A `get` that could not be asked at all is refused there,
 * before any check is read.
 *
 * ## The ending, on the green run alone, and the merge alone
 *
 * A green wait ends by offering the merge, and nothing else
 * (`--no-hint` turns it off). It is run's `endWithNextStep`, reached
 * through core's service registry (`activeServices().endWithNextStep`,
 * registered by the root `src/service-registry.ts`), since pr may not
 * import run; with nothing registered the call refuses, naming the key
 * and the root.
 *
 * The state that ending reads is the whole project's, so the step it
 * names need not be the merge: a pull request that is green but not
 * mergeable, or a branch whose pull request has already gone, reads on
 * to the roadmap, and the question there can be `rafa loop start` or
 * `rafa plan create`, each a step that runs Claude sessions. `pr wait`
 * writes nothing and is chained ahead of `pr merge`, whose question has
 * the same `[y/N]` shape, so an answer meant for the merge would start
 * a loop (open-tomato/rafa#1566). {@link endWithMergeAlone} therefore
 * reads the step first, through the service with no terminal and an
 * output that writes nothing, no line, event or typed message, and runs
 * the ending for real only when that step is one of
 * {@link MERGE_ACTIONS}, handing it the state the first call read so the
 * project is read once. Any other step is neither asked nor printed: the
 * wait ends on its report.
 *
 * The other four endings get none: each is a `CommandExit`
 * carrying its own report, and that report already names the rafa
 * command for what it found —
 * `rafa pr triage <n>` for a red one, `rafa pr show <n>` for one with
 * no checks, beside `rafa pr wait <n>` unless it conflicts, and
 * `rafa pr wait <n>` again for a deadline that passed. A hint would
 * have to print ahead of the throw, which is ahead of the report it
 * belongs under.
 *
 * ## The clock and the wait are injected
 *
 * {@link PrWaitSeams} carries `clock` and `sleep` beside the provider
 * seams, and hands them to `waitForChecks`, so every case in
 * `src/tests/pr-coupled/commands/pr/wait.test.ts` — a pending poll that
 * turns green, a deadline that passes, a grace waited out — runs with no
 * timer and no real second spent. The grace is measured by the same `clock`, so a case decides
 * how old a head is by where it starts that clock. The seams are
 * spelled as `pr triage --resolve`'s are, for the same reason.
 *
 * The progress line one poll writes is `pr-lifecycle.ts`'s own spelling,
 * `[<seconds>s] <verdict> — <n> check(s)`, so a wait reads the same
 * whether the loop ran it or a person typed it. A poll the grace holds
 * reads `pending — 0 check(s)`, the verdict the wait acted on.
 */
import type { PrSeams } from './pr-context.js';
import type { CheckRow, ChecksVerdict, PullRequestDetail } from '../../pr/index.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { EndingSeams } from '@open-tomato/rafa/core/services';

import { CommandExit, DEFAULT_CI_TIMEOUT_MIN } from '@open-tomato/rafa/core/command';
import { WAIT_DURATION_EXPECTED, waitDurationMs } from '@open-tomato/rafa/core/config/sections';
import { activeServices } from '@open-tomato/rafa/core/services';
import { CI_POLL_INTERVAL_MS } from '@open-tomato/rafa/pr/ci-poll';

import { failingRows, formatRows, headTimeOf, waitForChecks } from '../../pr/index.js';

import { SEPARATOR } from './current.js';
import { PR_WAIT_DECLARATION, WAIT_TIMEOUT_FLAG } from './declarations.js';
import {
  lineRefusal,
  onProvider,
  openPrContext,
  pickPullRequest,
  PR_USAGE,
  readPullArgument,
} from './pr-context.js';

/** The usage line this action's refusals name. */
const USAGE = PR_USAGE.wait;

/** Milliseconds in a minute, as `--timeout` is turned into a deadline. */
const MS_PER_MIN = 60_000;

/** Milliseconds in a second, as the report names an elapsed time. */
const MS_PER_SECOND = 1000;

/** What `--timeout` takes, as its refusals name it. */
const TIMEOUT_EXPECTED = `${WAIT_DURATION_EXPECTED}, or a whole number of minutes from 1`;

/** The exit code each verdict ends with; see the module note. */
export const WAIT_EXIT_CODES: Readonly<Record<ChecksVerdict | 'timeout', number>> = Object.freeze({
  green: 0,
  red: 1,
  none: 1,
  pending: 3,
  timeout: 3,
});

/** How this action reaches the provider, the branch, the clock and the wait. */
export interface PrWaitSeams extends PrSeams {
  /** The clock the poll measures with, in milliseconds. The system's when left out. */
  readonly clock?: () => number;
  /** The wait between polls. A real timer when left out. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** How the ending hint reaches the state and the terminal. The system's own when left out. */
  readonly ending?: EndingSeams;
}

/**
 * The actions of run's next-step table (`packages/rafa-run/src/next/actions.ts`)
 * the ending may offer: the two that run `pr merge`, which starts no
 * Claude session. See the module note.
 */
export const MERGE_ACTIONS: readonly string[] = Object.freeze(['merge', 'merge-unchecked']);

/** The seams the registered action runs with: the system's own, every one. */
export const DEFAULT_WAIT_SEAMS: PrWaitSeams = Object.freeze({});

/** What the poll came to, which the report is rendered from. */
export interface PrWaitReading {
  /** The pull request that was waited on. */
  readonly number: number;
  /** `timeout` means the deadline passed with checks still running. */
  readonly verdict: ChecksVerdict | 'timeout';
  /** The rows of the last poll. */
  readonly rows: readonly CheckRow[];
  /** How long the poll took, in milliseconds, by the injected clock. */
  readonly elapsedMs: number;
  /** How many times the provider was asked. */
  readonly polls: number;
  /** The deadline the line asked for, in milliseconds. */
  readonly timeoutMs: number;
  /**
   * True when the verdict is `none` and the detail read at that ending
   * says the head conflicts with its base. False on every other ending,
   * where no detail is read for it.
   */
  readonly conflicting: boolean;
}

/** What json mode gives as the terminal result's `data`. */
export interface PrWaitResult extends PrWaitReading {
  /** The exit code the verdict carries; see {@link WAIT_EXIT_CODES}. */
  readonly exitCode: number;
  /** The report text mode writes. */
  readonly text: string;
}

/**
 * The deadline `--timeout` sets, in minutes, a fraction where the
 * duration is no whole count of them (`90s` is 1.5). A duration is read
 * first and a plain whole number as minutes after. Anything else is
 * refused naming the value, and the order that works is named for a
 * `--timeout` with no value alone; see the module note.
 */
export function readTimeoutMinutes(flags: RafaContext['flags'], usage: string): number {
  const value = flags[WAIT_TIMEOUT_FLAG];
  if (value === undefined) return DEFAULT_CI_TIMEOUT_MIN;
  // The unit a plain number leaves out is minutes: `40` is read as `40m`.
  const ms = waitDurationMs(value) ?? waitDurationMs(`${value}m`);
  if (ms !== null) return ms / MS_PER_MIN;
  const problem = typeof value === 'string'
    ? `"${value}" is no timeout, which is ${TIMEOUT_EXPECTED}`
    : `--${WAIT_TIMEOUT_FLAG} with no value is no timeout, which is ${TIMEOUT_EXPECTED};`
      + ' type the pull request number before the flags';
  throw lineRefusal(problem, usage);
}

/** `1 check` or `<n> checks`, and what a pull request with none reads as. */
function countWord(rows: readonly CheckRow[]): string {
  if (rows.length === 0) return 'no check registered yet';
  return rows.length === 1
    ? '1 check'
    : `${rows.length} checks`;
}

/** `1 poll` or `<n> polls`, so a wait says how often it asked. */
function pollWord(polls: number): string {
  return polls === 1
    ? '1 poll'
    : `${polls} polls`;
}

/** The elapsed time in whole seconds, as the progress lines spell it. */
function secondsWord(elapsedMs: number): string {
  return `${Math.round(elapsedMs / MS_PER_SECOND)}s`;
}

/** The deadline as the report spells it: whole minutes as minutes, anything else as seconds. */
function deadlineWord(timeoutMs: number): string {
  return timeoutMs % MS_PER_MIN === 0
    ? `${timeoutMs / MS_PER_MIN} min`
    : secondsWord(timeoutMs);
}

/**
 * What the headline calls the verdict: a timeout is checks that are
 * still running, or that have not started when the deadline passed
 * inside the grace with none registered.
 */
function verdictWord(reading: PrWaitReading): string {
  if (reading.verdict !== 'timeout' && reading.verdict !== 'pending') return reading.verdict;
  return reading.rows.length === 0
    ? 'not started'
    : 'still running';
}

/** The line under the rows, naming what to do next; green needs none. */
function followUp(reading: PrWaitReading): string | null {
  if (reading.verdict === 'green') return null;
  if (reading.verdict === 'red') {
    const failing = failingRows(reading.rows)
      .map((failed) => failed.name)
      .join(', ');
    return `Failing: ${failing}${SEPARATOR}run rafa pr triage ${reading.number} to assess it.`;
  }
  if (reading.verdict === 'none') {
    return reading.conflicting
      ? `#${reading.number} does not merge cleanly, so no run is scheduled for it;`
        + ` run rafa pr show ${reading.number} to see its merge state.`
      : `No check has registered on #${reading.number}; run rafa pr wait ${reading.number} to ask again,`
        + ` or rafa pr show ${reading.number} to see the pull request.`;
  }
  return `Waited the ${deadlineWord(reading.timeoutMs)} this run was given;`
    + ` run rafa pr wait ${reading.number} again to keep waiting.`;
}

/**
 * The whole report for a poll: the verdict with what it cost, every
 * check, and what to do next. Pure and total, so every shape is driven
 * by calling it.
 */
export function renderWait(reading: PrWaitReading): string {
  const head = [
    `checks ${verdictWord(reading)} on #${reading.number}`,
    countWord(reading.rows),
    `${pollWord(reading.polls)} in ${secondsWord(reading.elapsedMs)}`,
  ].join(SEPARATOR);
  const next = followUp(reading);
  return [
    head,
    formatRows(reading.rows),
    ...next === null
      ? []
      : [next],
  ].join('\n');
}

/**
 * Waits on the pull request the line names, or the one the branch does,
 * and answers what the poll came to. See the module note for the order
 * of the reads and for what each verdict exits with.
 */
export async function runWait(context: RafaContext, seams: PrWaitSeams): Promise<PrWaitResult> {
  const minutes = readTimeoutMinutes(context.flags, USAGE);
  const asked = readPullArgument(context.args, USAGE);
  const pr = await openPrContext(context, seams);
  const pick = await pickPullRequest(pr, asked, USAGE);
  // Rounded: a fraction of a minute need not multiply back to whole milliseconds.
  const timeoutMs = Math.round(minutes * MS_PER_MIN);
  const readDetail = (): Promise<PullRequestDetail | null> => onProvider(
    `read pull request #${pick.number}`,
    () => pr.pulls.get(pick.number),
  );
  const headCommittedAtMs = headTimeOf(await readDetail());

  context.output.info(`Waiting for the checks of #${pick.number}, up to ${deadlineWord(timeoutMs)}.`);
  const waited = await waitForChecks({
    probe: async () => {
      const read = await onProvider(
        `read the checks of pull request #${pick.number}`,
        () => pr.pulls.checks(pick.number),
      );
      return read.rows;
    },
    timeoutMs,
    intervalMs: CI_POLL_INTERVAL_MS,
    ...seams.clock === undefined
      ? {}
      : { now: seams.clock },
    ...seams.sleep === undefined
      ? {}
      : { sleep: seams.sleep },
    ...headCommittedAtMs === null
      ? {}
      : { headCommittedAtMs },
    onPoll: (rows, verdict, elapsedMs) => {
      context.output.info(`   [${secondsWord(elapsedMs)}] ${verdict} — ${rows.length} check(s)`);
    },
  });

  const reading: PrWaitReading = {
    number: pick.number,
    verdict: waited.verdict,
    rows: waited.rows,
    elapsedMs: waited.elapsedMs,
    polls: waited.polls,
    timeoutMs,
    // Read at this ending alone, and read again; see the module note.
    conflicting: waited.verdict === 'none' && (await readDetail())?.mergeable === 'conflicting',
  };
  return { ...reading, exitCode: WAIT_EXIT_CODES[waited.verdict], text: renderWait(reading) };
}

/** An output writing nothing, which the reading ahead of the ending is handed. */
function silentOutput(): RafaContext['output'] {
  return Object.freeze({
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    emit: () => undefined,
    result: () => undefined,
    say: () => undefined,
  });
}

/**
 * The state an ending answered with, when the step it names is the
 * merge; null for any other step and for an ending that named none.
 * The service answers `unknown`, run's own shape, so it is read by
 * structure alone.
 */
export function mergeStateOf(ending: unknown): object | null {
  if (typeof ending !== 'object' || ending === null) return null;
  const { hint } = ending as { readonly hint?: unknown };
  if (typeof hint !== 'object' || hint === null) return null;
  const { state } = hint as { readonly state?: unknown };
  if (typeof state !== 'object' || state === null) return null;
  const { action } = state as { readonly action?: unknown };
  return typeof action === 'string' && MERGE_ACTIONS.includes(action)
    ? state
    : null;
}

/**
 * Ends a green wait by offering the merge, and no other step; see the
 * module note. The first call reads the step with no terminal and
 * prints nothing, and the second, made for a merge alone, is the
 * ending itself over the state the first one read.
 */
export async function endWithMergeAlone(context: RafaContext, ending: EndingSeams = {}): Promise<void> {
  const services = activeServices();
  const reading: EndingSeams = { ...ending, isTerminal: () => false };
  const read = await services.endWithNextStep({ ...context, output: silentOutput() }, reading);
  const state = mergeStateOf(read);
  if (state === null) return;
  // `readState` is run's member, which core's shape leaves out; see `EndingSeams`.
  const merging: EndingSeams & { readonly readState: () => Promise<object> } = {
    ...ending,
    readState: () => Promise.resolve(state),
  };
  await services.endWithNextStep(context, merging);
}

/** The command, reaching the provider, the branch, the clock and the wait through `seams`. */
export function createPrWaitCommand(seams: PrWaitSeams = DEFAULT_WAIT_SEAMS): RafaCommand {
  const command: RafaCommand = {
    ...PR_WAIT_DECLARATION,
    run: async (context) => {
      const waited = await runWait(context, seams);
      // A non-zero ending carries the report itself; see the module note.
      if (waited.exitCode !== 0) throw new CommandExit(waited.exitCode, waited.text);
      if (context.outputMode === 'json') context.output.result(waited);
      else context.output.info(waited.text);
      await endWithMergeAlone(context, seams.ending);
    },
  };
  return Object.freeze(command);
}

const command: RafaCommand = createPrWaitCommand();
export default command;
