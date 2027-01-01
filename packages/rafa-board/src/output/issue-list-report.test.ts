/**
 * Unit tests for the report of `rafa issue list` (`issue-list-report.ts`):
 * one plain expectation per listing, an empty list, a row holding a line
 * break, and what the package's `./output` entry gives. The columns and
 * the Roadmap tables have their own cases beside the functions that draw
 * them.
 */
import type { IssueListAnswer, IssueListFacts } from './issue-list-report.js';
import type { UpstreamIssueListResult } from '../commands/issue/list-upstream.js';
import type { IssueListResult, RoadmapListResult } from '../commands/issue/list.js';
import type { Issue } from '@open-tomato/rafa/ports';

import { plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import * as output from '@open-tomato/rafa-board/output';

import { issueListReport } from './issue-list-report.js';

/** The template a project that sets none reads a bug's title with. */
const BUG_TEMPLATE = '?(${module}?( - ${action}): )${summary}';

/** The facts of the project's own tracker, any type listed. */
const PLAIN: IssueListFacts = { kind: 'issues', bugTemplate: null, upstream: null };

/** The facts of a Roadmap listed with no switch typed. */
const ROADMAP: IssueListFacts = {
  kind: 'roadmap',
  full: false,
  style: { labels: false, texts: false },
  states: new Map(),
};

/** An issue as a tracker holds it, under `title`. */
function heldIssue(id: string, title: string): Issue {
  return {
    ref: { opt: 0, kind: 'github', externalId: id, url: `https://github.com/open-tomato/rafa/issues/${id}` },
    opt: 0,
    title,
    body: '',
    type: 'bug',
    module: 'board',
    priority: null,
    project: null,
    blockedBy: [],
    state: 'todo',
  };
}

/** What the command answers for the project's own tracker. */
function tracked(...issues: readonly Issue[]): IssueListResult {
  return { tracker: { kind: 'github', degraded: false, fallbackReason: null }, query: {}, issues };
}

/** A Roadmap of one line whose issue is on the board. */
const ONE_LINE: RoadmapListResult = {
  roadmap: 7,
  all: false,
  filter: {},
  rows: [{
    line: { issue: 12, ticked: false, why: 'the why', lineNumber: 3 },
    issue: {
      number: 12,
      title: 'Print the roadmap as one table',
      body: '',
      state: 'OPEN',
      stateReason: null,
      labels: [],
      type: 'code',
      module: 'board',
    },
    spec: null,
    blocked: null,
    blockers: [{ reference: '#24', state: 'open' }],
    has: [{ kind: 'plan' }],
    refs: null,
  }],
  warnings: [],
};

/** The report's lines as a pipe reads them. */
function drawn(result: IssueListAnswer, facts: IssueListFacts, width?: number): readonly string[] {
  return issueListReport(result, { facts, width }).map(plainLine);
}

describe('issueListReport', () => {
  it('lists a tracker\'s issues', () => {
    expect(drawn(tracked(heldIssue('9', 'one'), heldIssue('12', 'two')), PLAIN)).toEqual([
      'Tracker: github',
      '   9  todo  bug  one',
      '  12  todo  bug  two',
    ]);
  });

  it('lists bugs in columns when the facts hold the template', () => {
    expect(drawn(tracked(heldIssue('1', 'board - sync: skips a row')), { ...PLAIN, bugTemplate: BUG_TEMPLATE })).toEqual([
      'Tracker: github',
      '  #  state  module  action  summary',
      '  1  todo   board   sync    skips a row',
    ]);
  });

  it('names the upstream the issues were read from', () => {
    const upstream = 'open-tomato/rafa';
    const listed: UpstreamIssueListResult = { ...tracked(heldIssue('1', 'one')), upstream };

    expect(drawn(listed, { ...PLAIN, upstream })).toEqual([
      'Tracker: github on open-tomato/rafa',
      '  1  todo  bug  one',
    ]);
  });

  it('lists a Roadmap', () => {
    expect(drawn(ONE_LINE, ROADMAP)).toEqual([
      'Roadmap: #7',
      '  #  state  type  spec  blocked by  has   refs  title',
      '#12  open   code  -     🔴 #24      plan  -     Print the roadmap as one table',
      'blocked by:  🔴 still open',
    ]);
  });

  it('fits a Roadmap to the width it is given', () => {
    expect(drawn(ONE_LINE, ROADMAP, 70)[2]).toBe('#12  open   code  -     🔴 #24      plan  -     Print the roadmap as …');
  });

  it('draws a row holding a line break as two lines', () => {
    expect(drawn(tracked(heldIssue('1', 'split\nin two')), PLAIN)).toEqual([
      'Tracker: github',
      '  1  todo  bug  split',
      'in two',
    ]);
  });

  it('says so when a list is empty', () => {
    expect(drawn(tracked(), PLAIN)).toEqual(['Tracker: github', 'No issues.']);
  });

  it('refuses the facts of the other kind of listing', () => {
    expect(() => drawn(ONE_LINE, PLAIN)).toThrow('of kind "issues"');
    expect(() => drawn(tracked(), ROADMAP)).toThrow('of kind "roadmap"');
  });
});

describe('the package\'s output entry', () => {
  it('gives the report and no other value', () => {
    expect({ ...output }).toEqual({ issueListReport });
  });
});
