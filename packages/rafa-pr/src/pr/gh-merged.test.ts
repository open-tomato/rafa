/**
 * Tests for `listMergedWithCloses` and `commitOids` of the `gh` pull
 * request provider, whose commands are built and read in
 * `packages/rafa-pr/src/pr/gh-merged.ts`.
 *
 * Every case goes through the provider, so the members' wiring in
 * `./gh.ts` is read with them. The failures come first: a caller scores a
 * method against what these answer, so an answer that hides a fault would
 * be a wrong measurement. The malformed payloads are hand-built, each
 * changing one key of one that is read cleanly in its own case. Nothing
 * here spawns `gh`.
 */
import type { PullRequests } from '@open-tomato/rafa/pr/types';

import { describe, expect, it } from 'bun:test';

import { createFakePrGh } from './gh-fake.js';
import { MERGED_WITH_CLOSES_LIMIT } from './gh-merged.js';
import { createGhPullRequests } from './gh.js';

/** What every refusal of the list opens with. */
const LISTED = 'gh pull requests: gh pr list --state merged';

/** What every refusal of the commits of pull request 7 opens with. */
const VIEWED = 'gh pull requests: gh pr view 7 --json commits,headRefOid';

/** A provider over a `gh` that exits 0 writing `payload` as JSON. */
function writing(payload: unknown): PullRequests {
  return writingText(JSON.stringify(payload));
}

/** A provider over a `gh` that exits 0 writing `stdout`. */
function writingText(stdout: string): PullRequests {
  return createGhPullRequests({ gh: () => Promise.resolve({ ok: true, stdout, stderr: '' }) });
}

/** A provider over a `gh` that exits non-zero writing `stdout` and `stderr`. */
function failing(stderr: string, stdout = ''): PullRequests {
  return createGhPullRequests({ gh: () => Promise.resolve({ ok: false, stdout, stderr }) });
}

/** One well-formed merged row, for a case to change one key of. */
const ROW: Readonly<Record<string, unknown>> = Object.freeze({
  body: 'Closes #5',
  closingIssuesReferences: [],
  headRefName: 'feat/seven',
  isCrossRepository: false,
  mergeCommit: { oid: 'aaa' },
  number: 7,
  url: 'https://github.com/open-tomato/rafa/pull/7',
});

/** One well-formed commit payload, for a case to change one key of. */
const COMMITS: Readonly<Record<string, unknown>> = Object.freeze({
  commits: [{ oid: 'c1' }, { oid: 'c2' }],
  headRefOid: 'c2',
});

/** `payload` without `key`. */
function without(payload: Readonly<Record<string, unknown>>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).filter(([name]) => name !== key));
}

describe('listMergedWithCloses when gh fails', () => {
  it('throws what gh wrote, so an outage never reads as nothing merged', async () => {
    await expect(failing('error connecting to api.github.com\n').listMergedWithCloses())
      .rejects.toThrow(`${LISTED} failed: error connecting to api.github.com`);
    await expect(createGhPullRequests({ gh: createFakePrGh({ repo: null }).run }).listMergedWithCloses())
      .rejects.toThrow(`${LISTED} failed: no git remotes found`);
  });

  it('throws on a failed command that wrote a list, reading none of it', async () => {
    await expect(failing('', JSON.stringify([ROW])).listMergedWithCloses()).rejects.toThrow(`${LISTED} failed: [{`);
  });

  it('says so when the failed command wrote nothing', async () => {
    await expect(failing('').listMergedWithCloses())
      .rejects.toThrow(`${LISTED} failed: it exited non-zero and wrote nothing`);
  });
});

describe('listMergedWithCloses over a payload that is not the recorded shape', () => {
  it.each([
    ['body', 'a string'],
    ['closingIssuesReferences', 'a list'],
    ['headRefName', 'a string'],
    ['isCrossRepository', 'a boolean'],
    ['mergeCommit', 'a mapping'],
    ['number', 'a positive whole number'],
    ['url', 'a string'],
  ])('refuses the whole answer over a row with no %s, naming the field', async (key, expected) => {
    await expect(writing([ROW, without(ROW, key)]).listMergedWithCloses())
      .rejects.toThrow(`${LISTED} answered row 1.${key} is undefined, expected ${expected}`);
  });

  it.each([
    ['a null merge commit', { mergeCommit: null }, 'row 0.mergeCommit is null, expected a mapping'],
    ['a merge commit with no oid', { mergeCommit: {} }, 'row 0.mergeCommit.oid is undefined, expected a string'],
    ['an empty merge commit oid', { mergeCommit: { oid: '' } }, 'row 0.mergeCommit.oid is an empty string, expected a commit id'],
    ['a url that is no pull request\'s', { url: 'https://github.com/open-tomato/rafa/issues/7' }, 'expected a pull request URL'],
    ['a reference with no repository', { closingIssuesReferences: [{ number: 5 }] }, 'row 0.closingIssuesReferences[0].repository is undefined'],
  ])('refuses %s', async (_label, change, problem) => {
    await expect(writing([{ ...ROW, ...change }]).listMergedWithCloses()).rejects.toThrow(problem);
  });

  it.each([
    ['a row that is no mapping', '[null]', 'answered row 0 is null, expected a mapping'],
    ['output that is no list', '{}', 'expected a list'],
    ['output that is not JSON', 'nope', 'wrote output that is not JSON'],
  ])('refuses %s', async (_label, stdout, problem) => {
    await expect(writingText(stdout).listMergedWithCloses()).rejects.toThrow(problem);
  });

  it('reads the row every case above changed, the control on the refusals', async () => {
    expect(await writing([ROW]).listMergedWithCloses()).toEqual([{
      number: 7,
      headRefName: 'feat/seven',
      isCrossRepository: false,
      repository: 'open-tomato/rafa',
      body: 'Closes #5',
      mergeCommitOid: 'aaa',
      closes: [],
    }]);
  });
});

describe('commitOids when the commits cannot be read whole', () => {
  it.each([0, -1, 1.5, Number.NaN])('refuses the number %p before gh is sent anything', async (number) => {
    const fake = createFakePrGh();

    await expect(createGhPullRequests({ gh: fake.run }).commitOids(number))
      .rejects.toThrow('gh pull requests: commitOids refused pull request number');
    expect(fake.calls()).toEqual([]);
  });

  it('throws what gh wrote, an absent pull request included', async () => {
    await expect(failing('error connecting to api.github.com\n').commitOids(7))
      .rejects.toThrow(`${VIEWED} failed: error connecting to api.github.com`);
    await expect(createGhPullRequests({ gh: createFakePrGh().run }).commitOids(7))
      .rejects.toThrow(`${VIEWED} failed: GraphQL: Could not resolve to a PullRequest with the number of 7.`);
  });

  it.each([
    ['commits', 'a list'],
    ['headRefOid', 'a string'],
  ])('refuses an answer with no %s, naming the field', async (key, expected) => {
    await expect(writing(without(COMMITS, key)).commitOids(7))
      .rejects.toThrow(`${VIEWED} answered ${key} is undefined, expected ${expected}`);
  });

  it('refuses a commit with no oid, naming which', async () => {
    await expect(writing({ ...COMMITS, commits: [{ oid: 'c2' }, {}] }).commitOids(7))
      .rejects.toThrow(`${VIEWED} answered commits[1].oid is undefined, expected a string`);
  });

  it('refuses the first hundred of more commits, which do not hold the head', async () => {
    const fake = createFakePrGh();
    const oids = Array.from({ length: 101 }, (_, index) => `c${index}`);
    fake.plant({ number: 7, state: 'MERGED', headRefOid: 'c100', commits: oids });
    fake.plant({ number: 8, state: 'MERGED', headRefOid: 'c99', commits: oids.slice(0, 100) });
    const pulls = createGhPullRequests({ gh: fake.run });

    await expect(pulls.commitOids(7))
      .rejects.toThrow(`${VIEWED} answered 100 commits without the head c100, so the list is not the whole of it`);
    // Control: a hundred commits that are all of them are answered.
    expect(await pulls.commitOids(8)).toEqual(oids.slice(0, 100));
  });

  it('reads the answer every case above changed, the control on the refusals', async () => {
    expect(await writing(COMMITS).commitOids(7)).toEqual(['c1', 'c2']);
  });
});

describe('a merged pull request read through the fake', () => {
  it('answers a squash merge under a commit its own list does not hold', async () => {
    const fake = createFakePrGh();
    fake.plant({
      number: 1852,
      state: 'MERGED',
      headRefName: 'feat/rafa-1792-renderer',
      headRefOid: 'branch-2',
      body: 'Closes #1792',
      mergeCommitOid: 'squashed',
      commits: ['branch-1', 'branch-2'],
      closes: [{ number: 1792 }, { number: 3, repository: 'octo/other' }],
    });
    const pulls = createGhPullRequests({ gh: fake.run });

    expect(await pulls.listMergedWithCloses()).toEqual([{
      number: 1852,
      headRefName: 'feat/rafa-1792-renderer',
      isCrossRepository: false,
      repository: 'open-tomato/rafa',
      body: 'Closes #1792',
      mergeCommitOid: 'squashed',
      closes: [
        { number: 1792, repository: 'open-tomato/rafa', url: 'https://github.com/open-tomato/rafa/issues/1792' },
        { number: 3, repository: 'octo/other', url: 'https://github.com/octo/other/issues/3' },
      ],
    }]);
    expect(await pulls.commitOids(1852)).toEqual(['branch-1', 'branch-2']);
    expect(MERGED_WITH_CLOSES_LIMIT).toBe(5000);
    expect(fake.calls()).toEqual([
      [
        'pr',
        'list',
        '--state',
        'merged',
        '--limit',
        '5000',
        '--json',
        'body,closingIssuesReferences,headRefName,isCrossRepository,mergeCommit,number,url',
      ],
      ['pr', 'view', '1852', '--json', 'commits,headRefOid'],
    ]);
  });

  it('answers a merge commit beside a fork\'s, an open one and a closed one left out', async () => {
    const fake = createFakePrGh();
    fake.plant({ number: 3 });
    fake.plant({ number: 4, state: 'CLOSED' });
    fake.plant({ number: 5, state: 'MERGED', isCrossRepository: true, headRefName: 'main', mergeCommitOid: 'forked' });
    fake.plant({
      number: 6,
      state: 'MERGED',
      headRefName: 'stretch/110',
      headRefOid: 'kept-2',
      mergeCommitOid: 'merged',
      commits: ['kept-1', 'kept-2'],
    });
    const pulls = createGhPullRequests({ gh: fake.run });

    expect(await pulls.listMergedWithCloses()).toEqual([
      {
        number: 6,
        headRefName: 'stretch/110',
        isCrossRepository: false,
        repository: 'open-tomato/rafa',
        body: '',
        mergeCommitOid: 'merged',
        closes: [],
      },
      {
        number: 5,
        headRefName: 'main',
        isCrossRepository: true,
        repository: 'open-tomato/rafa',
        body: '',
        mergeCommitOid: 'forked',
        closes: [],
      },
    ]);
    expect(await pulls.commitOids(6)).toEqual(['kept-1', 'kept-2']);
  });

  it('answers an empty list for a repository with nothing merged', async () => {
    expect(await createGhPullRequests({ gh: createFakePrGh().run }).listMergedWithCloses()).toEqual([]);
  });
});
