/**
 * What happens when something throws in the seat: the terminal is put back,
 * and the host goes on without side quests until its next wait.
 */
import type { Clock } from './clock.js';
import type { Surface } from '../surface/surface.js';

/** What a fault touches. */
export interface FaultParts {
  readonly surface: Pick<Surface, 'restore'>;
  /** Prints a line. */
  readonly say: (line: string) => void;
  /** Closes the menu, takes the quest off the screen and stops the timers. */
  readonly abandon: () => void;
}

/** Catches what throws. */
export interface Faults {
  /** Takes the error of something in the background. It has no caller to throw to, so the person reads of it. */
  fail(error: unknown): void;
  /** Runs something in the background. */
  guard(act: () => void): void;
  /** Runs a call of the host's, whose error is the host's to see. */
  attempt(act: () => void): void;
  /** As {@link Faults.attempt}, for a call that answers later. */
  attemptAsync<T>(act: () => Promise<T>): Promise<T>;
  /** Whether a fault has turned the seat off. */
  isOff(): boolean;
  /** A wait begins, so the seat is on again. */
  reset(): void;
}

/**
 * Makes the catcher of a seat's faults.
 *
 * @param parts - What a fault touches.
 * @returns The catcher. Once a fault was told of, the ones after it are not, until {@link Faults.reset}.
 */
export function createFaults({ surface, say, abandon }: FaultParts): Faults {
  let isOff = false;

  const shutDown = (): void => {
    isOff = true;
    try {
      abandon();
    } finally {
      surface.restore();
    }
  };
  const fail = (error: unknown): void => {
    if (isOff) return;
    shutDown();
    const reason = error instanceof Error
      ? error.message
      : String(error);
    say(`side quests are off: ${reason}`);
  };

  return {
    fail,
    guard(act: () => void): void {
      try {
        act();
      } catch (error) {
        fail(error);
      }
    },
    attempt(act: () => void): void {
      try {
        act();
      } catch (error) {
        shutDown();
        throw error;
      }
    },
    async attemptAsync<T>(act: () => Promise<T>): Promise<T> {
      try {
        return await act();
      } catch (error) {
        shutDown();
        throw error;
      }
    },
    isOff: () => isOff,
    reset(): void { isOff = false; },
  };
}

/** A clock whose timers never throw: what one throws goes to the seat's faults. */
export function guardClock(clock: Clock, guard: Faults['guard']): Clock {
  return {
    now: () => clock.now(),
    setTimeout: (run, ms) => clock.setTimeout(() => guard(run), ms),
  };
}
