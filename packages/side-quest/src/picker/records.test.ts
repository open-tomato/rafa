/** What a quest record must hold, and what the file source does with a file that does not. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createFileQuestSource, parseQuestRecords } from './records.js';

const sudoku = { id: 'sudoku', name: 'Sudoku', command: ['bun', 'sudoku.ts'], kind: 'game', usualMs: 600_000, changes: false, source: 'built-in' } as const;
const shell = { id: 'shell', name: 'Shell', command: ['zsh'], kind: 'chore', changes: false, source: 'personal' } as const;

describe('parseQuestRecords', () => {
  test('records are validated one by one, and a bad one is named', () => {
    const parsed = parseQuestRecords([sudoku, { id: 'x' }, { ...shell, command: [] }, 'nope']);
    expect(parsed.records).toEqual([sudoku]);
    expect(parsed.problems.length).toBe(3);
    expect(parsed.problems[0]).toContain('record 2');
  });

  test('a value that is not a list gives no records and one problem', () => {
    expect(parseQuestRecords({ quests: [] })).toEqual({ records: [], problems: ['the quest list must be an array'] });
  });

  test('the second record of an id is a problem and is dropped', () => {
    expect(parseQuestRecords([sudoku, { ...shell, id: 'sudoku' }, shell])).toEqual({
      records: [sudoku, shell],
      problems: ['record 2: id "sudoku" is taken by an earlier record'],
    });
  });

  test('a bad record does not take its id from a good one', () => {
    expect(parseQuestRecords([{ ...shell, kind: 'toy' }, shell]).records).toEqual([shell]);
  });

  test('a field the record does not name is not kept', () => {
    const { records } = parseQuestRecords([{ ...shell, lastPlayed: 1 }]);
    expect(records).toStrictEqual([shell]);
  });

  const wrong: readonly (readonly [string, Readonly<Record<string, unknown>>])[] = [
    ['id', { id: '' }],
    ['id', { id: 7 }],
    ['name', { name: '' }],
    ['command', { command: 'zsh' }],
    ['command', { command: [''] }],
    ['command', { command: ['zsh', 1] }],
    ['kind', { kind: 'toy' }],
    ['usualMs', { usualMs: '60000' }],
    ['usualMs', { usualMs: 0 }],
    ['usualMs', { usualMs: null }],
    ['changes', { changes: 'no' }],
    ['source', { source: 'stranger' }],
  ];
  test.each(wrong)('a wrong %s is named: %j', (field, change) => {
    const { records, problems } = parseQuestRecords([{ ...sudoku, ...change }]);
    expect(records).toEqual([]);
    expect(problems.length).toBe(1);
    expect(problems[0]).toStartWith(`record 1: ${field} must be `);
  });
});

describe('createFileQuestSource', () => {
  let folder = '';
  let problems: readonly string[] = [];
  const report = (problem: string): void => {
    problems = [...problems, problem];
  };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'side-quest-picker-'));
    problems = [];
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  test('a missing file gives an empty list and reports why', async () => {
    expect(await createFileQuestSource('/nonexistent/quests.json', report).list()).toEqual([]);
    expect(problems.length).toBe(1);
    expect(problems[0]).toContain('/nonexistent/quests.json');
  });

  test('a damaged file gives an empty list and reports why', async () => {
    const path = join(folder, 'quests.json');
    writeFileSync(path, '[{"id": "sud');
    expect(await createFileQuestSource(path, report).list()).toEqual([]);
    expect(problems.length).toBe(1);
    expect(problems[0]).toStartWith(`${path}: the quest list cannot be read: `);
  });

  test('the good records of a file are listed, and each bad one is reported', async () => {
    const path = join(folder, 'quests.json');
    writeFileSync(path, JSON.stringify([sudoku, { id: 'x' }, shell]));
    expect(await createFileQuestSource(path, report).list()).toEqual([sudoku, shell]);
    expect(problems).toEqual([`${path}: record 2: name must be a text that is not empty`]);
  });

  test('without a report a bad file is still an empty list', async () => {
    expect(await createFileQuestSource(join(folder, 'none.json')).list()).toEqual([]);
  });

  test('a changed file is read anew', async () => {
    const path = join(folder, 'quests.json');
    const source = createFileQuestSource(path, report);
    writeFileSync(path, JSON.stringify([sudoku]));
    expect(await source.list()).toEqual([sudoku]);
    writeFileSync(path, JSON.stringify([shell]));
    expect(await source.list()).toEqual([shell]);
    expect(problems).toEqual([]);
  });
});
