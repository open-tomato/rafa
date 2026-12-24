/**
 * The two waits of `rafa stretch item` before its merge (`./item-merge.ts`):
 * GitHub's mergeability, then the pull request's checks. `rafa pr merge
 * <pr> --yes` refuses a pull request whose mergeability reads `UNKNOWN`
 * (#1191) and one whose checks have not passed (#1255), so the item waits
 * for both before it runs the merge rather than handing `pr merge` a pull
 * request it will refuse.
 *
 * Each wait reaches GitHub through the `gh` it is handed and the clock
 * through the `sleep` and `now` of {@link WaitSeams}, the two the merge
 * half's seams carry, so no case reaches GitHub or sleeps.
 *
 * Every refusal is exit 1, made before any merge, and names
 * `rafa stretch item <issue> --resume`, the line that finishes the item
 * once what stopped it is cleared.
 *
 * ## The mergeability
 *
 * {@link awaitMergeability} reads the pull request through `viewPull`
 * (`./item-pull.ts`) and prints one line per read. GitHub computes the
 * mergeability after the pull request is opened and answers `UNKNOWN`
 * until it has, so a pull request read `UNKNOWN` is read again every
 * {@link MERGEABILITY_POLL_MS}, for up to {@link MERGEABILITY_WAIT_MS}
 * from the first read; still `UNKNOWN` then, the item is refused naming
 * the bound. `CONFLICTING` is refused at once, naming the word and
 * `rafa pr show <pr>`. `MERGEABLE`, or any other word, is answered with
 * the pull request read, since `pr merge` decides what it refuses.
 *
 * ## The checks
 *
 * {@link awaitChecks} is `waitForChecks` of `@open-tomato/rafa-pr`
 * polling `checks` of the `gh` pull request provider every
 * {@link CHECKS_POLL_MS}, `rafa pr wait`'s interval, under two bounds,
 * both measured from the wait's own start:
 *
 *  - The first bound, the {@link ChecksBound} it is handed: the
 *    `stretch.checksWait` config key (`20m`, `rafa pr wait`'s default
 *    bound, when no layer names it) or the item's `--checks-wait` flag
 *    over it, which `./item.ts` reads for `--wait` and `--resume` alike.
 *    It holds while no check has started.
 *  - The ceiling, `stretch.checksCeiling` (`90m`), handed in as a second
 *    `ChecksBound`. Once a check has started, the wait goes on while any
 *    row is pending, up to it. {@link ceilingOf} keeps it no shorter than
 *    the first bound, so a `--checks-wait=2h` is never cut short, and a
 *    wait handed no ceiling has the first bound for one, the one-bound
 *    wait the item ran before the ceiling existed.
 *
 * A check has started once a row reads `IN_PROGRESS` or has ended,
 * passed or failed ({@link hasStarted}); rows that all read `QUEUED` or
 * `PENDING`, and zero rows, are a wait in which none has. Every row
 * counts, since a `CheckRow` carries no required flag. A row once read
 * started keeps the wait under the ceiling for the rest of it.
 *
 * The wait's own start is handed over as the head's commit time, so zero
 * rows is polled again through `FIRST_CHECK_GRACE_MS` while the pull
 * request's first check may not have registered yet. Each poll prints
 * one line, its verdict, the running checks with how long each has run,
 * and the rows as `formatRows` writes them. A running check is a row
 * whose outcome is `pending`; how long it has run is measured from the
 * first poll that read it pending, since a `CheckRow` carries no start
 * time. The poll on which the first check is read started says the wait
 * now runs to the ceiling, when the ceiling is the longer bound.
 *
 * `green` answers. A wait in which no check has started by the first
 * bound is refused naming that bound and what set it, `stretch.checksWait`
 * or `--checks-wait`, with the rows not started, so a wait cut short
 * reads where to lengthen it; the refusal is thrown from the poll that
 * reaches it, which `waitForChecks` hands on as its own rejection. A
 * wait that reaches the ceiling with a check still running is refused
 * naming the checks still running, each with its state and how long it
 * ran, the ceiling and what set it. `red` is refused naming
 * `rafa pr triage <pr>`, and `none`, zero rows past the grace, naming
 * `rafa pr merge <pr> --skip-checks --yes` as the merge to run by hand.
 * A read of the checks that fails is exit 2.
 *
 * ## The bound
 *
 * {@link checksBoundOf} reads the first {@link ChecksBound} `./item.ts`
 * hands both waits: `--checks-wait` ({@link CHECKS_WAIT_FLAG}, read by
 * {@link readChecksWait}) when the line gives it, else
 * `stretch.checksWait`. {@link checksCeilingOf} reads the ceiling it
 * hands beside it, `stretch.checksCeiling`, which no flag overrides. All
 * three are wait durations read through core's `waitDurationMs`. A flag
 * with no value or with one that is no wait duration is refused with
 * exit 1, naming the hint it is handed; a key value no wait duration
 * spells, which only a config built by hand can hold, is exit 2, since
 * the config refuses such a value in a file with exit 1 before the item
 * runs. {@link checksBoundsText} writes both bounds as the dry runs'
 * checks line quotes them.
 */
import type { ViewedPull } from './item-pull.js';
import type { StretchSettings } from '@open-tomato/rafa/config-schema-stretch';
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { GhRunner } from '@open-tomato/rafa-board';
import type { CheckRow } from '@open-tomato/rafa-pr';

import { createGhPullRequests, formatRows, waitForChecks } from '@open-tomato/rafa-pr';

import { CHECKS_CEILING_KEY, CHECKS_WAIT_KEY } from '@open-tomato/rafa/config-schema-stretch';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf, WAIT_DURATION_EXPECTED, waitDurationMs } from '@open-tomato/rafa/core/config/sections';
import { CI_POLL_INTERVAL_MS } from '@open-tomato/rafa/pr/ci-poll';

import { viewPull } from './item-pull.js';

/** The command's spelling, as its refusals name it. */
const COMMAND_NAME = 'rafa stretch item';

/** The flag that overrides `stretch.checksWait` for one line. */
export const CHECKS_WAIT_FLAG = 'checks-wait';

/** How long apart two reads of a mergeability GitHub has not computed are. */
export const MERGEABILITY_POLL_MS = 5_000;

/** How long the item waits for GitHub to compute the mergeability. */
export const MERGEABILITY_WAIT_MS: number = 2 * 60_000;

/** How long apart two reads of the checks are: `rafa pr wait`'s interval. */
export const CHECKS_POLL_MS: number = CI_POLL_INTERVAL_MS;

/** The word `gh` writes while GitHub has not computed the mergeability. */
const UNKNOWN = 'UNKNOWN';

/** The word `gh` writes for a head that does not merge into its base. */
const CONFLICTING = 'CONFLICTING';

/** The exit code of a refusal. */
const REFUSED_EXIT = 1;

/** The exit code of a reading that failed. */
const FAILED_EXIT = 2;

/** The clock the waits run on, as the merge half's seams carry it. */
export interface WaitSeams {
  /** Waits `ms` milliseconds. */
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => Date;
}

/** The pull request waited on, and the issue whose item opened it. */
export interface WaitTarget {
  readonly issue: number;
  /** The pull request's number. */
  readonly number: number;
}

/** How long the checks wait runs, and what set it, which a wait that reaches it names. */
export interface ChecksBound {
  /** The bound, in milliseconds. */
  readonly ms: number;
  /** What set it: `stretch.checksWait`, or `--checks-wait` when the line's flag overrode the key. */
  readonly setBy: string;
}

/**
 * The milliseconds `--checks-wait` names, or null when the line gives no
 * such flag; a refusal with exit code 1 for the flag with no value or
 * with one that is no wait duration, naming `hint`.
 */
export function readChecksWait(value: string | boolean | undefined, hint: string): number | null {
  if (value === undefined) return null;
  const ms = waitDurationMs(value);
  if (ms !== null) return ms;
  const read = typeof value === 'string'
    ? `"${value}"`
    : 'no value';
  throw new CommandExit(REFUSED_EXIT, `❌ --${CHECKS_WAIT_FLAG} is ${read}, expected ${WAIT_DURATION_EXPECTED}. Nothing was run.\n${hint}`);
}

/**
 * The bound of the checks wait: `--checks-wait` when the line gives it,
 * else `stretch.checksWait`; see "The bound". A key value no wait
 * duration spells, which only a config built by hand can hold, is exit 2.
 */
export function checksBoundOf(line: { readonly checksWaitMs: number | null }, config: Pick<StretchSettings, 'stretchChecksWait'>): ChecksBound {
  if (line.checksWaitMs !== null) return { ms: line.checksWaitMs, setBy: `--${CHECKS_WAIT_FLAG}` };
  const ms = waitDurationMs(config.stretchChecksWait);
  if (ms === null) {
    throw new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: ${CHECKS_WAIT_KEY} is "${config.stretchChecksWait}", which no config accepts.`
      + ' Nothing was run.');
  }
  return { ms, setBy: CHECKS_WAIT_KEY };
}

/**
 * The ceiling of the checks wait: `stretch.checksCeiling`, named as what
 * set it; see "The bound". A key value no wait duration spells, which
 * only a config built by hand can hold, is exit 2.
 */
export function checksCeilingOf(config: Pick<StretchSettings, 'stretchChecksCeiling'>): ChecksBound {
  const ms = waitDurationMs(config.stretchChecksCeiling);
  if (ms === null) {
    throw new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: ${CHECKS_CEILING_KEY} is "${config.stretchChecksCeiling}", which no config accepts.`
      + ' Nothing was run.');
  }
  return { ms, setBy: CHECKS_CEILING_KEY };
}

/**
 * The bounds a dry run's checks line quotes: the first bound and what set
 * it, then the ceiling and what set it while any check runs, or, for a
 * ceiling no longer than the first bound, that it does not shorten it.
 */
export function checksBoundsText(first: ChecksBound, ceiling: ChecksBound): string {
  const upTo = `up to ${boundText(first.ms)}, ${first.setBy}`;
  return ceiling.ms > first.ms
    ? `${upTo}, for one to start, then up to ${boundText(ceiling.ms)}, ${ceiling.setBy}, while any runs`
    : `${upTo}, which ${ceiling.setBy}'s ${boundText(ceiling.ms)} does not shorten`;
}

/** What a wait prints through. */
type WaitContext = Pick<RafaContext, 'output'>;

/** The line that finishes the item of `issue` once what stopped it is cleared. */
function resumeLine(issue: number): string {
  return `${COMMAND_NAME} ${String(issue)} --resume`;
}

/** A refusal with exit code 1 naming `why`, nothing merged, and the resume line. */
function refusal(target: WaitTarget, why: string, then: string): CommandExit {
  return new CommandExit(REFUSED_EXIT, `❌ ${COMMAND_NAME}: ${why} Nothing was merged; ${then}`
    + ` finish the item with ${resumeLine(target.issue)}.`);
}

/** `ms` as minutes when it is a whole number of them, else as seconds. */
export function boundText(ms: number): string {
  return ms >= 60_000 && ms % 60_000 === 0
    ? `${String(ms / 60_000)} minutes`
    : `${String(ms / 1_000)}s`;
}

/** Reads the pull request until GitHub has computed its mergeability; see the module note. */
export async function awaitMergeability(context: WaitContext, gh: GhRunner, target: WaitTarget, seams: WaitSeams): Promise<ViewedPull> {
  const pr = `#${String(target.number)}`;
  const since = seams.now().getTime();
  for (;;) {
    const pull = await viewPull(gh, target.number);
    context.output.info(`${pr} mergeability: ${pull.mergeable}`);
    if (pull.mergeable === CONFLICTING) {
      throw refusal(
        target,
        `${pr} reads ${CONFLICTING}: its head does not merge into ${pull.base}.`,
        `read it with rafa pr show ${String(target.number)}, resolve the conflict on ${pull.head}, then`,
      );
    }
    if (pull.mergeable !== UNKNOWN) return pull;
    if (seams.now().getTime() - since >= MERGEABILITY_WAIT_MS) {
      throw refusal(
        target,
        `${pr} still reads ${UNKNOWN} mergeability after ${boundText(MERGEABILITY_WAIT_MS)}.`,
        'once GitHub has computed it,',
      );
    }
    await seams.sleep(MERGEABILITY_POLL_MS);
  }
}

/** The state `gh` writes for a check that is running. */
const IN_PROGRESS = 'IN_PROGRESS';

/** Whether `row` has started: it reads `IN_PROGRESS`, or it has ended; see "The checks". */
export function hasStarted(row: CheckRow): boolean {
  return row.outcome !== 'pending' || row.state.trim().toUpperCase() === IN_PROGRESS;
}

/** The wait's bound once a check has started: `ceiling`, never shorter than `first`; see "The checks". */
export function ceilingOf(first: ChecksBound, ceiling: ChecksBound | undefined): ChecksBound {
  return ceiling === undefined || ceiling.ms < first.ms
    ? first
    : ceiling;
}

/** `ms` as whole minutes and seconds, such as `0s`, `40s`, `20m` or `20m 40s`. */
export function spanText(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${String(rest)}s`;
  return rest === 0
    ? `${String(minutes)}m`
    : `${String(minutes)}m ${String(rest)}s`;
}

/** What the wait has read so far: whether a check has started, and since when each running check has been read running. */
interface ChecksWatch {
  readonly started: boolean;
  /** The clock's milliseconds of the first poll that read each running check, by name. */
  readonly runningSince: ReadonlyMap<string, number>;
}

/** The watch after a poll at `at` read `rows`. */
function watchAfter(previous: ChecksWatch, rows: readonly CheckRow[], at: number): ChecksWatch {
  const running = rows.filter((row) => row.outcome === 'pending');
  return {
    started: previous.started || rows.some(hasStarted),
    runningSince: new Map(running.map((row) => [row.name, previous.runningSince.get(row.name) ?? at])),
  };
}

/** The running checks of `watch` at `at`, each with how long it has run, as a poll line names them. */
function runningText(watch: ChecksWatch, at: number): string {
  return [...watch.runningSince].map(([name, since]) => `${name} for ${spanText(at - since)}`).join(', ');
}

/** The pending rows of `rows`, each with its state and, when `watch` holds it, how long it has run. */
function stillRunning(rows: readonly CheckRow[], watch: ChecksWatch, at: number): string {
  return rows
    .filter((row) => row.outcome === 'pending')
    .map((row) => {
      const since = watch.runningSince.get(row.name);
      const ran = since === undefined
        ? ''
        : `, for ${spanText(at - since)}`;
      return `${row.name} (${row.state}${ran})`;
    })
    .join(', ');
}

/** The line that opens the checks wait, naming both bounds when the ceiling is the longer. */
function openingLine(pr: string, first: ChecksBound, ceiling: ChecksBound): string {
  const upTo = `waiting for the checks of ${pr}, up to ${boundText(first.ms)} (${first.setBy})`;
  return ceiling.ms > first.ms
    ? `${upTo} for one to start, then up to ${boundText(ceiling.ms)} (${ceiling.setBy}) while any runs`
    : upTo;
}

/**
 * Waits for the pull request's checks to pass: up to `bound` while no
 * check has started, then up to `ceiling` while any runs; see "The
 * checks". A wait handed no ceiling has `bound` for one.
 */
export async function awaitChecks(
  context: WaitContext,
  gh: GhRunner,
  target: WaitTarget,
  seams: WaitSeams,
  bound: ChecksBound,
  ceiling?: ChecksBound,
): Promise<void> {
  const pr = `#${String(target.number)}`;
  const last = ceilingOf(bound, ceiling);
  const pulls = createGhPullRequests({ gh });
  const probe = async (): Promise<readonly CheckRow[]> => {
    try {
      return (await pulls.checks(target.number)).rows;
    } catch (error) {
      throw new CommandExit(FAILED_EXIT, `❌ ${COMMAND_NAME}: the checks of ${pr} could not be read: ${messageOf(error)}`);
    }
  };
  const now = (): number => seams.now().getTime();
  let watch: ChecksWatch = { started: false, runningSince: new Map() };
  context.output.info(openingLine(pr, bound, last));
  const waited = await waitForChecks({
    probe,
    timeoutMs: last.ms,
    intervalMs: CHECKS_POLL_MS,
    now,
    sleep: seams.sleep,
    headCommittedAtMs: now(),
    onPoll: (rows, verdict, elapsedMs) => {
      const at = now();
      const startedBefore = watch.started;
      watch = watchAfter(watch, rows, at);
      const running = runningText(watch, at);
      const said = running === ''
        ? verdict
        : `${verdict}, running: ${running}`;
      context.output.info(`checks of ${pr} after ${String(Math.round(elapsedMs / 1_000))}s: ${said}\n${formatRows(rows)}`);
      if (verdict !== 'pending') return;
      if (!startedBefore && watch.started && last.ms > bound.ms) {
        context.output.info(`a check of ${pr} has started; waiting while any runs, up to ${boundText(last.ms)} (${last.setBy})`);
      }
      if (!watch.started && elapsedMs + CHECKS_POLL_MS >= bound.ms) throw notStarted(target, rows, bound);
    },
  });
  const number = String(target.number);
  if (waited.verdict === 'green') return;
  if (waited.verdict === 'red') {
    throw refusal(target, `a check of ${pr} failed.`, `read it with rafa pr triage ${number}, and once the checks pass,`);
  }
  if (waited.verdict === 'none') {
    throw refusal(
      target,
      `${pr} reports no check, and rafa pr merge ${number} --yes refuses it.`,
      `merge it by hand with rafa pr merge ${number} --skip-checks --yes, then`,
    );
  }
  // `timeout`, a check started and still running at the ceiling; `waitForChecks` never answers `pending`, which polls on.
  const word = last.ms > bound.ms
    ? 'ceiling'
    : 'bound';
  const running = stillRunning(waited.rows, watch, now());
  const named = running === ''
    ? ''
    : ` Still running: ${running}.`;
  throw refusal(target, `the checks of ${pr} had not ended after ${boundText(last.ms)}, the ${word} ${last.setBy} sets.${named}`, 'once they pass,');
}

/** The refusal of a wait in which no check started by the first bound, naming the rows not started. */
function notStarted(target: WaitTarget, rows: readonly CheckRow[], bound: ChecksBound): CommandExit {
  const queued = rows.map((row) => `${row.name} (${row.state})`).join(', ');
  const named = queued === ''
    ? ''
    : ` Not started: ${queued}.`;
  return refusal(
    target,
    `no check of #${String(target.number)} had started after ${boundText(bound.ms)}, the bound ${bound.setBy} sets.${named}`,
    'once they pass,',
  );
}
