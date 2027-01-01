/** The picker's groups, their order, and that no quest is in two of them. */
import type { QuestRecord } from './records.js';

import { describe, expect, test } from 'bun:test';

import { buildPickerList } from './list.js';

const sudoku: QuestRecord = { id: 'sudoku', name: 'Sudoku', command: ['bun', 'sudoku.ts'], kind: 'game', usualMs: 600_000, changes: false, source: 'built-in' };
const outdated: QuestRecord = { id: 'outdated', name: 'Check stale packages', command: ['bun', 'outdated'], kind: 'chore', usualMs: 60_000, changes: false, source: 'team' };
const update: QuestRecord = { id: 'update', name: 'Update packages', command: ['bun', 'update'], kind: 'chore', usualMs: 120_000, changes: true, source: 'team' };
const shell: QuestRecord = { id: 'shell', name: 'Shell', command: ['zsh'], kind: 'chore', changes: false, source: 'personal' };
const all: readonly QuestRecord[] = [sudoku, outdated, update, shell];

describe('buildPickerList, the time left', () => {
  test('with three minutes left, what fits comes first and a changing chore waits', () => {
    expect(buildPickerList({ records: all, savedIds: [], remainingMs: 180_000, changesSafe: false })).toEqual({
      resume: [],
      now: [outdated, shell, sudoku],
      afterThisWait: [update],
    });
  });

  test('with no estimate the given order is kept', () => {
    expect(buildPickerList({ records: all, savedIds: [], changesSafe: true }).now).toEqual(all);
  });

  test('each group of the order by time keeps the given order', () => {
    const { now } = buildPickerList({ records: [shell, update, sudoku, outdated], savedIds: [], remainingMs: 180_000, changesSafe: true });
    expect(now).toEqual([update, outdated, shell, sudoku]);
  });

  test('a quest that takes exactly the time left fits, and one millisecond less does not hold it', () => {
    const at = (remainingMs: number): readonly QuestRecord[] => buildPickerList({ records: [shell, outdated], savedIds: [], remainingMs, changesSafe: true }).now;
    expect(at(60_000)).toEqual([outdated, shell]);
    expect(at(59_999)).toEqual([shell, outdated]);
  });

  test('no time left is an estimate too', () => {
    expect(buildPickerList({ records: all, savedIds: [], remainingMs: 0, changesSafe: true }).now).toEqual([shell, sudoku, outdated, update]);
  });
});

describe('buildPickerList, quests started before', () => {
  test('the parked quest is first under resume and not repeated', () => {
    const list = buildPickerList({ records: all, parked: { questId: 'sudoku' }, savedIds: ['sudoku', 'outdated'], changesSafe: true });
    expect(list.resume).toEqual([sudoku, outdated]);
    expect(list.now).toEqual([update, shell]);
  });

  test('the parked quest comes before a saved one listed ahead of it', () => {
    const list = buildPickerList({ records: all, parked: { questId: 'shell' }, savedIds: ['sudoku', 'shell'], changesSafe: true });
    expect(list.resume).toEqual([shell, sudoku]);
  });

  test('a parked quest whose record is gone is left out', () => {
    expect(buildPickerList({ records: [shell], parked: { questId: 'gone' }, savedIds: [], changesSafe: true }).resume).toEqual([]);
  });

  test('a parked quest that changes something waits when that is not safe', () => {
    const input = { records: all, parked: { questId: 'update' }, savedIds: ['update'] };
    expect(buildPickerList({ ...input, changesSafe: false })).toEqual({ resume: [], now: [sudoku, outdated, shell], afterThisWait: [update] });
    expect(buildPickerList({ ...input, changesSafe: true })).toEqual({ resume: [update], now: [sudoku, outdated, shell], afterThisWait: [] });
  });
});
