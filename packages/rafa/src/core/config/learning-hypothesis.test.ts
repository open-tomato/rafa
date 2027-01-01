/**
 * Tests for `learning-hypothesis.ts`: what the two
 * `learning.hypothesis` readers refuse, in whose words, and what each
 * accepts as itself.
 */
import { describe, expect, it } from 'bun:test';

import { RETRACT_DISABLED, RETRACT_UNITS, retractAfter, retractUnit } from './learning-hypothesis.js';

const AFTER = { label: 'learning.hypothesis.retractAfter', key: 'learning.hypothesis.retractAfter' };
const UNIT = { label: 'learning.hypothesis.retractUnit', key: 'learning.hypothesis.retractUnit' };

describe('retractAfter', () => {
  it.each<[unknown, string]>([
    [0, '0'],
    [-1, '-1'],
    [2.5, '2.5'],
    ['5', '"5"'],
    ['off', '"off"'],
    [false, 'false'],
  ])('refuses %p', (raw, found) => {
    expect(retractAfter(raw, AFTER)).toEqual({
      value: undefined,
      problems: [`${AFTER.label} is ${found}, expected a count, a whole number of 1 or more, or disabled`],
      extras: [],
    });
  });

  it.each<[unknown]>([[1], [5], [RETRACT_DISABLED]])('accepts %p as itself', (raw) => {
    expect(retractAfter(raw, AFTER)).toEqual({ value: raw as 5, problems: [], extras: [] });
  });
});

describe('retractUnit', () => {
  it('refuses stretches, saying no stretch add-on exists to count them', () => {
    expect(retractUnit('stretches', UNIT)).toEqual({
      value: undefined,
      problems: [`${UNIT.label} is "stretches", expected loops: no stretch add-on exists to count stretches`],
      extras: [],
    });
  });

  it.each<[unknown, string]>([
    ['loop', '"loop"'],
    ['Stretches', '"Stretches"'],
    [1, '1'],
  ])('refuses %p with the units it accepts, and no word on stretches', (raw, found) => {
    expect(retractUnit(raw, UNIT).problems).toEqual([`${UNIT.label} is ${found}, expected one of: loops`]);
  });

  it('accepts loops, the one unit', () => {
    expect(RETRACT_UNITS).toEqual(['loops']);
    expect(retractUnit('loops', UNIT)).toEqual({ value: 'loops', problems: [], extras: [] });
  });
});
