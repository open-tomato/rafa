/** The bytes of the keyboard as keys, and who gets each one. */
import type { KeyReader, KeyReaderParts, Prompt } from './keys.js';

import { describe, expect, test } from 'bun:test';

import { createKeyReader, ESC_KEY, takeKey } from './keys.js';

const CHORD = 0x1d;

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Lets the keys that were pushed go through. */
const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

describe('takeKey', () => {
  test.each([
    ['a letter', 'ab', 'a'],
    ['a character of two bytes', 'éa', 'é'],
    ['a character of three bytes', '€a', '€'],
    ['a character of four bytes', '🍅a', '🍅'],
    ['an arrow', '\x1b[Aq', '\x1b[A'],
    ['an arrow with a modifier', '\x1b[1;5Cq', '\x1b[1;5C'],
    ['an arrow in application mode', '\x1bOAq', '\x1bOA'],
    ['a sequence with no end', '\x1b[1;', '\x1b[1;'],
    ['Escape alone', '\x1b', '\x1b'],
    ['Escape before another key', '\x1bq', '\x1b'],
  ])('%s is one key', (_name, typed, key) => {
    expect(takeKey(bytes(typed))).toEqual({ key, length: bytes(key).length });
  });

  test('a character that is cut waits for its last byte', () => {
    expect(takeKey(bytes('€').subarray(0, 2))).toBeUndefined();
  });
});

interface Typed {
  readonly reader: KeyReader;
  /** What each listener got, in order. */
  readonly got: readonly string[];
}

function readerWith(overrides: Partial<KeyReaderParts>): Typed {
  const got: string[] = [];
  const stay: Prompt = (key) => {
    got.push(`prompt:${JSON.stringify(key)}`);
    return stay;
  };
  const reader = createKeyReader({
    chord: CHORD,
    isQuestShown: () => false,
    onQuestKeys: (keys) => { got.push(`quest:${new TextDecoder().decode(keys)}`); },
    onMainKeys: (keys) => { got.push(`main:${new TextDecoder().decode(keys)}`); },
    takesChord: () => false,
    onChord: () => {
      got.push('chord');
      return stay;
    },
    onInterrupt: () => { got.push('interrupt'); },
    onError: (error) => { got.push(`error:${String(error)}`); },
    ...overrides,
  });
  return { reader, got };
}

describe('createKeyReader', () => {
  test('the quest gets its keys in one piece up to the chord, bytes that are no character included', async () => {
    const received: number[][] = [];
    const { reader } = readerWith({ isQuestShown: () => true, onQuestKeys: (keys) => { received.push([...keys]); } });
    reader.push(Uint8Array.of(0xff, 0x03, 0x1b, CHORD, 0x71));
    await settle();
    expect(received).toEqual([[0xff, 0x03, 0x1b]]);
    expect(reader.isPrompting()).toBe(true);
  });

  test('with no quest the keys are the main thread\'s, and Ctrl+C is an interrupt that drops what came with it', async () => {
    const { reader, got } = readerWith({});
    reader.push(bytes('ab'));
    reader.push(bytes('a\x03b\x1d'));
    await settle();
    expect(got).toEqual(['main:ab', 'interrupt', 'chord']);
  });

  test('a prompt gets one key at a time, the chord as Escape, and never Ctrl+C', async () => {
    const { reader, got } = readerWith({});
    reader.push(bytes('\x1da\x1b[B\x03\x1d'));
    await settle();
    expect(got).toEqual(['chord', 'prompt:"a"', `prompt:${JSON.stringify('\x1b[B')}`, 'interrupt', `prompt:${JSON.stringify(ESC_KEY)}`]);
  });

  test('a character cut between two chunks arrives whole', async () => {
    const { reader, got } = readerWith({});
    const euro = bytes('€');
    reader.push(Uint8Array.of(CHORD, ...euro.subarray(0, 1)));
    await settle();
    reader.push(euro.subarray(1));
    await settle();
    expect(got).toEqual(['chord', 'prompt:"€"']);
  });

  test('keys wait while one is worked on, and an interrupt does not', async () => {
    const { promise, resolve } = Promise.withResolvers<Prompt | undefined>();
    const later: string[] = [];
    const { reader, got } = readerWith({ onChord: () => () => promise });
    reader.push(bytes('\x1dq'));
    reader.push(bytes('gone\x03kept'));
    await settle();
    expect(got).toEqual(['interrupt']);
    const collect: Prompt = (key) => {
      later.push(key);
      return collect;
    };
    resolve(collect);
    await settle();
    expect(later.join('')).toBe('kept');
  });

  test('a prompt closed while its key is worked on stays closed', async () => {
    const { promise, resolve } = Promise.withResolvers<Prompt | undefined>();
    const { reader } = readerWith({ onChord: () => () => promise });
    reader.push(bytes('\x1dq'));
    await settle();
    reader.closePrompt();
    resolve(() => undefined);
    await settle();
    expect(reader.isPrompting()).toBe(false);
  });

  test('a prompt closed while its key is worked on holds no key back', async () => {
    const { promise, reject } = Promise.withResolvers<Prompt | undefined>();
    let chords = 0;
    const { reader, got } = readerWith({ onChord: () => {
      chords += 1;
      return () => promise;
    } });
    reader.push(bytes('\x1dq'));
    await settle();
    reader.closePrompt();
    reader.push(bytes('\x1d'));
    await settle();
    expect(chords).toBe(2);
    // What was started is still heard of when it fails.
    reject(new Error('no list'));
    await settle();
    expect(got).toEqual(['error:Error: no list']);
  });

  test('a chord that is taken opens no menu, and is no key of the open one', async () => {
    let isTaken = true;
    const { reader, got } = readerWith({ takesChord: () => isTaken });
    reader.push(bytes('\x1d'));
    await settle();
    expect(reader.isPrompting()).toBe(false);
    isTaken = false;
    reader.push(bytes('\x1da'));
    await settle();
    isTaken = true;
    reader.push(bytes('\x1db'));
    await settle();
    expect(got).toEqual(['chord', 'prompt:"a"', 'prompt:"b"']);
  });

  test('a prompt that fails closes, drops the keys after it, and is reported', async () => {
    const { reader, got } = readerWith({ onChord: () => () => Promise.reject(new Error('no list')) });
    reader.push(bytes('\x1dq\x03'));
    await settle();
    expect(got).toEqual(['error:Error: no list']);
    expect(reader.isPrompting()).toBe(false);
    reader.push(bytes('\x03'));
    await settle();
    expect(got.at(-1)).toBe('interrupt');
  });
});
