/**
 * `push-held.ts`: the writes that change nothing, then what one write
 * lists and removes, over a handle and by path, and the read back. Every store is a real file under
 * `tmpdir()`, opened through `withSqliteStore`, so its table is the one
 * the migration `push-scope` creates; a store without the table is a
 * bare database file. Rows are read back with this file's own query,
 * apart from the module's reader.
 */
import type { HeldRow, PushHeldWrite } from './push-held.js';
import type { StoreIdentitySeams } from './store-meta.js';

import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { readPushHeld, updatePushHeld } from './push-held.js';
import { withSqliteStore } from './sqlite.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-push-held-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const FIRST_HELD = new Date('2026-12-01T08:00:00.000Z');
const HELD_AGAIN = new Date('2026-12-02T09:30:00.000Z');
const FIRST = FIRST_HELD.toISOString();
const AGAIN = HELD_AGAIN.toISOString();

/** Seams that read neither this machine's host id nor git. */
const SEAMS: StoreIdentitySeams = {
  readHostId: () => 'host-a',
  readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
  newStoreId: () => 'store-a',
  newGeneration: () => 'gen-1',
  now: () => FIRST_HELD,
};

/** A store path in a fresh directory of its own, not yet created. */
function freshPath(): string {
  return join(realpathSync(mkdtempSync(join(scope, 'store-'))), 'effort.sqlite');
}

/** Runs `use` over a new store brought through every migration. */
function withStore<T>(use: (db: Database) => T): T {
  return withSqliteStore(freshPath(), 'write', true, use, SEAMS);
}

/** Runs `use` over a new database file holding no table at all. */
function withBareDatabase<T>(use: (db: Database) => T): T {
  const db = new Database(freshPath(), { readwrite: true, create: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** Row `seq` of `findings`, held by `rafa/one`, with `over` laid over it. */
function held(seq: number, over: Partial<HeldRow> = {}): HeldRow {
  return { table: 'findings', seq, origin: { store: 'store-a', seq }, ref: 'rafa/one', ...over };
}

/** A write naming no row at the first time, with `over` laid over it. */
function writeOf(over: Partial<PushHeldWrite>): PushHeldWrite {
  return { hold: [], release: [], heldAt: FIRST_HELD, ...over };
}

/** Every row of `push_held` as its six columns, by table and `seq`. */
function rawRows(db: Database): unknown[][] {
  return db.query(
    'SELECT table_name, local_seq, origin_store, origin_seq, ref, held_since FROM push_held ORDER BY table_name, local_seq',
  ).values();
}

describe('an updatePushHeld that changes nothing', () => {
  it('undoes its removals and its earlier rows when a later row fails', () => {
    withStore((db) => {
      updatePushHeld(db, writeOf({ hold: [held(1), held(2)] }));
      const before = rawRows(db);
      db.run('CREATE TEMP TRIGGER fail_four BEFORE INSERT ON push_held WHEN NEW.local_seq = 4 BEGIN SELECT RAISE(ABORT, \'planted\'); END');
      const write = writeOf({ hold: [held(2, { ref: 'rafa/two' }), held(3), held(4)], release: [held(1)], heldAt: HELD_AGAIN });

      expect(() => updatePushHeld(db, write)).toThrow('planted');
      expect(rawRows(db)).toEqual(before);

      // Control: the same write lands once nothing makes it fail.
      db.run('DROP TRIGGER fail_four');
      updatePushHeld(db, write);
      expect(rawRows(db)).toEqual([
        ['findings', 2, 'store-a', 2, 'rafa/two', FIRST],
        ['findings', 3, 'store-a', 3, 'rafa/one', AGAIN],
        ['findings', 4, 'store-a', 4, 'rafa/one', AGAIN],
      ]);
    });
  });

  it('undoes its earlier removals when a later removal fails', () => {
    withStore((db) => {
      updatePushHeld(db, writeOf({ hold: [held(1), held(2)] }));
      db.run('CREATE TEMP TRIGGER fail_two BEFORE DELETE ON push_held WHEN OLD.local_seq = 2 BEGIN SELECT RAISE(ABORT, \'planted\'); END');

      expect(() => updatePushHeld(db, writeOf({ release: [held(1), held(2)] }))).toThrow('planted');

      expect(rawRows(db).map(([, seq]) => seq)).toEqual([1, 2]);
    });
  });

  const refused: readonly (readonly [string, HeldRow, string])[] = [
    ['a blank table name', held(2, { table: '' }), 'CHECK constraint failed'],
    ['a seq that is no whole number', held(1.5), 'CHECK constraint failed'],
    ['a blank ref', held(2, { ref: '' }), 'CHECK constraint failed'],
    ['a blank origin store', held(2, { origin: { store: '', seq: 2 } }), 'CHECK constraint failed'],
  ];

  it.each(refused)('refuses %s with the rows beside it', (_name, row, message) => {
    withStore((db) => {
      expect(() => updatePushHeld(db, writeOf({ hold: [held(1), row] }))).toThrow(message);
      expect(rawRows(db)).toEqual([]);
    });
  });

  it('refuses a time no row can carry', () => {
    withStore((db) => {
      expect(() => updatePushHeld(db, writeOf({ hold: [held(1)], heldAt: new Date(Number.NaN) })))
        .toThrow('heldAt is not a valid date; nothing written');
      expect(rawRows(db)).toEqual([]);
    });
  });

  it('throws SQLite\'s own error for a store without the table, unless it names no row', () => {
    withBareDatabase((db) => {
      expect(() => updatePushHeld(db, writeOf({ hold: [held(1)] }))).toThrow('no such table: push_held');
      expect(() => updatePushHeld(db, writeOf({ release: [held(1)] }))).toThrow('no such table: push_held');
      expect(() => updatePushHeld(db, writeOf({}))).not.toThrow();
    });
  });

  it('rolls back with the caller\'s transaction', () => {
    withStore((db) => {
      const failing = db.transaction(() => {
        updatePushHeld(db, writeOf({ hold: [held(1)] }));
        throw new Error(`failed with ${String(rawRows(db).length)} listed`);
      });

      expect(() => failing.immediate()).toThrow('failed with 1 listed');
      expect(rawRows(db)).toEqual([]);
    });
  });
});

describe('what updatePushHeld lists and removes', () => {
  it('keeps the first held_since of a row already listed, and takes its new ref and origin pair', () => {
    withStore((db) => {
      updatePushHeld(db, writeOf({ hold: [held(1, { origin: null }), held(2)] }));

      updatePushHeld(db, writeOf({ hold: [held(1, { ref: 'rafa/two' }), held(2, { ref: null }), held(3)], heldAt: HELD_AGAIN }));

      expect(rawRows(db)).toEqual([
        ['findings', 1, 'store-a', 1, 'rafa/two', FIRST],
        ['findings', 2, 'store-a', 2, null, FIRST],
        ['findings', 3, 'store-a', 3, 'rafa/one', AGAIN],
      ]);
    });
  });

  it('lists and removes a row with no origin pair', () => {
    withStore((db) => {
      const bare = held(7, { origin: null });

      updatePushHeld(db, writeOf({ hold: [bare, held(8, { origin: null })] }));
      expect(rawRows(db)).toEqual([
        ['findings', 7, null, null, 'rafa/one', FIRST],
        ['findings', 8, null, null, 'rafa/one', FIRST],
      ]);

      updatePushHeld(db, writeOf({ release: [bare] }));
      expect(rawRows(db).map(([, seq]) => seq)).toEqual([8]);
    });
  });

  it('removes a row by its table and seq together, and passes over one not listed', () => {
    withStore((db) => {
      updatePushHeld(db, writeOf({ hold: [held(1), held(2), held(1, { table: 'blockers' })] }));

      updatePushHeld(db, writeOf({ release: [{ table: 'findings', seq: 1 }, { table: 'blockers', seq: 2 }] }));

      expect(rawRows(db).map(([table, seq]) => [table, seq])).toEqual([['blockers', 1], ['findings', 2]]);
    });
  });

  it('keeps a row named both to list and to remove, with its first held_since', () => {
    withStore((db) => {
      updatePushHeld(db, writeOf({ hold: [held(1), held(2)] }));

      updatePushHeld(db, writeOf({ hold: [held(1)], release: [held(1), held(2)], heldAt: HELD_AGAIN }));

      expect(rawRows(db)).toEqual([['findings', 1, 'store-a', 1, 'rafa/one', FIRST]]);
    });
  });
});

describe('updatePushHeld over a path', () => {
  it('makes no store at a path with no file, nor opens one for a write naming no row', () => {
    const path = freshPath();

    expect(() => updatePushHeld(path, writeOf({ hold: [held(1)] }))).toThrow('unable to open database file');
    expect(() => updatePushHeld(path, writeOf({}))).not.toThrow();

    expect(existsSync(path)).toBe(false);
  });

  it('refuses a time no row can carry before it opens the store', () => {
    expect(() => updatePushHeld(freshPath(), writeOf({ hold: [held(1)], heldAt: new Date(Number.NaN) })))
      .toThrow('heldAt is not a valid date; nothing written');
  });

  it('lists and removes rows of the store there', () => {
    const path = freshPath();
    withSqliteStore(path, 'write', true, (db) => updatePushHeld(db, writeOf({ hold: [held(1), held(2)] })), SEAMS);

    updatePushHeld(path, writeOf({ hold: [held(3)], release: [held(1)], heldAt: HELD_AGAIN }));

    expect(withSqliteStore(path, 'read', false, rawRows)).toEqual([
      ['findings', 2, 'store-a', 2, 'rafa/one', FIRST],
      ['findings', 3, 'store-a', 3, 'rafa/one', AGAIN],
    ]);
  });
});

describe('readPushHeld', () => {
  it('answers none for a store without the table, and does not create it', () => {
    withBareDatabase((db) => {
      expect(readPushHeld(db)).toEqual([]);
      expect(db.query('SELECT name FROM sqlite_master').values()).toEqual([]);
    });
  });

  it('answers none for a store with the table empty', () => {
    withStore((db) => {
      expect(readPushHeld(db)).toEqual([]);
    });
  });

  it('answers each row by table and then by seq, its pair and its ref null when it has none', () => {
    withStore((db) => {
      const session = held(2, { table: 'sessions', origin: { store: 'store-b', seq: 40 } });
      const late = held(10);
      const bare = held(9, { origin: null, ref: null });
      updatePushHeld(db, writeOf({ hold: [session, late, bare] }));

      expect(readPushHeld(db)).toEqual([
        { ...bare, heldSince: FIRST },
        { ...late, heldSince: FIRST },
        { ...session, heldSince: FIRST },
      ]);
    });
  });
});
