/**
 * Tests for what an open question looks like, on states that `openAsk` and
 * `pressKey` made. How the rows get on a terminal is in
 * `test/questions.integration.test.ts`.
 */
import type { AskRowsOptions } from './ask-rows.js';
import type { AskState } from '../questions.js';
import type { AnswerEffect, Choice, Line, Question } from '../types.js';

import { describe, expect, it } from 'bun:test';

import { paintLine } from '../paint.js';
import { openAsk, pressKey } from '../questions.js';

import { askRows } from './ask-rows.js';

/** The keys that the typed text here stands for. Every other character is itself. */
const NAMES: Readonly<Record<string, string>> = { '↑': 'up', '↓': 'down', '←': 'left', '\r': 'enter' };

function line(text: string): Line {
  return { parts: [{ text }] };
}

function choices(...labels: readonly string[]): Choice[] {
  return labels.map((label) => ({ value: label, label }));
}

function question(kind: Question['kind'], more: Partial<Question> = {}): Question {
  return { id: kind, kind, text: line('Well?'), ...more };
}

/** The state after `typed`. */
function typing(questions: readonly Question[], typed = ''): AskState {
  return Array.from(typed).reduce((state, input) => pressKey(state, { name: NAMES[input] ?? 'char', input }), openAsk({ questions }));
}

/** The rows with colour off, in a window with room for all of them unless `options` say otherwise. */
function read(state: AskState, options: Partial<AskRowsOptions> = {}): string[] {
  return askRows(state, {
    columns: 100,
    room: 30,
    paint: (given) => paintLine(given, { colour: false, links: false }),
    ...options,
  });
}

describe('the rows of a question', () => {
  it('say of a confirm what Enter takes', () => {
    expect(read(typing([question('confirm')]))).toEqual(['Well?', 'y yes · n no · Enter for no · Esc cancel']);
    expect(read(typing([question('confirm', { initial: true })]))).toEqual(['Well?', 'y yes · n no · Enter for yes · Esc cancel']);
  });

  it('show the text of a text up to where the next character goes', () => {
    expect(read(typing([question('text', { initial: 'fi' })], 'x'))).toEqual(['Well?', '❯ fix█', 'Enter done · Esc cancel']);
  });

  it('point at one choice of a select, and set those of a group in under its heading', () => {
    const grouped = [{ value: 'a', label: 'One', group: 'Few' }, { value: 'b', label: 'Two', group: 'Few' }, ...choices('Many')];

    expect(read(typing([question('select', { choices: grouped })], '↓'))).toEqual([
      'Well?',
      '  Few',
      '    One',
      '❯   Two',
      '  Many',
      '↑↓ move · type to filter · Enter choose · Esc cancel',
    ]);
  });

  it('mark what is on in a multi-select, and count it with what the filter hides', () => {
    const state = typing([question('multi-select', { choices: choices('One', 'Two'), initial: ['One', 'no choice'] })], 'tw ');

    expect(read(state)).toEqual([
      'Well? (2 on)',
      'Filter: tw█',
      '❯ [x] Two',
      '↑↓ move · Space on or off · type to filter · Enter done · Esc cancel',
    ]);
    expect(read(typing([question('multi-select', { choices: choices('One', 'Two') })]))).toContain('  [ ] Two');
  });

  it('say so when a list has nothing to show', () => {
    expect(read(typing([question('select')]))[1]).toBe('  nothing to choose from');
    expect(read(typing([question('select', { choices: choices('One') })], 'x')).slice(1, 3)).toEqual(['Filter: x█', '  nothing matches']);
  });

  it('put what is wrong with an answer right below it', () => {
    const state = typing([question('text', { validate: () => 'Not that.' })], 'a\r');

    expect(read(state)).toEqual(['Well?', '❯ a█', 'Not that.', 'Enter done · Esc cancel']);
  });

  it('name the way back only where there is one', () => {
    const questions = [question('confirm'), question('text')];

    expect(read(typing(questions)).at(-1)).not.toContain('back');
    expect(read(typing(questions, 'y')).at(-1)).toBe('Enter done · ← back · Esc cancel');
    expect(read(typing(questions, 'y←')).at(-1)).not.toContain('back');
  });

  it('are none once asking has ended', () => {
    expect(read(typing([question('confirm')], 'y'), { title: line('Title') })).toEqual([]);
  });
});

describe('the rows in a window', () => {
  it('have the title and an empty one above, and wrap at the width', () => {
    const state = typing([question('text', { text: line('Which one is it to be?') })], 'a very long name');

    expect(read(state, { title: line('A title that is long'), columns: 12 })).toEqual([
      'A title that',
      'is long',
      '',
      'Which one is',
      'it to be?',
      '❯ a very ',
      'long name█',
      'Enter done ·',
      'Esc cancel',
    ]);
  });

  it('cut a word that is wider than the window in two', () => {
    expect(read(typing([question('text', { initial: 'integration' })]), { columns: 8 }).slice(0, 3)).toEqual(['Well?', '❯ integr', 'ation█']);
    expect(read(typing([question('confirm', { text: line('integration?') })]), { columns: 8 }).slice(0, 2)).toEqual(['integrat', 'ion?']);
  });

  it('each open and close their own colours', () => {
    const state = typing([question('confirm', { text: { parts: [{ text: 'one two', mark: 'title' }] } })]);
    const rows = askRows(state, { columns: 5, room: 30, paint: (given) => paintLine(given, { colour: true, links: false }) });

    expect(rows.slice(0, 2).map((row) => Bun.stripANSI(row))).toEqual(['one', 'two']);
    expect(rows.slice(0, 2).every((row) => row.startsWith('\u001b[1m') && /\[(?:0|22)m$/.test(row))).toBe(true);
  });

  const LABELS = Array.from({ length: 20 }, (_none, index) => `choice ${index + 1}`);
  const windows: readonly (readonly [string, string, readonly string[]])[] = [
    ['first', '', ['❯ choice 1', '  choice 2', '  choice 3', '  … 17 below']],
    ['middle', '↓'.repeat(9), ['  choice 9', '❯ choice 10', '  choice 11', '  … 8 above · 9 below']],
    ['last', '↑', ['  choice 18', '  choice 19', '❯ choice 20', '  … 17 above']],
  ];

  it.each(windows)('are the ones around the cursor of a long list, on its %s choice', (_which, typed, shown) => {
    const rows = read(typing([question('select', { choices: choices(...LABELS) })], typed), { room: 6 });

    expect(rows.slice(1, -1)).toEqual([...shown]);
    expect(rows).toHaveLength(6);
  });

  it('are all of a list that just fits', () => {
    const rows = read(typing([question('select', { choices: choices(...LABELS) })]), { room: 22 });

    expect(rows.slice(1, -1).map((row) => row.slice(2))).toEqual(LABELS);
  });

  it('keep the choice of the cursor where there is no room for a list', () => {
    const rows = read(typing([question('select', { choices: choices(...LABELS) })], '↓↓'), { room: 2 });

    expect(rows.slice(0, 2)).toEqual(['Well?', '❯ choice 3']);
  });
});

describe('the rows of a change that waits', () => {
  const FIRST = question('text', { id: 'first', text: line('First?') });

  /** The state after a new answer to the first question, which does `effects` to the ones behind it. Each of those is asked by its id. */
  function changing(effects: Readonly<Record<string, AnswerEffect>>, more: Partial<Question> = {}): AskState {
    const behind = Object.keys(effects).map((id) => question('text', { id, text: line(`${id}?`), ...more }));
    const last = question('text', { id: 'last' });
    const typed = `${'\r'.repeat(behind.length + 1)}${'←'.repeat(behind.length + 1)}x\r`;
    return Array.from(typed).reduce(
      (state, input) => pressKey(state, { name: NAMES[input] ?? 'char', input }),
      openAsk({ questions: [FIRST, ...behind, last] }, () => new Map(Object.entries(effects))),
    );
  }

  const KEYS = 'Enter change · Esc keep';
  const REMOVED = 'This change removes the answer to:';
  const AGAIN = 'This change asks again:';
  const FIVE = { a: 'removed', b: 'ask-again', c: 'removed', d: 'ask-again', e: 'removed' } as const;

  it('list what is removed and then what is asked again, and name nothing that is kept', () => {
    const state = changing({ a: 'ask-again', b: 'removed', c: 'kept', d: 'removed' });

    expect(read(state, { title: line('Title') })).toEqual(['Title', '', REMOVED, '  b?', '  d?', AGAIN, '  a?', KEYS]);
  });

  it.each([
    ['removed', REMOVED],
    ['ask-again', AGAIN],
  ] as const)('have one heading when all are %s', (effect, heading) => {
    expect(read(changing({ a: effect, b: effect }))).toEqual([heading, '  a?', '  b?', KEYS]);
  });

  it('are those of the question again after Escape, and of the next one after Enter', () => {
    const state = changing({ a: 'removed' });

    expect(read(pressKey(state, { name: 'escape', input: '' }))).toEqual(['First?', '❯ █', 'Enter done · Esc cancel']);
    expect(read(pressKey(state, { name: 'enter', input: '' })).at(0)).toBe('a?');
  });

  const windows: readonly (readonly [number, readonly string[]])[] = [
    [8, [REMOVED, '  a?', '  c?', '  e?', AGAIN, '  b?', '  d?']],
    [7, [REMOVED, '  a?', '  c?', '  e?', '  … 2 asked again']],
    [5, [REMOVED, '  a?', '  c?', '  … 1 removed · 2 asked again']],
    [3, ['  … 3 removed · 2 asked again']],
    [2, ['  … 3 removed · 2 asked again']],
  ];

  it.each(windows)('are cut to a window of %i, and count what is left out', (room, rows) => {
    expect(read(changing(FIVE), { room })).toEqual([...rows, KEYS]);
  });

  it('keep the count and the keys where there is no room for either', () => {
    expect(read(changing(FIVE), { room: 1 })).toEqual(['  … 3 removed · 2 asked again', KEYS]);
  });

  it('leave each heading and question on one row, and wrap the keys', () => {
    const state = changing({ a: 'removed' }, { text: line('A question that is long?') });

    expect(read(state, { columns: 18 })).toEqual([REMOVED, '  A question that is long?', 'Enter change · Esc', 'keep']);
  });

  it('show each question in its own colours', () => {
    const state = changing({ a: 'removed' }, { text: { parts: [{ text: 'Merge ' }, { text: '#12', mark: 'issue' }] } });
    const rows = askRows(state, { columns: 100, room: 30, paint: (given) => paintLine(given, { colour: true, links: false }) });

    expect(rows[1]).toBe('  Merge \u001b[36m#12\u001b[0m');
  });
});
