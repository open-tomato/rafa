/**
 * The silence check. A run that hangs cannot say so, so the seat brings the
 * person back by itself once the host has been silent for too long.
 *
 * Anything the host calls counts as a word of it: a status, a question, the
 * end of the wait and the start of the next one. A word takes back what the
 * silence has started.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { PullBacks } from './pull-back.js';
import type { KeyQuestion } from './question.js';
import type { OrderedStore } from './run-record.js';
import type { Stage } from './stage.js';
import type { WaitInfo } from './wait.js';
import type { Warner } from './warning.js';

import { formatSpan } from '../return/format.js';

import { entryId } from './pull-back.js';

/** The key of the silence question within a run. */
const SILENT_KEY = 'silent';

/** What the entry says. The length of the silence is left to the return cell, since it grows. */
const SILENT_REASON = 'run silent';

/** Printed when the host speaks again before the person has answered. */
const HEARD_LINE = 'the run reports again';

/** What the silence check is made from. */
export interface SilenceParts {
  readonly clock: Clock;
  readonly options: Pick<SeatOptions, 'silenceFactor'>;
  readonly records: Pick<OrderedStore, 'write'>;
  readonly pullBacks: Pick<PullBacks, 'call' | 'isOpen'>;
  readonly question: Pick<KeyQuestion, 'ask'>;
  readonly warner: Pick<Warner, 'callOff'>;
  readonly stage: Pick<Stage, 'isShown' | 'live' | 'show'>;
  /** Whether the window has room for a quest. */
  readonly hasRoom: () => boolean;
  readonly say: (line: string) => void;
  /** Takes the error of something nobody waits for. */
  readonly fail: (error: unknown) => void;
}

/** Watches for a run that says nothing. */
export interface SilenceCheck {
  /** A wait begins. With no `rhythmMs` its silence means nothing, and is not checked. */
  watch(info: WaitInfo): void;
  /** The host said something: what the silence has started is taken back, its entry is closed, and the check starts afresh. */
  heard(): void;
  /** Runs a question of the host's, a word too. The check is off until it has settled, and starts afresh then. */
  during<T>(call: () => Promise<T>): Promise<T>;
  /** Ends the check until the next wait. A silence question that is open stays open. */
  stop(): void;
}

/** What the person chose; `undefined` when the question was taken back. */
type Answer = 'back' | 'wait' | undefined;

/** The host's own function must not cost the person the question. */
function tellHost({ onSilent }: WaitInfo, say: (line: string) => void): void {
  try {
    onSilent?.();
  } catch {
    say('the host\'s onSilent failed');
  }
}

/**
 * Makes the silence check of a seat.
 *
 * @param parts - The limit, and how the person is asked.
 * @returns The check, watching nothing.
 */
export function createSilenceCheck(parts: SilenceParts): SilenceCheck {
  const { clock, options, records, pullBacks, question, warner, stage, say, fail } = parts;
  /** The last wait that began, also after {@link SilenceCheck.stop}: its entry can still be closed. */
  let info: WaitInfo | undefined;
  let isWatching = false;
  let heardAt = 0;
  /** Whether the store may hold the run's entry, which an earlier process can have left there. */
  let mayHaveEntry = false;
  /** Takes the open silence question back; `undefined` while there is none. */
  let taking: AbortController | undefined;
  let stopTimer = (): void => undefined;

  /** Counts from now. While any pull-back is open the check waits for it to settle. */
  const restart = (): void => {
    stopTimer();
    const limitMs = (info?.rhythmMs ?? 0) * options.silenceFactor;
    if (!isWatching || !(limitMs > 0) || pullBacks.isOpen()) return;
    stopTimer = clock.setTimeout(() => { raise().catch(fail); }, limitMs);
  };

  const ask = (takenBack: AbortSignal) => async (signal: AbortSignal): Promise<Answer> => {
    const quest = parts.hasRoom()
      ? stage.live()
      : undefined;
    const back = quest === undefined
      ? ''
      : ` · r back to ${quest.name}`;
    const answer = await question.ask(`the run is silent: k keep waiting${back}`, (key): Answer => {
      if (key === 'k') return 'wait';
      return key === 'r' && quest !== undefined && stage.live() === quest
        ? 'back'
        : undefined;
    }, AbortSignal.any([signal, takenBack]));
    if (answer === 'back') stage.show();
    return answer;
  };

  const raise = async (): Promise<void> => {
    if (info === undefined) return;
    const mine = new AbortController();
    taking = mine;
    mayHaveEntry = true;
    const asked = pullBacks.call<Answer>({ key: SILENT_KEY, reason: SILENT_REASON, ask: ask(mine.signal) }, {
      waiting: () => `${SILENT_REASON} for ${formatSpan(clock.now() - heardAt)}`,
      ifCalledOff: undefined,
    });
    tellHost(info, say);
    try {
      const { kind } = await asked;
      // Nobody was there, or the person set it aside: only a word of the host's starts the check again.
      if (kind !== 'answered' && !mine.signal.aborted) return;
    } finally {
      taking = undefined;
    }
    restart();
  };

  const takeBack = (): void => {
    if (taking === undefined || taking.signal.aborted) return;
    taking.abort();
    warner.callOff();
    // On the strip it is enough that the warning goes.
    if (!stage.isShown()) say(HEARD_LINE);
  };

  const closeEntry = (): void => {
    if (info === undefined || !mayHaveEntry) return;
    const id = entryId(info.run, SILENT_KEY);
    mayHaveEntry = false;
    records.write((store) => store.deleteEntry(id));
  };

  const heard = (): void => {
    heardAt = clock.now();
    takeBack();
    closeEntry();
    restart();
  };

  return {
    watch(next: WaitInfo): void {
      takeBack();
      info = next;
      isWatching = true;
      mayHaveEntry = true;
      heardAt = clock.now();
      restart();
    },
    heard,
    async during<T>(call: () => Promise<T>): Promise<T> {
      heard();
      stopTimer();
      try {
        return await call();
      } finally {
        heardAt = clock.now();
        restart();
      }
    },
    stop(): void {
      isWatching = false;
      stopTimer();
    },
  };
}
