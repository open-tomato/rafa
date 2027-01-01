/**
 * A calibration record across two stores: written by `writeCalibrations`
 * in one, carried by `exportWirePayload` and taken in by `mergeStore` in
 * the other, and read there through `liveCalibration`.
 *
 * Every store is a real file under one temp directory, minted with an
 * injected store id and one project for both. The payload also goes
 * through its text form, as it does between two machines, and is built
 * into the store `mergeStore` reads by `materialiseWirePayload`. The
 * merge reads no git and runs as an installed runtime. Rows are compared
 * through `bun:sqlite` with `SELECT *`, so a column the table gains is
 * compared too.
 */
import type { CalibrationMeasurement } from './calibrations.js';
import type { MergeResult } from './merge-store.js';
import type { RuntimeIdentity } from '../../core/runtime/index.js';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { liveCalibration, writeCalibrations } from './calibrations.js';
import { mergeStore } from './merge-store.js';
import { sqliteStorePath, withSqliteStore } from './sqlite.js';
import { decodeWirePayload, encodeWirePayload, exportWirePayload, materialiseWirePayload } from './wire.js';

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-calibrations-travel-')));
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

const INSTALLED: RuntimeIdentity = { kind: 'installed', entry: '/home/u/.rafa/runtime/0.24.1/cli.js' };
const PROJECT = { rootCommit: 'a1b2c3d4', remote: null };
const MEASURED = '2026-12-28T10:00:00.000Z';
const LATER = '2026-12-29T10:00:00.000Z';
const MERGED = new Date('2026-12-30T10:00:00.000Z');

const SUBJECT = { method: 'commit-issue', methodVersion: 1, factKind: 'commit-issue-link', regime: 'loop' } as const;

/** A measurement whose precision, 2/3, and recall, 2/7, have no exact binary form. */
const MEASUREMENT: CalibrationMeasurement = {
  ...SUBJECT,
  epochFrom: '2026-09-11T00:00:00.000Z',
  epochTo: '2026-12-27T23:59:59.999Z',
  truePositives: 2,
  falsePositives: 1,
  falseNegatives: 5,
  sampleSize: 9,
  worstMismatches: [{ sha: '0123456789abcdef0123456789abcdef01234567', found: [1852], expected: [1792, 1793] }],
};

/** How many merges have run, which names each one's parallel and backup files. */
let merges = 0;

/** A fresh repo root whose store is minted as `storeId`, in the one project. */
function mintedRoot(storeId: string): string {
  const root = realpathSync(mkdtempSync(join(scope, `${storeId}-`)));
  withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
    readProject: () => PROJECT,
    newStoreId: () => storeId,
  });
  return root;
}

/** Records `measurement` in the store under `root` at `measuredAt`. */
function record(root: string, measurement: CalibrationMeasurement, measuredAt: string): void {
  writeCalibrations(root, [measurement], { now: () => new Date(measuredAt) });
}

/** Sends every row of the store under `from` into the store under `to`. */
function send(from: string, to: string): MergeResult {
  const payload = exportWirePayload({ path: sqliteStorePath(from) });
  const wire = materialiseWirePayload(decodeWirePayload(encodeWirePayload(payload)), { identity: INSTALLED });
  merges += 1;
  try {
    return mergeStore({
      path: sqliteStorePath(to),
      otherPath: wire.path,
      backend: 'sqlite',
      dryRun: false,
      stamp: `travel-${String(merges)}`,
      now: () => MERGED,
      newMergeId: () => `merge-${String(merges)}`,
      readProject: () => PROJECT,
      identity: INSTALLED,
      isAlive: () => false,
    });
  } finally {
    wire.release();
  }
}

/** Every row of `table` in the store under `root`, in `seq` order. */
function rowsOf(root: string, table: 'calibrations' | 'merge_conflicts'): Record<string, unknown>[] {
  const db = new Database(sqliteStorePath(root), { readonly: true });
  try {
    return db.query<Record<string, unknown>, []>(`SELECT * FROM ${table} ORDER BY rowid`).all();
  } finally {
    db.close();
  }
}

/** What the merge did with the `calibrations` rows it was sent. */
function calibrationsOf(result: MergeResult): MergeResult['tables'][number] | undefined {
  return result.tables.find(({ table }) => table === 'calibrations');
}

describe('a calibration record, sent to a second store', () => {
  it('is live there with every column equal', () => {
    const sender = mintedRoot('store-a');
    const receiver = mintedRoot('store-b');
    record(sender, MEASUREMENT, MEASURED);
    expect(liveCalibration(receiver, SUBJECT)).toBeNull();

    const result = send(sender, receiver);

    expect(calibrationsOf(result)).toMatchObject({ added: 1, inConflict: 0, collided: 0 });
    expect(rowsOf(receiver, 'calibrations')).toEqual(rowsOf(sender, 'calibrations'));
    expect(rowsOf(receiver, 'calibrations')).toMatchObject([{ origin_store: 'store-a', precision: 2 / 3, recall: 2 / 7 }]);
    const live = liveCalibration(receiver, SUBJECT);
    expect(live).not.toBeNull();
    expect(live).toEqual(liveCalibration(sender, SUBJECT));
  });

  it('adds nothing when it is sent again', () => {
    const sender = mintedRoot('store-a');
    const receiver = mintedRoot('store-b');
    record(sender, MEASUREMENT, MEASURED);
    send(sender, receiver);
    const before = rowsOf(receiver, 'calibrations');

    const result = send(sender, receiver);

    expect(result).toMatchObject({ status: 'merged', rowsAdded: 0, rowsInConflict: 0 });
    expect(calibrationsOf(result)).toMatchObject({ added: 0, skipped: 1, inConflict: 0, collided: 0 });
    expect(rowsOf(receiver, 'calibrations')).toEqual(before);
    expect(rowsOf(receiver, 'merge_conflicts')).toEqual([]);
  });
});

describe('one epoch measured in two stores', () => {
  it('keeps both records in both stores, with no merge_conflicts row', () => {
    const first = mintedRoot('store-a');
    const second = mintedRoot('store-b');
    record(first, MEASUREMENT, MEASURED);
    record(second, { ...MEASUREMENT, truePositives: 3, falsePositives: 0 }, LATER);

    const there = send(first, second);
    const back = send(second, first);

    expect(calibrationsOf(there)).toMatchObject({ added: 1, inConflict: 0, collided: 0 });
    expect(calibrationsOf(back)).toMatchObject({ added: 1, skipped: 1, inConflict: 0, collided: 0 });
    for (const root of [first, second]) {
      const rows = rowsOf(root, 'calibrations');
      expect(rows.map(({ origin_store: origin, true_positives: right }) => [origin, right]).sort())
        .toEqual([['store-a', 2], ['store-b', 3]]);
      expect(new Set(rows.map(({ id }) => id)).size).toBe(2);
      expect(rowsOf(root, 'merge_conflicts')).toEqual([]);
      expect(liveCalibration(root, SUBJECT)?.measuredAt).toBe(LATER);
    }
  });
});
