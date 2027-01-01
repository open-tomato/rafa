/**
 * Unit tests for the marks in the report of `rafa issue list`
 * (`issue-list-report.ts`): the id and the title it finds in the strings of
 * the Roadmap and epic tables, whole and cut, the rows it leaves as they
 * are, a marked title that holds a line break, and the words of every
 * listing against the strings of `issue-list-rows.ts`.
 *
 * Every epic is computed by `readEpics` over a planted listing, as the
 * table's own cases do it.
 */
import type { IssueListAnswer, IssueListFacts } from './issue-list-report.js';
import type { BoardIssue } from '../board/roadmap-board.js';
import type { RoadmapRow } from '../board/roadmap-rows.js';
import type { RoadmapListResult } from '../commands/issue/list.js';
import type { Issue, Line, LinePart } from '@open-tomato/rafa/ports';

import { plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import { readEpics } from '../board/epics.js';

import { issueListReport } from './issue-list-report.js';
import { renderBugList, renderIssueList, renderRoadmapList, renderUpstreamList } from './issue-list-rows.js';

/** The template a project that sets none reads a bug's title with. */
const BUG_TEMPLATE = '?(${module}?( - ${action}): )${summary}';

type RoadmapFacts = Extract<IssueListFacts, { kind: 'roadmap' }>;

/** The facts of a Roadmap listed with no switch typed. */
const PLAIN: RoadmapFacts = { kind: 'roadmap', full: false, style: { labels: false, texts: false }, states: new Map() };

/** The facts of a Roadmap listed with `--full --labels`. */
const FULL: RoadmapFacts = { ...PLAIN, full: true, style: { labels: true, texts: false } };

/** An issue on the planted board. */
function boardIssue(number: number, title: string, fields: Partial<BoardIssue> = {}): BoardIssue {
  return {
    number,
    title,
    body: '',
    state: 'OPEN',
    stateReason: null,
    labels: [],
    type: 'code',
    module: 'board',
    ...fields,
  };
}

/** The Roadmap's row for `issue`, or for a line whose issue was not read. */
function specRow(number: number, why: string, issue: BoardIssue | null): RoadmapRow {
  return {
    line: { issue: number, ticked: false, why, lineNumber: 3 },
    issue,
    spec: null,
    blocked: null,
    blockers: [{ reference: '#24', state: 'open' }],
    has: [{ kind: 'plan' }],
    refs: null,
  };
}

/** A Roadmap of `rows`. */
function roadmapOf(rows: readonly RoadmapRow[], epics?: RoadmapListResult['epics']): RoadmapListResult {
  const listed: RoadmapListResult = { roadmap: 7, all: false, filter: {}, rows, warnings: [] };
  return epics === undefined
    ? listed
    : { ...listed, epics };
}

const LONG = 'Print the whole roadmap as one table that fits';

/** Three issues of the three tones, the last with a title the table cuts. */
const SPECS = roadmapOf([
  specRow(9, 'the why', boardIssue(9, 'Skips a row', { type: 'bug' })),
  specRow(130, 'the why', boardIssue(130, 'Epics and boards', { type: 'epic' })),
  specRow(12, 'the why', boardIssue(12, LONG)),
]);

/** One epic with two members, the first of them a bug that is blocked, and an epic that disagrees with its state. */
const EPICS = ((): RoadmapListResult => {
  const { epics } = readEpics({
    issues: [
      boardIssue(60, 'Epic alpha', { type: 'epic', labels: ['type:epic', 'epic:alpha', 'horizon:now'] }),
      boardIssue(61, 'Alpha one', { type: 'bug', labels: ['epic:alpha'], body: 'Blocked by: #13' }),
      boardIssue(162, LONG, { labels: ['epic:alpha'] }),
      boardIssue(70, '', { type: 'epic', labels: ['type:epic', 'epic:beta', 'horizon:now'] }),
      boardIssue(71, 'Beta one', { state: 'CLOSED', stateReason: 'COMPLETED', labels: ['epic:beta'] }),
    ],
    claims: new Set(),
    today: new Date(2026, 8, 27),
  });
  const rows = epics.map((epic) => ({
    line: { issue: epic.number, ticked: false, why: 'the line', lineNumber: 3 },
    epic,
    horizon: 'now' as const,
  }));
  return roadmapOf(
    [specRow(12, 'the why', boardIssue(12, 'Names no epic'))],
    { groups: [{ horizon: 'now', rows }], hidden: 0, unknown: null, problems: [] },
  );
})();

/** The report's lines for a Roadmap. */
function drawn(result: RoadmapListResult, facts: RoadmapFacts = PLAIN, width?: number): readonly Line[] {
  return issueListReport(result, { facts, width });
}

/** The marked parts of each line that has one, each as its mark, its tone when it has one, and its words. */
function marksOf(lines: readonly Line[]): readonly (readonly string[])[] {
  const spelled = ({ mark, tone, text }: LinePart): string => [mark, tone, text].filter((word) => word !== undefined).join(' ');
  return lines
    .map(({ parts }) => parts.filter(({ mark }) => mark !== undefined).map(spelled))
    .filter((marks) => marks.length > 0);
}

describe('the marks of the Roadmap\'s table', () => {
  it('marks each row\'s id by its type and its title', () => {
    expect(marksOf(drawn(SPECS))).toEqual([
      ['issue bug #9', 'title Skips a row'],
      ['issue epic #130', 'title Epics and boards'],
      ['issue issue #12', `title ${LONG}`],
    ]);
  });

  it('marks a title the table cut, its … included', () => {
    expect(marksOf(drawn(SPECS, PLAIN, 74))[2]).toEqual(['issue issue #12', 'title Print the whole roadmap …']);
  });

  it('marks a cut title of characters that take two code units', () => {
    const wide = roadmapOf([specRow(12, 'the why', boardIssue(12, '🚀'.repeat(30)))]);

    expect(marksOf(drawn(wide, PLAIN, 60))).toEqual([['issue issue #12', `title ${'🚀'.repeat(9)}…`]]);
  });

  it('marks the line\'s own words where its issue was not read, and the id alone where it has none', () => {
    const unread = roadmapOf([specRow(12, 'the why', null), specRow(13, '', null)]);

    expect(marksOf(drawn(unread))).toEqual([['issue issue #12', 'title the why'], ['issue issue #13']]);
  });

  it('marks no head, legend or labels row', () => {
    const lines = drawn(SPECS, { ...PLAIN, style: { labels: true, texts: false } });
    const unmarked = lines.filter((line) => marksOf([line]).length === 0).map(plainLine);

    expect(unmarked).toEqual([
      'Roadmap: #7',
      '   #  state  type  spec  blocked by  has   refs  title',
      '      └→ -',
      '      └→ -',
      '      └→ -',
      'blocked by:  🔴 still open',
    ]);
  });

  it('marks both lines of a title that holds a line break', () => {
    const split = roadmapOf([specRow(12, 'the why', boardIssue(12, 'split\n#13  in two'))]);

    expect(marksOf(drawn(split))).toEqual([['issue issue #12', 'title split'], ['title #13  in two']]);
  });

  it('leaves a row it cannot read as it is', () => {
    // The report reads the title before the table does, so the table prints one the report never saw.
    let reads = 0;
    const moving: BoardIssue = {
      ...boardIssue(12, ''),
      get title() {
        reads += 1;
        return reads === 1
          ? 'Read first'
          : 'Another title';
      },
    };
    const [, , row] = drawn(roadmapOf([specRow(12, 'the why', moving)]));

    expect(row?.parts).toEqual([{ text: '#12  open   code  -     🔴 #24      plan  -     Another title' }]);
  });
});

describe('the marks of the epic table', () => {
  it('marks each epic\'s id and title, the line\'s words for an epic with no title', () => {
    expect(marksOf(drawn(EPICS))).toEqual([['issue epic #60', 'title Epic alpha'], ['issue epic #70', 'title the line']]);
  });

  it('marks the members and the lines naming no epic, each by its own type', () => {
    expect(marksOf(drawn(EPICS, FULL))).toEqual([
      ['issue epic #60', 'title Epic alpha'],
      ['issue bug #61', 'title Alpha one'],
      ['issue issue #162', `title ${LONG}`],
      ['issue epic #70', 'title the line'],
      ['issue issue #71', 'title Beta one'],
      ['issue issue #12', 'title Names no epic'],
    ]);
  });

  it('marks a member\'s title the table cut', () => {
    expect(marksOf(drawn(EPICS, FULL, 45))[2]).toEqual(['issue issue #162', 'title Print the whole roadmap as …']);
  });
});

/** The strings the render function answers for the Roadmap {@link drawn} is handed. */
function roadmap(result: RoadmapListResult, { full, style, states }: RoadmapFacts, width?: number): readonly string[] {
  return renderRoadmapList(result, width, full, style, states);
}

describe('the words of the report', () => {
  /** Issues whose ids differ in width, one title holding a line break. */
  const issues: readonly Issue[] = ['one', 'split\nin two', 'board - sync: skips'].map((title, index) => ({
    ref: { opt: 0, kind: 'github', externalId: String(9 + index), url: '' },
    opt: 0,
    title,
    body: '',
    type: 'bug',
    module: 'board',
    priority: null,
    project: null,
    blockedBy: [],
    state: 'todo',
  }));
  const tracked = { tracker: { kind: 'github' as const, degraded: false, fallbackReason: null }, query: {}, issues };
  const upstream = 'open-tomato/rafa';
  const plain = renderIssueList('github', issues);
  const bugs = renderBugList('github', issues, BUG_TEMPLATE);
  const broken = roadmapOf([specRow(12, 'the why', boardIssue(12, 'split\nin two'))]);

  it.each<[string, IssueListAnswer, IssueListFacts, number | undefined, readonly string[]]>([
    ['the plain rows', tracked, { kind: 'issues', bugTemplate: null, upstream: null }, undefined, plain],
    ['the bug rows', tracked, { kind: 'issues', bugTemplate: BUG_TEMPLATE, upstream: null }, undefined, bugs],
    ['an upstream\'s rows', { ...tracked, upstream }, { kind: 'issues', bugTemplate: null, upstream }, undefined, renderUpstreamList(plain, upstream)],
    ['the Roadmap\'s table', SPECS, FULL, undefined, roadmap(SPECS, FULL)],
    ['the Roadmap\'s table, cut', SPECS, PLAIN, 74, roadmap(SPECS, PLAIN, 74)],
    ['a Roadmap\'s row holding a line break', broken, PLAIN, undefined, roadmap(broken, PLAIN)],
    ['the epic table with its members', EPICS, FULL, undefined, roadmap(EPICS, FULL)],
    ['the epic table, cut', EPICS, FULL, 45, roadmap(EPICS, FULL, 45)],
  ])('are those of the render function for %s', (_name, result, facts, width, rows) => {
    expect(issueListReport(result, { facts, width }).map(plainLine)
      .join('\n')).toBe(rows.join('\n'));
  });
});
