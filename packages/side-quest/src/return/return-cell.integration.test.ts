/**
 * A run watched by one seat's process and later by another, through the file
 * store into the return cell. The two stores share a folder and nothing
 * else, so what one reads of the other's records came through the files.
 *
 * The times are fixed and written in UTC, so the cell is the same anywhere.
 */
import type { SeatMessage } from '../contract/events.js';
import type { SeatStore } from '../store/store.js';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createFileStore } from '../store/file-store.js';

import { renderReturnCell } from './return-cell.js';

const RUN = 'pr-1812';

/** A time of the run's day, as milliseconds. */
function at(hour: number, minute: number): number {
  return Date.UTC(2026, 0, 15, hour, minute);
}

function clockText(time: number): string {
  return new Date(time).toISOString()
    .slice(11, 16);
}

function message(name: string, summary: string, mark?: SeatMessage['mark']): SeatMessage {
  return { name, data: {}, summary, ...(mark !== undefined && { mark }) };
}

const CELL: readonly string[] = [
  '▾ back to: pr wait 1812',
  '    pending (from rafa):   if green, rafa pr merge 1812',
  '    your note:             "then start the hub task"',
  '    while you were away:   29m · 3 changes',
  '      ✓ lint and unit passed',
  '      … not watched from 14:05 to 14:20',
  '      ↻ e2e passed (×2)',
  '      ⚠ 1 new review comment',
  '    waiting on you:        merge?',
];

let dir = '';
let first: SeatStore;
let second: SeatStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'side-quest-return-'));
  first = createFileStore(dir);
  second = createFileStore(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Records a watch that stops, then a later one by the other store, which goes on. */
async function recordTwoWatches(): Promise<void> {
  await first.watchStarted(RUN, at(14, 0));
  await first.appendStatus(RUN, at(14, 1), message('ci.unit', 'lint and unit passed', 'ok'));
  await first.watchStopped(RUN, at(14, 5));

  await second.watchStarted(RUN, at(14, 20));
  await second.appendStatus(RUN, at(14, 21), message('ci.e2e', 'e2e retrying'));
  await second.appendStatus(RUN, at(14, 24), message('ci.e2e', 'e2e passed'));
  await second.appendStatus(RUN, at(14, 30), message('review.comment', '1 new review comment', 'warn'));
}

/** Draws the cell from what a store reads of the run. */
async function cellFrom(store: SeatStore): Promise<readonly string[]> {
  return renderReturnCell({
    label: 'pr wait 1812',
    pending: 'if green, rafa pr merge 1812',
    note: 'then start the hub task',
    statuses: await store.statusesAfter(RUN, await store.readMark(RUN)),
    spans: await store.watchSpans(RUN),
    waiting: 'merge?',
    clockText,
  });
}

describe('a run watched through two stores on one folder', () => {
  test.each([
    ['the store that watched first', () => first],
    ['the store that watched later', () => second],
  ])('%s draws the cell with the time nobody watched', async (_name, reader) => {
    await recordTwoWatches();

    expect(await cellFrom(reader())).toEqual([...CELL]);
  });
});
