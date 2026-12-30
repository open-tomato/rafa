/**
 * Tests for the refusal of a collect on an unadopted store
 * (`hub-adoption-refusal.ts` beside this file), over real locks and store
 * files under `tmpdir()`. The spawned command is tested in
 * `src/tests/effort-coupled/effort/collect.test.ts`.
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { LOCK_FILE, writeLockSection } from '@open-tomato/rafa/project/lock';
import { recordHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { collectProblems } from './hub-adoption-refusal.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adoption-refusal-')));

const HUB_ID = '11111111-0000-4000-8000-000000000001';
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

describe('collectProblems', () => {
  it('answers one line naming the hub, both commands and how long the logs wait, and makes no store', () => {
    const stateRoot = freshDir();

    const problems = collectProblems({ checkout: lockedCheckout(), stateRoot });

    expect(problems).toHaveLength(1);
    const [line = ''] = problems;
    expect(line).not.toContain('\n');
    for (const part of [
      HUB_ID,
      'rafa hub login <url>',
      'rafa hub adopt',
      'The first collect after adoption reads the waiting logs',
      'Claude Code\'s retention (30 days by default)',
    ]) expect(line).toContain(part);
    expect(readdirSync(stateRoot)).toEqual([]);
  });

  it('answers none for an adopted store, and none without a lock', () => {
    const stateRoot = freshDir();
    recordHubAdoption(sqliteStorePath(stateRoot), {
      hubId: HUB_ID,
      project: PROJECT,
      keyName: null,
      adoptedAt: new Date('2026-12-30T08:00:00.000Z'),
    });

    expect(collectProblems({ checkout: lockedCheckout(), stateRoot })).toEqual([]);
    expect(collectProblems({ checkout: freshDir(), stateRoot: freshDir() })).toEqual([]);
  });

  it('answers the lock\'s own line for a lock that cannot be read', () => {
    const checkout = freshDir();
    writeFileSync(join(checkout, LOCK_FILE), '{');

    expect(collectProblems({ checkout, stateRoot: freshDir() })).toEqual([`${LOCK_FILE} is not JSON`]);
  });

  it('throws for a store file that is none, which is no refusal', () => {
    const stateRoot = freshDir();
    const path = sqliteStorePath(stateRoot);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'not a database, only text long enough to be read as a header\n'.repeat(20));

    expect(() => collectProblems({ checkout: lockedCheckout(), stateRoot })).toThrow('file is not a database');
  });
});
