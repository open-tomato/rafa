import { describe, expect, test } from 'bun:test';

import { chordByte, chordText, DEFAULT_SEAT_OPTIONS } from './options.js';

describe('DEFAULT_SEAT_OPTIONS', () => {
  test('the defaults are the spec\'s', () => {
    expect(DEFAULT_SEAT_OPTIONS).toEqual({
      countdownMs: 10_000,
      busyLimitMs: 30_000,
      afkTtlMs: 300_000,
      silenceFactor: 3,
      lastCallMs: 120_000,
      readyWaitMs: 1_500,
      graceMs: 5_000,
      replayBytes: 65_536,
      escapeKey: 'ctrl+]',
      autoStart: false,
    });
  });

  test('the default escape key is a chord', () => {
    expect(chordByte(DEFAULT_SEAT_OPTIONS.escapeKey)).toBe(0x1d);
  });
});

describe('chordByte', () => {
  test.each([
    ['ctrl+]', 0x1d],
    ['ctrl+@', 0x00],
    ['ctrl+a', 0x01],
    ['ctrl+A', 0x01],
    ['ctrl+z', 0x1a],
    ['ctrl+\\', 0x1c],
    ['ctrl+_', 0x1f],
  ])('%s is one control byte', (chord, byte) => {
    expect(chordByte(chord)).toBe(byte);
  });

  test.each([
    ['another modifier', 'alt+x'],
    ['no modifier', ']'],
    ['no character', 'ctrl+'],
    ['two characters', 'ctrl+ab'],
    ['a line end after the character', 'ctrl+]\n'],
    ['a character with no control byte', 'ctrl+1'],
    ['a letter outside ASCII', 'ctrl+é'],
    ['an empty text', ''],
  ])('%s is refused', (_case, chord) => {
    expect(() => chordByte(chord)).toThrow(`not a chord: ${JSON.stringify(chord)}`);
  });
});

describe('chordText', () => {
  test.each([['ctrl+]', '^]'], ['ctrl+a', '^A'], ['ctrl+A', '^A'], ['ctrl+@', '^@']])('%s reads as %s', (chord, text) => {
    expect(chordText(chord)).toBe(text);
  });

  test('refuses what is no chord', () => {
    expect(() => chordText('alt+x')).toThrow('not a chord');
  });
});
