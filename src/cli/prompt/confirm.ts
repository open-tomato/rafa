/**
 * The `confirm` prompt: a yes or a no, taken from one key in raw mode.
 *
 * The prompt writes the question once and reads {@link Key}s until one
 * answers:
 *
 *   - `y` answers true and `n` answers false, in either case;
 *   - `enter` answers `initial`, and false when there is none;
 *   - `escape` answers `null`: the person declined to answer;
 *   - `ctrl-c` throws a {@link CommandExit} with
 *     {@link INTERRUPT_EXIT_CODE}, since in raw mode Ctrl-C is a key and
 *     not a signal;
 *   - every other key is ignored.
 *
 * A key source that ends before one of them answers `null`.
 *
 * The question is written as it stands, with no `? ` ahead of it as the
 * other prompts have, so `Merge? [y/N] ` reads as it does through the line
 * prompter. The answer, {@link YES_TEXT} or {@link NO_TEXT}, and a line
 * break follow it, and the line break alone when the answer is `null`.
 * Nothing is redrawn and no erase code is written, so the prompt reads on
 * a terminal that can only append.
 *
 * The prompt runs inside {@link rawSession}, so raw mode is switched off
 * however it ends, and with no terminal it refuses before reading a key.
 *
 * `packages/rafa/src/core/command/confirm.ts` is another file: the line
 * prompter, which reads a line typed and needs no raw mode.
 */
import type { Key, NoTerminalOptions, Terminal } from './terminal.js';

import { CommandExit } from '@open-tomato/rafa/core/command';

import { INTERRUPT_EXIT_CODE, processTerminal, rawSession, stdinKeys } from './terminal.js';

/** The key that answers yes, and what the prompt writes for a yes. */
export const YES_TEXT = 'y';

/** The key that answers no, and what the prompt writes for a no. */
export const NO_TEXT = 'n';

/** How a {@link confirm} prompt asks, and where it reads and writes. */
export interface ConfirmOptions extends NoTerminalOptions {
  /** The question, written as it stands: its `[y/N]` and the space after it are the caller's. */
  readonly message: string;
  /** What `enter` answers; false by default. */
  readonly initial?: boolean;
  /** The key source; {@link stdinKeys} by default. */
  readonly keys?: AsyncIterable<Key>;
  /** The terminal seam; {@link processTerminal} by default. */
  readonly terminal?: Terminal;
}

/** What `key` answers, or `undefined` when it answers nothing. */
function answerOf(key: Key, initial: boolean): boolean | null | undefined {
  if (key.name === 'escape') return null;
  if (key.name === 'enter') return initial;
  if (key.name !== 'char') return undefined;
  const letter = key.char.toLowerCase();
  if (letter === YES_TEXT) return true;
  return letter === NO_TEXT
    ? false
    : undefined;
}

/** Reads keys until one answers; see the module note. */
async function readConfirm(options: ConfirmOptions, keys: AsyncIterable<Key>, terminal: Terminal): Promise<boolean | null> {
  terminal.write(options.message);
  for await (const key of keys) {
    if (key.name === 'ctrl-c') throw new CommandExit(INTERRUPT_EXIT_CODE);
    const answer = answerOf(key, options.initial ?? false);
    if (answer === undefined) continue;
    if (answer === null) break;
    const written = answer
      ? YES_TEXT
      : NO_TEXT;
    terminal.write(`${written}\n`);
    return answer;
  }
  terminal.write('\n');
  return null;
}

/**
 * Asks for a yes or a no; answers it, or `null` on `escape` or when the
 * keys end. Throws a {@link CommandExit} on `ctrl-c`, and refuses when
 * standard input is not a terminal; see the module note.
 */
export async function confirm(options: ConfirmOptions): Promise<boolean | null> {
  const terminal = options.terminal ?? processTerminal();
  const refusal: NoTerminalOptions = options.instead === undefined
    ? {}
    : { instead: options.instead };
  return rawSession(terminal, async () => readConfirm(options, options.keys ?? stdinKeys(), terminal), refusal);
}
