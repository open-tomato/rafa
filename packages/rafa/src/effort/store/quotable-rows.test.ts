/**
 * `quotable-rows.ts`: the rows `quoteOf` answers nothing for, then the
 * text it answers, over plain records and the registry's own entries.
 * That the registry covers every merged table and names columns that
 * exist is `merge-rules.sweep.test.ts`'s to hold.
 */
import type { QuotableEntry } from './quotable-rows.js';

import { describe, expect, it } from 'bun:test';

import { QUOTABLE_ROWS, quoteOf } from './quotable-rows.js';

/** The registry's entry of `table`, or a failure naming the table. */
function entryOf(table: string): QuotableEntry {
  const entry = QUOTABLE_ROWS[table];
  if (entry === undefined) throw new Error(`QUOTABLE_ROWS has no entry for ${table}`);
  return entry;
}

const FINDINGS = entryOf('findings');
const BUGS = entryOf('out_of_scope_bugs');

describe('quoteOf, a row with no quote', () => {
  it.each([
    ['every quoted column NULL', { what: null, cause: null, resolution: null }],
    ['every quoted column empty', { what: '', cause: '', resolution: '' }],
    ['only whitespace', { what: '  ', cause: '\n', resolution: '\t' }],
  ])('answers null for a blank text: %s', (_label, columns) => {
    expect(quoteOf(FINDINGS, { ...columns, artifact: 'error: no such file' })).toBeNull();
  });

  it.each([
    ['the number 1, as SQLite answers it', 1],
    ['the text 1, as Postgres answers a bigint', '1'],
    ['the bigint 1', 1n],
  ])('answers null for a security bug: %s', (_label, security) => {
    expect(quoteOf(BUGS, { what: 'the token is printed', security })).toBeNull();
  });

  it.each([
    ['the number 0', 0],
    ['the text 0', '0'],
    ['NULL', null],
    ['the number 11', 11],
  ])('quotes a bug whose security is %s', (_label, security) => {
    expect(quoteOf(BUGS, { what: 'the count is off by one', security })).toBe('the count is off by one');
  });

  it('does not read a NULL as the text null of a skip rule', () => {
    const entry: QuotableEntry = {
      quotable: true,
      columns: ['what'],
      kind: 'bug',
      dateColumn: 'collected_at',
      skip: { column: 'state', value: 'null' },
    };
    expect(quoteOf(entry, { what: 'kept', state: null })).toBe('kept');
    expect(quoteOf(entry, { what: 'left out', state: 'null' })).toBeNull();
  });

  it('answers null for an unquotable entry, whatever the row holds', () => {
    const row = { what: 'a symptom', summary: 'a change', task_line: 'an instruction' };
    expect(quoteOf(entryOf('task_reports'), row)).toBeNull();
    expect(quoteOf(entryOf('bug_routes'), row)).toBeNull();
  });
});

describe('quoteOf, the text of a row', () => {
  it('joins the columns in the order of the entry, not of the record', () => {
    const row = { resolution: 'pipe it through xargs', cause: 'zsh splits no words', what: 'eslint exits 2' };
    expect(quoteOf(FINDINGS, row)).toBe('eslint exits 2\nzsh splits no words\npipe it through xargs');
  });

  it.each([
    ['NULL', null],
    ['empty', ''],
  ])('leaves out a column that is %s, with no blank line in its place', (_label, cause) => {
    expect(quoteOf(FINDINGS, { what: 'eslint exits 2', cause, resolution: 'use xargs' })).toBe('eslint exits 2\nuse xargs');
  });

  it('keeps the whitespace of a text that is not blank', () => {
    expect(quoteOf(entryOf('changes'), { summary: '  indented\n' })).toBe('  indented\n');
  });

  it('quotes no column the entry does not name', () => {
    expect(quoteOf(entryOf('blockers'), { what: 'no database', artifact: 'ECONNREFUSED' })).toBe('no database');
  });
});

describe('QUOTABLE_ROWS', () => {
  it('quotes four tables, and skips only security bugs', () => {
    const quotable = Object.fromEntries(Object.entries(QUOTABLE_ROWS).filter(([, entry]) => entry.quotable));
    expect(quotable).toEqual({
      findings: {
        quotable: true,
        columns: ['what', 'cause', 'resolution'],
        kind: 'finding',
        dateColumn: 'collected_at',
      },
      out_of_scope_bugs: {
        quotable: true,
        columns: ['what'],
        kind: 'bug',
        dateColumn: 'collected_at',
        skip: { column: 'security', value: 1 },
      },
      changes: { quotable: true, columns: ['summary'], kind: 'change', dateColumn: 'collected_at' },
      blockers: { quotable: true, columns: ['what'], kind: 'blocker', dateColumn: 'collected_at' },
    });
  });

  it('names the other fifteen merged tables as unquotable', () => {
    const unquotable = Object.keys(QUOTABLE_ROWS).filter((table) => !entryOf(table).quotable);
    expect(unquotable.sort()).toEqual([
      'bug_routes',
      'calibrations',
      'commits',
      'consultations',
      'devices',
      'dispatches',
      'plan_ci',
      'preflight',
      'reading_supersedes',
      'report_absences',
      'sessions',
      'skill_invocations',
      'stale_docs',
      'store_devices',
      'task_reports',
    ]);
  });
});
