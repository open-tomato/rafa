/** Tests for the colour decision: `FORCE_COLOR`, then `NO_COLOR`, then the terminal. */
import { describe, expect, it } from 'bun:test';

import { colourEnabled } from './colour.js';

describe('colourEnabled', () => {
  const rows: readonly (readonly [string | undefined, string | undefined, boolean, boolean])[] = [
    ['1', '1', false, true],
    ['true', undefined, false, true],
    ['0', undefined, true, false],
    ['false', undefined, true, false],
    ['FALSE', undefined, true, false],
    ['', '1', true, false],
    [undefined, '1', true, false],
    [undefined, '0', true, false],
    ['', '', true, true],
    ['', '', false, false],
    [undefined, undefined, true, true],
    [undefined, undefined, false, false],
  ];

  it.each(rows)('reads FORCE_COLOR %p and NO_COLOR %p with a terminal %p as %p', (force, no, terminal, on) => {
    expect(colourEnabled({ FORCE_COLOR: force, NO_COLOR: no }, terminal)).toBe(on);
  });
});
