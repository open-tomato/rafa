/**
 * Tests for the adoption state (`hub-adoption-state.ts` beside this file),
 * over real locks and real store files under `tmpdir()`. The checkout and
 * the state root are two folders in every case, as in a linked worktree.
 */
import type { AdoptionStateReading } from './hub-adoption-state.js';

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { LOCK_FILE, ProjectLockError, writeLockSection, writeProjectLock } from '@open-tomato/rafa/project/lock';
import { recordHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { readAdoptionState } from './hub-adoption-state.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adoption-state-')));

const REQUIRED = '11111111-0000-4000-8000-000000000001';
const OTHER = '22222222-0000-4000-8000-000000000002';
const PROJECT = 'a'.repeat(40);

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** A fresh folder of the suite's own. */
function freshDir(): string {
  return mkdtempSync(join(scope, 'dir-'));
}

/** A checkout whose lock requires the hub `hubId`. */
function lockedCheckout(hubId: string = REQUIRED): string {
  const checkout = freshDir();
  writeLockSection(checkout, 'hub', { id: hubId, project: PROJECT, adoption: 'required' });
  return checkout;
}

/** The state root of a store joined to each of `hubIds`, or of an empty store for none. */
function storeJoinedTo(...hubIds: readonly string[]): string {
  const stateRoot = freshDir();
  const path = sqliteStorePath(stateRoot);
  withSqliteStore(path, 'write', true, () => undefined);
  hubIds.forEach((hubId) => {
    recordHubAdoption(path, { hubId, project: PROJECT, keyName: null, adoptedAt: new Date('2026-12-30T08:00:00.000Z') });
  });
  return stateRoot;
}

/** Puts `text` where the store of `stateRoot` belongs. */
function plantFile(stateRoot: string, text: string): void {
  const path = sqliteStorePath(stateRoot);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Every entry under `dir`, a file with its bytes and a folder with none. */
function entriesOf(dir: string): Readonly<Record<string, string | null>> {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry) => [join(entry.parentPath, entry.name), entry.isFile()] as const)
    .map(([path, isFile]) => [path, isFile
      ? readFileSync(path).toString('base64')
      : null]));
}

const UNADOPTED: AdoptionStateReading = { state: 'unadopted', hubId: REQUIRED };
const ADOPTED: AdoptionStateReading = { state: 'adopted', hubId: REQUIRED };

describe('readAdoptionState', () => {
  it('answers adopted for a store joined to the hub the lock requires', () => {
    expect(readAdoptionState({ checkout: lockedCheckout(), stateRoot: storeJoinedTo(REQUIRED) })).toEqual(ADOPTED);
  });

  it('answers unadopted for a store joined to another hub alone, and adopted once it is joined to both', () => {
    const checkout = lockedCheckout();

    expect(readAdoptionState({ checkout, stateRoot: storeJoinedTo(OTHER) })).toEqual(UNADOPTED);
    expect(readAdoptionState({ checkout, stateRoot: storeJoinedTo(OTHER, REQUIRED) })).toEqual(ADOPTED);
  });

  it('answers unadopted for a store joined to no hub', () => {
    expect(readAdoptionState({ checkout: lockedCheckout(), stateRoot: storeJoinedTo() })).toEqual(UNADOPTED);
  });

  it('answers unadopted for a project with no store, and makes none', () => {
    const stateRoot = freshDir();

    expect(readAdoptionState({ checkout: lockedCheckout(), stateRoot })).toEqual(UNADOPTED);
    expect(readdirSync(stateRoot)).toEqual([]);
  });

  it('answers unadopted for a store an older rafa left without the table, and does not migrate it', () => {
    const stateRoot = freshDir();
    plantFile(stateRoot, '');
    const db = new Database(sqliteStorePath(stateRoot));
    db.run('CREATE TABLE sessions (seq INTEGER PRIMARY KEY)');
    db.close();
    const before = entriesOf(stateRoot);

    expect(readAdoptionState({ checkout: lockedCheckout(), stateRoot })).toEqual(UNADOPTED);
    expect(entriesOf(stateRoot)).toEqual(before);
  });

  it('answers no lock without a lock, and with one that has no hub section, for an adopted store too', () => {
    const stateRoot = storeJoinedTo(REQUIRED);
    const rafaAlone = freshDir();
    writeProjectLock(rafaAlone, '0.46.0');
    const projectAlone = freshDir();
    writeLockSection(projectAlone, 'project', { digest: `sha256:${'0'.repeat(64)}`, keys: {} });

    [freshDir(), rafaAlone, projectAlone].forEach((checkout) => {
      expect(readAdoptionState({ checkout, stateRoot })).toEqual({ state: 'no-lock' });
    });
  });

  it('reads the lock from the checkout and never from the state root', () => {
    const stateRoot = storeJoinedTo();
    writeLockSection(stateRoot, 'hub', { id: REQUIRED, project: PROJECT, adoption: 'required' });

    expect(readAdoptionState({ checkout: freshDir(), stateRoot })).toEqual({ state: 'no-lock' });
    expect(readAdoptionState({ checkout: stateRoot, stateRoot })).toEqual(UNADOPTED);
  });

  it('throws for a lock that cannot be read, rather than answering no lock', () => {
    const checkout = freshDir();
    writeFileSync(join(checkout, LOCK_FILE), '{');

    expect(() => readAdoptionState({ checkout, stateRoot: freshDir() })).toThrow(ProjectLockError);
  });

  it('throws for a store that is none under a lock, and does not open it without one', () => {
    const stateRoot = freshDir();
    plantFile(stateRoot, 'not a database, only text long enough to be read as a header\n'.repeat(20));

    expect(() => readAdoptionState({ checkout: lockedCheckout(), stateRoot })).toThrow('file is not a database');
    expect(readAdoptionState({ checkout: freshDir(), stateRoot })).toEqual({ state: 'no-lock' });
  });

  it('writes nothing in the checkout or under the state root', () => {
    const checkout = lockedCheckout();
    const stateRoot = storeJoinedTo(REQUIRED);
    const before = [checkout, stateRoot].map(entriesOf);

    readAdoptionState({ checkout, stateRoot });

    expect(Object.keys(before[1] ?? {})).toContain(sqliteStorePath(stateRoot));
    expect([checkout, stateRoot].map(entriesOf)).toEqual(before);
  });
});
