/**
 * Tests for the review-notes reading of the pit stop (`pit-review.ts`):
 * the `Design note for review` and `Out of lane` bullets read off tracker
 * text, each under its task's close-out title, and the lines rendered
 * from them.
 *
 * No case reads a real tracker. The text a case needs is written here, or
 * read from `testdata/close-out-rafa-1703.txt`, a copy of lines 105 to 379
 * of `PLAN_TRACKER-rafa-1703-bug-sweep-52.md` as it stood on 15 Dec, its
 * stages from Measure to the end; a fixture line is the tracker's line
 * less 104. The file cases write under a temp folder.
 *
 * Controls: the 1703 case also asserts that the qualified labels it must
 * leave out stand in the fixture, so their absence from the reading is
 * the label rule and not a missing line; the no-notes case reads the
 * same tracker with one label written exactly and reads that one note.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { missingTrackerReason, readReviewNotes, renderReviewNotes, reviewNotesOf } from './pit-review.js';

const DIR = mkdtempSync(join(tmpdir(), 'pit-review-'));
const FIXTURE_1703 = join(import.meta.dir, 'testdata', 'close-out-rafa-1703.txt');

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

/** A tracker whose notes carry only labels the reading leaves out. */
const NO_REVIEW_NOTES = [
  '- [x] Fix the thing  {agent=loop-implementer}',
  '',
  '  **Close-out notes — #1** (base `abc`)',
  '  - Out of lane, unchanged: `a/b.ts` still calls it.',
  '  - Out of lane / Stale docs: `context/cli.md:91` is stale.',
  '  - Stale docs (out of lane): `README.md:1` names the old step.',
  '  - Stale docs: none.',
  '  - Design note for review (later): a qualified design note.',
  '  - Runs: 3 pass 0 fail.',
].join('\n');

describe('the review notes, not read and none', () => {
  test('reads a missing tracker as not read, naming its path, never as none', async () => {
    const path = join(DIR, 'PLAN_TRACKER-missing.md');

    const reading = await readReviewNotes(path);

    expect(reading).toEqual({ ok: false, reason: missingTrackerReason(path) });
    expect(renderReviewNotes(reading)).toEqual([`Review notes: not read, ${path} is missing.`]);
  });

  test.skipIf(process.getuid?.() === 0)('reads a tracker it cannot open as not read, with the error', async () => {
    const path = join(DIR, 'PLAN_TRACKER-locked.md');
    writeFileSync(path, '- Out of lane: x\n');
    chmodSync(path, 0o000);

    const reading = await readReviewNotes(path);

    chmodSync(path, 0o600);
    expect(reading.ok).toBe(false);
    const [line = ''] = renderReviewNotes(reading);
    expect(line.startsWith('Review notes: not read, ')).toBe(true);
    expect(line).not.toContain('is missing');
  });

  test('reads an empty tracker as none', async () => {
    const path = join(DIR, 'PLAN_TRACKER-empty.md');
    writeFileSync(path, '');

    const reading = await readReviewNotes(path);

    expect(reading).toEqual({ ok: true, value: { path, notes: [] } });
    expect(renderReviewNotes(reading)).toEqual(['Review notes: none.']);
  });

  test('leaves out every qualified label, Stale docs and other bullets', () => {
    expect(reviewNotesOf(NO_REVIEW_NOTES)).toEqual([]);
  });

  test('reads the one label written exactly in the same tracker (control)', () => {
    const exact = NO_REVIEW_NOTES.replace('Out of lane, unchanged:', 'Out of lane:');

    expect(reviewNotesOf(exact)).toEqual([
      { label: 'Out of lane', subject: '#1', text: '`a/b.ts` still calls it.', line: 4 },
    ]);
  });

  test('reads a label in prose, a checklist line or a heading as no bullet', () => {
    const text = [
      '# Out of lane: a heading',
      '- [ ] Out of lane: a task line',
      '  Out of lane: a paragraph line',
      '  "Out of lane" (needed or seen, not edited):',
      '  - `src/x.ts`: an unlabelled entry',
    ].join('\n');

    expect(reviewNotesOf(text)).toEqual([]);
  });
});

describe('a review bullet and its text', () => {
  test('joins a bullet that runs over several lines into one line', () => {
    const text = [
      '  **Close-out notes — #7**',
      '  - Design note for review: the first line',
      '    goes on here,',
      'and a lazy line too.',
      '  - Runs: 1 pass.',
    ].join('\n');

    expect(reviewNotesOf(text)).toEqual([
      {
        label: 'Design note for review',
        subject: '#7',
        text: 'the first line goes on here, and a lazy line too.',
        line: 2,
      },
    ]);
  });

  test('keeps a line indented under the bullet after a blank line, and drops a paragraph that follows the list', () => {
    const text = [
      '  **Close-out notes — #8**',
      '  - Out of lane: first paragraph.',
      '',
      '    second paragraph of the same bullet.',
      '',
      '  Test plan: the runs above.',
    ].join('\n');

    expect(reviewNotesOf(text).map((note) => note.text)).toEqual([
      'first paragraph. second paragraph of the same bullet.',
    ]);
  });

  test.each([
    ['the next bullet', '  - Stale docs: `README.md:1`.'],
    ['a nested bullet', '    - a sub-entry'],
    ['a paragraph opener', '  **Close-out (#9)**'],
    ['a heading', '# Stage: Close-out'],
    ['a checklist line', '- [x] The next task'],
  ])('ends a bullet at %s', (_name, boundary) => {
    const text = ['  - Out of lane: the note.', boundary, '    not the note.'].join('\n');

    expect(reviewNotesOf(text).map((note) => note.text)).toEqual(['the note.']);
  });

  test('reads a label closed by a colon with nothing after it as an empty text', () => {
    expect(reviewNotesOf('- Out of lane:\n- Runs: none')).toEqual([
      { label: 'Out of lane', subject: null, text: '', line: 1 },
    ]);
  });

  test('reads Windows line ends', () => {
    const text = '**Close-out notes — #3**\r\n- Out of lane: one\r\n  two\r\n';

    expect(reviewNotesOf(text)).toEqual([{ label: 'Out of lane', subject: '#3', text: 'one two', line: 2 }]);
  });
});

describe('a review bullet\'s subject', () => {
  test('files each note under the nearest close-out title of its own task', () => {
    const text = [
      '- [x] First task',
      '  **Close-out notes — first**',
      '  - Out of lane: a',
      '  **Sizes**',
      '  - Design note for review: b',
      '- [x] Second task',
      '  **Close-out (#2)**',
      '  - Out of lane: c',
      '- [x] Third task',
      '  **Close-out notes — third** (30 Nov, base `abc`)',
      '  - Out of lane: d',
    ].join('\n');

    expect(reviewNotesOf(text).map((note) => [note.subject, note.text])).toEqual([
      ['first', 'a'],
      ['first', 'b'],
      [null, 'c'],
      ['third', 'd'],
    ]);
  });

  test('renders each run of notes under its title, naming the tracker and each note\'s line', () => {
    const text = [
      '- [x] First task',
      '  **Close-out notes — first**',
      '  - Out of lane: a',
      '  - Design note for review: b',
      '- [x] Second task',
      '  - Out of lane: c',
    ].join('\n');
    const path = '/repo/.rafa/plans/PLAN_TRACKER-x.md';

    const lines = renderReviewNotes({ ok: true, value: { path, notes: reviewNotesOf(text) } });

    expect(lines).toEqual([
      'Review notes: 3, in /repo/.rafa/plans/PLAN_TRACKER-x.md.',
      '   Close-out notes — first',
      '     Out of lane (line 3): a',
      '     Design note for review (line 4): b',
      '   (no close-out title)',
      '     Out of lane (line 6): c',
    ]);
  });
});

describe('the close-out notes of rafa-1703-bug-sweep-52', () => {
  test('reads four Out of lane bullets and one Design note for review bullet', async () => {
    const reading = await readReviewNotes(FIXTURE_1703);

    if (!reading.ok) throw new Error(reading.reason);
    const notes = reading.value.notes;
    expect(notes.map((note) => [note.label, note.line + 104, note.subject])).toEqual([
      ['Out of lane', 195, '#1696'],
      ['Design note for review', 196, '#1696'],
      ['Out of lane', 208, '#872'],
      ['Out of lane', 227, 'hand-typed `rafa pr merge` labels leftover'],
      ['Out of lane', 242, '#1702'],
    ]);
    expect(notes.filter((note) => note.label === 'Out of lane')).toHaveLength(4);
    expect(notes.filter((note) => note.label === 'Design note for review')).toHaveLength(1);
  });

  test('stops the design note at the Stale docs bullet below it', async () => {
    const reading = await readReviewNotes(FIXTURE_1703);

    if (!reading.ok) throw new Error(reading.reason);
    const design = reading.value.notes.find((note) => note.label === 'Design note for review');
    expect(design?.text.startsWith('at wrap-up the branch always holds the run\'s own task commits')).toBe(true);
    expect(design?.text).not.toContain('README.md:184');
  });

  test('holds the qualified labels it leaves out (control)', async () => {
    const lines = (await Bun.file(FIXTURE_1703).text()).split('\n');

    expect(lines[112]?.startsWith('  - Out of lane, unchanged:')).toBe(true);
    expect(lines[160]?.startsWith('  - Out of lane / Stale docs:')).toBe(true);
    expect(lines[274]?.startsWith('  - Out of lane (edited as comments or prose only):')).toBe(true);
    expect(lines[92]?.startsWith('  - Stale docs:')).toBe(true);
  });
});
