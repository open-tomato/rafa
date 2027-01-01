/**
 * Tests for the stage of a move (`stage.ts`): every row of its table, at
 * the version below, at and above `expires`.
 *
 * The entry carries no `stage` unless a case gives it one, so a `refuse`
 * is the version's doing. Where a case says that something has no effect,
 * the same entry is read beside it in the one place where it has one.
 */
import type { MoveContext, ProjectMoveContext, RafaMoveContext } from './stage.js';
import type { MoveEntry } from '@open-tomato/rafa/core/config';

import { describe, expect, it } from 'bun:test';

import { moveStage } from './stage.js';

const ENTRY: MoveEntry = {
  old: 'docs/old',
  new: 'docs/new',
  kind: 'path',
  validFrom: '0.1.0',
  validTo: '0.2.0',
  owner: '@acme/docs',
  expires: '1.0.0',
  stage: null,
};
const REFUSED_BY_HAND: MoveEntry = { ...ENTRY, stage: 'refuse' };
const WARNED_BY_HAND: MoveEntry = { ...ENTRY, stage: 'warn' };

/** Below, at and above the expiry, and the prerelease that is still below it. */
const AROUND_EXPIRY = [
  ['0.10.0', 'warn'],
  ['1.0.0-rc.1', 'warn'],
  ['1.0.0', 'refuse'],
  ['1.0.1', 'refuse'],
  ['10.0.0', 'refuse'],
] as const;

function rafa(over: Partial<RafaMoveContext> = {}): MoveContext {
  return { record: 'rafa', version: '1.0.0', pin: null, warnOnly: false, ...over };
}

function project(over: Partial<ProjectMoveContext> = {}): MoveContext {
  return { record: 'project', version: '1.0.0', warnOnly: false, ...over };
}

describe('an entry of rafa\'s record', () => {
  it.each(AROUND_EXPIRY)('with no pin, at rafa %s, reads %s', (version, stage) => {
    expect(moveStage(ENTRY, rafa({ version }))).toBe(stage);
  });

  it.each(['0.9.0', '1.0.0', '2.0.0'])('is valid at rafa %s under a pin its validTo is after', (version) => {
    expect(moveStage(ENTRY, rafa({ version, pin: '0.1.0' }))).toBe('valid');
  });

  it('is valid under a pin that is a prerelease of its validTo', () => {
    expect(moveStage(ENTRY, rafa({ pin: '0.2.0-rc.1' }))).toBe('valid');
  });

  it.each(AROUND_EXPIRY)('under a pin equal to its validTo, at rafa %s, reads %s', (version, stage) => {
    expect(moveStage(ENTRY, rafa({ version, pin: ENTRY.validTo }))).toBe(stage);
  });

  it.each(AROUND_EXPIRY)('under a pin past its validTo, at rafa %s, reads %s', (version, stage) => {
    expect(moveStage(ENTRY, rafa({ version, pin: '0.10.0' }))).toBe(stage);
  });

  it('is not moved by a stage of its own', () => {
    expect(moveStage(REFUSED_BY_HAND, rafa({ version: '0.9.0' }))).toBe('warn');
    expect(moveStage(WARNED_BY_HAND, rafa({ version: '1.0.0' }))).toBe('refuse');
  });
});

describe('an entry of a project\'s record', () => {
  it.each(AROUND_EXPIRY)('at project version %s reads %s', (version, stage) => {
    expect(moveStage(ENTRY, project({ version }))).toBe(stage);
  });

  it('is not moved by its own stage in a project with a version', () => {
    expect(moveStage(REFUSED_BY_HAND, project({ version: '0.9.0' }))).toBe('warn');
    expect(moveStage(WARNED_BY_HAND, project({ version: '1.0.0' }))).toBe('refuse');
    // The control: the same entry, where its stage does decide.
    expect(moveStage(REFUSED_BY_HAND, project({ version: null }))).toBe('refuse');
  });

  it('reads its own stage in a project with no version, else warn', () => {
    expect(moveStage(ENTRY, project({ version: null }))).toBe('warn');
    expect(moveStage(WARNED_BY_HAND, project({ version: null }))).toBe('warn');
    expect(moveStage(REFUSED_BY_HAND, project({ version: null }))).toBe('refuse');
  });
});

describe('dangerous.movesWarnOnly', () => {
  it.each([
    ['rafa\'s entry past its expiry', ENTRY, rafa()],
    ['a project\'s entry past its expiry', ENTRY, project()],
    ['a project\'s entry refused by hand', REFUSED_BY_HAND, project({ version: null })],
  ])('turns the refuse of %s into warn', (_name, entry, context) => {
    expect(moveStage(entry, context)).toBe('refuse');
    expect(moveStage(entry, { ...context, warnOnly: true })).toBe('warn');
  });

  it('leaves valid and warn as they are', () => {
    expect(moveStage(ENTRY, rafa({ pin: '0.1.0', warnOnly: true }))).toBe('valid');
    expect(moveStage(ENTRY, rafa({ version: '0.9.0', warnOnly: true }))).toBe('warn');
    expect(moveStage(ENTRY, project({ version: null, warnOnly: true }))).toBe('warn');
  });
});

describe('a value that is no version', () => {
  it('throws naming it', () => {
    expect(() => moveStage(ENTRY, project({ version: 'v1.0.0' }))).toThrow('the version a move is read at is "v1.0.0", which is no version');
    expect(() => moveStage(ENTRY, rafa({ pin: 'latest' }))).toThrow('writtenFor is "latest", which is no version');
    expect(() => moveStage({ ...ENTRY, expires: '1' }, rafa())).toThrow('expires of the move of docs/old is "1"');
    expect(() => moveStage({ ...ENTRY, validTo: '' }, rafa({ pin: '0.1.0' }))).toThrow('validTo of the move of docs/old is ""');
  });
});
