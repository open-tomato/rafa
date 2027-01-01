import { describe, expect, test } from 'bun:test';

import { formatClock, formatSpan } from './format.js';

describe('formatSpan', () => {
  test.each([
    [12_000, '12s'],
    [200_000, '3m 20s'],
    [1_080_000, '18m'],
    [1_200_000, '20m'],
    [3_900_000, '1h 05m'],
    [0, '0s'],
  ])('formatSpan(%i) is %s', (ms, expected) => {
    expect(formatSpan(ms)).toBe(expected);
  });

  test.each([
    [59_999, '59s'],
    [60_000, '1m'],
    [65_000, '1m 05s'],
    [3_599_999, '59m 59s'],
    [3_600_000, '1h'],
    [3_659_000, '1h'],
    [90_000_000, '25h'],
  ])('at the edge of a unit, %i is %s', (ms, expected) => {
    expect(formatSpan(ms)).toBe(expected);
  });

  test('a span from a clock that was set back is zero', () => {
    expect(formatSpan(-5_000)).toBe('0s');
  });
});

describe('formatClock', () => {
  test.each([
    [new Date(2026, 0, 2, 14, 2, 59), '14:02'],
    [new Date(2026, 0, 2, 0, 0), '00:00'],
    [new Date(2026, 0, 2, 9, 30), '09:30'],
  ])('%p reads as %s, in the time zone of the machine', (time, expected) => {
    expect(formatClock(time.getTime())).toBe(expected);
  });
});
