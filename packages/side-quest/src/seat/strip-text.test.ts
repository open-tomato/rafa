import type { StripFacts } from './strip-text.js';

import { describe, expect, test } from 'bun:test';

import { stripText } from './strip-text.js';

const facts: StripFacts = {
  label: 'pr wait 1812',
  summary: '5 of 7 passed',
  elapsedMs: 200_000,
  expectedMs: 1_200_000,
  sinceReportMs: 12_000,
  chord: '^]',
};

/** What `facts` reads as without the menu hint, 67 columns. */
const FULL_TEXT = 'pr wait 1812 · 5 of 7 passed · 3m 20s of ~20m · last report 12s ago';

describe('stripText', () => {
  test('the strip holds label, summary, time against the estimate, and time since the last report', () => {
    const strip = stripText(facts, 120);
    expect(strip.startsWith(FULL_TEXT)).toBe(true);
    expect(strip.endsWith('^] menu')).toBe(true);
    expect(strip.length).toBe(120);
  });

  test('a fact the host did not give is left out', () => {
    expect(stripText({ label: 'pr wait 1812', elapsedMs: 5_000, chord: '^]' }, 40))
      .toBe('pr wait 1812 · 5s                ^] menu');
  });

  test('an empty summary leaves no gap', () => {
    expect(stripText({ label: 'a', summary: '', elapsedMs: 0, chord: '^]' }, 20).startsWith('a · 0s ')).toBe(true);
  });

  test('a notice replaces the summary and the times', () => {
    const notice = 'main thread needs you · switching in 10s · ^] = now';
    expect(stripText({ label: 'pr wait 1812', elapsedMs: 0, notice, chord: '^]' }, 100).trimEnd())
      .toBe(`pr wait 1812 · ${notice}`);
    expect(stripText({ ...facts, notice }, 100).trimEnd()).toBe(`pr wait 1812 · ${notice}`);
  });

  test('a note stands before the summary, and a notice takes its place too', () => {
    const note = 'about 2 min left';
    expect(stripText({ ...facts, note }, 120)).toStartWith('pr wait 1812 · about 2 min left · 5 of 7 passed · 3m 20s of ~20m');
    expect(stripText({ ...facts, note, notice: 'n' }, 120).trimEnd()).toBe('pr wait 1812 · n');
  });

  test('a narrow window cuts the strip and never overflows', () => {
    expect(stripText({ label: 'pr wait 1812', summary: 'x', elapsedMs: 0, chord: '^]' }, 8)).toBe('pr wait ');
  });

  test('the menu hint needs two spaces before it, or it is left out', () => {
    const fits = FULL_TEXT.length + '  ^] menu'.length;
    expect(stripText(facts, fits)).toBe(`${FULL_TEXT}  ^] menu`);
    expect(stripText(facts, fits - 1)).toBe(FULL_TEXT.padEnd(fits - 1));
  });

  test('the width is counted in columns, and a wide character is never cut in two', () => {
    const wide: StripFacts = { label: '測試中', elapsedMs: 0, chord: '^]' };
    expect(stripText(wide, 5)).toBe('測試 ');
    expect(Bun.stringWidth(stripText(wide, 40))).toBe(40);
  });

  test('a line end or an escape sequence in the host\'s text stays off the strip', () => {
    const strip = stripText({ label: 'pr\nwait', summary: '\x1b[31mred\x1b[0m', elapsedMs: 0, chord: '^]' }, 40);
    expect(strip.startsWith('pr wait · red · 0s ')).toBe(true);
    expect(strip.length).toBe(40);
  });

  test.each([0, -1])('a width of %i holds nothing', (cols) => {
    expect(stripText(facts, cols)).toBe('');
  });
});
