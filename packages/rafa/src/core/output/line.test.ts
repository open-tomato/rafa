/**
 * Tests for `line.ts`: what a line is built from, what it reads back as,
 * and that no line prints two rows.
 *
 * The folding cases compare whole strings, and the case of a tab and a run
 * of spaces is their control: white space that breaks no row stays as it is.
 */
import type { Line } from '../../ports/message.js';

import { describe, expect, it } from 'bun:test';

import { issueRef, line, marked, nextLine, plainLine, statusMark } from './line.js';

describe('line', () => {
  it('joins strings and a marked part into one plain line', () => {
    const merged = line('Merged ', { text: '#13', mark: 'issue', tone: 'pr' }, ' into main');

    expect(plainLine(merged)).toBe('Merged #13 into main');
    expect(merged).toEqual({
      parts: [{ text: 'Merged ' }, { text: '#13', mark: 'issue', tone: 'pr' }, { text: ' into main' }],
    });
  });

  it('takes a list of parts in place, beside strings and single parts', () => {
    const built = line('a', [{ text: 'b', mark: 'dim' }, { text: 'c' }], { text: 'd', mark: 'file', href: 'file:///d' });

    expect(built.parts).toEqual([
      { text: 'a' },
      { text: 'b', mark: 'dim' },
      { text: 'c' },
      { text: 'd', mark: 'file', href: 'file:///d' },
    ]);
  });

  it('folds a newline inside a part to one space, and keeps the mark', () => {
    const built = line('Title: ', { text: 'first\nsecond', mark: 'title' });

    expect(built.parts).toEqual([{ text: 'Title: ' }, { text: 'first second', mark: 'title' }]);
  });

  it('leaves the part it was handed as it was', () => {
    const part = marked('title', 'first\nsecond');

    line(part);

    expect(part.text).toBe('first\nsecond');
  });

  it('holds no part when it is given nothing', () => {
    expect(line()).toEqual({ parts: [] });
    expect(plainLine(line())).toBe('');
  });
});

describe('plainLine', () => {
  it.each([
    ['a newline', 'one\ntwo', 'one two'],
    ['a run of newlines', 'one\n\n\ntwo', 'one two'],
    ['a Windows line break', 'one\r\ntwo', 'one two'],
    ['a lone carriage return', 'one\rtwo', 'one two'],
    ['an opening and a closing newline', '\none\n', ' one '],
  ])('folds %s to one space in a line built by hand', (_name, text, expected) => {
    const byHand: Line = { parts: [{ text: '[' }, { text, mark: 'title' }, { text: ']' }] };

    expect(plainLine(byHand)).toBe(`[${expected}]`);
  });

  it('keeps white space that breaks no row', () => {
    expect(plainLine({ parts: [{ text: '  a\tb   c ' }] })).toBe('  a\tb   c ');
  });
});

describe('the part helpers', () => {
  it('writes an issue number with its tone, an issue unless one is named', () => {
    expect(issueRef(12)).toEqual({ text: '#12', mark: 'issue', tone: 'issue' });
    expect(issueRef(13, 'pr')).toEqual({ text: '#13', mark: 'issue', tone: 'pr' });
  });

  it('writes a status with its tone', () => {
    expect(statusMark('ok', '✓')).toEqual({ text: '✓', mark: 'status', tone: 'ok' });
  });

  it('marks text, with a link only when one is given', () => {
    expect(marked('branch', 'main')).toStrictEqual({ text: 'main', mark: 'branch' });
    expect(marked('file', 'a.ts', 'file:///a.ts')).toStrictEqual({ text: 'a.ts', mark: 'file', href: 'file:///a.ts' });
  });
});

describe('nextLine', () => {
  it('marks the command and puts why after a dash', () => {
    const next = nextLine('rafa pr merge 41 --yes', 'merge #41 into main');

    expect(plainLine(next)).toBe('↳ next: rafa pr merge 41 --yes — merge #41 into main');
    expect(next.parts).toStrictEqual([
      { text: '↳ next: ' },
      { text: 'rafa pr merge 41 --yes', mark: 'command' },
      { text: ' — merge #41 into main' },
    ]);
  });

  it('ends at the command, with no dash, when no why is given', () => {
    expect(plainLine(nextLine('rafa release tag'))).toBe('↳ next: rafa release tag');
  });

  it('stays on one row when why holds a line break', () => {
    expect(plainLine(nextLine('rafa next', 'one\ntwo'))).toBe('↳ next: rafa next — one two');
  });
});
