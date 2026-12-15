/**
 * Tests for the query's `labels` in the `github` Tracker adapter's
 * `find` (`packages/rafa-board/src/adapters/tracker/github.ts`): each
 * label sent to `gh issue list` as one more `--label`, after the module
 * and type labels, and a label `gh` would not read as one refused.
 *
 * Every case runs over the recorded fake (`github-fake.ts`), whose
 * `gh issue list` keeps the issues carrying every `--label` it is
 * handed, and reads the fake's record of the command sent. No case
 * spawns `gh` or reaches GitHub. Each refusal sits beside the same
 * query with a label `find` accepts, sent and answered. They sit apart
 * from `src/tests/board-coupled/adapters/tracker/github.test.ts`, which
 * already holds 52,011 bytes.
 */
import type { FakeGh } from './github-fake.js';
import type { IssueQuery, Tracker } from '@open-tomato/rafa/ports';

import { describe, expect, it } from 'bun:test';

import { draftFixture } from './contract.js';
import { createFakeGh } from './github-fake.js';
import { createGithubTracker } from './github.js';

/** What every `find` sends ahead of its narrowing, with the default limit. */
const LIST_HEAD = ['issue', 'list', '--state', 'all', '--json', 'number,url,labels', '--limit', '30'];

/** A github tracker over a fresh recorded fake, and the fake. */
function overFake(): { tracker: Tracker; fake: FakeGh } {
  const fake = createFakeGh();
  return { tracker: createGithubTracker({ gh: fake.run }), fake };
}

/**
 * A tracker over a fake holding three issues: 1 a `bug` in `auth`, 2 a
 * `bug` in `auth` also labelled `rafa:claimed`, and 3 a `spec` in
 * `billing` labelled `rafa:claimed`.
 */
async function plantedBoard(): Promise<{ tracker: Tracker; fake: FakeGh }> {
  const planted = overFake();
  const { tracker, fake } = planted;
  await tracker.create(draftFixture({ type: 'bug', module: 'auth' }));
  await tracker.create(draftFixture({ type: 'bug', module: 'auth' }));
  await tracker.create(draftFixture({ type: 'spec', module: 'billing' }));
  for (const number of ['2', '3']) {
    fake.update(number, (issue) => ({ ...issue, labels: [...issue.labels, 'rafa:claimed'] }));
  }
  return planted;
}

/** The external ids `find` answers for `query`. */
async function foundIds(tracker: Tracker, query: IssueQuery): Promise<string[]> {
  return (await tracker.find(query)).map((ref) => ref.externalId);
}

describe('finding github issues by label', () => {
  it('sends no label for a query naming none, or an empty list, and lists every issue', async () => {
    const { tracker, fake } = await plantedBoard();

    expect(await foundIds(tracker, {})).toEqual(['3', '2', '1']);
    expect(fake.calls().at(-1)).toEqual(LIST_HEAD);
    expect(await foundIds(tracker, { labels: [] })).toEqual(['3', '2', '1']);
    expect(fake.calls().at(-1)).toEqual(LIST_HEAD);
  });

  it('sends one label as one --label, keeping the issues that carry it', async () => {
    const { tracker, fake } = await plantedBoard();

    expect(await foundIds(tracker, { labels: ['rafa:claimed'] })).toEqual(['3', '2']);
    expect(fake.calls().at(-1)).toEqual([...LIST_HEAD, '--label', 'rafa:claimed']);
  });

  it('sends two labels as two --label args, keeping the issues that carry both', async () => {
    const { tracker, fake } = await plantedBoard();

    expect(await foundIds(tracker, { labels: ['rafa:claimed', 'type:bug'] })).toEqual(['2']);
    expect(fake.calls().at(-1)).toEqual([...LIST_HEAD, '--label', 'rafa:claimed', '--label', 'type:bug']);
  });

  it('answers nothing for a label no issue carries, beside one an issue does', async () => {
    const { tracker, fake } = await plantedBoard();

    expect(await foundIds(tracker, { labels: ['rafa:claimed', 'spec:ready'] })).toEqual([]);
    expect(fake.calls().at(-1)).toEqual([...LIST_HEAD, '--label', 'rafa:claimed', '--label', 'spec:ready']);
    expect(await foundIds(tracker, { labels: ['rafa:claimed'] })).toEqual(['3', '2']);
  });

  it('sends the labels after the module and type labels and before the search text, with the limit', async () => {
    const { tracker, fake } = await plantedBoard();

    const found = await foundIds(tracker, {
      module: 'auth',
      type: 'bug',
      labels: ['rafa:claimed'],
      text: 'replay',
      limit: 5,
    });

    expect(found).toEqual(['2']);
    expect(fake.calls().at(-1)).toEqual([
      'issue', 'list', '--state', 'all', '--json', 'number,url,labels', '--limit', '5',
      '--label', 'module:auth', '--label', 'type:bug', '--label', 'rafa:claimed', '--search', 'replay',
    ]);
  });

  it('counts the limit over the issues carrying the label, not the first page', async () => {
    const { tracker, fake } = await plantedBoard();

    // Only issue 2 keeps the label. Listed newest first, the first page
    // of one is issue 3, so a label narrowed after the listing would
    // have found nothing; the control is that page, read with no label.
    fake.update('3', (issue) => ({ ...issue, labels: issue.labels.filter((label) => label !== 'rafa:claimed') }));

    expect(await foundIds(tracker, { labels: ['rafa:claimed'], limit: 1 })).toEqual(['2']);
    expect(await foundIds(tracker, { limit: 1 })).toEqual(['3']);
  });

  it.each([
    ['holding a comma', 'rafa:claimed,type:bug', '"rafa:claimed,type:bug"'],
    ['empty', '', '""'],
    ['blank', '  ', '"  "'],
  ])('refuses a label %s, sending nothing, beside one it sends', async (_name, label, described) => {
    const { tracker, fake } = await plantedBoard();
    const sentBefore = fake.calls().length;

    await expect(tracker.find({ labels: ['rafa:claimed', label] })).rejects.toThrow(
      `github tracker: find refused label ${described}, expected a non-blank string holding no comma`,
    );
    expect(fake.calls()).toHaveLength(sentBefore);
    expect(await foundIds(tracker, { labels: ['rafa:claimed'] })).toEqual(['3', '2']);
    expect(fake.calls()).toHaveLength(sentBefore + 1);
  });
});
