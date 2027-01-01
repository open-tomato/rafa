/**
 * The time on the loop's milestones: a task's start and end, a check's
 * verdict, the start and the verdict of the wait for CI, the pull request
 * that was opened, and the halt. No other line of the loop has one.
 *
 * ## The clock
 *
 * The run hands its clock and its `output.timestamps` over when it starts
 * ({@link startRunClock}) and takes them back when it ends
 * ({@link clearRunClock}). They are held here, as `start/stamp.ts` holds a
 * run's plan stub. With none held every function here answers what it was
 * given, so a command or a test that calls the loop's functions outside a
 * run prints no time.
 *
 * ## How a time is spelled
 *
 * Under `time` a milestone opens with `14:05:09`, and the run's first line
 * alone opens with the date ({@link opensRun}). Under `datetime` each
 * milestone opens with `2026-12-28 14:05:09`, and the first line has
 * nothing added. Both are in the machine's own time zone.
 *
 * ## Where a time is not
 *
 * A message's time is in its `text` alone, which only an output that draws
 * for a person reads. Its `summary` and `data` hold none, so json and the
 * events tell the time by `ts`. A `warn` or `error` line is one string for
 * every output, so {@link milestoneText} adds the time in text mode alone.
 * Being a string it carries no mark: a terminal draws that time as it draws
 * the rest of the line, where a message's time is grey.
 */
import type { OutputTimestamps } from '@open-tomato/rafa/core/config/sections';
import type { Line, Message } from '@open-tomato/rafa/ports';

import { activeOutputMode, line, marked, messageLines, plainLine } from '@open-tomato/rafa/core/output';

/** What a run's times are read from, and how they are spelled. */
export interface RunClock {
  /** The time now. */
  readonly now: () => Date;
  /** The run's `output.timestamps`. */
  readonly timestamps: OutputTimestamps;
}

/** The clock of the run that is on, or null when none is. */
let clock: RunClock | null = null;

/** Whether the run's first line is still to come, and with it the date. */
let dateDue = false;

/** `value` in two digits. */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/** `at` as `2026-12-28`. */
function dateOf(at: Date): string {
  return `${String(at.getFullYear())}-${twoDigits(at.getMonth() + 1)}-${twoDigits(at.getDate())}`;
}

/** `at` as `14:05:09`. */
function timeOf(at: Date): string {
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map(twoDigits).join(':');
}

/** What a milestone said now opens with, or null outside a run. */
function stampNow(): string | null {
  if (clock === null) return null;
  const at = clock.now();
  return clock.timestamps === 'datetime'
    ? `${dateOf(at)} ${timeOf(at)}`
    : timeOf(at);
}

/** `row` behind `stamp`, marked as a time. */
function stamped(stamp: string, row: Line): Line {
  return line(marked('time', stamp), ' ', row.parts);
}

/** `message` with `stamp` in front of the first row that has words. One that draws no words is drawn as it is. */
function withStamp<M extends Message>(message: M, stamp: string): M {
  const text = (): readonly Line[] => {
    const rows = messageLines(message);
    const first = rows.findIndex((row) => plainLine(row).trim() !== '');
    return rows.map((row, index) => index === first
      ? stamped(stamp, row)
      : row);
  };
  return { ...message, text };
}

/**
 * Starts the run's clock: from here on each milestone has a time, and under
 * `time` the next line said through {@link opensRun} has the date.
 */
export function startRunClock(started: RunClock): void {
  clock = started;
  dateDue = started.timestamps === 'time';
}

/** Ends the run's clock: no line has a time any more. */
export function clearRunClock(): void {
  clock = null;
  dateDue = false;
}

/**
 * `message` as the run's first line: under `time` it opens with the date,
 * once a run. Every message that may be the first is handed through here,
 * and only the one that comes first is changed.
 */
export function opensRun<M extends Message>(message: M): M {
  if (clock === null || !dateDue) return message;
  dateDue = false;
  return withStamp(message, dateOf(clock.now()));
}

/** `message` as a milestone, with the time it is called at. Its `summary` and `data` stay as they are. */
export function milestone<M extends Message>(message: M): M {
  const stamp = stampNow();
  return stamp === null
    ? message
    : withStamp(message, stamp);
}

/** `row` as a milestone, for the last row of a live line, which only a terminal shows (`settleLive` in `live.ts`). */
export function milestoneRow(row: Line): Line {
  const stamp = stampNow();
  return stamp === null
    ? row
    : stamped(stamp, row);
}

/**
 * `text` as a milestone said with `error` or `warn`, or as the message a
 * run ends with: the time goes in front of its first line with words, in
 * text mode alone. In json and events mode it is answered unchanged.
 */
export function milestoneText(text: string): string {
  const stamp = activeOutputMode() === 'text'
    ? stampNow()
    : null;
  return stamp === null
    ? text
    : text.replace(/^(?=.*\S)/mu, `${stamp} `);
}
