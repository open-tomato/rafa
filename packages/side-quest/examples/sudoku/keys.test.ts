import type { Action } from './keys.js';

import { describe, expect, test } from 'bun:test';

import { readKeys } from './keys.js';

const UP: Action = { kind: 'move', direction: 'up' };
const DOWN: Action = { kind: 'move', direction: 'down' };
const LEFT: Action = { kind: 'move', direction: 'left' };
const RIGHT: Action = { kind: 'move', direction: 'right' };
const QUIT: Action = { kind: 'quit' };
const put = (value: 0 | 4 | 9): Action => ({ kind: 'place', value });

describe('the keys of a game', () => {
  test.each<[string, string, readonly Action[]]>([
    ['the letters move', 'hjkl', [LEFT, DOWN, UP, RIGHT]],
    ['the arrows move', '\u001b[D\u001b[B\u001b[A\u001b[C', [LEFT, DOWN, UP, RIGHT]],
    ['the arrows of an application keypad move', '\u001bOD\u001bOB\u001bOA\u001bOC', [LEFT, DOWN, UP, RIGHT]],
    ['an arrow with Ctrl held moves', '\u001b[1;5A', [UP]],
    ['a digit is placed', '49', [put(4), put(9)]],
    ['0 and space clear', '0 ', [put(0), put(0)]],
    ['q and Ctrl+C quit', 'q\u0003', [QUIT, QUIT]],
    ['a key the game does not use does nothing', 'xQ\r\t\u007f', []],
    ['the digit inside a Page Up or a function key is not placed', '\u001b[5~\u001b[15~', []],
    ['the Escape key does not take the key after it', '\u001b4', [put(4)]],
  ])('%s', (_what, text, actions) => {
    expect(readKeys(text)).toEqual({ actions, rest: '' });
  });

  test.each(['\u001b', '\u001b[', '\u001b[1;5', '\u001bO'])('the cut key %j is left to be joined with what follows', (cut) => {
    expect(readKeys(`l${cut}`)).toEqual({ actions: [RIGHT], rest: cut });
    expect(readKeys(`${cut}A`)).toEqual({ actions: cut === '\u001b'
      ? []
      : [UP], rest: '' });
  });

  test('no text gives nothing', () => {
    expect(readKeys('')).toEqual({ actions: [], rest: '' });
  });
});
