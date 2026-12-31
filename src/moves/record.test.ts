/**
 * Tests for rafa's record of moves (`rafa-moves.json`) and its loader
 * (`record.ts`): what the record holds, that a planted bad entry throws,
 * and how the old name of a path is found.
 *
 * What makes an entry bad is core's to test (`config-moves.test.ts`). The
 * bad records here are the shipped one with a fault planted in it, and the
 * first case reads the shipped one with no fault, so a throw is the
 * plant's. The two old folder names are spelled here on purpose, under the
 * exemption `src/tests/default-plan-dirs.sweep.test.ts` gives test files.
 */
import type { MoveEntry } from '@open-tomato/rafa/core/config';

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { CONFIG_DEFAULTS } from '../config-registry.js';

import rafaMoves from './rafa-moves.json';
import { oldPathOf, RAFA_MOVES, RAFA_MOVES_FILE, readRafaMoves } from './record.js';

/** What the two entries share. */
const SHARED = {
  kind: 'path',
  validFrom: '0.1.0',
  validTo: '0.2.0',
  owner: '@open-tomato/maintainers',
  expires: '1.0.0',
  stage: null,
} as const;

/** The first entry of the shipped record, as the loader answers it. */
const PLANS: MoveEntry = { ...SHARED, old: '.plans', new: '.rafa/plans' };

describe('rafa\'s record', () => {
  it('holds exactly the two moves of the default folders', () => {
    expect(RAFA_MOVES).toEqual([PLANS, { ...SHARED, old: '.specs', new: '.rafa/specs' }]);
  });

  it('is the file the errors name', () => {
    expect(existsSync(join(import.meta.dir, '..', '..', RAFA_MOVES_FILE))).toBe(true);
  });
});

describe('readRafaMoves', () => {
  it('reads the shipped record', () => {
    expect(readRafaMoves(rafaMoves)).toEqual(RAFA_MOVES);
  });

  it('throws on a planted bad entry, though the others are usable', () => {
    const planted = [...rafaMoves, { ...rafaMoves[0], old: 'docs/old', expires: '1.2.0' }];

    expect(() => readRafaMoves(planted)).toThrow(
      `${RAFA_MOVES_FILE}, cannot be used:\nmoves[2] cannot be used: moves[2].expires is "1.2.0"`,
    );
  });

  it('names every bad entry', () => {
    const planted = rafaMoves.map((entry) => ({ ...entry, owner: '' }));

    expect(() => readRafaMoves(planted)).toThrow(/moves\[0\]\.owner .*\nmoves\[1\] cannot be used: moves\[1\]\.owner /);
  });

  it('throws on a record that is no list', () => {
    expect(() => readRafaMoves({ moves: rafaMoves })).toThrow('expected a list of moves');
  });
});

describe('oldPathOf', () => {
  it('finds the old name of each default', () => {
    expect(oldPathOf(CONFIG_DEFAULTS.planDir)).toBe('.plans');
    expect(oldPathOf(CONFIG_DEFAULTS.specsDir)).toBe('.specs');
  });

  it('throws naming a default no entry has as its new name', () => {
    expect(() => oldPathOf('.rafa/runs')).toThrow(`no path entry of ${RAFA_MOVES_FILE} has the new name .rafa/runs`);
    expect(() => oldPathOf('.rafa/plans', [])).toThrow('has the new name .rafa/plans');
  });

  it('does not answer with the old name of a config key', () => {
    const moves: readonly MoveEntry[] = [{ ...PLANS, kind: 'config-key' }];

    expect(() => oldPathOf('.rafa/plans', moves)).toThrow('has the new name .rafa/plans');
    expect(oldPathOf('.rafa/plans', [PLANS])).toBe('.plans');
  });
});
