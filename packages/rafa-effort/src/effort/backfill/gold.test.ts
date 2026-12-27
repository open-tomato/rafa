/**
 * The gold of an epoch: first the readings that cannot give any, then
 * which pull request a commit belongs to, then its issues and regime.
 */
import type { GoldInput, GoldProvider } from './gold.js';
import type { ClosingIssue, MergedPullRequestWithCloses } from '@open-tomato/rafa/pr/types';
import type { CommitEffortRow } from '@open-tomato/rafa/store/types';

import { describe, expect, test } from 'bun:test';

import { loopPlanStubs, readGold } from './gold.js';

const REPOSITORY = 'open-tomato/rafa';
const STUB = 'rafa-1792-terminal-package';

/** A full commit hash, one per letter. */
const sha = (letter: string): string => letter.repeat(40);

/** A stored commit of 10 December with one parent, but for the fields a case changes. */
function commit(letter: string, fields: Partial<CommitEffortRow> = {}): CommitEffortRow {
  return {
    sha: sha(letter),
    timestamp: '2026-12-10T12:00:00+01:00',
    subject: `feat: ${letter}`,
    author: 'A Person',
    branch: null,
    filesChanged: 1,
    insertions: 1,
    deletions: 0,
    parentCount: 1,
    minutesSincePrevious: null,
    ...fields,
  };
}

/** A hand-made pull request merged as the commit of `letter`, closing nothing. */
function pull(
  number: number,
  letter: string,
  fields: Partial<MergedPullRequestWithCloses> = {},
): MergedPullRequestWithCloses {
  return {
    number,
    headRefName: 'fix/typo',
    isCrossRepository: false,
    repository: REPOSITORY,
    body: '',
    mergeCommitOid: sha(letter),
    closes: [],
    ...fields,
  };
}

/** A closing reference, to this repository unless told otherwise. */
function reference(number: number, repository = REPOSITORY): ClosingIssue {
  return { number, repository, url: `https://github.com/${repository}/issues/${number}` };
}

/** A provider answering `pulls` and the planted commit lists, and what it was asked. */
function providerOf(
  pulls: readonly MergedPullRequestWithCloses[],
  lists: Readonly<Record<number, readonly string[]>> = {},
): GoldProvider & { readonly asked: readonly number[] } {
  const asked: number[] = [];
  return {
    asked,
    listMergedWithCloses: () => Promise.resolve(pulls),
    commitOids: (number) => {
      asked.push(number);
      const list = lists[number];
      return list === undefined
        ? Promise.reject(new Error(`no commit list planted for #${number}`))
        : Promise.resolve(list);
    },
  };
}

/** The gold of `commits` over December, no loop having run, but for the fields a case changes. */
function goldOf(commits: readonly CommitEffortRow[], fields: Partial<GoldInput> = {}): ReturnType<typeof readGold> {
  return readGold({
    commits,
    epoch: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' },
    loopStubs: new Set(),
    provider: providerOf([]),
    closedIssuesIn: (body) => [...body.matchAll(/Closes #(\d+)/g)].map((found) => Number(found[1])),
    ...fields,
  });
}

/** Each measured commit's letter, pull request, regime and issues, in one line. */
async function measuredLines(reading: ReturnType<typeof readGold>): Promise<readonly string[]> {
  return (await reading).measured
    .map(({ commit: { sha: id }, pullRequest, regime, issues }) => `${id[0]} #${pullRequest} ${regime} [${issues.join(',')}]`);
}

/** Each unmeasured commit's letter. */
async function unmeasuredLetters(reading: ReturnType<typeof readGold>): Promise<readonly string[]> {
  return (await reading).unmeasured.map(({ sha: id }) => id.charAt(0));
}

describe('readGold, where there is no gold', () => {
  test('rejects with the reason when the list of pull requests cannot be read', async () => {
    const provider: GoldProvider = {
      ...providerOf([]),
      listMergedWithCloses: () => Promise.reject(new Error('gh pr list failed: HTTP 502')),
    };

    await expect(goldOf([commit('a')], { provider })).rejects.toThrow('gh pr list failed: HTTP 502');
  });

  test('rejects with the reason when a commit list cannot be read', async () => {
    const provider = providerOf([pull(7, 'a')]);

    await expect(goldOf([commit('a', { parentCount: 2 })], { provider })).rejects.toThrow('no commit list planted for #7');
  });

  test('answers every commit of the epoch as unmeasured with no provider', async () => {
    const commits = [commit('a', { subject: 'rafa-1792: a' }), commit('b', { parentCount: 2 })];
    const gold = goldOf(commits, { provider: null, loopStubs: new Set([STUB]) });

    expect(await gold).toEqual({ asked: false, measured: [], unmeasured: commits });
  });

  test('answers a commit no pull request brought in as unmeasured, whatever its subject says', async () => {
    const commits = [commit('a'), commit('b', { subject: 'fix: read it (#7)' })];
    const gold = goldOf(commits, { provider: providerOf([pull(7, 'a')]) });

    expect(await measuredLines(gold)).toEqual(['a #7 hand []']);
    expect(await unmeasuredLetters(gold)).toEqual(['b']);
    expect((await gold).asked).toBe(true);
  });

  test('leaves out a reference to an issue of another repository, and keeps its own', async () => {
    const closes = [reference(12, 'ptone/scion'), reference(13)];
    const gold = goldOf([commit('a')], { provider: providerOf([pull(7, 'a', { closes })]) });

    expect(await measuredLines(gold)).toEqual(['a #7 hand [13]']);
  });

  test.each([
    ['an end that is no time', { from: '2026-12-01', to: 'today' }],
    ['a start after its end', { from: '2026-12-02', to: '2026-12-01' }],
  ])('refuses an epoch with %s before asking anything', async (_name, epoch) => {
    const provider: GoldProvider = {
      ...providerOf([]),
      listMergedWithCloses: () => Promise.reject(new Error('it was asked')),
    };

    await expect(goldOf([commit('a')], { epoch, provider })).rejects.toThrow('names no span of time');
  });
});

describe('readGold, the pull request a commit belongs to', () => {
  test('reads a squash merge from its merge commit, asking for no commit list', async () => {
    const provider = providerOf([pull(1852, 'a', { closes: [reference(1792)] })]);

    expect(await measuredLines(goldOf([commit('a')], { provider }))).toEqual(['a #1852 hand [1792]']);
    expect(provider.asked).toEqual([]);
  });

  test('gives a merge commit and each commit its pull request lists the same issues', async () => {
    const commits = [commit('a', { parentCount: 2 }), commit('b'), commit('c'), commit('d')];
    const provider = providerOf([pull(20, 'a', { body: 'Closes #11' })], { 20: [sha('b'), sha('c'), sha('e')] });
    const gold = goldOf(commits, { provider });

    expect(await measuredLines(gold)).toEqual(['a #20 hand [11]', 'b #20 hand [11]', 'c #20 hand [11]']);
    expect(await unmeasuredLetters(gold)).toEqual(['d']);
    expect(provider.asked).toEqual([20]);
  });

  test('asks for no commit list of a merge commit the store does not hold', async () => {
    const provider = providerOf([pull(20, 'f')], { 20: [sha('a')] });

    expect(await unmeasuredLetters(goldOf([commit('a')], { provider }))).toEqual(['a']);
    expect(provider.asked).toEqual([]);
  });

  test('keeps a commit with the pull request it is the merge commit of, over one that lists it', async () => {
    const commits = [commit('a', { parentCount: 2 }), commit('b')];
    const pulls = [
      pull(20, 'a', { body: 'Closes #11' }),
      pull(30, 'b', { body: 'Closes #12' }),
    ];
    const provider = providerOf(pulls, { 20: [sha('b')] });

    expect(await measuredLines(goldOf(commits, { provider }))).toEqual(['a #20 hand [11]', 'b #30 hand [12]']);
  });

  test.each([
    ['newest first', [30, 20]],
    ['oldest first', [20, 30]],
  ])('gives a commit two pull requests list to the lowest number, listed %s', async (_name, order) => {
    const commits = [commit('a', { parentCount: 2 }), commit('b', { parentCount: 2 }), commit('c')];
    const pulls = order.map((number) => (number === 20
      ? pull(20, 'a', { body: 'Closes #11' })
      : pull(30, 'b', { body: 'Closes #12' })));
    const provider = providerOf(pulls, { 20: [sha('c')], 30: [sha('c')] });

    expect((await measuredLines(goldOf(commits, { provider }))).at(-1)).toBe('c #20 hand [11]');
  });

  test('gives a merge commit two pull requests share to the lowest number', async () => {
    const provider = providerOf([pull(30, 'a', { body: 'Closes #12' }), pull(20, 'a', { body: 'Closes #11' })]);

    expect(await measuredLines(goldOf([commit('a')], { provider }))).toEqual(['a #20 hand [11]']);
  });
});

describe('readGold, the epoch', () => {
  test('answers for the commits inside it, both ends included and each read in its own offset', async () => {
    const commits = [
      commit('a', { timestamp: '2026-12-01T00:59:59+01:00' }),
      commit('b', { timestamp: '2026-12-01T01:00:00+01:00' }),
      commit('c', { timestamp: '2026-12-31T23:59:59Z' }),
      commit('d', { timestamp: '2026-12-31T23:00:00-01:00' }),
      commit('e', { timestamp: '' }),
    ];

    expect(await unmeasuredLetters(goldOf(commits))).toEqual(['b', 'c']);
  });

  test('reads the commit list of a merge made after the epoch, whose commits lie inside it', async () => {
    const commits = [commit('a', { parentCount: 2, timestamp: '2027-01-02T00:00:00Z' }), commit('b')];
    const provider = providerOf([pull(20, 'a', { body: 'Closes #11' })], { 20: [sha('b')] });

    expect(await measuredLines(goldOf(commits, { provider }))).toEqual(['b #20 hand [11]']);
  });

  test('asks for no commit list of a merge made before the epoch', async () => {
    const commits = [commit('a', { parentCount: 2, timestamp: '2026-11-02T00:00:00Z' }), commit('b')];
    const provider = providerOf([pull(20, 'a')], { 20: [sha('c')] });

    expect(await unmeasuredLetters(goldOf(commits, { provider }))).toEqual(['b']);
    expect(provider.asked).toEqual([]);
  });
});

describe('readGold, the issues and the regime of a pull request', () => {
  test('keeps the commit of a pull request closing nothing in the sample, linked to nothing', async () => {
    const provider = providerOf([pull(7, 'a', { body: 'Reads #12 again.' })]);
    const gold = goldOf([commit('a')], { provider });

    expect(await measuredLines(gold)).toEqual(['a #7 hand []']);
    expect(await unmeasuredLetters(gold)).toEqual([]);
  });

  test('joins the references and the body, each issue once, lowest first', async () => {
    const closes = [reference(30), reference(12, 'Open-Tomato/rafa')];
    const provider = providerOf([pull(7, 'a', { closes, body: 'Closes #30\nCloses #5' })]);

    expect(await measuredLines(goldOf([commit('a')], { provider }))).toEqual(['a #7 hand [5,12,30]']);
  });

  test.each([
    ['loop', 'whose head is a plan a loop ran', { headRefName: `feat/${STUB}` }],
    ['hand', 'whose head names no plan', { headRefName: 'fix/typo' }],
    ['hand', 'whose head is a plan no loop ran', { headRefName: 'feat/rafa-1793-define-command' }],
    ['hand', 'whose head only starts as the plan does', { headRefName: `feat/${STUB}-again` }],
    ['hand', 'whose head has no type before the stub', { headRefName: STUB }],
    ['hand', 'from a fork, under the plan\'s own branch name', { headRefName: `feat/${STUB}`, isCrossRepository: true }],
  ])('reads as %s a pull request %s', async (regime, _name, fields) => {
    const provider = providerOf([pull(7, 'a', fields)]);
    const gold = goldOf([commit('a')], { provider, loopStubs: new Set([STUB]) });

    expect(await measuredLines(gold)).toEqual([`a #7 ${regime} []`]);
  });

  test('gives a listed commit the regime of its pull request', async () => {
    const commits = [commit('a', { parentCount: 2 }), commit('b')];
    const provider = providerOf([pull(20, 'a', { headRefName: `feat/${STUB}` })], { 20: [sha('b')] });
    const gold = goldOf(commits, { provider, loopStubs: new Set([STUB]) });

    expect(await measuredLines(gold)).toEqual(['a #20 loop []', 'b #20 loop []']);
  });
});

describe('loopPlanStubs', () => {
  test('answers none for no report, and none for reports of no stored session', () => {
    expect(loopPlanStubs([], new Set(['s1']))).toEqual(new Set());
    expect(loopPlanStubs([{ sessionId: 's1', planStub: STUB }], new Set())).toEqual(new Set());
  });

  test('answers each board plan once, and only for a session the store holds', () => {
    const reports = [
      { sessionId: 's1', planStub: STUB },
      { sessionId: 's2', planStub: STUB },
      { sessionId: 's3', planStub: 'rafa-20' },
      { sessionId: 'gone', planStub: 'rafa-1793-define-command' },
    ];

    expect(loopPlanStubs(reports, new Set(['s1', 's2', 's3']))).toEqual(new Set([STUB, 'rafa-20']));
  });

  test.each([
    ['no plan', null],
    ['a plan of no issue', 'phase-2-schema-checker-demotion'],
    ['a plan named after rafa and no number', 'rafa-workspace-dir-trim'],
    ['issue 0', 'rafa-0-nothing'],
    ['a number inside a longer word', 'rafa-12th-try'],
  ])('leaves out %s', (_name, planStub) => {
    expect(loopPlanStubs([{ sessionId: 's1', planStub }], new Set(['s1']))).toEqual(new Set());
  });
});
