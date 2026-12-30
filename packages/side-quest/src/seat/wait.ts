/**
 * The wait a seat is in, as a value: what the host said of it, and what it
 * reported since. Pure; `seat.ts` keeps the one that counts now.
 */
import type { StripFacts } from './strip-text.js';
import type { HostEvent, WaitFacts } from '../contract/events.js';

import { PROTOCOL } from '../contract/events.js';

/** What the strip says once the host called `over`. */
const OVER_NOTICE = 'wait over · main thread working';

/** What the strip says once the host called `end`. */
const ENDED_NOTICE = 'wait is over';

const MINUTE_MS = 60_000;

/** What a host says of a wait it enters. */
export interface WaitInfo extends WaitFacts {
  /** The host's own id of the run, the same in a later process that goes on with it. */
  readonly run: string;
  /** What the host does after the wait, such as `if green, rafa pr merge 1812`. */
  readonly pending?: string;
  /** Whether a quest may change the repository or the system during this wait. */
  readonly changesSafe: boolean;
  /**
   * Told when the run has been silent for `silenceFactor` rhythms, each time
   * the seat brings the person back for it. Never told with no `rhythmMs`, or
   * with no terminal, where the seat does not watch the wait.
   */
  readonly onSilent?: () => void;
}

/** A wait that was begun. */
export interface WaitState {
  /** What the host said when it began. */
  readonly info: WaitInfo;
  /** When it began. */
  readonly startedAt: number;
  /** Whether the host said that it is over. */
  readonly isOver: boolean;
  /** Whether the host called `end`: it reports no more, and a quest that still runs is all there is left. */
  readonly isEnded: boolean;
  /** The last status; left out before the first one, and again once the wait is over. */
  readonly report?: { readonly summary: string; readonly at: number };
}

/** The wait at its start. */
export function startWait(info: WaitInfo, now: number): WaitState {
  return { info, startedAt: now, isOver: false, isEnded: false };
}

/** The wait after a status. */
export function withReport(wait: WaitState, summary: string, now: number): WaitState {
  return { ...wait, report: { summary, at: now } };
}

/** The wait after `over`. What was reported before belongs to the wait, so it is not kept. */
export function withOver({ info, startedAt, isEnded }: WaitState): WaitState {
  return { info, startedAt, isOver: true, isEnded };
}

/** The wait after `end`, which is over too. */
export function withEnd(wait: WaitState): WaitState {
  return { ...withOver(wait), isEnded: true };
}

/** The time left of the wait, never under 0; `undefined` with no estimate, or once it is over. */
export function timeLeft({ info, startedAt, isOver }: WaitState, now: number): number | undefined {
  return info.expectedMs === undefined || isOver
    ? undefined
    : Math.max(0, startedAt + info.expectedMs - now);
}

/** The time left of the wait once its last call has come; `undefined` before that, and once the estimate has passed. */
export function lastCallLeft(wait: WaitState, now: number, lastCallMs: number): number | undefined {
  const leftMs = timeLeft(wait, now);
  return leftMs === undefined || leftMs === 0 || leftMs > lastCallMs
    ? undefined
    : leftMs;
}

/** The strip's words for a wait that is about to end. Under a minute reads as one, since 0 would say that it is over. */
export function lastCallNote(leftMs: number): string {
  return `about ${Math.max(1, Math.round(leftMs / MINUTE_MS))} min left`;
}

/** What is said of a quest that is busy when the host has ended. */
export function finishingNotice(name: string): string {
  return `finishing: ${name}`;
}

/** What the strip shows of the wait. */
export function waitStrip({ info, startedAt, isOver, isEnded, report }: WaitState, now: number, chord: string): StripFacts {
  const { label, expectedMs } = info;
  if (isOver) {
    const notice = isEnded
      ? ENDED_NOTICE
      : [OVER_NOTICE, report?.summary].filter((part) => part !== undefined).join(' · ');
    return { label, elapsedMs: now - startedAt, notice, chord };
  }
  return {
    label,
    ...(report !== undefined && { summary: report.summary, sinceReportMs: now - report.at }),
    elapsedMs: now - startedAt,
    ...(expectedMs !== undefined && { expectedMs }),
    chord,
  };
}

/** The event that opens a quest in this wait. */
export function startEvent({ info }: WaitState, stateFile: string, resumed: boolean): HostEvent {
  const { run, label, expectedMs, rhythmMs, pending } = info;
  return {
    event: 'start',
    protocol: PROTOCOL,
    run,
    wait: {
      label,
      ...(expectedMs !== undefined && { expectedMs }),
      ...(rhythmMs !== undefined && { rhythmMs }),
    },
    ...(pending !== undefined && { pending }),
    stateFile,
    resumed,
  };
}
