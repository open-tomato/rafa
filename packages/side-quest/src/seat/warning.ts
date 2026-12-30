/**
 * The warning before a question takes the window: a countdown, and then a
 * limited wait for a quest that says it is busy. It never stops a quest.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { Stage, Warning } from './stage.js';

import { formatSpan } from '../return/format.js';

const SECOND_MS = 1_000;

/** What the warning is made from. */
export interface WarnerParts {
  readonly clock: Clock;
  readonly options: Pick<SeatOptions, 'busyLimitMs' | 'countdownMs'>;
  readonly stage: Pick<Stage, 'cover' | 'isBusy' | 'isShown' | 'redraw' | 'send'>;
  /** The chord as the person reads it. */
  readonly chord: string;
  /** Closes the menu, or what it led to. */
  readonly closePrompt: () => void;
  readonly say: (line: string) => void;
}

/** Warns the person, and the quest on the screen. */
export interface Warner {
  /**
   * Warns of a question of a run.
   *
   * @returns `true` once the quest is off the screen and the menu is closed; `false` when the warning was called off.
   */
  warn(run: string, reason: string): Promise<boolean>;
  /** What the warning says now; `undefined` while there is none. */
  current(): Warning | undefined;
  /** Ends the countdown, or the wait for a busy quest. Answers whether there was one. */
  hurry(): boolean;
  /** Takes the warning back: nothing is hidden, and the quest on the screen is told to go on. It does nothing with no warning. */
  callOff(): void;
  /** Ends the wait for a busy quest alone, once it is not busy any more. */
  idle(): void;
}

/** One part of the warning: the countdown, or the wait for a busy quest. */
interface Part {
  readonly dueAt: number;
  readonly text: (left: string) => string;
  /** Whether a quest that goes idle ends it. */
  readonly endsWhenIdle: boolean;
  readonly finish: () => void;
  readonly stopTimer: () => void;
}

const countdownText = (left: string): string => `main thread needs you · switching in ${left}`;
const busyText = (left: string): string => `main thread needs you · quest is busy, ${left} at most`;

/** A time left in whole seconds, the one that has begun counted, so that 0s is read only when the time is up. */
function secondsLeft(ms: number): string {
  return formatSpan(Math.ceil(ms / SECOND_MS) * SECOND_MS);
}

/**
 * Makes the warner of a seat.
 *
 * @param parts - The limits, and what the warning is shown on.
 * @returns The warner. It gives one warning at a time.
 */
export function createWarner(parts: WarnerParts): Warner {
  const { clock, options, stage, chord } = parts;
  let part: Part | undefined;
  let question = { run: '', reason: '' };
  /** Settles the warning. */
  let answer: (isSwitched: boolean) => void = () => undefined;

  const describe = ({ dueAt, text }: Part): Warning => {
    // A timer that runs late leaves no time under 0.
    const inMs = Math.max(0, dueAt - clock.now());
    return {
      notice: `${text(secondsLeft(inMs))} · ${chord} = now`,
      pause: { event: 'pause', ...question, inMs },
    };
  };

  const start = (ms: number, text: Part['text'], endsWhenIdle: boolean, next: () => void): Warning => {
    const finish = (): void => {
      stopTimer();
      part = undefined;
      next();
    };
    const stopTimer = clock.setTimeout(finish, ms);
    const begun: Part = { dueAt: clock.now() + ms, text, endsWhenIdle, finish, stopTimer };
    part = begun;
    stage.redraw();
    return describe(begun);
  };

  return {
    current: () => part && describe(part),
    warn(run: string, reason: string): Promise<boolean> {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      answer = resolve;
      const leave = (): void => {
        try {
          parts.closePrompt();
          stage.cover();
        } finally {
          // Whatever the screen does, the question is asked.
          resolve(true);
        }
      };
      question = { run, reason };
      const warning = start(options.countdownMs, countdownText, false, () => {
        if (stage.isBusy()) start(options.busyLimitMs, busyText, true, leave);
        else leave();
      });
      // Under the menu there is no strip to read it on, and no quest on the screen to tell.
      if (stage.isShown()) stage.send(warning.pause);
      else parts.say(warning.notice);
      return promise;
    },
    hurry(): boolean {
      if (part === undefined) return false;
      part.finish();
      return true;
    },
    callOff(): void {
      if (part === undefined) return;
      part.stopTimer();
      part = undefined;
      if (stage.isShown()) stage.send({ event: 'resume', run: question.run });
      stage.redraw();
      answer(false);
    },
    idle(): void {
      if (part?.endsWhenIdle === true) part.finish();
    },
  };
}
