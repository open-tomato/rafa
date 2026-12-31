/**
 * The last call: a contract quest is told once that its wait is about to
 * end. A plain program reads no event, so the strip says it instead.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { WaitInfo, WaitState } from './wait.js';
import type { HostEvent } from '../contract/events.js';

import { lastCallLeft, timeLeft } from './wait.js';

/** What the last call is made from. */
export interface LastCallParts {
  readonly clock: Clock;
  readonly options: Pick<SeatOptions, 'lastCallMs'>;
  /** The wait as it stands now; `undefined` before the first one. */
  readonly wait: () => WaitState | undefined;
  /** Sends the live quest an event. With none live it goes nowhere. */
  readonly send: (event: HostEvent) => void;
}

/** Tells the live quest that the wait is about to end. */
export interface LastCall {
  /** A wait began: the live quest is told when `lastCallMs` is left, or now when there is less. */
  arm(): void;
  /** Another quest was launched, which has been told nothing yet. */
  launched(): void;
  /** Tells nobody any more, until {@link LastCall.arm}. */
  stop(): void;
}

/**
 * Makes the last call of a seat.
 *
 * @param parts - The limit, the wait, and who is told.
 * @returns The last call, not armed.
 */
export function createLastCall({ clock, options, wait, send }: LastCallParts): LastCall {
  /** The wait the live quest was told of. */
  let told: WaitInfo | undefined;
  let stopTimer = (): void => undefined;

  const tell = (): void => {
    const now = wait();
    if (now === undefined || now.info === told) return;
    const remainingMs = timeLeft(now, clock.now());
    // Past the estimate nobody knows any more how much is left.
    if (remainingMs === undefined || remainingMs === 0) return;
    told = now.info;
    send({ event: 'last-call', run: now.info.run, remainingMs });
  };

  return {
    arm(): void {
      stopTimer();
      told = undefined;
      const now = wait();
      const remainingMs = now && timeLeft(now, clock.now());
      if (remainingMs !== undefined) stopTimer = clock.setTimeout(tell, remainingMs - options.lastCallMs);
    },
    launched(): void {
      told = undefined;
      const now = wait();
      if (now !== undefined && lastCallLeft(now, clock.now(), options.lastCallMs) !== undefined) tell();
    },
    stop: () => stopTimer(),
  };
}
