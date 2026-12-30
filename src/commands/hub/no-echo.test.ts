/**
 * Tests for the no-echo prompt (`src/commands/hub/no-echo.ts`), driven by
 * the bytes a terminal would send, over a recording terminal. Each case
 * reads the whole of what was written, so one character or one mark per
 * key fails it.
 */
import type { Key, Terminal } from '../../cli/prompt/terminal.js';

import { PassThrough } from 'node:stream';

import { describe, expect, test } from 'bun:test';

import { CommandExit } from '@open-tomato/rafa/core/command';

import { INTERRUPT_EXIT_CODE, NO_TERMINAL_TEXT, readKeys } from '../../cli/prompt/terminal.js';

import { askNoEcho } from './no-echo.js';

const ESC = '\u001b';
const MESSAGE = 'Password for ada:';

/** Everything a prompt does to its terminal when it answers or is declined. */
const WHOLE_SESSION = ['raw on', `? ${MESSAGE} `, '\n', 'raw off'];

/** A terminal recording raw-mode switches, writes and exits, and the `SIGINT` handler it was given. */
function recordingTerminal(isTTY = true): {
  readonly terminal: Terminal;
  readonly events: string[];
  readonly interrupt: () => void;
} {
  const events: string[] = [];
  let heard: (() => void) | null = null;
  const terminal: Terminal = {
    isTTY,
    setRawMode: (on) => {
      events.push(on
        ? 'raw on'
        : 'raw off');
    },
    write: (written) => {
      events.push(written);
    },
    onInterrupt: (handler) => {
      heard = handler;
      return () => {
        heard = null;
      };
    },
    exit: (code) => {
      events.push(`exit ${String(code)}`);
    },
  };
  return { terminal, events, interrupt: () => heard?.() };
}

/** The keys of `reads`, each arriving as one read of its own, and then the end. */
function typed(...reads: readonly (string | Uint8Array)[]): AsyncIterable<Key> {
  const input = new PassThrough();
  for (const read of reads) input.write(read);
  input.end();
  return readKeys(input);
}

/** What the prompt answers to `reads`, and everything done to its terminal. */
async function ask(...reads: readonly (string | Uint8Array)[]): Promise<{ readonly answer: string | null; readonly events: readonly string[] }> {
  const { terminal, events } = recordingTerminal();
  const answer = await askNoEcho({ message: MESSAGE, keys: typed(...reads), terminal });
  return { answer, events };
}

/** The `CommandExit` that `run` rejects with. */
async function exitOf(run: Promise<unknown>): Promise<CommandExit> {
  const thrown = await run.then(() => null, (error: unknown) => error);
  if (thrown instanceof CommandExit) return thrown;
  throw new Error('expected a CommandExit');
}

describe('askNoEcho', () => {
  test('answers what was typed and writes the question and a line break alone', async () => {
    expect(await ask('h', 'u', 'n', 't', 'e', 'r', '\r')).toEqual({ answer: 'hunter', events: WHOLE_SESSION });
  });

  test('writes the same for a long answer, a corrected one and an empty one', async () => {
    expect(await ask('x'.repeat(500), '\r')).toEqual({ answer: 'x'.repeat(500), events: WHOLE_SESSION });
    expect(await ask('ab', '\u007f', '\u007f', '\u007f', 'c', '\r')).toEqual({ answer: 'c', events: WHOLE_SESSION });
    expect(await ask('\r')).toEqual({ answer: '', events: WHOLE_SESSION });
  });

  test('backspace removes a whole code point', async () => {
    expect((await ask('a😀', '\u007f', '\r')).answer).toBe('a');
  });

  test('takes a paste whole, in one read with its line break', async () => {
    const key = `rafa_${'aZ09-_'.repeat(40)}`;
    expect(await ask(`${key}\n`)).toEqual({ answer: key, events: WHOLE_SESSION });
  });

  test('takes a paste whole when it is split between reads, inside a character too', async () => {
    const bytes = new TextEncoder().encode('pässword-läng');
    expect((await ask(bytes.slice(0, 2), bytes.slice(2, 6), bytes.slice(6), '\r')).answer).toBe('pässword-läng');
  });

  test('takes a bracketed paste without its marks', async () => {
    expect((await ask(`${ESC}[200~secret key${ESC}[201~`, '\r')).answer).toBe('secret key');
  });

  test('arrows add nothing and write nothing', async () => {
    expect(await ask('a', `${ESC}[A`, `${ESC}[B`, `${ESC}[C`, 'b', '\r')).toEqual({ answer: 'ab', events: WHOLE_SESSION });
  });

  test('escape declines, whatever was typed', async () => {
    expect(await ask('abc', ESC, '\r')).toEqual({ answer: null, events: WHOLE_SESSION });
  });

  test('keys that end before enter decline', async () => {
    expect(await ask('abc')).toEqual({ answer: null, events: WHOLE_SESSION });
  });

  test('ctrl-c exits 130 holding nothing typed, with raw mode off', async () => {
    const { terminal, events } = recordingTerminal();
    const exit = await exitOf(askNoEcho({ message: MESSAGE, keys: typed('hunter', '\u0003'), terminal }));
    expect(exit.exitCode).toBe(INTERRUPT_EXIT_CODE);
    expect(exit.message).not.toContain('hunter');
    expect(events).toEqual(['raw on', `? ${MESSAGE} `, 'raw off']);
  });

  test('a SIGINT from outside switches raw mode off and exits 130', async () => {
    const { terminal, events, interrupt } = recordingTerminal();
    const input = new PassThrough();
    const asking = askNoEcho({ message: MESSAGE, keys: readKeys(input), terminal });
    interrupt();
    expect(events).toEqual(['raw on', `? ${MESSAGE} `, 'raw off', '\n', `exit ${String(INTERRUPT_EXIT_CODE)}`]);
    input.end();
    expect(await asking).toBeNull();
  });

  test('refuses with no terminal before it writes or reads, naming what to run instead', async () => {
    const { terminal, events } = recordingTerminal(false);
    let read = false;
    async function* keys(): AsyncGenerator<Key, void, undefined> {
      read = true;
      yield { name: 'enter' };
    }
    const exit = await exitOf(askNoEcho({ message: MESSAGE, keys: keys(), terminal, instead: 'Run it in a terminal.' }));
    expect(exit.exitCode).toBe(1);
    expect(exit.message).toContain(NO_TERMINAL_TEXT);
    expect(exit.message).toContain('Run it in a terminal.');
    expect(read).toBe(false);
    expect(events).toEqual([]);
  });
});
