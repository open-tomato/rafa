/**
 * Unit tests for the rows of `rafa issue list` (`issue-list-rows.ts`): one
 * plain expectation per listing, an empty list, and a title whose braces
 * and line break reach the row as they are. The columns' widths and the
 * two Roadmap tables have their own cases beside the command.
 */
import type { Issue } from '@open-tomato/rafa/ports';

import { describe, expect, it } from 'bun:test';

import * as list from '../commands/issue/list.js';

import * as rows from './issue-list-rows.js';

/** The template a project that sets none reads a bug's title with. */
const BUG_TEMPLATE = '?(${module}?( - ${action}): )${summary}';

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

describe('the rows of rafa issue list', () => {
  it('says so when a listing is empty', () => {
    expect(rows.renderIssueList('github', [])).toEqual(['Tracker: github', 'No issues.']);
    expect(rows.renderBugList('local', [], BUG_TEMPLATE)).toEqual(['Tracker: local', 'No issues.']);
    expect(rows.renderRoadmapList({ roadmap: 7, rows: [] })).toEqual(['Roadmap: #7', 'No issues.']);
  });

  it('keeps a title as it is, a slot\'s braces and a line break included', () => {
    expect(rows.renderIssueList('github', [heldIssue('12', 'the {tracker} slot\nsplit')])).toEqual([
      'Tracker: github',
      '  12  todo  bug  the {tracker} slot\nsplit',
    ]);
  });

  it('heads the columns of a list of bugs and marks a part a title lacks', () => {
    expect(rows.renderBugList('github', [heldIssue('1', 'board: sync skips')], BUG_TEMPLATE)).toEqual([
      'Tracker: github',
      '  #  state  module  action  summary',
      `  1  todo   board   ${rows.EMPTY_CELL}       sync skips`,
    ]);
  });

  it('names the upstream on the head alone', () => {
    expect(rows.renderUpstreamList(['Tracker: github', '  1  todo  bug  x'], 'open-tomato/rafa')).toEqual([
      'Tracker: github on open-tomato/rafa',
      '  1  todo  bug  x',
    ]);
  });

  it('is what the command\'s module exports under the same names', () => {
    const { EMPTY_CELL, renderBugList, renderIssueList, renderRoadmapList, renderUpstreamList } = list;

    expect({ EMPTY_CELL, renderBugList, renderIssueList, renderRoadmapList, renderUpstreamList }).toEqual({ ...rows });
  });
});
