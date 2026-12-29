/**
 * Tests for the lines of a phase of 283 items as each output takes them:
 * the piped text and the moment each row is written, the json `progress`
 * events, and the messages an output with a `say` hears. The rows are
 * written out in {@link ROWS}, never built from what the code answers.
 *
 * An item takes {@link ITEM_MS} on a clock the test steps, and a line comes
 * at most every {@link SECONDS} seconds, so 13 of the 285 calls a phase
 * makes are said. The run with `progressSeconds: false` is the control: the
 * same calls, and only the start and end lines.
 */
import type { ProgressFeed } from './progress.js';
import type { RetryNotice } from './retry.js';
import type { CliEvent, Message, Output } from '@open-tomato/rafa/ports';

import { createTextOutput } from '@open-tomato/rafa/core/output';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { describe, expect, test } from 'bun:test';

import { commandProgressFeed, openPhase } from './progress.js';
import { retryReporter } from './project-runner.js';

const TOTAL = 283;
const ITEM_MS = 2_500;
const SECONDS = 60;
const STAMP = new Date('2026-10-08T12:00:00.000Z');

/** Every line of the phase: when it is written, the items done by then, and its text. */
const ROWS: readonly (readonly [atMs: number, done: number, text: string])[] = [
  [0, 0, 'writing fields: 283'],
  [60_000, 24, 'writing fields: 24/283, 1m 0s'],
  [120_000, 48, 'writing fields: 48/283, 2m 0s'],
  [180_000, 72, 'writing fields: 72/283, 3m 0s'],
  [240_000, 96, 'writing fields: 96/283, 4m 0s'],
  [300_000, 120, 'writing fields: 120/283, 5m 0s'],
  [360_000, 144, 'writing fields: 144/283, 6m 0s'],
  [420_000, 168, 'writing fields: 168/283, 7m 0s'],
  [480_000, 192, 'writing fields: 192/283, 8m 0s'],
  [540_000, 216, 'writing fields: 216/283, 9m 0s'],
  [600_000, 240, 'writing fields: 240/283, 10m 0s'],
  [660_000, 264, 'writing fields: 264/283, 11m 0s'],
  [707_500, 283, 'writing fields: 283/283, 1 refused, 11m 47s'],
];

/** A retry of the call about issue #725. */
const NOTICE: RetryNotice = {
  attempt: 1,
  of: 3,
  reason: 'operation timed out',
  subject: '#725',
  number: 725,
  waitMs: 2000,
  args: [],
};

/** What a run of the phase is made with. */
interface Drive {
  /** The output the lines go to, given the clock they are said at. */
  readonly outputAt: (now: () => number) => Output;
  readonly mode?: 'text' | 'json';
  readonly progressSeconds?: ProgressFeed['progressSeconds'];
  /** Called after each item, with the output. */
  readonly afterItem?: (done: number, output: Output) => void;
}

/** Runs the 283 items through the feed a command makes. */
function drive({ outputAt, mode = 'text', progressSeconds = SECONDS, afterItem }: Drive): void {
  let at = 0;
  const now = (): number => at;
  const output = outputAt(now);
  const phase = openPhase(commandProgressFeed(output, mode, progressSeconds, { now, stamp: () => STAMP }), 'writes', TOTAL);
  for (let done = 1; done <= TOTAL; done += 1) {
    at += ITEM_MS;
    phase.advance(done);
    afterItem?.(done, output);
  }
  phase.end({ done: TOTAL, refused: 1 });
}

/** The chunks the text output writes for `options`, each beside its moment. */
function piped(options: Omit<Drive, 'outputAt' | 'mode'> = {}): readonly (readonly [number, string])[] {
  const written: (readonly [number, string])[] = [];
  drive({
    ...options,
    outputAt: (now) => createTextOutput({ verbosity: 0, stream: { write: (chunk) => written.push([now(), chunk]) } }),
  });
  return written;
}

/** The events and `info` lines a json run hands its output. */
function jsonRun(progressSeconds: ProgressFeed['progressSeconds'] = SECONDS): { readonly events: readonly CliEvent[]; readonly said: readonly string[] } {
  const events: CliEvent[] = [];
  const said: string[] = [];
  drive({
    mode: 'json',
    progressSeconds,
    outputAt: () => ({
      ...sinkOutput({ event: (event) => events.push(event), info: (line) => said.push(line) }),
      say: ({ summary }) => said.push(summary),
    }),
  });
  return { events, said };
}

/** The step and the end line's count of the row at `index`. */
function stepAt(index: number): Readonly<Record<string, unknown>> {
  if (index === 0) return { step: 'start' };
  return index === ROWS.length - 1
    ? { step: 'end', refused: 1 }
    : { step: 'progress' };
}

describe('a phase of 283 items', () => {
  test('piped text writes each line as a row of its own, at its moment', () => {
    expect(piped()).toEqual(ROWS.map(([at, , text]) => [at, `${text}\n`]));
  });

  test('control: progressSeconds false writes the start and end rows alone', () => {
    expect(piped({ progressSeconds: false })).toEqual([[0, 'writing fields: 283\n'], [707_500, 'writing fields: 283/283, 1 refused, 11m 47s\n']]);
  });

  test('an output with no say gets the same lines through info', () => {
    const lines: string[] = [];
    drive({ outputAt: () => sinkOutput({ info: (line) => lines.push(line) }) });

    expect(lines).toEqual(ROWS.map(([, , text]) => text));
  });

  test('json holds one progress event per line, with the injected stamp, and says nothing', () => {
    const { events, said } = jsonRun();

    expect(events).toEqual(ROWS.map(([elapsedMs, done, summary], index) => ({
      type: 'event',
      name: 'progress',
      summary,
      data: { phase: 'writes', done, total: TOTAL, elapsedMs, ...stepAt(index) },
      ts: '2026-10-08T12:00:00.000Z',
    })));
    expect(said).toEqual([]);
  });

  test('an output that redraws hears one live id, settled by the last line and by no other', () => {
    const heard: Message[] = [];
    drive({ outputAt: () => ({ ...sinkOutput({}), say: (message) => heard.push(message) }) });

    expect(heard.map(({ summary }) => summary)).toEqual(ROWS.map(([, , text]) => text));
    expect(new Set(heard.map(({ live }) => live))).toEqual(new Set(['board.writes']));
    expect(heard.map(({ settled }) => settled === true)).toEqual(ROWS.map((_, index) => index === ROWS.length - 1));
  });

  test('a retry in the middle of it is one more row in piped text, and moves no other', () => {
    const rows = piped({
      afterItem: (done, output) => {
        if (done === 100) retryReporter(output, 'text')(NOTICE);
      },
    });

    expect(rows[5]).toEqual([250_000, 'retrying #725 (1 of 3): operation timed out\n']);
    expect(rows.filter((_, index) => index !== 5)).toEqual([...piped()]);
  });
});
