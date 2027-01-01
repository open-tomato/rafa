/**
 * Unit tests for the rows of `rafa issue list` as parts
 * (`issue-list-parts.ts`): which piece of a row is marked as its id and
 * which as its title, the id's tone by the issue's type, and the words of
 * the parts against the strings `issue-list-rows.ts` answers.
 */
import type { RowParts } from './issue-list-parts.js';
import type { Issue, IssueType, LinePart } from '@open-tomato/rafa/ports';

import { describe, expect, it } from 'bun:test';

import { bugParts, issueParts, rowText, upstreamParts } from './issue-list-parts.js';
import { renderBugList, renderIssueList, renderUpstreamList } from './issue-list-rows.js';

/** The template a project that sets none reads a bug's title with. */
const BUG_TEMPLATE = '?(${module}?( - ${action}): )${summary}';

/** The upstream an upstream's listing names. */
const UPSTREAM = 'open-tomato/rafa';

/** An issue as a tracker holds it. */
function heldIssue(id: string, title: string, type: IssueType = 'bug'): Issue {
  return {
    ref: { opt: 0, kind: 'github', externalId: id, url: `https://github.com/open-tomato/rafa/issues/${id}` },
    opt: 0,
    title,
    body: '',
    type,
    module: 'board',
    priority: null,
    project: null,
    blockedBy: [],
    state: 'todo',
  };
}

/** Ids of two widths, and a title holding a line break and braces. */
const MIXED = [
  heldIssue('9', 'board - sync: skips a row'),
  heldIssue('12', 'split {tracker}\nin two', 'code'),
  heldIssue('130', 'an epic', 'epic'),
];

/** The marked parts of `row`, left to right. */
function marksOf(row: RowParts | undefined): readonly LinePart[] {
  return (row ?? []).filter(({ mark }) => mark !== undefined);
}

describe('the marks of a listed issue', () => {
  it('marks the id and the title of a plain row, and nothing of the head', () => {
    const [head, ...rows] = issueParts('github', MIXED);

    expect(marksOf(head)).toEqual([]);
    expect(rows.map(marksOf)).toEqual([
      [{ text: '9', mark: 'issue', tone: 'bug' }, { text: 'board - sync: skips a row', mark: 'title' }],
      [{ text: '12', mark: 'issue', tone: 'issue' }, { text: 'split {tracker}\nin two', mark: 'title' }],
      [{ text: '130', mark: 'issue', tone: 'epic' }, { text: 'an epic', mark: 'title' }],
    ]);
  });

  it.each<[IssueType, string]>([
    ['bug', 'bug'],
    ['epic', 'epic'],
    ['code', 'issue'],
    ['spec', 'issue'],
    ['chore', 'issue'],
  ])('gives the id of a %s the tone %s', (type, tone) => {
    const [, row] = issueParts('local', [heldIssue('1', 'one', type)]);

    expect(marksOf(row)[0]).toEqual({ text: '1', mark: 'issue', tone: tone as LinePart['tone'] });
  });

  it('marks the summary of a bug as its title, and nothing of the columns\' heads', () => {
    const [head, columns, ...rows] = bugParts('github', MIXED.slice(0, 2), BUG_TEMPLATE);

    expect([head, columns].flatMap(marksOf)).toEqual([]);
    expect(rows.map(marksOf)).toEqual([
      [{ text: '9', mark: 'issue', tone: 'bug' }, { text: 'skips a row', mark: 'title' }],
      [{ text: '12', mark: 'issue', tone: 'issue' }, { text: 'split {tracker}\nin two', mark: 'title' }],
    ]);
  });

  it('keeps the marks of an upstream\'s rows', () => {
    const listed = issueParts('github', MIXED);
    const [head, ...rows] = upstreamParts(listed, UPSTREAM);

    expect(rowText(head ?? [])).toBe(`Tracker: github on ${UPSTREAM}`);
    expect(rows).toEqual(listed.slice(1));
  });

  it('marks nothing of an empty listing', () => {
    const rows = [...issueParts('github', []), ...bugParts('github', [], BUG_TEMPLATE)];

    expect(rows.map(rowText)).toEqual(['Tracker: github', 'No issues.', 'Tracker: github', 'No issues.']);
    expect(rows.flatMap(marksOf)).toEqual([]);
  });
});

describe('the words of the parts', () => {
  it('are the strings the render functions answer', () => {
    const plain = [
      'Tracker: github',
      '    9  todo  bug   board - sync: skips a row',
      '   12  todo  code  split {tracker}\nin two',
      '  130  todo  epic  an epic',
    ];
    const bugs = [
      'Tracker: github',
      '    #  state  module  action  summary',
      '    9  todo   board   sync    skips a row',
      '   12  todo   -       -       split {tracker}\nin two',
      '  130  todo   -       -       an epic',
    ];

    expect(issueParts('github', MIXED).map(rowText)).toEqual(plain);
    expect(renderIssueList('github', MIXED)).toEqual(plain);
    expect(bugParts('github', MIXED, BUG_TEMPLATE).map(rowText)).toEqual(bugs);
    expect(renderBugList('github', MIXED, BUG_TEMPLATE)).toEqual(bugs);
    expect(renderUpstreamList(plain, UPSTREAM)).toEqual([`Tracker: github on ${UPSTREAM}`, ...plain.slice(1)]);
  });
});
