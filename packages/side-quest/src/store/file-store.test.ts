/**
 * What the file store promises beyond the port: where its files are, what
 * they hold, and that a damaged one is not thrown on. The port's own
 * contract is in `store.contract.test.ts`.
 */
import type { NeedsYouEntry, SeatStore } from './store.js';
import type { SeatMessage } from '../contract/events.js';
import type { TypedResponse } from '../handlers/dispatch.js';

import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createFileStore } from './file-store.js';

const entry: NeedsYouEntry = {
  id: 'r:merge',
  run: 'r',
  key: 'merge',
  label: 'pr wait 1812',
  reason: 'checks green, merge?',
  state: 'open',
};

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
  return { name, data: {}, summary: name };
}

/** Every file below a folder, by its path from that folder, sorted. */
function filesUnder(folder: string): readonly string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((found) => found.isFile())
    .map((found) => relative(folder, join(found.parentPath, found.name)))
    .sort();
}

/** The test's own folder, so that a file written beside the store shows. */
let parent = '';
let dir = '';
let store: SeatStore;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'side-quest-store-'));
  dir = join(parent, 'a', 'store');
  store = createFileStore(dir);
});

afterEach(() => {
  rmSync(parent, { recursive: true, force: true });
});

/** Makes the store's folder by a write, for a test that plants a file in it. */
async function makeFolders(): Promise<void> {
  await store.appendStatus('r', 1, message('a'));
}

describe('where the files are', () => {
  test('nothing is written until the store is used', async () => {
    await store.listEntries();
    await store.statusesAfter('r', 0);
    await store.hasState('sudoku');
    await store.forgetRun('r');
    await store.dropState('sudoku');
    expect(readdirSync(parent)).toEqual([]);
  });

  test('each record has its place, and no temporary file is left', async () => {
    await store.appendStatus('pr-1812', 1, message('a'));
    await store.writeMark('pr-1812', 1);
    await store.watchStarted('pr-1812', 1);
    await store.openEntry(entry);
    await store.appendResponse(response);
    await store.writeParked({ questId: 'sudoku' });
    writeFileSync(store.stateFile('sudoku'), 'grid');
    expect(filesUnder(dir)).toEqual([
      'needs-you.json',
      'parked.json',
      'quests/sudoku/state',
      'responses.ndjson',
      'runs/pr-1812/mark',
      'runs/pr-1812/statuses.ndjson',
      'runs/pr-1812/watch.ndjson',
    ]);
  });

  test('an id that holds a path never leaves the store folder', async () => {
    await store.appendStatus('../../escape', 1, message('a'));
    await store.writeMark('a/b', 1);
    writeFileSync(store.stateFile('../x'), 'grid');
    expect(store.stateFile('../x').startsWith(dir)).toBe(true);
    expect(filesUnder(parent).filter((file) => !file.startsWith(join('a', 'store')))).toEqual([]);
    expect(filesUnder(dir)).toEqual([
      'quests/%2E%2E%2Fx/state',
      'runs/%2E%2E%2F%2E%2E%2Fescape/statuses.ndjson',
      'runs/a%2Fb/mark',
    ]);
  });

  test.each(['', '.', '..', '%', '%2E', '%2E%2E'])('the id "%s" gets a folder of its own', async (id) => {
    await store.appendStatus('kept', 1, message('a'));
    await store.openEntry(entry);
    await store.appendStatus(id, 1, message('b'));
    await store.forgetRun(id);
    expect(filesUnder(dir)).toEqual(['needs-you.json', 'runs/kept/statuses.ndjson']);
    expect(dirname(dirname(store.stateFile(id)))).toBe(join(dir, 'quests'));
  });

  test('no two of the ids that need escaping share a folder', () => {
    const ids = ['', '.', '..', '%', '%2E', '%2E%2E', 'a/b', 'a%2Fb'];
    expect(new Set(ids.map((id) => basename(dirname(store.stateFile(id))))).size).toBe(ids.length);
  });

  test('a second store on the same folder reads and goes on with the record', async () => {
    await store.appendStatus('r', 1, message('a'));
    await store.watchStarted('r', 1);
    const second = createFileStore(dir);
    expect((await second.appendStatus('r', 2, message('b'))).seq).toBe(2);
    await second.watchStarted('r', 2);
    expect((await store.statusesAfter('r', 0)).map(({ seq }) => seq)).toEqual([1, 2]);
    expect(await store.watchSpans('r')).toEqual([{ from: 1 }, { from: 2 }]);
  });
});

describe('what the files hold', () => {
  /** The planted values are not in the types, as a host in plain JavaScript could pass them. */
  const extra = { at: 1_000, person: 'someone', device: 'a laptop' };

  test('a needs-you entry on disk holds no time and no person', async () => {
    await store.openEntry({ ...entry, ...extra });
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'needs-you.json'), 'utf8'))[0]).sort())
      .toEqual(['id', 'key', 'label', 'reason', 'run', 'state']);
  });

  test('a stored response holds no time', async () => {
    await store.appendResponse({ ...response, ...extra });
    const line = readFileSync(join(dir, 'responses.ndjson'), 'utf8').trim();
    expect(Object.keys(JSON.parse(line)).sort())
      .toEqual(['data', 'id', 'outcome', 'quest', 'run', 'summary', 'type', 'typeVersion']);
  });

  test('responses are kept one to a line, in order', async () => {
    await store.appendResponse(response);
    await store.appendResponse({ ...response, id: 'response-2', summary: 'two\nlines' });
    const lines = readFileSync(join(dir, 'responses.ndjson'), 'utf8')
      .trimEnd()
      .split('\n');
    expect(lines.map((line) => JSON.parse(line) as unknown))
      .toEqual([response, { ...response, id: 'response-2', summary: 'two\nlines' }]);
  });

  test('the parked quest on disk holds the quest and the note only', async () => {
    await store.writeParked({ questId: 'sudoku', note: 'later', ...extra });
    expect(JSON.parse(readFileSync(join(dir, 'parked.json'), 'utf8')))
      .toEqual({ questId: 'sudoku', note: 'later' });
  });
});

describe('a damaged file', () => {
  test('reads as empty and is not thrown on', async () => {
    await makeFolders();
    for (const text of ['{broken', '', 'null', '7', '{"id":"r:merge"}']) {
      for (const file of ['needs-you.json', 'parked.json', 'runs/r/mark', 'runs/r/statuses.ndjson', 'runs/r/watch.ndjson']) {
        writeFileSync(join(dir, file), file === 'runs/r/mark' && text === '7'
          ? '-7'
          : text);
      }
      expect(await store.listEntries()).toEqual([]);
      expect(await store.readParked()).toBeUndefined();
      expect(await store.readMark('r')).toBe(0);
      expect(await store.statusesAfter('r', 0)).toEqual([]);
      expect(await store.watchSpans('r')).toEqual([]);
    }
  });

  test('can be written again', async () => {
    await makeFolders();
    writeFileSync(join(dir, 'needs-you.json'), '{broken');
    await store.openEntry(entry);
    expect(await store.listEntries()).toEqual([entry]);
  });

  test('gives the entries that are whole', async () => {
    await makeFolders();
    const wrong = [{ ...entry, state: 'closed' }, { ...entry, run: 7 }, 'entry', null];
    writeFileSync(join(dir, 'needs-you.json'), JSON.stringify([...wrong, entry]));
    expect(await store.listEntries()).toEqual([entry]);
  });

  test('gives the statuses that are whole, and the next one its own line and number', async () => {
    await store.appendStatus('r', 1, message('a'));
    await store.appendStatus('r', 2, message('b'));
    appendFileSync(join(dir, 'runs/r/statuses.ndjson'), 'not json\n{"seq":3,"at":3,"mess');
    const third = await store.appendStatus('r', 4, message('c'));
    expect(third.seq).toBe(3);
    expect((await store.statusesAfter('r', 0)).map(({ message: { name } }) => name)).toEqual(['a', 'b', 'c']);
  });
});

test('a file that cannot be read is an error, not an empty record', async () => {
  mkdirSync(join(dir, 'needs-you.json'), { recursive: true });
  await expect(store.listEntries()).rejects.toThrow('EISDIR');
  await expect(store.openEntry(entry)).rejects.toThrow('EISDIR');
});

test('a whole-file write that fails leaves no temporary file', async () => {
  mkdirSync(join(dir, 'parked.json', 'in-the-way'), { recursive: true });
  await expect(store.writeParked({ questId: 'sudoku' })).rejects.toThrow();
  expect(filesUnder(dir)).toEqual([]);
});
