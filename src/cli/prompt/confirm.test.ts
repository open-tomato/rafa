/**
 * Tests for the `confirm` prompt (`src/cli/prompt/confirm.ts`), driven by
 * scripted keys over a recording terminal.
 */
import type { Key, Terminal } from './terminal.js';

import { describe, expect, test } from 'bun:test';

import { CommandExit } from '@open-tomato/rafa/core/command';

import { confirm } from './confirm.js';
import { INTERRUPT_EXIT_CODE, NO_TERMINAL_TEXT } from './terminal.js';

/** A terminal recording raw-mode switches and writes. */
function recordingTerminal(isTTY = true): { readonly terminal: Terminal; readonly events: string[] } {
  const events: string[] = [];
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
    onInterrupt: () => () => undefined,
    exit: () => undefined,
  };
  return { terminal, events };
}

/** A key source yielding `keys` and then ending. */
async function* script(keys: readonly Key[]): AsyncGenerator<Key, void, undefined> {
  for (const key of keys) yield key;
}

/** The key of one character. */
function char(typed: string): Key {
  return { name: 'char', char: typed };
}

const ENTER: Key = { name: 'enter' };
const ESCAPE: Key = { name: 'escape' };
const MESSAGE = 'Merge? [y/N] ';

describe('confirm', () => {
  test.each([
    ['y', true, 'y\n'],
    ['Y', true, 'y\n'],
    ['n', false, 'n\n'],
    ['N', false, 'n\n'],
  ])('%s answers %p, written after the question as it stands', async (typed, answer, written) => {
    const { terminal, events } = recordingTerminal();
    expect(await confirm({ message: MESSAGE, keys: script([char(typed)]), terminal })).toBe(answer);
    expect(events).toEqual(['raw on', MESSAGE, written, 'raw off']);
  });

  test.each([
    [undefined, false, 'n\n'],
    [false, false, 'n\n'],
    [true, true, 'y\n'],
  ])('enter with initial %p answers %p', async (initial, answer, written) => {
    const { terminal, events } = recordingTerminal();
    const options = initial === undefined
      ? {}
      : { initial };
    expect(await confirm({ message: MESSAGE, ...options, keys: script([ENTER]), terminal })).toBe(answer);
    expect(events).toEqual(['raw on', MESSAGE, written, 'raw off']);
  });

  test('n answers false over an initial of true', async () => {
    const { terminal } = recordingTerminal();
    expect(await confirm({ message: MESSAGE, initial: true, keys: script([char('n')]), terminal })).toBe(false);
  });

  test('ignores every other key and writes nothing for it', async () => {
    const { terminal, events } = recordingTerminal();
    const keys: Key[] = [char('x'), char(' '), { name: 'up' }, { name: 'down' }, { name: 'backspace' }, char('y')];
    expect(await confirm({ message: MESSAGE, keys: script(keys), terminal })).toBe(true);
    expect(events).toEqual(['raw on', MESSAGE, 'y\n', 'raw off']);
  });

  test('escape answers null and ends the line, whatever initial says', async () => {
    const { terminal, events } = recordingTerminal();
    expect(await confirm({ message: MESSAGE, initial: true, keys: script([ESCAPE, char('y')]), terminal })).toBeNull();
    expect(events).toEqual(['raw on', MESSAGE, '\n', 'raw off']);
  });

  test('keys that end answer null and end the line', async () => {
    const { terminal, events } = recordingTerminal();
    expect(await confirm({ message: MESSAGE, initial: true, keys: script([char('x')]), terminal })).toBeNull();
    expect(events).toEqual(['raw on', MESSAGE, '\n', 'raw off']);
  });

  test('ctrl-c throws the interrupt exit and switches raw mode off', async () => {
    const { terminal, events } = recordingTerminal();
    const thrown = await confirm({ message: MESSAGE, keys: script([{ name: 'ctrl-c' }]), terminal }).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(CommandExit);
    expect((thrown as CommandExit).exitCode).toBe(INTERRUPT_EXIT_CODE);
    expect(events).toEqual(['raw on', MESSAGE, 'raw off']);
  });

  test('refuses with no terminal before reading a key, naming instead', async () => {
    const { terminal, events } = recordingTerminal(false);
    let read = false;
    async function* keys(): AsyncGenerator<Key, void, undefined> {
      read = true;
      yield ENTER;
    }
    const refusal = await confirm({ message: MESSAGE, keys: keys(), terminal, instead: 'Use --yes.' }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(CommandExit);
    expect((refusal as CommandExit).message).toContain(NO_TERMINAL_TEXT);
    expect((refusal as CommandExit).message).toContain('Use --yes.');
    expect(read).toBe(false);
    expect(events).toEqual([]);
  });
});
