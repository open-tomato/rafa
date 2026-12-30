/**
 * Tests for the refusal of a run on an unadopted store
 * (`adoption-refusal.ts` beside this file), over real locks and store files
 * under `tmpdir()`. The spawned command is tested in
 * `src/tests/loop-start-adoption-spawned.test.ts`.
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { LOCK_FILE, writeLockSection } from '@open-tomato/rafa/project/lock';
import { recordHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { refuseUnadoptedRun } from './adoption-refusal.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-adoption-refusal-')));

const HUB_ID = '11111111-0000-4000-8000-000000000001';
const OTHER_HUB_ID = '22222222-0000-4000-8000-000000000002';
const PROJECT = 'a'.repeat(40);

afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** A fresh folder of the suite's own. */
function freshDir(): string {
  return mkdtempSync(join(scope, 'dir-'));
}

/** A checkout whose lock requires {@link HUB_ID}. */
function lockedCheckout(): string {
  const checkout = freshDir();
  writeLockSection(checkout, 'hub', { id: HUB_ID, project: PROJECT, adoption: 'required' });
  return checkout;
}

/** A state root whose store is joined to `hubId`. */
function adoptedStateRoot(hubId: string): string {
  const stateRoot = freshDir();
  recordHubAdoption(sqliteStorePath(stateRoot), {
    hubId,
    project: PROJECT,
    keyName: null,
    adoptedAt: new Date('2026-12-30T08:00:00.000Z'),
  });
  return stateRoot;
}

/** The refusal thrown for the two folders, failing when there is none. */
function refusalOf(checkout: string, stateRoot: string): CommandExit {
  try {
    refuseUnadoptedRun({ checkout, stateRoot });
  } catch (error) {
    if (error instanceof CommandExit) return error;
    throw error;
  }
  throw new Error('the run was not refused');
}

describe('refuseUnadoptedRun', () => {
  it('throws exit code 1 with one line naming the hub, both commands and what a loop would lose, and makes no store', () => {
    const stateRoot = freshDir();

    const refusal = refusalOf(lockedCheckout(), stateRoot);

    expect(refusal.exitCode).toBe(1);
    expect(refusal.message).toBe(
      `❌ rafa.lock requires the hub ${HUB_ID}, and this project's effort store is not joined to it; no task was run.`
      + ' A loop\'s task reports and findings cannot be rebuilt by a later collect.'
      + ' Next step: rafa hub login <url>, once per machine, then rafa hub adopt',
    );
    expect(readdirSync(stateRoot)).toEqual([]);
  });

  it('refuses a store joined to another hub', () => {
    expect(refusalOf(lockedCheckout(), adoptedStateRoot(OTHER_HUB_ID)).message).toContain(HUB_ID);
  });

  it('returns for an adopted store, and for a checkout whose lock requires no hub', () => {
    const versionOnly = freshDir();
    writeLockSection(versionOnly, 'rafa', '0.46.0');

    expect(refuseUnadoptedRun({ checkout: lockedCheckout(), stateRoot: adoptedStateRoot(HUB_ID) })).toBeUndefined();
    expect(refuseUnadoptedRun({ checkout: versionOnly, stateRoot: freshDir() })).toBeUndefined();
    expect(refuseUnadoptedRun({ checkout: freshDir(), stateRoot: freshDir() })).toBeUndefined();
  });

  it('refuses a lock that cannot be read, in the lock\'s own words', () => {
    const checkout = freshDir();
    writeFileSync(join(checkout, LOCK_FILE), '{');

    expect(refusalOf(checkout, freshDir()).message).toBe(`❌ ${LOCK_FILE} is not JSON`);
  });

  it('throws SQLite\'s own error, and no refusal, for a store file that is none', () => {
    const stateRoot = freshDir();
    const path = sqliteStorePath(stateRoot);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'not a database, only text long enough to be read as a header\n'.repeat(20));

    expect(() => refusalOf(lockedCheckout(), stateRoot)).toThrow('file is not a database');
  });
});
