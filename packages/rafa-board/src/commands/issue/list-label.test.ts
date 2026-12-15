/**
 * Tests for the `--label` narrowing of `rafa issue list`
 * (`packages/rafa-board/src/commands/issue/list-label.ts`): no label
 * named passes every issue, one label passes the issues carrying it,
 * two labels pass only the issues carrying both (AND), and a label no
 * issue carries passes none.
 *
 * Each narrowing that drops an issue sits beside one that keeps an
 * issue, the control that the function can answer both ways.
 *
 * `readLabelFlag` reads every `--label` off the line's words: each
 * spelling `parseArgs` reads, a word after `--` and the value of another
 * flag left alone, a context with no words falling back to the flags,
 * and a bare, negated or blank `--label` refused. A control parses the
 * same words with `parseArgs`, whose flags keep only the later label, so
 * the reading of the words is what holds both.
 */
import { CommandExit } from '@open-tomato/rafa/core/command';
import { parseArgs } from '@open-tomato/rafa/core/command/parseArgs';
import { describe, expect, it } from 'bun:test';

import { ISSUE_LIST_LABEL_FLAG } from './declarations.js';
import { carriesEveryLabel, readLabelFlag } from './list-label.js';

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

/** The usage a refusal is handed. */
const USAGE = 'rafa issue list [--label=<name>]...';

/** The labels the words `argv` name, with the flags `parseArgs` reads off the same words. */
function labelsOf(argv: readonly string[]): readonly string[] | undefined {
  return readLabelFlag(parseArgs(argv, { flags: [ISSUE_LIST_LABEL_FLAG] }).flags, argv, USAGE);
}

/** The exit code and message `read` throws, or null when it throws none. */
function refusalOf(read: () => unknown): { exitCode: number; message: string } | null {
  try {
    read();
  } catch (error) {
    if (error instanceof CommandExit) return { exitCode: error.exitCode, message: error.message };
    throw error;
  }
  return null;
}

describe('readLabelFlag', () => {
  it('answers undefined for a line naming no label', () => {
    expect(labelsOf([])).toBeUndefined();
    expect(labelsOf(['--labels', '--type=bug'])).toBeUndefined();
  });

  it('reads one label in either spelling', () => {
    expect(labelsOf(['--label=type:bug'])).toEqual(['type:bug']);
    expect(labelsOf(['--label', 'type:bug'])).toEqual(['type:bug']);
  });

  it('reads every --label typed, in order, where the parsed flags keep only the later', () => {
    const argv = ['--label=type:bug', '--search', 'timeout', '--label', 'module:board'];

    expect(parseArgs(argv, { flags: [ISSUE_LIST_LABEL_FLAG] }).flags['label']).toBe('module:board');
    expect(labelsOf(argv)).toEqual(['type:bug', 'module:board']);
  });

  it('reads no word after -- and no value of another flag as a label', () => {
    expect(labelsOf(['--search', '--label=x'])).toEqual(['x']);
    expect(labelsOf(['--search=--label', '--', '--label=after'])).toBeUndefined();
  });

  it('falls back to the one value the flags hold when the context carries no words', () => {
    expect(readLabelFlag({ label: 'type:bug' }, [], USAGE)).toEqual(['type:bug']);
    expect(readLabelFlag({}, [], USAGE)).toBeUndefined();
  });

  it.each([
    [['--label'], '--label needs a value: --label=<value>'],
    [['--no-label'], '--label needs a value: --label=<value>'],
    [['--label=type:bug', '--label='], '--label cannot be blank: --label=<value>'],
    [['--label=  '], '--label cannot be blank: --label=<value>'],
  ])('refuses %j with exit code 1', (argv, problem) => {
    expect(refusalOf(() => labelsOf(argv))).toEqual({ exitCode: 1, message: `❌ ${problem}\nUsage: ${USAGE}` });
  });

  it('refuses nothing for a label that is typed, the control for the refusals', () => {
    expect(refusalOf(() => labelsOf(['--label=type:bug']))).toBeNull();
  });
});
