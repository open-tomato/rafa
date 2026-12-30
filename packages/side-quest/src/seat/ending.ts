/**
 * The end of the host with a quest still there: what the person is asked,
 * what happens when nobody answers, and what is waited for.
 *
 * A quest that says it is busy is on the screen until it is done, however
 * long that takes. For any other the person chooses: keep going, stop and
 * save, or close. Then the quests that had to wait for the end of the wait
 * are offered, once.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { EndRequest } from './quest-session.js';
import type { KeyQuestion } from './question.js';
import type { Stage } from './stage.js';
import type { PickerList } from '../picker/list.js';
import type { QuestRecord } from '../picker/records.js';

import { ESC_KEY } from './keys.js';
import { heldLines, pickedBy } from './menu.js';
import { finishingNotice } from './wait.js';

/** What the end of the host is made from. */
export interface EndingParts {
  readonly clock: Clock;
  readonly options: Pick<SeatOptions, 'afkTtlMs' | 'graceMs'>;
  readonly stage: Pick<Stage, 'finish' | 'hasProcess' | 'isAway' | 'isLiveBusy' | 'live' | 'open' | 'show' | 'toMain'>;
  readonly question: Pick<KeyQuestion, 'ask'>;
  /** Reads the quests on offer. */
  readonly load: () => Promise<PickerList>;
  /** Whether the window has room for a quest. */
  readonly hasRoom: () => boolean;
  /** Whether a fault has turned the seat off: nothing is drawn, and no key comes. */
  readonly isOff: () => boolean;
  /** Whether the last question was released and nothing was typed since. */
  readonly isNobodyThere: () => boolean;
  /** Called when a question asked here found nobody. */
  readonly onNobody: () => void;
  /** Closes the menu. */
  readonly closePrompt: () => void;
  readonly say: (...lines: readonly string[]) => void;
  /** Takes the error of something the end does not depend on. */
  readonly fail: (error: unknown) => void;
}

/** Sees the quests through once the host is done. */
export interface Ending {
  /**
   * Resolves once no quest runs any more. The main thread has the window by
   * then, and when this is called.
   *
   * @param cell - Resolves once the return cell is printed. What is asked is printed under it, and its keys count from the call on.
   */
  run(cell: Promise<void>): Promise<void>;
  /** Something changed on the stage, or the seat was turned off. */
  changed(): void;
}

/** What the person can choose for the quest that still runs. */
const CHOICES: ReadonlyMap<string, EndRequest | 'keep'> = new Map([['k', 'keep'], ['s', 'stop'], ['c', 'close']]);

const NOTHING = (): void => undefined;

/**
 * Makes what sees the quests through.
 *
 * @param parts - The stage, the question, and what is known of the person.
 * @returns The end, not begun.
 */
export function createEnding(parts: EndingParts): Ending {
  const { clock, options, stage, isOff, isNobodyThere } = parts;
  /** Looks again at what is waited for. */
  let check = NOTHING;

  const isGone = (): boolean => stage.live() === undefined;
  /** Whether the person left the quest for the main thread. A fault does the same, with nobody asking for it. */
  const isBackByChoice = (): boolean => !stage.isAway() && !isOff();

  /** Waits for something to come true, or for a time to pass. */
  const until = async (isTrue: () => boolean, limitMs?: number): Promise<void> => {
    if (isTrue()) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    const stopTimer = limitMs === undefined
      ? NOTHING
      : clock.setTimeout(resolve, limitMs);
    check = () => { if (isTrue()) resolve(); };
    await promise;
    stopTimer();
    check = NOTHING;
  };

  /** Asks with one key for `afkTtlMs`, or until the question means nothing any more. */
  const ask = async <A>(line: string, read: (key: string) => A | undefined, isPointless: () => boolean, after?: Promise<void>): Promise<A | undefined> => {
    const takenBack = new AbortController();
    const stopAfk = clock.setTimeout(() => {
      parts.onNobody();
      takenBack.abort();
    }, options.afkTtlMs);
    check = () => { if (isPointless()) takenBack.abort(); };
    try {
      return await parts.question.ask(line, read, takenBack.signal, after);
    } finally {
      stopAfk();
      check = NOTHING;
    }
  };

  /** Shows a quest until the person leaves it, it ends, or, when that is all it is shown for, it is not busy any more. */
  const letGoOn = async ({ name }: QuestRecord, isChosen: boolean): Promise<void> => {
    if (isOff()) parts.say(finishingNotice(name));
    else stage.show();
    if (isChosen) {
      await until(() => isGone() || isBackByChoice() || isOff());
      return;
    }
    await until(() => isGone() || isBackByChoice() || !stage.isLiveBusy());
    // One that is through with its work is about to end by itself, and then there is nothing to ask.
    if (!isOff()) await until(() => isGone() || isBackByChoice() || isOff() || stage.isLiveBusy(), options.graceMs);
  };

  /**
   * Sees the live quest to its end.
   *
   * @param cell - Resolves once the return cell is printed.
   * @param isKept - Whether the person has chosen already to go on with it.
   */
  const seeThrough = async (cell: Promise<void>, isKept: boolean = false): Promise<void> => {
    let isChosen = isKept;
    // The person who leaves a busy quest wants to be asked about it.
    let isBack = false;
    for (let quest = stage.live(); quest !== undefined; quest = stage.live()) {
      if (isChosen || (stage.isLiveBusy() && !isBack)) {
        await cell;
        await letGoOn(quest, isChosen);
        isChosen = false;
        isBack = isBackByChoice();
        continue;
      }
      isBack = false;
      if (stage.isAway()) {
        parts.closePrompt();
        await stage.toMain();
      }
      const choice = isOff() || isNobodyThere()
        ? 'stop'
        : await ask(`${quest.name} is open: k keep going · s stop and save · c close`, (key) => CHOICES.get(key), () => isGone() || isOff(), cell);
      isChosen = choice === 'keep';
      if (choice === 'stop' || choice === 'close') stage.finish(choice);
    }
    await until(() => !stage.hasProcess());
  };

  /** Offers what had to wait for the end of the wait. Nothing of it runs unless it is picked. */
  const offerHeld = async (cell: Promise<void>): Promise<void> => {
    const isUseless = (): boolean => isOff() || isNobodyThere() || !parts.hasRoom();
    if (isUseless()) return;
    const { afterThisWait } = await parts.load();
    if (afterThisWait.length === 0 || isUseless()) return;
    parts.say(...heldLines(afterThisWait));
    const picked = await ask('Esc skip', (key) => key === ESC_KEY
      ? 'none'
      : pickedBy(key, afterThisWait), isOff);
    if (picked === undefined || picked === 'none') return;
    await stage.open(picked);
    await seeThrough(cell, true);
  };

  return {
    async run(cell: Promise<void>): Promise<void> {
      await seeThrough(cell);
      await cell;
      await offerHeld(cell).catch(parts.fail);
    },
    changed: () => check(),
  };
}
