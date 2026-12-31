import type { ReturnInput } from './return-cell.js';
import type { SeatMessage } from '../contract/events.js';
import type { StoredStatus } from '../store/store.js';

import { describe, expect, test } from 'bun:test';

import { renderReturnCell } from './return-cell.js';

const base: ReturnInput = { label: 'x', statuses: [], spans: [], clockText: (at) => `t${at}` };

function status(seq: number, at: number, name: string, summary: string, mark?: SeatMessage['mark']): StoredStatus {
  return { seq, at, message: { name, data: {}, summary, ...(mark !== undefined && { mark }) } };
}

/** The lines of the away part, its heading first. */
function away(input: Partial<ReturnInput>): readonly string[] {
  return renderReturnCell({ ...base, ...input }).slice(1, -1);
}

describe('the whole cell', () => {
  test('the cell shows what was pending, the note, the changes and what waits', () => {
    expect(renderReturnCell({
      label: 'pr wait 1812',
      pending: 'if green, rafa pr merge 1812',
      note: 'then start the hub task',
      statuses: [
        status(1, 0, 'ci.unit', 'lint and unit passed', 'ok'),
        status(2, 300_000, 'ci.e2e', 'e2e retrying'),
        status(3, 600_000, 'ci.e2e', 'e2e retrying'),
        status(4, 900_000, 'ci.e2e', 'e2e passed'),
        status(5, 1_080_000, 'review.comment', '1 new review comment', 'warn'),
      ],
      spans: [{ from: 0 }],
      waiting: 'merge?',
      clockText: () => '',
    })).toEqual([
      '▾ back to: pr wait 1812',
      '    pending (from rafa):   if green, rafa pr merge 1812',
      '    your note:             "then start the hub task"',
      '    while you were away:   18m · 3 changes',
      '      ✓ lint and unit passed',
      '      ↻ e2e passed (×3)',
      '      ⚠ 1 new review comment',
      '    waiting on you:        merge?',
    ]);
  });

  test('no pending, no note, no statuses and nothing waiting still makes a cell', () => {
    expect(renderReturnCell({ label: 'x', statuses: [], spans: [], clockText: () => '' })).toEqual([
      '▾ back to: x',
      '    while you were away:   nothing changed',
      '    nothing is waiting',
    ]);
  });
});

describe('the changes', () => {
  test('a failure between repeats is never folded away', () => {
    const lines = renderReturnCell({
      ...base,
      statuses: [
        status(1, 0, 'ci.e2e', 'try 1'),
        status(2, 1, 'ci.e2e', 'e2e failed', 'fail'),
        status(3, 2, 'ci.e2e', 'try 2'),
      ],
    });
    expect(lines.filter((line) => line.includes('e2e') || line.includes('try')))
      .toEqual(['      · try 1', '      ✗ e2e failed', '      · try 2']);
  });

  test.each([['warn', '⚠'], ['fail', '✗']] as const)('two in a row marked %s keep a line each', (mark, sign) => {
    expect(away({ statuses: [status(1, 0, 'a', 'one', mark), status(2, 0, 'a', 'two', mark)] }))
      .toEqual(['    while you were away:   0s · 2 changes', `      ${sign} one`, `      ${sign} two`]);
  });

  test('repeats marked ok fold, with or without the mark', () => {
    expect(away({ statuses: [status(1, 0, 'a', 'one'), status(2, 5_000, 'a', 'two', 'ok')] }))
      .toEqual(['    while you were away:   5s · 1 change', '      ↻ two (×2)']);
  });

  test('statuses with one name that do not follow each other stay apart', () => {
    expect(away({ statuses: [status(1, 0, 'a', 'one'), status(2, 0, 'b', 'two'), status(3, 0, 'a', 'three')] }))
      .toEqual(['    while you were away:   0s · 3 changes', '      · one', '      · two', '      · three']);
  });
});

describe('the gaps', () => {
  test('a gap between two watches is stated', () => {
    const lines = renderReturnCell({
      ...base,
      statuses: [status(1, 100, 'a', 'one'), status(2, 2_000, 'b', 'two')],
      spans: [{ from: 0, to: 500 }, { from: 1_500 }],
      clockText: (at) => `t${at}`,
    });
    expect(lines).toContain('      … not watched from t500 to t1500');
    expect(lines.indexOf('      … not watched from t500 to t1500')).toBe(lines.indexOf('      · two') - 1);
  });

  test('a gap keeps the repeats on its two sides apart', () => {
    expect(away({
      statuses: [status(1, 100, 'a', 'one'), status(2, 200, 'a', 'two'), status(3, 2_000, 'a', 'three')],
      spans: [{ from: 0, to: 500 }, { from: 1_500 }],
    })).toEqual([
      '    while you were away:   1s · 2 changes',
      '      ↻ two (×2)',
      '      … not watched from t500 to t1500',
      '      · three',
    ]);
  });

  test('two gaps before one status are both stated above it, once', () => {
    expect(away({
      statuses: [status(1, 2_000, 'a', 'one'), status(2, 2_000, 'b', 'two')],
      spans: [{ from: 0, to: 500 }, { from: 600, to: 700 }, { from: 2_000 }],
    }).slice(1)).toEqual([
      '      … not watched from t500 to t600',
      '      … not watched from t700 to t2000',
      '      · one',
      '      · two',
    ]);
  });

  test.each([
    ['no status follows it yet', [{ from: 0, to: 500 }, { from: 1_500 }]],
    ['the first watch has no known end', [{ from: 0 }, { from: 50 }]],
    ['the next watch starts as the first ends', [{ from: 0, to: 50 }, { from: 50 }]],
    ['the two watches overlap', [{ from: 0, to: 60 }, { from: 50 }]],
  ])('no gap is stated when %s', (_reason, spans) => {
    expect(away({ statuses: [status(1, 100, 'a', 'one')], spans }).slice(1)).toEqual(['      · one']);
  });
});
