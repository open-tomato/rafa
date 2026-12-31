import type { FilterResult } from './quest-filter.js';

import { describe, expect, test } from 'bun:test';

import { createQuestFilter } from './quest-filter.js';

const text = (result: FilterResult): string => new TextDecoder().decode(result.out);
const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

/** What a fresh filter for a window of 24 rows makes of one chunk. */
function filtered(value: string): { readonly out: string; readonly stripDirty: boolean } {
  const result = createQuestFilter(24).push(bytes(value));
  return { out: text(result), stripDirty: result.stripDirty };
}

describe('the filter table', () => {
  test('plain text passes unchanged', () => {
    expect(filtered('hello\r\n')).toEqual({ out: 'hello\r\n', stripDirty: false });
  });

  test('a full reset becomes a clear and marks the strip dirty', () => {
    expect(filtered('a\x1bcb')).toEqual({ out: 'a\x1b[2J\x1b[Hb', stripDirty: true });
  });

  test.each(['47', '1047', '1049'])('mode %s never switches the screen, either way', (mode) => {
    // The clear it becomes takes the strip's row with it.
    expect(filtered(`\x1b[?${mode}h`)).toEqual({ out: '\x1b[2J\x1b[H', stripDirty: true });
    expect(filtered(`\x1b[?${mode}l`)).toEqual({ out: '\x1b[2J\x1b[H', stripDirty: true });
  });

  test('a scroll region is moved down one row and clamped', () => {
    const filter = createQuestFilter(24);
    expect(text(filter.push(bytes('\x1b[1;23r')))).toBe('\x1b[2;24r');
    expect(text(filter.push(bytes('\x1b[r')))).toBe('\x1b[2;24r');
    expect(text(filter.push(bytes('\x1b[5;99r')))).toBe('\x1b[6;24r');
  });

  test('a scroll region with a side left out or zero runs to that edge', () => {
    expect(filtered('\x1b[5r').out).toBe('\x1b[6;24r');
    expect(filtered('\x1b[;10r').out).toBe('\x1b[2;11r');
    expect(filtered('\x1b[0;0r').out).toBe('\x1b[2;24r');
  });

  test('origin mode cannot be turned off, and may be turned on', () => {
    expect(filtered('x\x1b[?6ly')).toEqual({ out: 'xy', stripDirty: false });
    expect(filtered('x\x1b[?6hy')).toEqual({ out: 'x\x1b[?6hy', stripDirty: false });
  });

  test.each(['\x1b[1J', '\x1b[2J', '\x1b[3J'])('the clear %j passes and marks the strip dirty', (clear) => {
    expect(filtered(clear)).toEqual({ out: clear, stripDirty: true });
  });

  test('resize changes the clamp', () => {
    const filter = createQuestFilter(24);
    filter.resize(40);
    expect(text(filter.push(bytes('\x1b[r')))).toBe('\x1b[2;40r');
  });
});

describe('what passes unchanged', () => {
  test.each([
    ['a clear below the cursor', '\x1b[J\x1b[0J'],
    ['colours and cursor moves', '\x1b[1;31mred\x1b[0m\x1b[5;10H\x1b[K'],
    ['other private modes', '\x1b[?25l\x1b[?2004h'],
    ['modes that are not private', '\x1b[6l\x1b[47h'],
    ['other sequences that end with r', '\x1b[?1049r\x1b[1;2;3;4;7$r'],
    ['a window title', '\x1b]0;title\x07'],
    ['short escapes', '\x1b7\x1b8\x1b(B'],
    ['characters of many bytes', 'é 🍅 日本'],
  ])('%s', (_name, value) => {
    expect(filtered(value)).toEqual({ out: value, stripDirty: false });
  });

  test('bytes that are no text at all', () => {
    const raw = Uint8Array.from({ length: 256 }, (_value, index) => index);
    expect(createQuestFilter(24).push(raw).out).toEqual(raw);
  });
});

describe('modes set in one list', () => {
  test('the switch of screens is taken out and the others stay', () => {
    expect(filtered('\x1b[?1049;25l')).toEqual({ out: '\x1b[2J\x1b[H\x1b[?25l', stripDirty: true });
    expect(filtered('\x1b[?1;1049;2004h')).toEqual({ out: '\x1b[2J\x1b[H\x1b[?1;2004h', stripDirty: true });
  });

  test('the end of origin mode is taken out and the others stay', () => {
    expect(filtered('\x1b[?6;25l')).toEqual({ out: '\x1b[?25l', stripDirty: false });
  });
});

describe('a sequence split across chunks', () => {
  test('is still caught', () => {
    const filter = createQuestFilter(24);
    expect(text(filter.push(bytes('a\x1b[?10')))).toBe('a');
    expect(text(filter.push(bytes('49lb')))).toBe('\x1b[2J\x1b[Hb');
  });

  test('is caught wherever it is cut, and in single bytes', () => {
    const whole = 'a\x1bcb\x1b[?1049hc\x1b[1;23rd\x1b[?6le\x1b[2Jf';
    const wanted = 'a\x1b[2J\x1b[Hb\x1b[2J\x1b[Hc\x1b[2;24rde\x1b[2Jf';
    const parts = [
      ...Array.from(whole, (_char, cut) => [whole.slice(0, cut), whole.slice(cut)]),
      Array.from(whole),
    ];
    for (const chunks of parts) {
      const filter = createQuestFilter(24);
      expect(chunks.map((chunk) => text(filter.push(bytes(chunk)))).join('')).toBe(wanted);
    }
  });

  test('marks the strip dirty with the chunk that ends it', () => {
    const filter = createQuestFilter(24);
    expect(filter.push(bytes('\x1b')).stripDirty).toBe(false);
    expect(filter.push(bytes('c')).stripDirty).toBe(true);
    expect(filter.push(bytes('x')).stripDirty).toBe(false);
  });

  test('is held in bytes of its own, not the caller\'s', () => {
    const filter = createQuestFilter(24);
    const chunk = bytes('a\x1b[?6');
    const result = filter.push(chunk);
    chunk.fill(0x78);
    expect(text(result)).toBe('a');
    expect(text(filter.push(bytes('lb')))).toBe('b');
  });

  test('keeps a character cut between two chunks whole', () => {
    const tomato = bytes('🍅');
    const filter = createQuestFilter(24);
    const out = [filter.push(tomato.slice(0, 2)).out, filter.push(tomato.slice(2)).out];
    expect(new TextDecoder().decode(Buffer.concat(out))).toBe('🍅');
  });
});

describe('a sequence broken off', () => {
  test('does not hide the one that breaks it', () => {
    expect(filtered('\x1b[3\x1bc')).toEqual({ out: '\x1b[2J\x1b[H', stripDirty: true });
    expect(filtered('\x1b\x1bc')).toEqual({ out: '\x1b[2J\x1b[H', stripDirty: true });
  });

  test('never joins with the text after a dropped one', () => {
    expect(filtered('\x1b\x1b[?6lc')).toEqual({ out: 'c', stripDirty: false });
    expect(filtered('\x1b[?1049\x1b[?6ll')).toEqual({ out: 'l', stripDirty: false });
  });

  test('gives back the byte that broke it', () => {
    expect(filtered('\x1b[12\nafter')).toEqual({ out: '\x1b[12\nafter', stripDirty: false });
  });
});
