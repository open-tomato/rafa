/**
 * The no-echo prompt: one line typed or pasted in raw mode and never
 * shown, for the hub password and a pasted key of `rafa hub login`.
 *
 * The prompt writes the question once and nothing more until it ends, so
 * the screen shows neither a character nor how many there are. It reads
 * {@link Key}s until one ends it:
 *
 *   - a printable character is added to the answer, so a paste is taken
 *     whole, in one read or in several;
 *   - `backspace` removes the answer's last character (a code point, so an
 *     emoji goes whole), and does nothing on an empty answer;
 *   - `enter` answers what was typed, the empty string included: what an
 *     empty answer means is the caller's decision. A line break inside a
 *     paste is an `enter` too, so a key copied with its line's end is
 *     answered at once;
 *   - `escape` answers `null`: the person declined to answer;
 *   - `ctrl-c` throws a {@link CommandExit} with
 *     {@link INTERRUPT_EXIT_CODE}, since in raw mode Ctrl-C is a key and
 *     not a signal;
 *   - `up` and `down` are ignored.
 *
 * A key source that ends before `enter` or `escape` answers `null`, and an
 * answer typed in part is dropped with it. A line break is written after
 * an answer and after a `null`.
 *
 * The prompt runs inside {@link rawSession}, which switches raw mode on
 * before the question is written: raw mode is also what stops the terminal
 * itself from echoing. It is switched off however the prompt ends, and
 * with no terminal the prompt refuses before it reads a key.
 *
 * This is a function of its own and no question kind of the questionnaire
 * port: a secret never becomes an answer that port's callers may log.
 */
import type { Key, NoTerminalOptions, Terminal } from '../../cli/prompt/terminal.js';

import { CommandExit } from '@open-tomato/rafa/core/command';

import { INTERRUPT_EXIT_CODE, processTerminal, rawSession, stdinKeys } from '../../cli/prompt/terminal.js';

/** How an {@link askNoEcho} prompt asks, and where it reads and writes. */
export interface NoEchoOptions extends NoTerminalOptions {
  /** The question, such as `Password for ada:`. */
  readonly message: string;
  /** The key source; {@link stdinKeys} by default. */
  readonly keys?: AsyncIterable<Key>;
  /** The terminal seam; {@link processTerminal} by default. */
  readonly terminal?: Terminal;
}

/** Reads keys until one ends the prompt; see the module note. */
async function readNoEcho(message: string, keys: AsyncIterable<Key>, terminal: Terminal): Promise<string | null> {
  let typed: readonly string[] = [];
  terminal.write(`? ${message} `);
  for await (const key of keys) {
    if (key.name === 'ctrl-c') throw new CommandExit(INTERRUPT_EXIT_CODE);
    if (key.name === 'escape') break;
    if (key.name === 'enter') {
      terminal.write('\n');
      return typed.join('');
    }
    if (key.name === 'char') typed = [...typed, key.char];
    else if (key.name === 'backspace') typed = typed.slice(0, -1);
  }
  terminal.write('\n');
  return null;
}

/**
 * Asks for one line and shows nothing of it; answers it, or `null` on
 * `escape` or when the keys end. See the module note.
 *
 * @param options - The question, the `instead` line of the refusal, and the seams.
 * @returns What was typed, or `null` when the person declined.
 * @throws A {@link CommandExit} of code 130 on `ctrl-c`, and one of code 1 when standard input is not a terminal.
 *   Neither holds anything typed.
 *
 * @example
 * const password = await askNoEcho({ message: 'Password for ada:' });
 */
export async function askNoEcho(options: NoEchoOptions): Promise<string | null> {
  const terminal = options.terminal ?? processTerminal();
  const refusal: NoTerminalOptions = options.instead === undefined
    ? {}
    : { instead: options.instead };
  return rawSession(terminal, async () => readNoEcho(options.message, options.keys ?? stdinKeys(), terminal), refusal);
}
