/**
 * Tests for a push's page (`push-page.ts`): the rows it keeps, the cursor
 * it answers and the rows it lists and takes off the list. Each selection
 * is made by hand, so a case names only what it reads. The one store, in
 * the last group, is a file of this file's temporary directory.
 */
import type { PushPage } from './push-page.js';
import type { CommitEffortRow, HeldRow, PushRows, PushSelection, RowAddress } from '@open-tomato/rafa/store';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { exportWirePayload, openSqliteStore, selectPushRows, WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { afterAll, describe, expect, it } from 'bun:test';

import { pushPage, rowsIn } from './push-page.js';

/** The tables every selection here holds, in its order. */
const TABLES = ['commits', 'sessions', 'findings'];

/** `seqs` by table as whole rows, every table of {@link TABLES} a key. */
function rowsOf(seqs: Readonly<Record<string, readonly number[]>>): PushRows {
  return Object.fromEntries(TABLES.map((table) => [table, (seqs[table] ?? []).map((seq) => ({ seq, key: `${table}-${String(seq)}` }))]));
}

/** The held session `seq`. */
function heldSession(seq: number): HeldRow {
  return { table: 'sessions', seq, origin: null, ref: 'spike/local' };
}

/** A selection holding nothing but `over`. */
function selection(over: Partial<PushSelection> = {}): PushSelection {
  return {
    migrations: ['first', 'second'],
    cursor: { commits: 0, sessions: 0, findings: 0 },
    publicRows: rowsOf({}),
    releasedRows: rowsOf({}),
    held: [],
    listed: new Map(),
    gone: [],
    problem: null,
    ...over,
  };
}

/** The `seq`s `page` sends, by each table it has a row of. */
function sentBy(page: PushPage): Readonly<Record<string, readonly number[]>> {
  return Object.fromEntries(Object.entries(page.payload.tables)
    .filter(([, rows]) => rows.length > 0)
    .map(([table, rows]) => [table, rows.map(({ seq }) => Number(seq))]));
}

/** The place of a session. */
function session(seq: number): RowAddress {
  return { table: 'sessions', seq };
}

describe('the rows of a page', () => {
  it('sends the released rows of a table before its public rows past the cursor, in seq order', () => {
    const page = pushPage(selection({
      cursor: { commits: 1, sessions: 9, findings: 0 },
      publicRows: rowsOf({ commits: [1], sessions: [8, 9] }),
      releasedRows: rowsOf({ sessions: [2, 5] }),
    }), { sessions: 7 });

    expect(sentBy(page)).toEqual({ commits: [1], sessions: [2, 5, 8, 9] });
    expect(rowsIn(page.payload)).toBe(5);
  });

  it('answers a payload of the wire format with the store\'s migrations and every table a key', () => {
    const { payload } = pushPage(selection(), {});

    expect(payload).toEqual({
      format: WIRE_FORMAT,
      version: WIRE_VERSION,
      migrations: ['first', 'second'],
      tables: { commits: [], sessions: [], findings: [] },
      cursor: { commits: 0, sessions: 0, findings: 0 },
    });
    expect(rowsIn(payload)).toBe(0);
  });

  it('counts the released rows in the limit, over the tables in order', () => {
    const waiting = selection({
      cursor: { commits: 1, sessions: 9, findings: 1 },
      publicRows: rowsOf({ commits: [1], sessions: [8, 9], findings: [1] }),
      releasedRows: rowsOf({ sessions: [2, 5] }),
    });

    expect(sentBy(pushPage(waiting, { sessions: 7 }, 2))).toEqual({ commits: [1], sessions: [2] });
    expect(sentBy(pushPage(waiting, { sessions: 7 }, 4))).toEqual({ commits: [1], sessions: [2, 5, 8] });
    expect(sentBy(pushPage(waiting, { sessions: 7 }, 6))).toEqual({ commits: [1], sessions: [2, 5, 8, 9], findings: [1] });
  });
});

describe('the cursor of a page', () => {
  /** Three sessions past the cursor 7 with held ones around them, two released, and a finding held. */
  const waiting = selection({
    cursor: { commits: 4, sessions: 12, findings: 3 },
    publicRows: rowsOf({ sessions: [8, 10, 11] }),
    releasedRows: rowsOf({ sessions: [2, 5] }),
    held: [heldSession(9), heldSession(12), { table: 'findings', seq: 3, origin: null, ref: null }],
  });
  const since = { commits: 4, sessions: 7, findings: 1 };

  it('is the selection\'s for a table whose public rows all fit, its held rows passed', () => {
    expect(pushPage(waiting, since).payload.cursor).toEqual({ commits: 4, sessions: 12, findings: 3 });
    expect(pushPage(waiting, since, 5).payload.cursor).toEqual({ commits: 4, sessions: 12, findings: 3 });
  });

  it('stops a cut table at the last row past the cursor it kept', () => {
    expect(pushPage(waiting, since, 4).payload.cursor).toMatchObject({ sessions: 10 });
    expect(pushPage(waiting, since, 3).payload.cursor).toMatchObject({ sessions: 8 });
  });

  it('leaves a cut table where it was when only released rows were kept, or none', () => {
    expect(pushPage(waiting, since, 2).payload.cursor).toMatchObject({ sessions: 7 });
    expect(pushPage(waiting, since, 1).payload.cursor).toMatchObject({ sessions: 7 });

    const behind = selection({ ...waiting, publicRows: rowsOf({ commits: [5], sessions: [8] }), cursor: { commits: 5, sessions: 12, findings: 3 } });
    expect(pushPage(behind, since, 1).payload.cursor).toEqual({ commits: 5, sessions: 7, findings: 3 });
  });

  it('starts at 0 for a cut table the push cursor does not name', () => {
    const fresh = selection({ cursor: { commits: 1, sessions: 1 }, publicRows: rowsOf({ commits: [1], sessions: [1] }) });
    expect(pushPage(fresh, {}, 1).payload.cursor).toEqual({ commits: 1, sessions: 0, findings: 0 });
  });
});

describe('the list after a page', () => {
  it('lists the held rows the cursor passes, not those a cut stops before nor those already below it', () => {
    const waiting = selection({
      cursor: { commits: 0, sessions: 12, findings: 0 },
      publicRows: rowsOf({ sessions: [8, 10] }),
      held: [heldSession(3), heldSession(9), heldSession(12)],
      listed: new Map([['sessions', new Set([3])]]),
    });

    expect(pushPage(waiting, { sessions: 7 }).hold).toEqual([heldSession(9), heldSession(12)]);
    expect(pushPage(waiting, { sessions: 7 }, 1).hold).toEqual([]);
    expect(pushPage(waiting, { sessions: 7 }).release).toEqual([]);
  });

  it('lists again a listed row past the cursor, as a store whose cursor starts over holds one', () => {
    const waiting = selection({ cursor: { sessions: 3 }, held: [heldSession(3)], listed: new Map([['sessions', new Set([3])]]) });
    expect(pushPage(waiting, {}).hold).toEqual([heldSession(3)]);
  });

  it('takes off the list the listed rows it sends, past the cursor or not, and keeps those the cut left', () => {
    const waiting = selection({
      cursor: { sessions: 9 },
      publicRows: rowsOf({ sessions: [8, 9] }),
      releasedRows: rowsOf({ sessions: [2, 5] }),
      listed: new Map([['sessions', new Set([2, 5, 8])]]),
    });

    expect(pushPage(waiting, { sessions: 7 }).release).toEqual([session(2), session(5), session(8)]);
    expect(pushPage(waiting, { sessions: 7 }, 1).release).toEqual([session(2)]);
  });

  it('takes off the list a row its table no longer holds, under any limit', () => {
    const waiting = selection({ publicRows: rowsOf({ sessions: [1, 2] }), gone: [session(4)] });
    expect(pushPage(waiting, {}, 1).release).toEqual([session(4)]);
  });
});

describe('the problem of a page', () => {
  const problem = 'git for-each-ref failed: broken';

  it('is null for a git that failed while no row was held', () => {
    expect(pushPage(selection({ publicRows: rowsOf({ sessions: [1] }), problem }), {}).problem).toBeNull();
  });

  it('is null for rows held by a git that answered', () => {
    expect(pushPage(selection({ held: [heldSession(1)] }), {}).problem).toBeNull();
  });

  it('is git\'s reason once a row is held, one listed already included', () => {
    expect(pushPage(selection({ held: [heldSession(1)], problem }), { sessions: 7 }).problem).toBe(problem);
  });
});

describe('a page of a real store', () => {
  const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-push-page-')));
  afterAll(() => {
    rmSync(scope, { recursive: true, force: true });
  });

  it('is what the export answers when every row is public and none is listed', () => {
    const store = openSqliteStore(scope);
    store.append('commits', ['a', 'b', 'c'].map((letter) => ({ sha: letter.repeat(40), timestamp: '2026-10-01T08:00:00.000Z' }) as CommitEffortRow));
    const path = store.path('commits');

    expect(pushPage(selectPushRows({ path, refs: 'all', cwd: scope }), {}).payload).toEqual(exportWirePayload({ path }));
    const past = { commits: 2 };
    expect(pushPage(selectPushRows({ path, refs: 'all', cwd: scope, cursor: past }), past).payload)
      .toEqual(exportWirePayload({ path, cursor: past }));
  });
});
