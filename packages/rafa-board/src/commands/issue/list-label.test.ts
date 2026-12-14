/**
 * Tests for the `--label` narrowing of `rafa issue list`
 * (`packages/rafa-board/src/commands/issue/list-label.ts`): no label
 * named passes every issue, one label passes the issues carrying it,
 * two labels pass only the issues carrying both (AND), and a label no
 * issue carries passes none.
 *
 * Each narrowing that drops an issue sits beside one that keeps an
 * issue, the control that the function can answer both ways.
 */
import { describe, expect, it } from 'bun:test';

import { carriesEveryLabel } from './list-label.js';

/** Labels an issue on the board might carry, by name. */
const BUG_IN_BOARD = ['type:bug', 'module:board'] as const;

/** A second issue's labels, sharing the type but not the module. */
const BUG_IN_RUN = ['type:bug', 'module:run'] as const;

describe('carriesEveryLabel', () => {
  it('passes every issue when no label is named', () => {
    expect(carriesEveryLabel(BUG_IN_BOARD, [])).toBe(true);
    expect(carriesEveryLabel(BUG_IN_BOARD, undefined)).toBe(true);
    expect(carriesEveryLabel([], [])).toBe(true);
    expect(carriesEveryLabel(undefined, undefined)).toBe(true);
  });

  it('passes an issue carrying the one label named, and drops one without it', () => {
    expect(carriesEveryLabel(BUG_IN_BOARD, ['module:board'])).toBe(true);
    expect(carriesEveryLabel(BUG_IN_RUN, ['module:board'])).toBe(false);
  });

  it('passes only an issue carrying both labels named (AND)', () => {
    const wanted = ['type:bug', 'module:board'];

    expect(carriesEveryLabel(BUG_IN_BOARD, wanted)).toBe(true);
    expect(carriesEveryLabel(BUG_IN_RUN, wanted)).toBe(false);
    expect(carriesEveryLabel(['module:board'], wanted)).toBe(false);
  });

  it('reads the labels named in any order', () => {
    expect(carriesEveryLabel(BUG_IN_BOARD, ['module:board', 'type:bug'])).toBe(true);
  });

  it('drops every issue when a label named is missing from it', () => {
    expect(carriesEveryLabel(BUG_IN_BOARD, ['priority:high'])).toBe(false);
    expect(carriesEveryLabel(BUG_IN_BOARD, ['type:bug', 'priority:high'])).toBe(false);
    expect(carriesEveryLabel([], ['type:bug'])).toBe(false);
    expect(carriesEveryLabel(undefined, ['type:bug'])).toBe(false);
  });

  it('compares names exactly, neither by prefix nor by case', () => {
    expect(carriesEveryLabel(BUG_IN_BOARD, ['type:bu'])).toBe(false);
    expect(carriesEveryLabel(BUG_IN_BOARD, ['Type:Bug'])).toBe(false);
  });
});
