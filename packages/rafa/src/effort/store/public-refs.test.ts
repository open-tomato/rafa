/**
 * `public-refs.ts`: what the writer refuses, one ref at a time or the
 * whole write, then what it appends and keeps, and the read back. Every
 * store is a real file under `tmpdir()`, opened through
 * `withSqliteStore`, so its table is the one the migration `push-scope`
 * creates; a store without the table is a bare database file. Rows are
 * read back with this file's own query, apart from the module's reader.
 */
import type { PublicRef, PublicRefsWrite } from './public-refs.js';
import type { StoreIdentitySeams } from './store-meta.js';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { appendPublicRefs, readPublicRefs } from './public-refs.js';
import { withSqliteStore } from './sqlite.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-public-refs-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const FIRST_SEEN = new Date('2026-12-01T08:00:00.000Z');
const SEEN_AGAIN = new Date('2026-12-02T09:30:00.000Z');

const TIP_A = 'a'.repeat(40);
const TIP_B = 'b'.repeat(40);

/** Seams that read neither this machine's host id nor git. */
const SEAMS: StoreIdentitySeams = {
  readHostId: () => 'host-a',
  readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
  newStoreId: () => 'store-a',
  newGeneration: () => 'gen-1',
  now: () => FIRST_SEEN,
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

/** A write of `refs` as `origin` saw them first, with `over` laid over it. */
function writeOf(refs: readonly PublicRef[], over: Partial<PublicRefsWrite> = {}): PublicRefsWrite {
  return { refs, seenAt: FIRST_SEEN, source: 'origin', ...over };
}

/** Every row of `public_refs` as `[ref, tip, time, source]`, in insert order. */
function rawRows(db: Database): unknown[][] {
  return db.query('SELECT ref, tip_oid, first_seen_at, source FROM public_refs ORDER BY rowid').values();
}

describe('what appendPublicRefs refuses', () => {
  const surrogate = String.fromCharCode(0xd800);
  const refused: readonly (readonly [string, unknown, unknown, string])[] = [
    ['an empty name', '', TIP_A, 'public refs[0].ref is blank; not written'],
    ['a name of spaces', '  ', TIP_A, 'public refs[0].ref is blank; not written'],
    ['a name that is null', null, TIP_A, 'public refs[0].ref is null, not a string; not written'],
    ['a name SQLite would change', `rafa/${surrogate}`, TIP_A, 'public refs[0].ref holds a lone UTF-16 surrogate, which SQLite text cannot hold; not written'],
    ['the name HEAD', 'HEAD', TIP_A, 'public refs[0].ref is HEAD, which names no branch; not written'],
    ['an empty oid', 'rafa/one', '', 'public refs[0].tipOid is "", not a full object id; not written'],
    ['an abbreviated oid', 'rafa/one', 'abc1234', 'public refs[0].tipOid is "abc1234", not a full object id; not written'],
    ['an oid one digit short', 'rafa/one', 'a'.repeat(39), `public refs[0].tipOid is "${'a'.repeat(39)}", not a full object id; not written`],
    ['an oid one digit long', 'rafa/one', 'a'.repeat(41), `public refs[0].tipOid is "${'a'.repeat(41)}", not a full object id; not written`],
    ['an oid holding no hex digit', 'rafa/one', 'g'.repeat(40), `public refs[0].tipOid is "${'g'.repeat(40)}", not a full object id; not written`],
    ['an upper-case oid', 'rafa/one', 'A'.repeat(40), `public refs[0].tipOid is "${'A'.repeat(40)}", not a full object id; not written`],
    ['an oid with a line end', 'rafa/one', `${TIP_A}\n`, `public refs[0].tipOid is "${TIP_A}\\n", not a full object id; not written`],
    ['an oid that is null', 'rafa/one', null, 'public refs[0].tipOid is null, not a full object id; not written'],
  ];

  it.each(refused)('refuses %s and stores nothing', (_name, ref, tipOid, text) => {
    withStore((db) => {
      const result = appendPublicRefs(db, writeOf([{ ref, tipOid } as PublicRef]));

      expect(result).toMatchObject({ appended: 0, skipped: 0 });
      expect(result.rejected.map((rejection) => rejection.text)).toEqual([text]);
      expect(rawRows(db)).toEqual([]);
    });
  });

  it('answers a refused ref by its place in the write and stores the others', () => {
    withStore((db) => {
      const result = appendPublicRefs(db, writeOf([
        { ref: 'rafa/one', tipOid: TIP_A },
        { ref: 'HEAD', tipOid: TIP_A },
        { ref: 'rafa/two', tipOid: 'short' },
        { ref: 'rafa/three', tipOid: TIP_B },
      ]));

      expect(result.appended).toBe(2);
      expect(result.rejected.map(({ index, field }) => [index, field])).toEqual([[1, 'ref'], [2, 'tipOid']]);
      expect(rawRows(db).map(([ref]) => ref)).toEqual(['rafa/one', 'rafa/three']);
    });
  });

  it('control: stores names that only look like HEAD', () => {
    withStore((db) => {
      const names = ['HEAD-start', 'fix/HEAD', 'head'];

      const result = appendPublicRefs(db, writeOf(names.map((ref) => ({ ref, tipOid: TIP_A }))));

      expect(result).toEqual({ appended: 3, skipped: 0, rejected: [] });
      expect(rawRows(db).map(([ref]) => ref)).toEqual(names);
    });
  });

  it('refuses the whole write for a source or a time no row can carry', () => {
    withStore((db) => {
      const refs = [{ ref: 'rafa/one', tipOid: TIP_A }];

      expect(() => appendPublicRefs(db, writeOf(refs, { source: ' ' }))).toThrow('source is blank; nothing written');
      expect(() => appendPublicRefs(db, writeOf(refs, { source: null as unknown as string }))).toThrow('source is missing; nothing written');
      expect(() => appendPublicRefs(db, writeOf(refs, { seenAt: new Date(Number.NaN) }))).toThrow('seenAt is not a valid date; nothing written');
      expect(rawRows(db)).toEqual([]);
    });
  });

  it('throws SQLite\'s own error for a store without the table', () => {
    withBareDatabase((db) => {
      expect(() => appendPublicRefs(db, writeOf([{ ref: 'rafa/one', tipOid: TIP_A }]))).toThrow('no such table: public_refs');
    });
  });
});

describe('what appendPublicRefs stores', () => {
  it('stores each ref with its tip, the time and the source, SHA-256 tips too', () => {
    withStore((db) => {
      const long = 'c'.repeat(64);

      const result = appendPublicRefs(db, writeOf([{ ref: 'main', tipOid: TIP_A }, { ref: 'rafa/one', tipOid: long }], { source: 'provider' }));

      expect(result).toEqual({ appended: 2, skipped: 0, rejected: [] });
      expect(rawRows(db)).toEqual([
        ['main', TIP_A, FIRST_SEEN.toISOString(), 'provider'],
        ['rafa/one', long, FIRST_SEEN.toISOString(), 'provider'],
      ]);
    });
  });

  it('keeps the first time and source of a pair it already holds', () => {
    withStore((db) => {
      const refs = [{ ref: 'rafa/one', tipOid: TIP_A }];
      appendPublicRefs(db, writeOf(refs));

      const again = appendPublicRefs(db, writeOf(refs, { seenAt: SEEN_AGAIN, source: 'provider' }));

      expect(again).toEqual({ appended: 0, skipped: 1, rejected: [] });
      expect(rawRows(db)).toEqual([['rafa/one', TIP_A, FIRST_SEEN.toISOString(), 'origin']]);
    });
  });

  it('counts a pair named twice in one write once', () => {
    withStore((db) => {
      const pair = { ref: 'rafa/one', tipOid: TIP_A };

      expect(appendPublicRefs(db, writeOf([pair, pair]))).toEqual({ appended: 1, skipped: 1, rejected: [] });
    });
  });

  it('keeps every earlier row when a later write names another tip, another ref or none', () => {
    withStore((db) => {
      appendPublicRefs(db, writeOf([{ ref: 'rafa/one', tipOid: TIP_A }]));

      appendPublicRefs(db, writeOf([{ ref: 'rafa/one', tipOid: TIP_B }], { seenAt: SEEN_AGAIN }));
      appendPublicRefs(db, writeOf([{ ref: 'rafa/two', tipOid: TIP_A }], { seenAt: SEEN_AGAIN }));
      appendPublicRefs(db, writeOf([], { seenAt: SEEN_AGAIN }));

      expect(rawRows(db)).toEqual([
        ['rafa/one', TIP_A, FIRST_SEEN.toISOString(), 'origin'],
        ['rafa/one', TIP_B, SEEN_AGAIN.toISOString(), 'origin'],
        ['rafa/two', TIP_A, SEEN_AGAIN.toISOString(), 'origin'],
      ]);
    });
  });

  it('stores nothing of a write whose second insert fails', () => {
    withStore((db) => {
      db.run('CREATE TEMP TRIGGER fail_two BEFORE INSERT ON public_refs WHEN NEW.ref = \'rafa/two\' BEGIN SELECT RAISE(ABORT, \'planted\'); END');
      const first = { ref: 'rafa/one', tipOid: TIP_A };

      expect(() => appendPublicRefs(db, writeOf([first, { ref: 'rafa/two', tipOid: TIP_A }]))).toThrow('planted');

      expect(rawRows(db)).toEqual([]);
      expect(appendPublicRefs(db, writeOf([first])).appended).toBe(1);
    });
  });

  it('rolls back with the caller\'s transaction', () => {
    withStore((db) => {
      const failing = db.transaction(() => {
        const { appended } = appendPublicRefs(db, writeOf([{ ref: 'rafa/one', tipOid: TIP_A }]));
        throw new Error(`failed after ${String(appended)}`);
      });

      expect(() => failing.immediate()).toThrow('failed after 1');
      expect(rawRows(db)).toEqual([]);
    });
  });
});

describe('readPublicRefs', () => {
  it('answers none for a store without the table, and does not create it', () => {
    withBareDatabase((db) => {
      expect(readPublicRefs(db)).toEqual([]);
      expect(db.query('SELECT name FROM sqlite_master').values()).toEqual([]);
    });
  });

  it('answers none for a store with the table empty', () => {
    withStore((db) => {
      expect(rawRows(db)).toEqual([]);
      expect(readPublicRefs(db)).toEqual([]);
    });
  });

  it('answers each name with each of its tips, by name and then by tip', () => {
    withStore((db) => {
      appendPublicRefs(db, writeOf([
        { ref: 'rafa/two', tipOid: TIP_A },
        { ref: 'rafa/one', tipOid: TIP_B },
        { ref: 'rafa/one', tipOid: TIP_A },
      ]));

      expect(readPublicRefs(db)).toEqual([
        { ref: 'rafa/one', tipOid: TIP_A },
        { ref: 'rafa/one', tipOid: TIP_B },
        { ref: 'rafa/two', tipOid: TIP_A },
      ]);
    });
  });
});
