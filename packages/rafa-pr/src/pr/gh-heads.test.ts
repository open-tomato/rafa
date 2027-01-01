/**
 * Tests for `listHeads` of the `gh` pull request provider, whose command
 * is built and read in `packages/rafa-pr/src/pr/gh-heads.ts`.
 *
 * Every case goes through the provider, so the member's wiring in
 * `./gh.ts` is read with it. The failures come first: a caller records
 * what this answers as public, so an answer that hides a fault is the one
 * that matters. The malformed rows are hand-built, the fake writing
 * well-formed ones by construction, and each changes one key of a row
 * that is read cleanly in its own case. Nothing here spawns `gh`.
 */
import type { PullRequests } from '@open-tomato/rafa/pr/types';

import { describe, expect, it } from 'bun:test';

import { createFakePrGh } from './gh-fake.js';
import { HEADS_LIMIT } from './gh-heads.js';
import { createGhPullRequests } from './gh.js';

/** What every refusal here opens with. */
const OPENING = 'gh pull requests: gh pr list --state all';

/** A provider over a `gh` that exits 0 writing `stdout`. */
function writing(stdout: string): PullRequests {
  return createGhPullRequests({ gh: () => Promise.resolve({ ok: true, stdout, stderr: '' }) });
}

/** A provider over a `gh` that exits non-zero writing `stdout` and `stderr`. */
function failing(stderr: string, stdout = ''): PullRequests {
  return createGhPullRequests({ gh: () => Promise.resolve({ ok: false, stdout, stderr }) });
}

/** One well-formed row of this repository's own, for a case to change one key of. */
const ROW: Readonly<Record<string, unknown>> = Object.freeze({
  headRefName: 'feat/seven',
  headRefOid: '411f004d93d61f3292286b1a7f3a84339020417f',
  isCrossRepository: false,
  number: 7,
});

/** `ROW` without `key`. */
function without(key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(ROW).filter(([name]) => name !== key));
}

describe('listHeads when gh fails', () => {
  it('throws what gh wrote, so an outage never reads as no pull requests', async () => {
    await expect(failing('error connecting to api.github.com\n').listHeads())
      .rejects.toThrow(`${OPENING} failed: error connecting to api.github.com`);
    await expect(createGhPullRequests({ gh: createFakePrGh({ repo: null }).run }).listHeads())
      .rejects.toThrow(`${OPENING} failed: no git remotes found`);
  });

  it('throws on a failed command that wrote a list, reading none of it', async () => {
    await expect(failing('', JSON.stringify([ROW])).listHeads()).rejects.toThrow(`${OPENING} failed: [{`);
  });

  it('says so when the failed command wrote nothing', async () => {
    await expect(failing('').listHeads()).rejects.toThrow(`${OPENING} failed: it exited non-zero and wrote nothing`);
  });
});

describe('listHeads over a payload that is not the recorded shape', () => {
  it.each([
    ['headRefName', 'a string'],
    ['headRefOid', 'a string'],
    ['isCrossRepository', 'a boolean'],
    ['number', 'a positive whole number'],
  ])('refuses the whole answer over a row with no %s, naming the field', async (key, expected) => {
    await expect(writing(JSON.stringify([ROW, without(key)])).listHeads())
      .rejects.toThrow(`${OPENING} answered row 1.${key} is undefined, expected ${expected}`);
  });

  it('refuses a fork\'s row with a missing field too, rather than leaving it out unread', async () => {
    await expect(writing(JSON.stringify([{ ...without('headRefOid'), isCrossRepository: true }])).listHeads())
      .rejects.toThrow(`${OPENING} answered row 0.headRefOid is undefined, expected a string`);
  });

  it.each([
    ['a row that is no mapping', '[null]', 'answered row 0 is null, expected a mapping'],
    ['output that is no list', '{}', 'expected a list'],
    ['output that is not JSON', 'nope', 'wrote output that is not JSON'],
  ])('refuses %s', async (_label, stdout, problem) => {
    const heads = writing(stdout).listHeads();

    await expect(heads).rejects.toThrow(OPENING);
    await expect(heads).rejects.toThrow(problem);
  });

  it('reads the row every case above changed, the control on the refusals', async () => {
    expect(await writing(JSON.stringify([ROW])).listHeads())
      .toEqual([{ number: 7, headRefName: 'feat/seven', headRefOid: '411f004d93d61f3292286b1a7f3a84339020417f' }]);
  });
});

describe('listHeads', () => {
  it('leaves a fork\'s head out beside an open, a closed and a merged one, in one command', async () => {
    const fake = createFakePrGh();
    fake.plant({ number: 3, headRefName: 'feat/open', headRefOid: 'aaa' });
    fake.plant({ number: 4, headRefName: 'feat/closed', headRefOid: 'bbb', state: 'CLOSED' });
    fake.plant({ number: 5, headRefName: 'main', headRefOid: 'ccc', state: 'MERGED', isCrossRepository: true });
    fake.plant({ number: 6, headRefName: 'feat/merged', headRefOid: 'ddd', state: 'MERGED' });

    expect(await createGhPullRequests({ gh: fake.run }).listHeads()).toEqual([
      { number: 6, headRefName: 'feat/merged', headRefOid: 'ddd' },
      { number: 4, headRefName: 'feat/closed', headRefOid: 'bbb' },
      { number: 3, headRefName: 'feat/open', headRefOid: 'aaa' },
    ]);
    expect(HEADS_LIMIT).toBe(5000);
    expect(fake.calls()).toEqual([
      ['pr', 'list', '--state', 'all', '--limit', '5000', '--json', 'headRefName,headRefOid,isCrossRepository,number'],
    ]);
  });

  it('answers an empty list for a repository with no pull request', async () => {
    expect(await createGhPullRequests({ gh: createFakePrGh().run }).listHeads()).toEqual([]);
  });
});
