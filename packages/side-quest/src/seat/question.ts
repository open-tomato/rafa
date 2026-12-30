/**
 * A question the seat asks itself, answered with one key. It gets the keys
 * that are nobody else's: those of a quest, of the menu, and Ctrl+C never
 * reach it.
 */
import { takeKey } from './keys.js';

/** Asks the seat's own questions, one at a time. */
export interface KeyQuestion {
  /**
   * Prints a question and waits for the key that answers it.
   *
   * @param line - The question, with its keys.
   * @param read - What a key answers; `undefined` for a key that answers nothing, and the next one is read.
   * @param signal - Takes the question back. One that was taken back before it is asked is not printed.
   * @param after - The question is printed once this has resolved, and not at all when it is settled by then. Its keys count from the call on.
   * @returns The answer, or `undefined` once the question was taken back.
   */
  ask<A>(line: string, read: (key: string) => A | undefined, signal: AbortSignal, after?: Promise<void>): Promise<A | undefined>;
  /** Takes keys typed on the main thread. With no question open they are dropped. */
  push(keys: Uint8Array): void;
}

/**
 * Makes what asks the seat's own questions.
 *
 * @param say - Prints a line on the normal screen.
 * @returns The asker, with no question open.
 */
export function createKeyQuestion(say: (line: string) => void): KeyQuestion {
  /** Gives the open question a key; `undefined` while none is open. */
  let give: ((key: string) => void) | undefined;

  return {
    ask<A>(line: string, read: (key: string) => A | undefined, signal: AbortSignal, after?: Promise<void>): Promise<A | undefined> {
      if (signal.aborted) return Promise.resolve(undefined);
      const { promise, resolve, reject } = Promise.withResolvers<A | undefined>();
      const giveThis = (key: string): void => {
        const answer = read(key);
        if (answer !== undefined) settle(answer);
      };
      const settle = (answer: A | undefined): void => {
        if (give === giveThis) give = undefined;
        resolve(answer);
      };
      signal.addEventListener('abort', () => settle(undefined), { once: true });
      if (after === undefined) say(line);
      else after.then(() => { if (give === giveThis) say(line); }).catch(reject);
      give = giveThis;
      return promise;
    },
    push(keys: Uint8Array): void {
      let rest = keys;
      // The keys after the one that answers belong to nobody.
      while (give !== undefined) {
        const taken = rest.length === 0
          ? undefined
          : takeKey(rest);
        if (taken === undefined) return;
        rest = rest.subarray(taken.length);
        give(taken.key);
      }
    },
  };
}
