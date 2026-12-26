/**
 * Tests for reading keys out of typed text and for handing them on, over
 * the text a terminal sends for each key.
 */
import type { ScreenKey } from '../types.js';

import { describe, expect, it } from 'bun:test';

import { KeyListeners, readKeys } from './keys.js';

const ESCAPE = '\u001b';

/** Longer than an Escape waits. */
const PAST_THE_WAIT_MS = 150;

/** The keys told by the time the last of `typed` was taken. */
function keysOf(...typed: readonly string[]): ScreenKey[] {
  const keys: ScreenKey[] = [];
  const reader = readKeys((key) => keys.push(key));
  typed.forEach((text) => reader.push(text));
  reader.stop();
  return keys;
}

/** The same, once whatever waited has given up waiting. */
async function keysAfterWait(...typed: readonly string[]): Promise<ScreenKey[]> {
  const keys: ScreenKey[] = [];
  const reader = readKeys((key) => keys.push(key));
  typed.forEach((text) => reader.push(text));
  await Bun.sleep(PAST_THE_WAIT_MS);
  return keys;
}

function chars(...characters: readonly string[]): ScreenKey[] {
  return characters.map((input) => ({ name: 'char', input }));
}

describe('readKeys', () => {
  const named: readonly (readonly [string, readonly string[]])[] = [
    ['up', ['\u001b[A', '\u001bOA']],
    ['down', ['\u001b[B', '\u001bOB']],
    ['right', ['\u001b[C', '\u001bOC']],
    ['left', ['\u001b[D', '\u001bOD']],
    ['home', ['\u001b[H', '\u001bOH', '\u001b[1~', '\u001b[7~']],
    ['end', ['\u001b[F', '\u001bOF', '\u001b[4~', '\u001b[8~']],
    ['pageup', ['\u001b[5~']],
    ['pagedown', ['\u001b[6~']],
    ['delete', ['\u001b[3~']],
    ['enter', ['\r', '\n', '\r\n']],
    ['tab', ['\t']],
    ['backspace', ['\u007f', '\b']],
  ];

  it.each(named)('names %s, however the terminal sends it', (name, inputs) => {
    expect(inputs.flatMap((input) => keysOf(input))).toEqual(inputs.map((input) => ({ name, input })));
  });

  it('keeps the name of an arrow pressed with Shift or Ctrl', () => {
    expect(keysOf('\u001b[1;2A', '\u001b[1;5D', '\u001b[3;5~').map(({ name }) => name)).toEqual(['up', 'left', 'delete']);
  });

  it('names a character by its text, a blank and one made of several included', () => {
    expect(keysOf('a B\u00e9\u65e5e\u0301')).toEqual(chars('a', ' ', 'B', '\u00e9', '\u65e5', 'e\u0301'));
    expect(keysOf('\u{1f468}\u200d\u{1f469}\u200d\u{1f467}')).toHaveLength(1);
  });

  it('names no character for Shift+Tab, F5, Ctrl+A, and Alt with a letter', () => {
    const inputs = ['\u001b[Z', '\u001b[15~', '\u0001', '\u001bx'];

    expect(inputs.flatMap((input) => keysOf(input))).toEqual(inputs.map((input) => ({ name: 'other', input })));
  });

  it('tells keys that came at once apart, in order', () => {
    expect(keysOf('ab\u001b[A\u001b[Bc\r').map(({ name, input }) => name === 'char'
      ? input
      : name)).toEqual(['a', 'b', 'up', 'down', 'c', 'enter']);
  });

  it('puts a sequence together that came in pieces', () => {
    expect(keysOf(ESCAPE, '[', '1;2', 'A')).toEqual([{ name: 'up', input: '\u001b[1;2A' }]);
    expect(keysOf(`a${ESCAPE}`, 'OB')).toEqual([...chars('a'), { name: 'down', input: '\u001bOB' }]);
  });

  it('names Escape once nothing more has come', async () => {
    expect(keysOf(ESCAPE)).toEqual([]);
    expect(await keysAfterWait(ESCAPE)).toEqual([{ name: 'escape', input: ESCAPE }]);
  });

  it('names Escape twice when it was pressed twice', async () => {
    expect(await keysAfterWait(`${ESCAPE}${ESCAPE}`)).toEqual([
      { name: 'escape', input: ESCAPE },
      { name: 'escape', input: ESCAPE },
    ]);
  });

  it('takes a sequence that never ends for a key it does not know', async () => {
    expect(await keysAfterWait(`${ESCAPE}[`)).toEqual([{ name: 'other', input: '\u001b[' }]);
  });

  it('tells nothing once it was stopped, in the middle of what came at once too', async () => {
    const keys: ScreenKey[] = [];
    const reader = readKeys((key) => {
      keys.push(key);
      if (key.input === 'b') reader.stop();
    });
    reader.push('abc');
    const escaped = readKeys((key) => keys.push(key));
    escaped.push(ESCAPE);
    escaped.stop();
    await Bun.sleep(PAST_THE_WAIT_MS);

    expect(keys).toEqual(chars('a', 'b'));
  });
});

describe('KeyListeners', () => {
  const [KEY] = chars('a') as [ScreenKey];

  it('tells each handler until it is stopped, one that was added twice by each of its stops', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    const handler = ({ input }: ScreenKey): void => {
      heard.push(input);
    };
    const stops = [listeners.add(handler), listeners.add(handler)];
    listeners.tell(KEY);
    expect(heard).toHaveLength(2);

    stops[0]?.();
    stops[0]?.();
    listeners.tell(KEY);
    expect(heard).toHaveLength(3);

    stops[1]?.();
    listeners.tell(KEY);
    expect(heard).toHaveLength(3);
  });

  it('keeps a key from a handler that was added because of it', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    const stop = listeners.add(() => {
      stop();
      heard.push('first');
      listeners.add(() => heard.push('second'));
    });
    listeners.tell(KEY);
    expect(heard).toEqual(['first']);

    listeners.tell(KEY);
    expect(heard).toEqual(['first', 'second']);
  });

  it('keeps a key from a handler that another one stopped because of it', () => {
    const listeners = new KeyListeners();
    const heard: string[] = [];
    const stops: (() => void)[] = [];
    listeners.add(() => stops.forEach((stop) => stop()));
    stops.push(listeners.add(() => heard.push('stopped')));
    listeners.tell(KEY);

    expect(heard).toEqual([]);
  });
});
