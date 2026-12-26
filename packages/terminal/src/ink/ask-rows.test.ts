/**
 * Tests for what an open question looks like, on states that `openAsk` and
 * `pressKey` made. How the rows get on a terminal is in
 * `test/questions.integration.test.ts`.
 */
import type { AskRowsOptions } from './ask-rows.js';
import type { AskState } from '../questions.js';
import type { Choice, Line, Question } from '../types.js';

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
