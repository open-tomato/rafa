/**
 * Tests for the calibration writer, the record's id and the two readers.
 *
 * Every store sits under a fresh temporary repo root, and the disk is
 * real; none opens `.rafa/effort/` of this checkout. A store that has to
 * have an origin is minted first through `withSqliteStore`, with the
 * project and the store id injected. What a write left is read through
 * `bun:sqlite` directly, with the columns named here, so the names and
 * the numbers are not read off the code under test. The table's own
 * CHECKs and indexes are read in `calibrations-migration.test.ts`, and
 * the origin pair in `origins.test.ts`.
 *
 * Each refusal is one field away from a measurement the store takes,
 * and the same measurement is written beside it, so a writer refusing
 * everything reddens.
 */
import type { CalibrationCounts, CalibrationMeasurement, CalibrationWindow } from './calibrations.js';

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import {
  CALIBRATION_REGIMES,
  calibrationId,
  calibrationMeasures,
  liveCalibration,
  readCalibrations,
  writeCalibrations,
} from './calibrations.js';
import { SQLITE_SCHEMA_VERSION } from './migrations.js';
import { sqliteStorePath, withSqliteStore } from './sqlite.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-calibrations-')));
let planted = 0;

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A repo root of its own, not yet on disk, so no case sees another's. */
function freshRoot(): string {
  planted += 1;
  return join(tempBase, `root-${String(planted)}`);
}

/** A fresh root whose store is minted as `storeId`. */
function mintedRoot(storeId: string): string {
  const root = freshRoot();
  withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
    readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
    newStoreId: () => storeId,
  });
  return root;
}

/** Every `calibrations` row as the table holds it, in `seq` order. */
function storedRows(root: string): Record<string, unknown>[] {
  const db = new Database(sqliteStorePath(root), { readonly: true });
  try {
    return db.query<Record<string, unknown>, []>('SELECT * FROM calibrations ORDER BY seq').all();
  } finally {
    db.close();
  }
}

/** Runs one statement on the store under `root`, the module uninvolved. */
function plant(root: string, sql: string): void {
  const db = new Database(sqliteStorePath(root));
  try {
    db.run(sql);
  } finally {
    db.close();
  }
}

/** The writer's clock, stopped at `time`. */
function at(time: string): { now: () => Date } {
  return { now: () => new Date(time) };
}

const FROM = '2026-09-11T00:00:00.000Z';
const TO = '2026-12-27T23:59:59.999Z';
const MEASURED = '2026-12-28T10:00:00.000Z';
const LATER = '2026-12-29T10:00:00.000Z';
const SHA = '0123456789abcdef0123456789abcdef01234567';

/** What every record here is about, unless a case says otherwise. */
const SUBJECT = { method: 'commit-issue', methodVersion: 1, factKind: 'commit-issue-link', regime: 'loop' } as const;

/** The counts whose precision is 0.75 and whose recall is 0.6. */
const COUNTS: CalibrationCounts = { truePositives: 3, falsePositives: 1, falseNegatives: 2 };

/** Counts of a method that found nothing, whose precision is null. */
const NOTHING_FOUND: CalibrationCounts = { truePositives: 0, falsePositives: 0, falseNegatives: 4 };

/** A measurement the store takes, with `overrides` laid over it. */
function measurement(overrides: Partial<CalibrationMeasurement> = {}): CalibrationMeasurement {
  return {
    ...SUBJECT,
    ...COUNTS,
    epochFrom: FROM,
    epochTo: TO,
    sampleSize: 6,
    worstMismatches: [{ sha: SHA, found: [1852], expected: [1792] }],
    ...overrides,
  };
}

/** A mismatch with one field laid over a storable one. The cast is the plant. */
function mismatch(overrides: Record<string, unknown>): Partial<CalibrationMeasurement> {
  return { worstMismatches: [{ sha: SHA, found: [], expected: [7], ...overrides }] } as Partial<CalibrationMeasurement>;
}

/** Measurements the table cannot hold, and the words the refusal gives. The casts are the plants. */
const REFUSED: readonly (readonly [string, Partial<CalibrationMeasurement>, string])[] = [
  ['a blank method', { method: ' ' }, '.method is blank'],
  ['no method', { method: null as unknown as string }, '.method is missing'],
  ['a method holding a lone surrogate', { method: 'a\uD800' }, '.method holds a lone UTF-16 surrogate'],
  ['a fact kind that is no text', { factKind: 4 as unknown as string }, '.factKind is 4, not a string'],
  ['version 0', { methodVersion: 0 }, '.methodVersion is 0, not an integer of 1 or more'],
  ['a broken version', { methodVersion: 1.5 }, '.methodVersion is 1.5, not an integer of 1 or more'],
  ['a regime of neither word', { regime: 'both' as 'loop' }, '.regime is "both", not one of loop, hand'],
  ['a date alone', { epochFrom: '2026-09-11' }, '.epochFrom is "2026-09-11", not a UTC time'],
  ['an offset', { epochTo: '2026-12-27T23:59:59.999+02:00' }, '.epochTo is "2026-12-27T23:59:59.999+02:00", not a UTC time'],
  ['a second spelling of one time', { epochFrom: '2026-09-11T00:00:00Z' }, '.epochFrom is "2026-09-11T00:00:00Z", not a UTC time'],
  ['a day that does not exist', { epochFrom: '2026-02-30T00:00:00.000Z' }, '.epochFrom is "2026-02-30T00:00:00.000Z", not a UTC time'],
  ['an epoch ending before it starts', { epochFrom: TO, epochTo: FROM }, `.epochFrom is ${TO}, after the epoch's end ${FROM}`],
  ['a negative count', { truePositives: -1 }, '.truePositives is -1, not an integer of 0 or more'],
  ['a count that is no number', { falsePositives: Number.NaN }, '.falsePositives is NaN, not an integer of 0 or more'],
  ['a count as text', { falseNegatives: '2' as unknown as number }, '.falseNegatives is "2", not an integer of 0 or more'],
  ['a broken sample', { sampleSize: 0.5 }, '.sampleSize is 0.5, not an integer of 0 or more'],
  ['mismatches that are no list', { worstMismatches: '[]' as unknown as [] }, '.worstMismatches is "[]", not a list'],
  ['a mismatch that is null', { worstMismatches: [null] as unknown as [] }, '.worstMismatches holds null at 0, not a mismatch'],
  ['a short hash', mismatch({ sha: '0123456' }), '.worstMismatches names the commit "0123456" at 0, not a full hash'],
  ['a found that is no list', mismatch({ found: 7 }), '.worstMismatches holds a found at 0 that is no list of issue numbers'],
  ['an expected issue 0', mismatch({ expected: [0] }), '.worstMismatches holds an expected at 0 that is no list of issue numbers'],
];

describe('writeCalibrations, refusing', () => {
  it.each(REFUSED)('refuses %s, opening nothing', (_name, overrides, words) => {
    const root = freshRoot();
    const write = (): unknown => writeCalibrations(root, [measurement(overrides)]);

    expect(write).toThrow(TypeError);
    expect(write).toThrow(`effort store: calibrations[0]${words}`);
    expect(write).toThrow('; nothing written');
    expect(existsSync(root)).toBe(false);
  });

  it('stores nothing of a write with one refused measurement, and names it by its place', () => {
    const root = mintedRoot('store-a');
    const before = readFileSync(sqliteStorePath(root));
    const good = measurement();

    expect(() => writeCalibrations(root, [good, measurement({ regime: 'hand', sampleSize: -1 })]))
      .toThrow('effort store: calibrations[1].sampleSize is -1');
    expect(readFileSync(sqliteStorePath(root)).equals(before)).toBe(true);

    expect(writeCalibrations(root, [good]).written).toHaveLength(1);
  });

  it('refuses a store past this rafa, with a measurement and with none', () => {
    const root = mintedRoot('store-a');
    plant(root, `PRAGMA user_version = ${String(SQLITE_SCHEMA_VERSION + 1)}`);

    expect(() => writeCalibrations(root, [measurement()])).toThrow('schema version');
    expect(() => writeCalibrations(root, [])).toThrow('schema version');
  });

  it('absorbs no conflict but the id\'s: a taken origin pair throws and rolls the write back', () => {
    const root = mintedRoot('store-a');
    writeCalibrations(root, [measurement()]);
    // The next row is seq 2, so a row already holding (store-a, 2) takes its pair.
    plant(root, 'UPDATE calibrations SET origin_seq = 2');

    expect(() => writeCalibrations(root, [measurement({ regime: 'hand' })])).toThrow('UNIQUE constraint failed');
    expect(storedRows(root)).toHaveLength(1);
  });
});

describe('calibrationMeasures', () => {
  it('answers null where there is nothing to divide by, never 0 or 1', () => {
    expect(calibrationMeasures({ truePositives: 0, falsePositives: 0, falseNegatives: 0 })).toEqual({ precision: null, recall: null });
    expect(calibrationMeasures(NOTHING_FOUND)).toEqual({ precision: null, recall: 0 });
    expect(calibrationMeasures({ truePositives: 0, falsePositives: 4, falseNegatives: 0 })).toEqual({ precision: 0, recall: null });
  });

  it('divides the right links by those found, and by those the gold names', () => {
    expect(calibrationMeasures(COUNTS)).toEqual({ precision: 0.75, recall: 0.6 });
    expect(calibrationMeasures({ truePositives: 5, falsePositives: 0, falseNegatives: 0 })).toEqual({ precision: 1, recall: 1 });
  });
});

describe('writeCalibrations', () => {
  it('stores a null precision as NULL and answers it as null', () => {
    const root = mintedRoot('store-a');

    const { written } = writeCalibrations(root, [measurement(NOTHING_FOUND)]);

    expect(written.map(({ precision, recall }) => [precision, recall])).toEqual([[null, 0]]);
    expect(storedRows(root).map(({ precision, recall }) => [precision, recall])).toEqual([[null, 0]]);
  });

  it('creates no file for an empty write, and answers nothing written and nothing held', () => {
    const root = freshRoot();

    expect(writeCalibrations(root, [])).toEqual({ path: sqliteStorePath(root), written: [], held: [] });
    expect(existsSync(root)).toBe(false);
  });

  it('stores every column, the measures computed from the counts over any the caller carries', () => {
    const root = mintedRoot('store-a');
    // A declared precision and a mismatch's subject, both past the type: neither may reach the row.
    const declared = {
      ...measurement(),
      precision: 0.99,
      recall: 0.99,
      worstMismatches: [{ sha: SHA, found: [1852], expected: [1792], subject: 'rafa-1792: a private subject' }],
    };

    const result = writeCalibrations(root, [declared], at(MEASURED));

    const id = calibrationId(declared, 'store-a');
    expect(storedRows(root)).toEqual([{
      seq: 1,
      id,
      method: 'commit-issue',
      method_version: 1,
      fact_kind: 'commit-issue-link',
      regime: 'loop',
      epoch_from: FROM,
      epoch_to: TO,
      measured_at: MEASURED,
      true_positives: 3,
      false_positives: 1,
      false_negatives: 2,
      sample_size: 6,
      precision: 0.75,
      recall: 0.6,
      worst_mismatches: `[{"sha":"${SHA}","found":[1852],"expected":[1792]}]`,
      origin_store: 'store-a',
      origin_seq: 1,
    }]);
    expect(result).toEqual({
      path: sqliteStorePath(root),
      written: [{ ...measurement(), id, measuredAt: MEASURED, precision: 0.75, recall: 0.6 }],
      held: [],
    });
  });

  it('leaves one row for the same write twice, the second answering the row held', () => {
    const root = mintedRoot('store-a');

    const first = writeCalibrations(root, [measurement()], at(MEASURED));
    const second = writeCalibrations(root, [measurement()], at(LATER));

    expect(first.written).toHaveLength(1);
    expect(second).toEqual({ path: first.path, written: [], held: first.written });
    expect(storedRows(root)).toHaveLength(1);
  });

  it('keeps the numbers stored first when a repeat brings others', () => {
    const root = mintedRoot('store-a');
    const { written } = writeCalibrations(root, [measurement()], at(MEASURED));

    const { held } = writeCalibrations(root, [measurement({ truePositives: 9, sampleSize: 12 })], at(LATER));

    expect(held).toEqual(written);
    expect(readCalibrations(root)).toEqual([...written]);
  });

  it('answers a measurement repeated within one write as held, beside the ones written', () => {
    const root = mintedRoot('store-a');

    const { written, held } = writeCalibrations(root, [
      measurement(),
      measurement({ truePositives: 9 }),
      measurement({ regime: 'hand' }),
    ]);

    expect(written.map(({ regime, truePositives }) => [regime, truePositives])).toEqual([['loop', 3], ['hand', 3]]);
    expect(held).toEqual(written.slice(0, 1));
    expect(storedRows(root)).toHaveLength(2);
  });

  it('gives two origins two ids for one measurement', () => {
    const [a, b] = ['store-a', 'store-b'].map((storeId) => writeCalibrations(mintedRoot(storeId), [measurement()]).written[0]?.id);

    expect(a).toBe(calibrationId(measurement(), 'store-a'));
    expect(b).toBe(calibrationId(measurement(), 'store-b'));
    expect(a).not.toBe(b);
  });

  it('hashes null for a store with no origin, and still keeps one row', () => {
    const root = freshRoot();

    const { written } = writeCalibrations(root, [measurement()]);
    const { held } = writeCalibrations(root, [measurement()]);

    expect(written.map(({ id }) => id)).toEqual([calibrationId(measurement(), null)]);
    expect(held).toEqual(written);
    expect(storedRows(root).map(({ origin_store: origin }) => origin)).toEqual([null]);
  });
});

describe('calibrationId', () => {
  it('is the hash a later run\'s origin already holds, pinned', () => {
    // `printf '%s' '["commit-issue",1,"commit-issue-link","loop","2026-09-11T00:00:00.000Z","2026-12-27T23:59:59.999Z","store-a"]' | sha256sum`
    expect(calibrationId(measurement(), 'store-a')).toBe('1e0b316cb182996570d5f321620a764a56e8f9566d27e2cbc8d13908a2f72e38');
  });

  it('changes with each value it covers', () => {
    const ids = [
      measurement(),
      measurement({ method: 'other' }),
      measurement({ methodVersion: 2 }),
      measurement({ factKind: 'other' }),
      measurement({ regime: 'hand' }),
      measurement({ epochFrom: '2026-09-12T00:00:00.000Z' }),
      measurement({ epochTo: '2026-12-26T23:59:59.999Z' }),
    ].map((one) => calibrationId(one, 'store-a'));

    expect(new Set([...ids, calibrationId(measurement(), 'store-b'), calibrationId(measurement(), null)]).size).toBe(9);
  });

  it('leaves out the numbers and the mismatches', () => {
    expect(calibrationId(measurement({ ...NOTHING_FOUND, sampleSize: 9, worstMismatches: [] }), 'store-a'))
      .toBe(calibrationId(measurement(), 'store-a'));
  });
});

describe('readCalibrations', () => {
  it('answers none over a store that does not exist, creating nothing', () => {
    const root = freshRoot();

    expect(readCalibrations(root)).toEqual([]);
    expect(existsSync(root)).toBe(false);
  });

  it('answers every record by when it was measured, not by when it was appended', () => {
    const root = mintedRoot('store-a');
    const { written: later } = writeCalibrations(root, [measurement()], at(LATER));
    const { written: earlier } = writeCalibrations(root, CALIBRATION_REGIMES.map((regime) => measurement({ regime, methodVersion: 2 })), at(MEASURED));

    expect(readCalibrations(root)).toEqual([...earlier, ...later]);
  });
});

describe('liveCalibration, answering none', () => {
  /** A store holding the one record, measured over {@link FROM} to {@link TO}. */
  function recordedRoot(overrides: Partial<CalibrationMeasurement> = {}): string {
    const root = mintedRoot('store-a');
    writeCalibrations(root, [measurement(overrides)], at(MEASURED));
    return root;
  }

  it('answers null over a store that does not exist, creating nothing', () => {
    const root = freshRoot();

    expect(liveCalibration(root, SUBJECT)).toBeNull();
    expect(existsSync(root)).toBe(false);
  });

  it('answers null for a record whose precision is null', () => {
    expect(liveCalibration(recordedRoot(NOTHING_FOUND), SUBJECT)).toBeNull();
    expect(liveCalibration(recordedRoot(), SUBJECT)).not.toBeNull();
  });

  it.each([
    ['method', { method: 'other' }],
    ['version', { methodVersion: 2 }],
    ['fact kind', { factKind: 'other' }],
    ['regime', { regime: 'hand' }],
  ] as const)('answers null for another %s', (_name, overrides) => {
    const root = recordedRoot();

    expect(liveCalibration(root, { ...SUBJECT, ...overrides })).toBeNull();
    expect(liveCalibration(root, SUBJECT)?.measuredAt).toBe(MEASURED);
  });

  it.each<readonly [string, CalibrationWindow]>([
    ['wider than it', { from: '2026-01-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' }],
    ['of the same two ends', { from: FROM, to: TO }],
    ['of the same two ends in another spelling', { from: '2026-09-11T02:00:00+02:00', to: TO }],
  ])('answers null when its epoch lies inside a recalled window %s', (_name, window) => {
    const elsewhere = { from: '2025-01-01T00:00:00.000Z', to: '2025-02-01T00:00:00.000Z' };

    expect(liveCalibration(recordedRoot(), SUBJECT, [elsewhere, window])).toBeNull();
    expect(liveCalibration(recordedRoot(), SUBJECT, [elsewhere])).not.toBeNull();
  });

  it.each([
    ['no time', { from: 'yesterday', to: TO }],
    ['an end before its start', { from: TO, to: FROM }],
  ])('throws for a recalled window with %s, opening nothing', (_name, window) => {
    const root = freshRoot();

    expect(() => liveCalibration(root, SUBJECT, [window])).toThrow(TypeError);
    expect(() => liveCalibration(root, SUBJECT, [window])).toThrow('names no span of time');
    expect(existsSync(root)).toBe(false);
  });
});

describe('liveCalibration', () => {
  /** Three records of one subject over three epochs, the oldest measured last and the newest with no precision. */
  function threeRecords(): string {
    const root = mintedRoot('store-a');
    writeCalibrations(root, [measurement({ epochTo: '2026-11-30T23:59:59.999Z' })], at('2026-12-02T00:00:00.000Z'));
    writeCalibrations(root, [measurement({ epochTo: '2026-10-31T23:59:59.999Z' })], at('2026-12-01T00:00:00.000Z'));
    writeCalibrations(root, [measurement({ ...NOTHING_FOUND, epochTo: TO })], at('2026-12-28T00:00:00.000Z'));
    return root;
  }

  it('answers the newest measured, past a newer one with no precision', () => {
    expect(liveCalibration(threeRecords(), SUBJECT)?.epochTo).toBe('2026-11-30T23:59:59.999Z');
  });

  it('falls back to the older record when the newer one\'s epoch is recalled', () => {
    const recalled = [{ from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T23:59:59.999Z' }];
    const wide = [{ from: FROM, to: '2026-11-30T23:59:59.999Z' }];
    const root = threeRecords();
    writeCalibrations(root, [measurement({ epochFrom: '2026-11-10T00:00:00.000Z', epochTo: '2026-11-20T00:00:00.000Z' })], at(LATER));

    expect(liveCalibration(root, SUBJECT)?.measuredAt).toBe(LATER);
    expect(liveCalibration(root, SUBJECT, recalled)?.measuredAt).toBe('2026-12-02T00:00:00.000Z');
    expect(liveCalibration(root, SUBJECT, wide)).toBeNull();
  });

  it('keeps a record whose epoch only overlaps a window, or spans two that touch', () => {
    const root = mintedRoot('store-a');
    writeCalibrations(root, [measurement()], at(MEASURED));
    const middle = '2026-11-01T00:00:00.000Z';

    expect(liveCalibration(root, SUBJECT, [{ from: FROM, to: middle }])).not.toBeNull();
    expect(liveCalibration(root, SUBJECT, [{ from: middle, to: TO }])).not.toBeNull();
    expect(liveCalibration(root, SUBJECT, [{ from: FROM, to: middle }, { from: middle, to: TO }])).not.toBeNull();
  });
});
