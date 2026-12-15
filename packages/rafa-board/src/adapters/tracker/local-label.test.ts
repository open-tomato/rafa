/**
 * Tests for the query's `labels` in the `local` Tracker adapter's `find`
 * (`packages/rafa-board/src/adapters/tracker/local.ts`): an issue file
 * holds no labels, so an issue is read as carrying its `type:<type>`
 * and `module:<module>` labels and no other, and matches when it
 * carries every label named.
 *
 * Each case runs over a temporary directory this file creates and
 * removes, and each narrowing sits beside the same listing with no
 * label, the control that the issues it drops were there to drop. They
 * sit apart from `local.test.ts`, which already holds 50,961 bytes.
 */
import type { IssueQuery, Tracker } from '@open-tomato/rafa/ports';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { draftFixture } from './contract.js';
import { createLocalTracker } from './local.js';

/** The instant every tracker here is stamped from. */
const NOW = '2026-12-14T09:00:00Z';

let tempDir = '';
let made = 0;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'rafa-local-label-'));
});

afterAll(() => {
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

/**
 * A local tracker over a fresh directory holding three issues: 1 a
 * `bug` in `auth`, 2 a `spec` in `auth`, and 3 a `bug` in `billing`,
 * the last moved to `done`.
 */
async function plantedTracker(): Promise<Tracker> {
  made += 1;
  const tracker = createLocalTracker({
    issuesDir: join(tempDir, `${made}-issues`),
    fallbackReason: null,
    now: () => NOW,
  });
  await tracker.create(draftFixture({ type: 'bug', module: 'auth' }));
  await tracker.create(draftFixture({ type: 'spec', module: 'auth' }));
  const closed = await tracker.create(draftFixture({ type: 'bug', module: 'billing' }));
  await tracker.transition(closed, 'done');
  return tracker;
}

/** The external ids `find` answers for `query`. */
async function foundIds(tracker: Tracker, query: IssueQuery): Promise<string[]> {
  return (await tracker.find(query)).map((ref) => ref.externalId);
}

describe('finding local issues by label', () => {
  it('narrows by nothing for no labels or an empty list', async () => {
    const tracker = await plantedTracker();

    expect(await foundIds(tracker, {})).toEqual(['1', '2', '3']);
    expect(await foundIds(tracker, { labels: [] })).toEqual(['1', '2', '3']);
  });

  it('keeps the issues whose type label is the one named', async () => {
    const tracker = await plantedTracker();

    expect(await foundIds(tracker, { labels: ['type:bug'] })).toEqual(['1', '3']);
    expect(await foundIds(tracker, { labels: ['type:spec'] })).toEqual(['2']);
  });

  it('keeps the issues whose module label is the one named', async () => {
    const tracker = await plantedTracker();

    expect(await foundIds(tracker, { labels: ['module:auth'] })).toEqual(['1', '2']);
    expect(await foundIds(tracker, { labels: ['module:billing'] })).toEqual(['3']);
  });

  it('keeps only the issues carrying both labels named (AND)', async () => {
    const tracker = await plantedTracker();

    expect(await foundIds(tracker, { labels: ['type:bug', 'module:auth'] })).toEqual(['1']);
    expect(await foundIds(tracker, { labels: ['module:billing', 'type:bug'] })).toEqual(['3']);
    expect(await foundIds(tracker, { labels: ['type:spec', 'module:billing'] })).toEqual([]);
  });

  it('matches no issue for a label an issue file cannot hold, beside one it reads', async () => {
    const tracker = await plantedTracker();

    expect(await foundIds(tracker, { labels: ['rafa:claimed'] })).toEqual([]);
    expect(await foundIds(tracker, { labels: ['type:bug', 'rafa:claimed'] })).toEqual([]);
    expect(await foundIds(tracker, { labels: ['bug'] })).toEqual([]);
    expect(await foundIds(tracker, { labels: ['type:bug'] })).toEqual(['1', '3']);
  });

  it('narrows by labels beside type, module, state, text and limit', async () => {
    const tracker = await plantedTracker();

    expect(await foundIds(tracker, { labels: ['type:bug'], state: 'todo' })).toEqual(['1']);
    expect(await foundIds(tracker, { labels: ['module:auth'], type: 'spec' })).toEqual(['2']);
    expect(await foundIds(tracker, { labels: ['module:auth'], module: 'billing' })).toEqual([]);
    expect(await foundIds(tracker, { labels: ['type:bug'], text: 'REPLAY' })).toEqual(['1', '3']);
    expect(await foundIds(tracker, { labels: ['type:bug'], limit: 1 })).toEqual(['1']);
  });
});
