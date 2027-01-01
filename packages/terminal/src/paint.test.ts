/** Tests for `paintLine`: the colour of each mark, links, and the plain text left with colour off. */
import type { Line, LinePart, LineTone } from './types.js';

import { describe, expect, it } from 'bun:test';

import { paintLine } from './paint.js';

const HREF = 'https://example.com/pull/13';

/** One part, painted with colour on and no links. */
function painted(part: LinePart): string {
  return paintLine({ parts: [part] }, { colour: true, links: false });
}

/** `text` in the SGR code `code`. */
function sgr(code: number, text: string): string {
  return `\u001b[${code}m${text}\u001b[0m`;
}

describe('paintLine with colour on', () => {
  const rows: readonly (readonly [string, Omit<LinePart, 'text'>, number])[] = [
    ['status ok green', { mark: 'status', tone: 'ok' }, 32],
    ['status warn yellow', { mark: 'status', tone: 'warn' }, 33],
    ['status error red', { mark: 'status', tone: 'error' }, 31],
    ['time grey', { mark: 'time' }, 90],
    ['dim grey', { mark: 'dim' }, 90],
    ['command light green', { mark: 'command' }, 92],
  ];

  it.each(rows)('draws %s', (_name, marks, code) => {
    expect(painted({ text: 'words', ...marks })).toBe(sgr(code, 'words'));
  });

  it('draws the four issue tones differently, and one with no tone as an issue', () => {
    const tones: readonly LineTone[] = ['issue', 'bug', 'epic', 'pr'];
    const drawn = tones.map((tone) => painted({ text: '#12', mark: 'issue', tone }));

    expect(new Set(drawn).size).toBe(4);
    expect(drawn).not.toContain('#12');
    expect(drawn.map((text) => Bun.stripANSI(text))).toEqual(['#12', '#12', '#12', '#12']);
    expect(painted({ text: '#12', mark: 'issue' })).toBe(drawn[0] ?? '');
  });

  it('highlights a branch, a commit and a file in a tone each, and a title and a choice', () => {
    const drawn = (['branch', 'commit', 'file', 'title', 'choice'] as const).map((mark) => painted({ text: 'x', mark }));

    expect(new Set(drawn).size).toBe(5);
    expect(drawn).not.toContain('x');
  });

  it('leaves plain words, a tone with no mark, a status with no tone and an empty part as they are', () => {
    expect(painted({ text: 'words' })).toBe('words');
    expect(painted({ text: 'words', tone: 'ok' })).toBe('words');
    expect(painted({ text: 'words', mark: 'status' })).toBe('words');
    expect(painted({ text: '', mark: 'status', tone: 'ok' })).toBe('');
  });
});

describe('the links of paintLine', () => {
  const line: Line = { parts: [{ text: 'see ' }, { text: '#13', mark: 'issue', tone: 'pr', href: HREF }] };

  it('wraps a part with an href in an OSC 8 link when links is true', () => {
    expect(paintLine(line, { colour: true, links: true }))
      .toBe(`see \u001b]8;;${HREF}\u001b\\${sgr(94, '#13')}\u001b]8;;\u001b\\`);
  });

  it('writes no link when links is false', () => {
    expect(paintLine(line, { colour: true, links: false })).toBe(`see ${sgr(94, '#13')}`);
  });

  it('writes no link for a part with no href, or an empty one', () => {
    const parts = [{ text: 'here' }, { text: ' and there', href: '' }];

    expect(paintLine({ parts }, { colour: true, links: true })).toBe('here and there');
  });

  it('encodes what an address cannot hold, so it cannot end the sequence early', () => {
    const parts = [{ text: 'x', href: 'https://e.com/a%20b/é \u001b\\\u0007' }];

    expect(paintLine({ parts }, { colour: true, links: true }))
      .toBe('\u001b]8;;https://e.com/a%20b/%C3%A9%20%1B\\%07\u001b\\x\u001b]8;;\u001b\\');
  });
});

describe('paintLine with colour off', () => {
  it.each([true, false])('is the text of the parts joined, with links %p', (links) => {
    const parts: readonly LinePart[] = [
      { text: '✓ merged', mark: 'status', tone: 'ok' },
      { text: ' ' },
      { text: '#13', mark: 'issue', tone: 'pr', href: HREF },
      { text: ' into ' },
      { text: 'main', mark: 'branch' },
      { text: ' 3s', mark: 'time' },
    ];

    expect(paintLine({ parts }, { colour: false, links })).toBe('✓ merged #13 into main 3s');
  });

  it('is empty for a line with no parts', () => {
    expect(paintLine({ parts: [] }, { colour: false, links: false })).toBe('');
  });
});
