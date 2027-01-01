/**
 * What the method `commit-issue` reads out of a commit: first what links
 * to nothing, then each spelling, then several numbers in one commit.
 */
import type { CommitIssueInput } from './commit-issue.js';

import { describe, expect, test } from 'bun:test';

import {
  COMMIT_ISSUE_FACT_KIND,
  COMMIT_ISSUE_METHOD,
  COMMIT_ISSUE_METHOD_VERSION,
  commitIssues,
} from './commit-issue.js';

/** A commit that links to nothing, but for the fields a case changes. */
function commit(fields: Partial<CommitIssueInput> = {}): CommitIssueInput {
  return { subject: 'chore: release 0.62.0', body: null, branch: null, ...fields };
}

describe('commitIssues, on a commit that links to nothing', () => {
  test('answers none for a subject, a body and a branch with no issue', () => {
    const input = commit({ body: 'Reads 12 rows in 3 files.', branch: 'fix/doctor-cleanup-row-clock' });

    expect(commitIssues(input)).toEqual([]);
  });

  test('answers none for a null body and a null branch', () => {
    expect(commitIssues(commit())).toEqual([]);
  });

  test('answers none for three empty texts', () => {
    expect(commitIssues({ subject: '', body: '', branch: '' })).toEqual([]);
  });

  test.each([
    ['#0', 'fix: read #0'],
    ['(#0)', 'fix: read it (#0)'],
    ['rafa-0', 'rafa-0: read it'],
    ['a number that starts with a zero', 'fix: read #012 and rafa-012'],
    ['a number past the safe integers', 'fix: read #9007199254740993'],
  ])('answers none for %s, which no issue has', (_name, subject) => {
    expect(commitIssues(commit({ subject }))).toEqual([]);
  });

  test.each([
    ['letters after #n', 'style: paint it #12ab'],
    ['an underscore after #n', 'style: paint it #12_b'],
    ['letters after rafa-<n>', 'fix: open rafa-12th'],
    ['letters before rafa-<n>', 'fix: open girafa-12'],
    ['an accented letter before rafa-<n>', 'fix: open érafa-12'],
    ['a repository before #n', 'fix: as open-tomato/other#12 says'],
    ['a version after rafa-', 'chore: install rafa-1.2.0'],
    ['another key', 'fix: open opt-407'],
    ['a bare number', 'fix: open 1434'],
  ])('answers none for a number inside a longer word: %s', (_name, subject) => {
    expect(commitIssues(commit({ subject }))).toEqual([]);
  });
});

describe('commitIssues, on each spelling', () => {
  test.each([
    ['rafa-<n>', 'rafa-1792: the renderer', 1792],
    ['rafa-<n> in a scope', 'claim(rafa-1434): claim', 1434],
    ['rafa-<n> before a slug', 'docs: retire PLAN-rafa-1434-spec', 1434],
    ['rafa-<n> in capitals', 'RAFA-1792: the renderer', 1792],
    ['#n', 'fix: fix #12', 12],
    ['#n at the start', '#12 is fixed', 12],
    ['#n at the end of a sentence', 'Closes #12.', 12],
    ['#n before a hyphen', 'fix: add the #12-follow-up', 12],
    ['(#n)', 'Stretch 121 (#1836)', 1836],
  ])('reads %s', (_name, subject, issue) => {
    expect(commitIssues(commit({ subject }))).toEqual([issue]);
  });

  test.each([
    ['the subject', { subject: 'rafa-7: read it' }],
    ['the body', { body: 'Read it.\n\nRefs #7' }],
    ['the branch', { branch: 'feat/rafa-7-spec-read-it' }],
  ])('reads %s', (_name, fields) => {
    expect(commitIssues(commit(fields))).toEqual([7]);
  });
});

describe('commitIssues, on several numbers', () => {
  test('answers the issue and the pull request of a squash subject', () => {
    const subject = 'rafa-1792: `@open-tomato/terminal`, the renderer\'s alpha (#1852)';

    expect(commitIssues(commit({ subject }))).toEqual([1792, 1852]);
  });

  test('answers a number once, whatever spellings and texts repeat it', () => {
    const input = commit({ subject: 'rafa-7: read #7 (#7)', body: 'Closes #7', branch: 'feat/rafa-7-read-it' });

    expect(commitIssues(input)).toEqual([7]);
  });

  test('answers in the order read: subject, body, branch', () => {
    const input = commit({ subject: 'fix: read it (#30)', body: '#20, #30 and #10', branch: 'fix/rafa-5-read-it' });

    expect(commitIssues(input)).toEqual([30, 20, 10, 5]);
  });

  test('reads each text alone, so two never join into one number', () => {
    expect(commitIssues(commit({ subject: 'fix: read #1', body: '2 rows', branch: '3' }))).toEqual([1]);
  });

  test('answers the same for the same commit read twice', () => {
    const input = commit({ subject: 'rafa-7: read it (#8)' });

    expect([commitIssues(input), commitIssues(input)]).toEqual([[7, 8], [7, 8]]);
  });
});

test('names itself as a calibration record stores it', () => {
  expect([COMMIT_ISSUE_METHOD, COMMIT_ISSUE_METHOD_VERSION, COMMIT_ISSUE_FACT_KIND])
    .toEqual(['commit-issue', 1, 'commit-issue-link']);
});
