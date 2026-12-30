/**
 * The contract of the `SeatStore` port, one suite run against each adapter.
 * What only the file adapter promises is in `file-store.test.ts`.
 */
import type { NeedsYouEntry, SeatStore } from './store.js';
import type { SeatMessage } from '../contract/events.js';
import type { TypedResponse } from '../handlers/dispatch.js';

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createFileStore } from './file-store.js';
import { createMemoryStore } from './memory-store.js';

const entry: NeedsYouEntry = {
  id: 'r:merge',
  run: 'r',
  key: 'merge',
  label: 'pr wait 1812',
  reason: 'checks green, merge?',
  state: 'open',
};
const otherEntry: NeedsYouEntry = { ...entry, id: 'r:review', key: 'review' };

const response: TypedResponse = {
  id: 'response-1',
  run: 'r',
  quest: 'sudoku',
  type: 'game.ended',
  typeVersion: 1,
  outcome: 'done',
  summary: 'solved',
  data: { solved: true },
};

function message(name: string): SeatMessage {
  return { name, data: { passed: 5 }, summary: `${name} passed`, mark: 'ok' };
}

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'side-quest-store-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const adapters: readonly (readonly [string, () => SeatStore])[] = [
  ['memory', () => createMemoryStore()],
  ['file', () => createFileStore(dir)],
];

describe.each([...adapters])('the %s store', (_name, createStore) => {
  let store: SeatStore;

  beforeEach(() => {
    store = createStore();
  });

  afterEach(() => {
    // The memory store's state files are in a temporary folder of its own.
    rmSync(dirname(dirname(store.stateFile('sudoku'))), { recursive: true, force: true });
  });

  test('statuses get rising sequence numbers and are read after a position', async () => {
    const first = await store.appendStatus('r', 1_000, message('a'));
    const second = await store.appendStatus('r', 2_000, message('b'));
    expect([first.seq, second.seq]).toEqual([1, 2]);
    expect(await store.statusesAfter('r', 1)).toEqual([second]);
    expect(await store.statusesAfter('r', 0)).toEqual([first, second]);
    expect(await store.statusesAfter('r', 2)).toEqual([]);
  });

  test('a status keeps the time and the message it was given', async () => {
    await store.appendStatus('r', 1_000, message('a'));
    expect(await store.statusesAfter('r', 0)).toStrictEqual([{ seq: 1, at: 1_000, message: message('a') }]);
  });

  test('statuses appended without waiting get a number each, in the order of the calls', async () => {
    const stored = await Promise.all(['a', 'b', 'c'].map((name) => store.appendStatus('r', 1, message(name))));
    expect(stored.map(({ seq }) => seq)).toEqual([1, 2, 3]);
    expect((await store.statusesAfter('r', 0)).map(({ message: { name } }) => name)).toEqual(['a', 'b', 'c']);
  });

  test('a stored status does not follow a later change of the data it was given', async () => {
    const data = { passed: 5 };
    const stored = await store.appendStatus('r', 1, { name: 'a', data, summary: 'a' });
    data.passed = 6;
    expect(stored.message.data).toEqual({ passed: 5 });
    expect((await store.statusesAfter('r', 0))[0]?.message.data).toEqual({ passed: 5 });
  });

  test('a stored status is answered as it will be read, with the data JSON can hold', async () => {
    const data = { at: new Date(0), nothing: undefined, act: () => 1 };
    const stored = await store.appendStatus('r', 1, { name: 'a', data, summary: 'a' });
    expect(stored.message.data).toStrictEqual({ at: '1970-01-01T00:00:00.000Z' });
    expect(await store.statusesAfter('r', 0)).toStrictEqual([stored]);
  });

  test('the mark is 0 until written', async () => {
    expect(await store.readMark('r')).toBe(0);
    await store.writeMark('r', 2);
    expect(await store.readMark('r')).toBe(2);
    expect(await store.readMark('other')).toBe(0);
  });

  test('watch spans pair a start with its stop', async () => {
    await store.watchStarted('r', 10);
    await store.watchStopped('r', 20);
    await store.watchStarted('r', 50);
    expect(await store.watchSpans('r')).toEqual([{ from: 10, to: 20 }, { from: 50 }]);
  });

  test('a start that got no stop stays open, and a stop with nothing open is ignored', async () => {
    await store.watchStopped('r', 5);
    await store.watchStarted('r', 10);
    await store.watchStarted('r', 50);
    await store.watchStopped('r', 60);
    await store.watchStopped('r', 70);
    expect(await store.watchSpans('r')).toEqual([{ from: 10 }, { from: 50, to: 60 }]);
  });

  test('forgetting a run removes its statuses, mark and spans only', async () => {
    await store.appendStatus('r', 1, message('a'));
    await store.writeMark('r', 1);
    await store.watchStarted('r', 1);
    await store.appendStatus('other', 1, message('a'));
    await store.openEntry(entry);
    await store.forgetRun('r');
    expect(await store.statusesAfter('r', 0)).toEqual([]);
    expect(await store.readMark('r')).toBe(0);
    expect(await store.watchSpans('r')).toEqual([]);
    expect((await store.statusesAfter('other', 0)).length).toBe(1);
    expect(await store.listEntries()).toEqual([entry]);
  });

  test('a run with an empty id is a run like any other', async () => {
    await store.appendStatus('', 1, message('a'));
    await store.appendStatus('r', 1, message('a'));
    await store.forgetRun('');
    expect(await store.statusesAfter('', 0)).toEqual([]);
    expect((await store.statusesAfter('r', 0)).length).toBe(1);
  });

  test('an entry opens, parks, reopens under the same id, and is deleted', async () => {
    await store.openEntry(entry);
    await store.parkEntry(entry.id);
    expect(await store.listEntries()).toEqual([{ ...entry, state: 'parked' }]);
    await store.openEntry(entry);
    expect(await store.listEntries()).toEqual([entry]);
    await store.deleteEntry(entry.id);
    expect(await store.listEntries()).toEqual([]);
  });

  test('an entry opened again takes the new reason, the open state and its old place', async () => {
    await store.openEntry(entry);
    await store.openEntry(otherEntry);
    await store.openEntry({ ...entry, reason: 'still green', state: 'parked' });
    expect(await store.listEntries()).toEqual([{ ...entry, reason: 'still green' }, otherEntry]);
  });

  test('parking or deleting an unknown entry changes nothing', async () => {
    await store.openEntry(entry);
    await store.parkEntry('r:unknown');
    await store.deleteEntry('r:unknown');
    expect(await store.listEntries()).toEqual([entry]);
  });

  test('the parked quest is written, read and cleared', async () => {
    expect(await store.readParked()).toBeUndefined();
    await store.writeParked({ questId: 'sudoku', note: 'then start the hub task' });
    expect(await store.readParked()).toEqual({ questId: 'sudoku', note: 'then start the hub task' });
    await store.writeParked({ questId: 'chess' });
    expect(await store.readParked()).toStrictEqual({ questId: 'chess' });
    await store.writeParked(undefined);
    expect(await store.readParked()).toBeUndefined();
  });

  test('a response is taken', async () => {
    expect(await store.appendResponse(response)).toBeUndefined();
  });

  test('a quest can write its state file at once, and it is dropped per quest', async () => {
    expect(await store.hasState('sudoku')).toBe(false);
    writeFileSync(store.stateFile('sudoku'), 'grid');
    writeFileSync(store.stateFile('chess'), 'board');
    expect(await store.hasState('sudoku')).toBe(true);
    await store.dropState('sudoku');
    expect(await store.hasState('sudoku')).toBe(false);
    expect(await store.hasState('chess')).toBe(true);
  });

  test('the path of a state file stays the same, and stays writable after a drop', async () => {
    const path = store.stateFile('sudoku');
    writeFileSync(path, 'grid');
    await store.dropState('sudoku');
    writeFileSync(path, 'grid');
    expect(store.stateFile('sudoku')).toBe(path);
    expect(await store.hasState('sudoku')).toBe(true);
  });
});
