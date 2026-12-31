import type { RowsOptions } from './rows.js';
import type { LiveState } from '../types.js';

import { describe, expect, it } from 'bun:test';

import { liveRows } from './rows.js';

const ROOM = 5;
const BAR = 20;

/** The rows as they read with colour off. */
function read(states: readonly LiveState[], options: Partial<RowsOptions> = {}): string[] {
  const live = new Map(states.map((state, index) => [`${index}`, state]));
  return liveRows(live, { turn: null, room: ROOM, ...options })
    .map(({ parts }) => parts.map(({ text }) => text).join(''));
}

function state(text: string, progress?: LiveState['progress']): LiveState {
  return { line: { parts: [{ text }] }, ...(progress && { progress }) };
}

function bar(cells: number): string {
  return '█'.repeat(cells) + '░'.repeat(BAR - cells);
}

describe('liveRows', () => {
  it('makes one row for each line, in their order', () => {
    expect(read([state('one'), state('two')])).toEqual(['one', 'two']);
    expect(read([])).toEqual([]);
  });

  it('keeps the parts of the line, marks and links included', () => {
    const parts = [{ text: 'Read ' }, { text: '#12', mark: 'issue', href: 'https://example.com/12' }] as const;

    expect(liveRows(new Map([['a', { line: { parts } }]]), { turn: null, room: ROOM })).toEqual([{ parts: [...parts] }]);
  });

  it('puts the spinner in front, another frame at each turn, and the first again after the last', () => {
    const frames = Array.from({ length: 11 }, (_none, turn) => read([state('one')], { turn })[0] ?? '');

    expect(frames[0]).toBe('⠋ one');
    expect(new Set(frames).size).toBe(10);
    expect(frames[10]).toBe(frames[0] ?? '');
  });

  it('keeps one frame in front of a quiet line, while the others go on turning', () => {
    const quiet = { ...state('Waiting'), quiet: true };
    const turns = Array.from({ length: 11 }, (_none, turn) => read([quiet, state('Compiling')], { turn }));

    expect(new Set(turns.map(([row]) => row))).toEqual(new Set(['⠋ Waiting']));
    expect(new Set(turns.map(([, row]) => row)).size).toBe(10);
  });

  it('turns the spinner of a line that is marked as not quiet', () => {
    const states = [{ ...state('Waiting'), quiet: false }];

    expect(read(states, { turn: 1 })).toEqual(['⠙ Waiting']);
  });

  it('shows a quiet line by its words alone when lines keep still', () => {
    expect(read([{ ...state('Waiting'), quiet: true }])).toEqual(['Waiting']);
  });

  it('draws the bar of a quiet line', () => {
    expect(read([{ ...state('Waiting', { done: 1, total: 4 }), quiet: true }], { turn: 3 })).toEqual([`⠋ Waiting ${bar(5)} 25%`]);
  });

  const progress: readonly (readonly [string, number, number, number, number])[] = [
    ['nothing done', 0, 4, 0, 0],
    ['a part', 1, 4, 5, 25],
    ['nearly all, which is never full', 999, 1000, 19, 99],
    ['all', 4, 4, 20, 100],
    ['more than all', 9, 4, 20, 100],
    ['less than nothing', -1, 4, 0, 0],
    ['no total', 3, 0, 0, 0],
    ['what is no number', Number.NaN, 4, 0, 0],
    ['a share that falls short of its number in floating point', 29, 100, 5, 29],
  ];

  it.each(progress)('draws a bar for %s', (_what, done, total, cells, percent) => {
    expect(read([state('Packing', { done, total })])).toEqual([`Packing ${bar(cells)} ${percent}%`]);
  });

  it('never makes more rows than there is room for, and says how many lines it leaves out', () => {
    const states = Array.from({ length: 7 }, (_none, index) => state(`line ${index + 1}`));

    expect(read(states.slice(0, ROOM))).toHaveLength(ROOM);
    expect(read(states)).toEqual(['line 1', 'line 2', 'line 3', 'line 4', '… 3 more']);
    expect(read(states, { room: 1 })).toEqual(['… 7 more']);
  });
});
