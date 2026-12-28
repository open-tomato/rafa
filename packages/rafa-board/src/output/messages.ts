/**
 * What the board package says while it works: one function per message,
 * each answering the typed message to hand to `sayTo`. The words are in
 * `messages.en.ts`.
 *
 * | Message | Said by | On a terminal |
 * |---|---|---|
 * | {@link boardProgress} | `../board/project/progress.ts` | one row per phase, redrawn, which the end line settles |
 * | {@link boardRetry} | `../board/project/project-runner.ts` | a row of its own, above the live ones |
 *
 * Both keep the name of the json event they are reported as, `progress`
 * and `retry`, and hold its data. In json mode their callers emit that
 * event themselves, so neither message is marked `event`.
 *
 * A message's `summary` is its line as plain text. English is the only
 * language {@link words} is given, so it is English in every output
 * language.
 */
import type { ProgressEventData, ProgressLine } from '../board/project/progress.js';
import type { RetryNotice } from '../board/project/retry.js';
import type { Line, LinePart, Message } from '@open-tomato/rafa/ports';

import { createTranslator, line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words. */
const words = createTranslator(MESSAGES_EN);

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

/** Elapsed milliseconds as the lines spell them: `40s`, `6m 40s`, `1h 2m 5s`. */
export function formatElapsed(elapsedMs: number): string {
  const seconds = Math.floor(Math.max(0, elapsedMs) / MS_PER_SECOND);
  const hours = Math.floor(seconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const rest = seconds % SECONDS_PER_MINUTE;
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m ${String(rest)}s`;
  if (minutes > 0) return `${String(minutes)}m ${String(rest)}s`;
  return `${String(rest)}s`;
}

/** The line of a pause of `waitMs`, the seconds rounded up. */
export function pauseLine(waitMs: number): Line {
  return line(words('progress.wait', { seconds: Math.ceil(Math.max(0, waitMs) / MS_PER_SECOND) }));
}

/** The line one step of a phase draws, from its data alone. */
export function progressDrawn(data: ProgressEventData): Line {
  const { step, done, total, refused = 0, waitMs = 0 } = data;
  const slots = { phase: plainLine(line(words(`progress.${data.phase}`))), total };
  const elapsed = marked('time', formatElapsed(data.elapsedMs));
  switch (step) {
    case 'start': return line(words('progress.start', slots));
    case 'progress': return line(words('progress.progress', { ...slots, done, elapsed }));
    case 'end': return line(words('progress.end', { ...slots, done, refused, elapsed }));
    case 'wait': return pauseLine(waitMs);
  }
}

/**
 * One line of a phase of the project's work. The lines of a phase share
 * one `live` id, so each takes the place of the one before it where an
 * output can redraw, a pause's line included, and the end line stays.
 */
export function boardProgress(progress: ProgressLine): Message<'progress', ProgressEventData> {
  const { text: summary, data } = progress;
  const message = { name: 'progress', data, summary, text: () => progressDrawn(data), live: `board.${data.phase}` } as const;
  return data.step === 'end'
    ? { ...message, settled: true }
    : message;
}

/** The data of a retry, as its message and its json event hold it. */
export type RetryEventData = {
  readonly attempt: number;
  readonly of: number;
  readonly reason: string;
  readonly subject: string;
  /** The issue the call was about, or null when it names none. */
  readonly number: number | null;
  /** The wait ahead of the retry, in milliseconds. */
  readonly waitMs: number;
};

/** A call of the project's that failed on the network is about to be sent again. */
export function boardRetry(notice: RetryNotice): Message<'retry', RetryEventData> {
  const { attempt, of, reason, subject, number, waitMs } = notice;
  const named: LinePart = number === undefined
    ? { text: subject }
    : { text: subject, mark: 'issue', tone: 'issue' };
  const drawn = line(words('retry', { subject: named, attempt, of, reason }));
  return {
    name: 'retry',
    data: { attempt, of, reason, subject, number: number ?? null, waitMs },
    summary: plainLine(drawn),
    text: () => drawn,
  };
}
