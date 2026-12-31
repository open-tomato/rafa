#!/usr/bin/env bun
/**
 * A host command that fakes a wait, to try the seat with no CI and no rafa:
 *
 *     side-quest-demo --minutes 3 --needs-you-at 1
 *
 * It reports a check at each rhythm. Its flags make it need the person on
 * the way, go silent, end green or red, and call changes safe. A green run
 * asks to merge at its end. The exit code is 0 for green, 1 for red, 3 when
 * the question was left open, and 2 for a call it cannot read. The records
 * stay in `--dir`, where the next run finds a saved quest and an open
 * question again.
 */
import type { Clock, Launcher, PullBackOutcome, Seat, SeatMessage, TerminalStreams } from '../index.js';

import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { createBunLauncher, createFileQuestSource, createFileStore, createSeat, createTerminalSurface } from '../index.js';
import { createSystemClock } from '../src/seat/clock.js';

const USAGE = 'usage: side-quest-demo [--minutes n] [--rhythm seconds] [--needs-you-at minute] [--silent-at minute] [--end green|red] [--changes-safe] [--dir folder] [--quests file]';

/** The exit codes. */
const GREEN_CODE = 0;
const RED_CODE = 1;
const USAGE_CODE = 2;
const LEFT_OPEN_CODE = 3;

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;

/** The run's id and its name on the strip. One id, so that a later run goes on with the record. */
const RUN = 'demo';

/** What the person is needed for, each time. */
const REASON = 'checks green, merge?';

/** The folder the example records name their programs from. */
const PACKAGE_DIR = resolve(import.meta.dir, '..');

/** What the demo plays. */
export interface DemoPlan {
  /** How long the run takes. */
  readonly minutes: number;
  /** The time between two checks. */
  readonly rhythmMs: number;
  /** When the person is needed on the way. A time at the end or later is never reached. */
  readonly needsYouAtMs?: number;
  /** From when on nothing is reported. The run still ends in its time. */
  readonly silentFromMs?: number;
  /** How the run ends. */
  readonly ends: 'green' | 'red';
  /** Whether a quest may change the repository during the wait. */
  readonly changesSafe: boolean;
  /** The folder of the seat's records. */
  readonly dir: string;
  /** The file that holds the quests on offer. */
  readonly quests: string;
}

const OPTIONS = {
  minutes: { type: 'string', default: '3' },
  rhythm: { type: 'string', default: '10' },
  'needs-you-at': { type: 'string' },
  'silent-at': { type: 'string' },
  end: { type: 'string', default: 'green' },
  'changes-safe': { type: 'boolean', default: false },
  dir: { type: 'string', default: '.side-quest' },
  quests: { type: 'string', default: join(import.meta.dir, 'quests.example.json') },
} as const;

/** Reads a time in milliseconds. One that rounds to 0 is refused: a run would never get from check to check. */
function readTime(flag: string, text: string, unitMs: number): number {
  const ms = Math.round(Number(text) * unitMs);
  if (!Number.isFinite(ms) || ms <= 0) throw new Error(`--${flag} takes a number above 0`);
  return ms;
}

function readPlan(argv: readonly string[]): DemoPlan {
  const { values } = parseArgs({ args: [...argv], options: OPTIONS });
  const { end, dir, quests } = values;
  readTime('minutes', values.minutes, MINUTE_MS);
  const rhythmMs = readTime('rhythm', values.rhythm, SECOND_MS);
  const needsYouAt = values['needs-you-at'];
  const silentAt = values['silent-at'];
  const times = {
    ...(needsYouAt !== undefined && { needsYouAtMs: readTime('needs-you-at', needsYouAt, MINUTE_MS) }),
    ...(silentAt !== undefined && { silentFromMs: readTime('silent-at', silentAt, MINUTE_MS) }),
  };
  if (end !== 'green' && end !== 'red') throw new Error('--end takes green or red');
  // An empty path is the current folder, and the records would lie loose in it.
  if (dir === '') throw new Error('--dir takes a folder');
  return { minutes: Number(values.minutes), rhythmMs, ...times, ends: end, changesSafe: values['changes-safe'], dir, quests };
}

/**
 * Reads the demo's arguments.
 *
 * @param argv - The arguments, without the program.
 * @returns The plan, or one line that says what is wrong.
 */
export function parseDemoArgs(argv: readonly string[]): DemoPlan | { readonly error: string } {
  try {
    return readPlan(argv);
  } catch (error) {
    const reason = error instanceof Error
      ? error.message
      : String(error);
    return { error: reason.replace(/\n.*/s, '') };
  }
}

/** Resolves at a time on the clock, or once the signal aborts. */
function sleepUntil(clock: Clock, at: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  const { promise, resolve: wake } = Promise.withResolvers<void>();
  const stopTimer = clock.setTimeout(wake, at - clock.now());
  signal.addEventListener('abort', () => {
    stopTimer();
    wake();
  }, { once: true });
  return promise;
}

/** What one check says. The last one of a red run is the one that fails. */
function checkMessage(check: number, total: number, ends: DemoPlan['ends']): SeatMessage {
  const hasFailed = ends === 'red' && check === total;
  const verdict = hasFailed
    ? 'failed'
    : 'passed';
  return {
    name: 'demo.check',
    data: { check, total },
    summary: `check ${check} of ${total} ${verdict}`,
    mark: hasFailed
      ? 'fail'
      : 'ok',
  };
}

/** Reports a check at each rhythm, and the last one at the end of the run. Resolves at the end, or once the signal aborts. */
async function playChecks({ rhythmMs, silentFromMs = Infinity, ends }: DemoPlan, durationMs: number, seat: Seat, clock: Clock, signal: AbortSignal): Promise<void> {
  const startedAt = clock.now();
  const total = Math.ceil(durationMs / rhythmMs);
  for (let check = 1; check <= total; check += 1) {
    const at = Math.min(check * rhythmMs, durationMs);
    await sleepUntil(clock, startedAt + at, signal);
    if (signal.aborted) return;
    if (at < silentFromMs) seat.status(checkMessage(check, total, ends));
  }
}

type Outcome = PullBackOutcome<string>;

/** Whether nobody answered, so that the question is still there for the next run. */
function isLeftOpen(outcome: Outcome | undefined): boolean {
  return outcome?.kind === 'released' || outcome?.kind === 'parked';
}

/** What the person answered; `undefined` when there was no answer. */
function answerOf(outcome: Outcome | undefined): string | undefined {
  return outcome !== undefined && 'value' in outcome
    ? outcome.value
    : undefined;
}

/**
 * Plays a run on a seat.
 *
 * It first prints what earlier runs left open. It goes on reporting while a
 * question is open. A question that nobody answers, or that the person sets
 * aside, ends the run there and keeps its record.
 *
 * @param plan - What to play.
 * @param seat - The seat, with no wait begun.
 * @param clock - The clock the seat runs on.
 * @param ask - Asks the person; the signal takes the question back.
 * @param print - Prints a line of the demo's own, before the wait and after its end.
 * @returns The exit code: 0 for green, 1 for red, 3 for a question left open.
 * @throws When `ask` fails, or the seat does.
 */
export async function runDemo(plan: DemoPlan, seat: Seat, clock: Clock, ask: (question: string, signal: AbortSignal) => Promise<string>, print: (line: string) => void): Promise<number> {
  const { needsYouAtMs = Infinity, rhythmMs, ends, changesSafe } = plan;
  const durationMs = Math.round(plan.minutes * MINUTE_MS);
  const stop = new AbortController();
  const askToMerge = (): Promise<Outcome> => seat.needsYou({ key: 'merge', reason: REASON, ask: (signal) => ask(REASON, signal) });
  const askOnTheWay = async (): Promise<Outcome | undefined> => {
    if (needsYouAtMs >= durationMs) return undefined;
    await sleepUntil(clock, clock.now() + needsYouAtMs, stop.signal);
    return askToMerge();
  };

  (await seat.entries()).forEach(({ reason }) => print(`needs you: ${reason}`));
  seat.begin({ run: RUN, label: RUN, expectedMs: durationMs, rhythmMs, pending: 'if green, merge', changesSafe });
  const checks = playChecks(plan, durationMs, seat, clock, stop.signal);
  const onTheWay = askOnTheWay();
  // The run is over when its checks are, or before that when nobody answers.
  await Promise.race([checks, onTheWay.then((outcome) => isLeftOpen(outcome)
    ? undefined
    : checks)]);
  const early = await onTheWay;
  stop.abort();

  const outcome = isLeftOpen(early) || ends === 'red'
    ? early
    : await askToMerge();
  const leftOpen = isLeftOpen(outcome);
  await seat.end({ finished: !leftOpen });
  if (leftOpen) {
    print('demo: left open, the next run says what for');
    return LEFT_OPEN_CODE;
  }
  print(ends === 'red'
    ? 'demo: red'
    : `demo: green, merge answered with ${answerOf(outcome)}`);
  return ends === 'red'
    ? RED_CODE
    : GREEN_CODE;
}

/** The answer each key gives, by the byte a terminal sends for it: `y` and `n`. */
const ANSWERS: ReadonlyMap<number, string> = new Map([[0x79, 'yes'], [0x6e, 'no']]);

/**
 * Makes what asks a question of the demo's own with the keys `y` and `n`.
 * The seat reads the same keys, so every other one is passed over.
 *
 * @param input - Where the keys come from. The seat has put it in raw mode.
 * @param say - Prints a line on the normal screen.
 * @returns Asks, and answers `yes` or `no`. It rejects once the signal aborts, and does not listen any more then.
 */
export function createKeyAsk(input: Pick<TerminalStreams['input'], 'off' | 'on'>, say: (line: string) => void): (question: string, signal: AbortSignal) => Promise<string> {
  return async (question, signal) => {
    signal.throwIfAborted();
    const { promise, resolve: answer, reject } = Promise.withResolvers<string>();
    const stopListening = (): void => {
      input.off('data', onKeys);
      signal.removeEventListener('abort', onAbort);
    };
    const onKeys = (bytes: Uint8Array): void => {
      const said = [...bytes].map((byte) => ANSWERS.get(byte)).find((known) => known !== undefined);
      if (said === undefined) return;
      stopListening();
      answer(said);
    };
    const onAbort = (): void => {
      stopListening();
      reject(signal.reason);
    };
    say(`${question} y/n`);
    input.on('data', onKeys);
    signal.addEventListener('abort', onAbort);
    return promise;
  };
}

/**
 * Starts each quest in the package's folder, since the example records name
 * their programs from there, wherever the demo itself was called.
 *
 * @param launcher - What starts the quests.
 * @returns The same launcher, with that folder in each request.
 */
export function inPackageFolder(launcher: Launcher): Launcher {
  return { launch: (request, listeners) => launcher.launch({ ...request, cwd: PACKAGE_DIR }, listeners) };
}

/** Plays the plan on the process's own terminal. */
function playOnTerminal(plan: DemoPlan): Promise<number> {
  const surface = createTerminalSurface();
  const clock = createSystemClock();
  const say = (line: string): void => surface.print([line]);
  const seat = createSeat({
    surface,
    clock,
    // A quest gets the path of its state file, and runs in another folder.
    store: createFileStore(resolve(plan.dir)),
    quests: createFileQuestSource(resolve(plan.quests), say),
    launcher: inPackageFolder(createBunLauncher()),
  });
  return runDemo(plan, seat, clock, createKeyAsk(process.stdin, say), say);
}

if (import.meta.main) {
  const plan = parseDemoArgs(process.argv.slice(2));
  if ('error' in plan) {
    process.stderr.write(`${plan.error}\n${USAGE}\n`);
    process.exit(USAGE_CODE);
  }
  process.exit(await playOnTerminal(plan));
}
