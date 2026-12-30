/**
 * `hub-adoption.ts`: the read of the record for one hub (none for a path
 * with no file, a store without the table and a store joined to another
 * hub) and the write of one row per hub, a second adoption replacing the
 * first. Every store is a real file under `tmpdir()`, and the rows a
 * write left are read apart from the module.
 */
import type { HubAdoptionWrite } from './hub-adoption.js';

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { bringForward } from './bring-forward.js';
import { readHubAdoption, recordHubAdoption } from './hub-adoption.js';
import { SQLITE_MIGRATIONS } from './migrations.js';
import { sqliteStorePath, withSqliteStore } from './sqlite.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adoption-')));

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const HUB_ONE = '11111111-0000-4000-8000-000000000001';
const HUB_TWO = '22222222-0000-4000-8000-000000000002';

const FIRST: HubAdoptionWrite = {
  hubId: HUB_ONE,
  project: 'project-one',
  keyName: 'laptop',
  adoptedAt: new Date('2026-12-29T10:00:00.000Z'),
};

/** A store path under a root of its own, nothing of it created. */
function freshPath(name: string): string {
  return sqliteStorePath(mkdtempSync(join(scope, `${name}-`)));
}

/** A store as a runtime before `hub-adoption` leaves it: every entry ahead of that one applied. */
function plantOlderStore(name: string): string {
  const path = freshPath(name);
  const before = SQLITE_MIGRATIONS.findIndex(({ id }) => id === 'hub-adoption');
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { readwrite: true, create: true });
  try {
    bringForward(db, path, 'write', 'open', { migrations: SQLITE_MIGRATIONS.slice(0, before) });
  } finally {
    db.close();
  }
  return path;
}

/** What `sql` answers on the store at `path`, read-only and apart from the module. */
function read(path: string, sql: string): Record<string, unknown>[] {
  const db = new Database(path, { readonly: true });
  try {
    return db.query<Record<string, unknown>, []>(sql).all();
  } finally {
    db.close();
  }
}

/** Whether the store at `path` holds the table `hub_adoption`. */
function hasTable(path: string): boolean {
  return read(path, 'SELECT name FROM sqlite_master WHERE type = \'table\' AND name = \'hub_adoption\'').length === 1;
}

/** Every row of `hub_adoption`, by hub id. */
function rawRows(path: string): Record<string, unknown>[] {
  return read(path, 'SELECT * FROM hub_adoption ORDER BY hub_id');
}

describe('readHubAdoption', () => {
  it('answers none for a path with no file, and makes neither the file nor its folder', () => {
    const path = freshPath('no-file');

    expect(readHubAdoption(path, HUB_ONE)).toBeNull();
    expect(existsSync(dirname(path))).toBe(false);
  });

  it('answers none for a store without the table, and leaves its bytes as they were', () => {
    const path = plantOlderStore('older');
    const before = readFileSync(path);

    expect(hasTable(path)).toBe(false);
    expect(readHubAdoption(path, HUB_ONE)).toBeNull();
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  it('answers none for a store with the table empty', () => {
    const path = freshPath('empty');
    withSqliteStore(path, 'write', true, () => undefined);

    expect(hasTable(path)).toBe(true);
    expect(readHubAdoption(path, HUB_ONE)).toBeNull();
  });

  it('answers the record of the hub it is asked for, and none for a hub the store was not joined to', () => {
    const path = freshPath('one-hub');
    recordHubAdoption(path, FIRST);

    expect(readHubAdoption(path, HUB_ONE)).toEqual({
      hubId: HUB_ONE,
      project: 'project-one',
      keyName: 'laptop',
      adoptedAt: '2026-12-29T10:00:00.000Z',
    });
    expect(readHubAdoption(path, HUB_TWO)).toBeNull();
  });

  it('throws for a file that is no store, rather than answering none', () => {
    const path = join(mkdtempSync(join(scope, 'garbage-')), 'effort.sqlite');
    writeFileSync(path, 'not a database, only text long enough to be read as a header\n'.repeat(20));

    expect(() => readHubAdoption(path, HUB_ONE)).toThrow('file is not a database');
  });
});

describe('recordHubAdoption', () => {
  it('makes the store when the path has no file, and writes one row', () => {
    const path = freshPath('made');

    recordHubAdoption(path, FIRST);

    expect(rawRows(path)).toEqual([
      { hub_id: HUB_ONE, project: 'project-one', key_name: 'laptop', adopted_at: '2026-12-29T10:00:00.000Z' },
    ]);
  });

  it('brings a store without the table forward and writes the row', () => {
    const path = plantOlderStore('brought-forward');

    recordHubAdoption(path, FIRST);

    expect(readHubAdoption(path, HUB_ONE)?.project).toBe('project-one');
  });

  it('replaces the whole row at a second adoption by one hub, a known key name by none included', () => {
    const path = freshPath('second');
    recordHubAdoption(path, FIRST);

    recordHubAdoption(path, {
      hubId: HUB_ONE,
      project: 'project-two',
      keyName: null,
      adoptedAt: new Date('2026-12-30T11:00:00.000Z'),
    });

    expect(rawRows(path)).toEqual([
      { hub_id: HUB_ONE, project: 'project-two', key_name: null, adopted_at: '2026-12-30T11:00:00.000Z' },
    ]);
    expect(readHubAdoption(path, HUB_ONE)?.keyName).toBeNull();
  });

  it('keeps one row per hub, a second adoption by one leaving the other as it was', () => {
    const path = freshPath('two-hubs');
    recordHubAdoption(path, FIRST);
    recordHubAdoption(path, { ...FIRST, hubId: HUB_TWO, project: 'elsewhere' });

    recordHubAdoption(path, { ...FIRST, keyName: 'desktop' });

    expect(rawRows(path)).toHaveLength(2);
    expect(readHubAdoption(path, HUB_ONE)?.keyName).toBe('desktop');
    expect(readHubAdoption(path, HUB_TWO)).toEqual({
      hubId: HUB_TWO,
      project: 'elsewhere',
      keyName: 'laptop',
      adoptedAt: '2026-12-29T10:00:00.000Z',
    });
  });

  it.each([
    ['an empty hub id', { hubId: '' }, 'hubId is empty'],
    ['an empty project', { project: '' }, 'project is empty'],
    ['an empty key name', { keyName: '' }, 'keyName is empty'],
    ['a time that is no date', { adoptedAt: new Date('never') }, 'adoptedAt is not a valid date'],
  ])('refuses %s before it opens the store', (_label, over, reason) => {
    const path = freshPath('refused');

    expect(() => recordHubAdoption(path, { ...FIRST, ...over })).toThrow(reason);
    expect(existsSync(path)).toBe(false);
  });
});
