/**
 * How often a wait on CI reads it again, and the poll a wait on a
 * commit's workflow runs reads through.
 *
 * Two waits poll the same checks: run's CI gate
 * (`packages/rafa-run/src/start/pr-lifecycle.ts`), and pr's `rafa pr wait`
 * (`packages/rafa-pr/src/commands/pr/wait.ts`) and `rafa pr triage --resolve`
 * (`packages/rafa-pr/src/commands/pr/triage-resolve.ts`). They read one interval, this
 * file's, so they agree about how often a pending check is read. It
 * sits in core because pr moves into its package before run does, and a
 * package may not import a package that moves after it (the seventh
 * decouple item of #808).
 *
 * ## The poll
 *
 * {@link pollCi} reads a reading through its `read`, again every
 * `intervalMs` ({@link CI_POLL_INTERVAL_MS} when left out), until
 * `settled` holds of a reading or the next read would fall at or past
 * `timeoutMs` from the first, the cut `waitForChecks`
 * (`packages/rafa-pr/src/pr/checks.ts`) makes for a pull request's checks.
 * It answers the last reading, whether it settled, and the polls and
 * milliseconds it took, by the clock it is handed. It knows nothing of
 * what it reads: `rafa ci status --wait` (`src/commands/ci/status.ts`)
 * hands it the head commit's runs, settled once every workflow's newest
 * run has ended. A `read` that throws ends the poll with that error.
 */

/** Seconds between polls. CI here settles in 2-5 minutes. */
export const CI_POLL_INTERVAL_MS = 20_000;

/** What {@link pollCi} reads, how often, until when, and on which clock. */
export interface CiPollOptions<T> {
  /** One reading; a throw ends the poll with it. */
  readonly read: () => Promise<T>;
  /** Whether `reading` ends the wait. */
  readonly settled: (reading: T) => boolean;
  /** How long the poll may run, in milliseconds from its first read. */
  readonly timeoutMs: number;
  /** Milliseconds between two reads; {@link CI_POLL_INTERVAL_MS} when left out. */
  readonly intervalMs?: number;
  /** The clock, in milliseconds; `Date.now` when left out. */
  readonly now?: () => number;
  /** Waits `ms` milliseconds; a real timer when left out. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Called after every read, with the milliseconds since the first. */
  readonly onPoll?: (reading: T, elapsedMs: number) => void;
}

/** What {@link pollCi} answers. */
export interface CiPollResult<T> {
  /** The last reading. */
  readonly reading: T;
  /** Whether the last reading settled; false when the bound cut the poll. */
  readonly settled: boolean;
  /** How many reads the poll made. */
  readonly polls: number;
  /** Milliseconds from the first read to the last, by the clock handed over. */
  readonly elapsedMs: number;
}

/** A real timer of `ms` milliseconds. */
function timerSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Reads until a reading settles or the bound is reached; see "The poll". */
export async function pollCi<T>(options: CiPollOptions<T>): Promise<CiPollResult<T>> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? timerSleep;
  const intervalMs = options.intervalMs ?? CI_POLL_INTERVAL_MS;
  const started = now();
  for (let polls = 1; ; polls += 1) {
    const reading = await options.read();
    const elapsedMs = now() - started;
    options.onPoll?.(reading, elapsedMs);
    if (options.settled(reading)) return { reading, settled: true, polls, elapsedMs };
    if (elapsedMs + intervalMs >= options.timeoutMs) return { reading, settled: false, polls, elapsedMs };
    await sleep(intervalMs);
  }
}
