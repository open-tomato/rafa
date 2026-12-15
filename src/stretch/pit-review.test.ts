/**
 * Tests for the review readings of the pit stop (`pit-review.ts`): the
 * `Design note for review` and `Out of lane` bullets read off tracker
 * text, each under its task's close-out title; the spec's Lane, its
 * newest Updated block's `### Lane` winning, held against a list of
 * changed files; and the lines rendered from both.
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
 *
 * No case reads a real spec either. The Lane cases write their spec text
 * here, and the file cases read `testdata/spec-lane-epic-new.txt`, a
 * spec written for them whose Lane names
 * `packages/rafa-board/src/commands/epic/new.ts`. Each refusal is paired
 * with an admission of the same lane, so an outside list that is never
 * empty would fail.
 */
import type { Lane, LanePath } from './pit-review.js';

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import {
  NO_LANE_SECTION,
  laneAdmits,
  laneCheckOf,
  laneOf,
  missingTrackerReason,
  readLaneCheck,
  readReviewNotes,
  renderLaneCheck,
  renderReviewNotes,
  reviewNotesOf,
} from './pit-review.js';

const DIR = mkdtempSync(join(tmpdir(), 'pit-review-'));
const FIXTURE_1703 = join(import.meta.dir, 'testdata', 'close-out-rafa-1703.txt');
const FIXTURE_EPIC_NEW = join(import.meta.dir, 'testdata', 'spec-lane-epic-new.txt');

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

/** A spec whose `## Lane` names one file, one folder and one glob, between two other sections. */
const SPEC_THREE_PATHS = [
  '# A spec',
  '',
  '## Design',
  '',
  '- `src/design-only.ts` is named outside the Lane.',
  '',
  '## Lane',
  '',
  '- `src/stretch/pit-review.ts` and the folder `src/commands/stretch/`.',
  '- `packages/rafa-pr/src/commands/pr/merge*.ts`.',
  '',
  '## Definition of done',
  '',
  '- `src/after.ts` is named after the Lane.',
].join('\n');

/** The Lane path `token` reads as, by way of a one-line `## Lane`. */
function pathOf(token: string): LanePath {
  const [path] = laneOf(`## Lane\n\n- \`${token}\`\n`)?.paths ?? [];
  if (path === undefined) throw new Error(`no path read from ${token}`);
  return path;
}

/** The lane of `text`, failing the case when it has none. */
function laneIn(text: string): Lane {
  const lane = laneOf(text);
  if (lane === null) throw new Error('no lane read');
  return lane;
}

describe('the lane, not read', () => {
  test('reads a missing spec as not read, naming its path', async () => {
    const path = join(DIR, 'missing-spec.md');

    const reading = await readLaneCheck(path, ['src/a.ts']);

    expect(reading).toEqual({ ok: false, reason: missingTrackerReason(path) });
    expect(renderLaneCheck(reading)).toEqual([`Lane: not read, ${path} is missing.`]);
  });

  test('reads a spec with no Lane section as not read, never as an empty lane', () => {
    const text = SPEC_THREE_PATHS.replace('## Lane', '## Files');

    const reading = laneCheckOf('spec.md', text, ['src/a.ts']);

    expect(reading).toEqual({ ok: false, reason: NO_LANE_SECTION });
    expect(renderLaneCheck(reading)).toEqual(['Lane: not read, the spec has no "Lane" section.']);
  });

  test('reads the same spec with its Lane heading in place (control)', () => {
    expect(laneCheckOf('spec.md', SPEC_THREE_PATHS, []).ok).toBe(true);
  });

  test.each([
    ['a `### Lane` outside an Updated block', '## Design\n\n### Lane\n\n- `src/a.ts`'],
    ['a `## Lane` inside a fenced block', '```md\n## Lane\n\n- `src/a.ts`\n```'],
    ['a `## Lanes` heading', '## Lanes\n\n- `src/a.ts`'],
    ['a Lane named in prose', 'The Lane names `src/a.ts`.'],
  ])('reads %s as no Lane section', (_name, text) => {
    expect(laneOf(text)).toBeNull();
  });
});

describe('a Lane line and its paths', () => {
  test('names the prose-only Lane lines it could not match, and puts every file outside', () => {
    const text = [
      '## Lane',
      '',
      'The files this item may change:',
      '',
      '- The help snapshot of `stretch item`.',
      '- the init command that calls it',
      '- `rafa stretch item --wait` and `ci.waitTimeout`.',
    ].join('\n');

    const reading = laneCheckOf('spec.md', text, ['src/commands/stretch/item.ts']);

    expect(renderLaneCheck(reading)).toEqual([
      'Outside the lane: 1.',
      '   src/commands/stretch/item.ts',
      '   Lane lines it could not match: 3.',
      '     line 3: The files this item may change:',
      '     line 5: - The help snapshot of `stretch item`.',
      '     line 6: - the init command that calls it',
    ]);
  });

  test('reads a backticked token holding a slash or an extension as a path, and no other', () => {
    const text = [
      '## Lane',
      '',
      '- `src/a.ts`, `README.md`, `./src/b.ts`, `src/c/`, `src/d`, `tag*.ts`.',
      '- `stretch item`, `git diff --name-only origin/x`, `labels`, `merge`.',
    ].join('\n');

    expect(laneIn(text).paths).toEqual([
      { token: 'src/a.ts', kind: 'file', line: 3 },
      { token: 'README.md', kind: 'file', line: 3 },
      { token: 'src/b.ts', kind: 'file', line: 3 },
      { token: 'src/c/', kind: 'folder', line: 3 },
      { token: 'src/d', kind: 'file', line: 3 },
      { token: 'tag*.ts', kind: 'glob', line: 3 },
    ]);
    expect(laneIn(text).unmatched).toEqual([
      { line: 4, text: '- `stretch item`, `git diff --name-only origin/x`, `labels`, `merge`.' },
    ]);
  });

  test('joins a Lane item that runs over several lines, so a path on a later line counts for it', () => {
    const text = [
      '## Lane',
      '',
      '- the merge path that calls it,',
      '  `packages/rafa-pr/src/commands/pr/merge.ts`.',
      '- the init command.',
    ].join('\n');

    expect(laneIn(text)).toEqual({
      line: 1,
      updated: null,
      paths: [{ token: 'packages/rafa-pr/src/commands/pr/merge.ts', kind: 'file', line: 3 }],
      unmatched: [{ line: 5, text: '- the init command.' }],
    });
  });

  test('reads only the Lane section, between the sections around it', () => {
    expect(laneIn(SPEC_THREE_PATHS).paths.map((path) => path.token)).toEqual([
      'src/stretch/pit-review.ts',
      'src/commands/stretch/',
      'packages/rafa-pr/src/commands/pr/merge*.ts',
    ]);
  });

  test('reads Windows line ends', () => {
    expect(laneIn('## Lane\r\n\r\n- `src/a.ts`\r\n').paths).toEqual([{ token: 'src/a.ts', kind: 'file', line: 3 }]);
  });
});

describe('a Lane path against a changed file', () => {
  test.each([
    ['src/a.ts', 'src/a.ts', true],
    ['src/a.ts', 'src/a.tsx', false],
    ['src/a.ts', 'src/b/a.ts', false],
    ['src/stretch/', 'src/stretch/pit-review.ts', true],
    ['src/stretch/', 'src/stretch/testdata/x.txt', true],
    ['src/stretch/', 'src/stretchy/x.ts', false],
    ['src/stretch', 'src/stretch/pit-review.ts', true],
    ['src/stretch', 'src/stretchy.ts', false],
    ['tag*.ts', 'tag-list.ts', true],
    ['tag*.ts', 'src/tag-list.ts', false],
    ['tag*.ts', 'tag-list.md', false],
    ['src/merge*.ts', 'src/merge-run.ts', true],
    ['src/merge*.ts', 'src/run/merge.ts', false],
    ['src/**/x.ts', 'src/a/b/x.ts', true],
  ])('%s admits %s: %p', (token, file, admits) => {
    expect(laneAdmits(pathOf(token), file)).toBe(admits);
  });

  test('drops a leading ./ of a changed file', () => {
    expect(laneAdmits(pathOf('src/a.ts'), './src/a.ts')).toBe(true);
  });
});

describe('the spec whose Lane names epic/new.ts', () => {
  test('lists the changed board/setup.ts outside the lane, and admits epic/new.ts', async () => {
    const changed = [
      'packages/rafa-board/src/commands/epic/new.ts',
      'packages/rafa-board/src/board/setup.ts',
      'src/tests/board-coupled/commands/epic/new-native.test.ts',
    ];

    const reading = await readLaneCheck(FIXTURE_EPIC_NEW, changed);

    if (!reading.ok) throw new Error(reading.reason);
    expect(reading.value.outside).toEqual(['packages/rafa-board/src/board/setup.ts']);
    expect(renderLaneCheck(reading)).toEqual([
      'Outside the lane: 1.',
      '   packages/rafa-board/src/board/setup.ts',
      '   Lane lines it could not match: 1.',
      '     line 11: - The help snapshot of `epic new`.',
    ]);
  });

  test('reads a lane that holds as none outside', async () => {
    const reading = await readLaneCheck(FIXTURE_EPIC_NEW, ['packages/rafa-board/src/commands/epic/new.ts']);

    expect(renderLaneCheck(reading)[0]).toBe('Outside the lane: 0.');
  });
});

describe('an Updated block\'s Lane', () => {
  /** A spec whose `## Lane` names `src/a.ts` alone, then two Updated blocks; the first widens the lane. */
  const UPDATED = [
    '## Lane',
    '',
    '- `src/a.ts`.',
    '',
    '## Definition of done',
    '',
    '- passes.',
    '',
    '**Updated 2026-12-10, the fix needs the adapter:**',
    '',
    '### Lane',
    '',
    '- `src/a.ts` and `packages/rafa-board/src/adapters/tracker/github.ts`.',
    '- The help snapshot.',
    '',
    '### Why',
    '',
    '- `src/why.ts` is not in the lane.',
    '',
    '**Updated 2026-12-15, measured at the start of stretch 120:**',
    '',
    '- 4 bullets, no `### Lane` here.',
  ].join('\n');
  const CHANGED = ['src/a.ts', 'packages/rafa-board/src/adapters/tracker/github.ts', 'src/why.ts'];

  test('admits a file the section above refuses', () => {
    const reading = laneCheckOf('spec.md', UPDATED, CHANGED);

    expect(renderLaneCheck(reading)).toEqual([
      'Outside the lane: 1.',
      '   src/why.ts',
      '   Lane read from "Updated 2026-12-10, the fix needs the adapter:", line 11.',
      '   Lane lines it could not match: 1.',
      '     line 14: - The help snapshot.',
    ]);
  });

  test('the section alone refuses the same file (control)', () => {
    const sectionOnly = UPDATED.split('\n')
      .slice(0, 8)
      .join('\n');

    const reading = laneCheckOf('spec.md', sectionOnly, CHANGED);

    if (!reading.ok) throw new Error(reading.reason);
    expect(reading.value.outside).toEqual(['packages/rafa-board/src/adapters/tracker/github.ts', 'src/why.ts']);
    expect(reading.value.lane.updated).toBeNull();
  });

  test('takes the newest block that holds a Lane, replacing the older one whole', () => {
    const text = `${UPDATED}\n\n**Updated 2026-12-16, narrowed:**\n\n### Lane\n\n- \`src/why.ts\`\n`;

    const lane = laneIn(text);

    expect(lane.updated).toBe('Updated 2026-12-16, narrowed:');
    expect(lane.paths.map((path) => path.token)).toEqual(['src/why.ts']);
  });

  test('reads an Updated block\'s Lane in a spec with no Lane section', () => {
    const text = '## Design\n\n**Updated 2026-12-10:**\n\n### Lane\n\n- `src/a.ts`\n';

    expect(laneIn(text).paths).toEqual([{ token: 'src/a.ts', kind: 'file', line: 7 }]);
  });

  test('ends the Lane section at an Updated opener below it', () => {
    const text = '## Lane\n\n- `src/a.ts`\n\n**Updated 2026-12-10, measured:**\n\n- `src/b.ts` counted.\n';

    expect(laneIn(text).paths.map((path) => path.token)).toEqual(['src/a.ts']);
  });
});
