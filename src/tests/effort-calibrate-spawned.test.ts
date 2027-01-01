/**
 * `rafa effort calibrate commit-issue` run by the real CLI: `bun
 * src/rafa.ts` spawned through `./cli-capture.ts` in a scratch project
 * holding the store `testdata/calibration-store.ts` plants, with its
 * stand-in `gh` first on the PATH. Every number expected is one of the
 * hand-counted table's (`testdata/calibration-table.ts`).
 *
 * The command's own cases dispatch it in-process over a provider double
 * (`../commands/effort/calibrate.test.ts`), so these hold what only a
 * spawn shows: the registered command, the real `gh` provider and the
 * real liveness probe.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { CalibrationGh } from './testdata/calibration-store.js';
import type { CountedCommit } from './testdata/calibration-table.js';
import type { CalibrateResult, MeasuredRegimeResult } from '../commands/effort/calibrate-report.js';
import type { CalibrationRegime } from '@open-tomato/rafa/store/calibrations';

import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { beginSession } from '@open-tomato/rafa/core/loop';
import { readCalibrations } from '@open-tomato/rafa/store/calibrations';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';
import {
  CALIBRATION_EPOCH,
  CALIBRATION_OBSERVED,
  calibrationSha,
  plantCalibrationGh,
  plantCalibrationStore,
} from './testdata/calibration-store.js';
import { COUNTED_COMMITS, COUNTED_REGIMES, COUNTED_UNMEASURED } from './testdata/calibration-table.js';

/** This suite's own temporary directory, removed once every case has run. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-effort-calibrate-spawned-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How long one case may take: a spawned run is a few seconds, and a case spawns up to two. */
const CASE_TIMEOUT_MS = 90_000;

const GH_CONFIG = 'version: 1\nstore: sqlite\npr:\n  provider: gh\n';
const NO_PROVIDER_CONFIG = 'version: 1\nstore: sqlite\npr:\n  provider: none\n';

const REGIMES: readonly CalibrationRegime[] = ['loop', 'hand'];

/** How many mismatches a measured regime holds; each planted regime has more. */
const MISMATCHES_HELD = 10;

const LINE = ['effort', 'calibrate', 'commit-issue', `--epoch=${CALIBRATION_EPOCH}`] as const;

/** A scratch project holding the planted store, and its stand-in `gh`. */
interface World {
  readonly scratch: ScratchRepo;
  readonly gh: CalibrationGh;
}

/** Plants a world of its own, its project configured with `config`. */
function plantWorld(config: string = GH_CONFIG): World {
  const scratch = plantScratchRepo(tempBase, { project: false });
  plantProjectConfig(scratch.repo, config);
  plantCalibrationStore(scratch.repo);
  return { scratch, gh: plantCalibrationGh(scratch.bin) };
}

/** Spawns the command in `world` with `words` after its epoch. */
function calibrate({ scratch }: World, ...words: readonly string[]): CapturedRun {
  return runRafa(scratch, scratch.repo, [...LINE, ...words]);
}

/** Every file of the store directory, by name, with its bytes. */
function snapshot({ scratch }: World): ReadonlyMap<string, string> {
  const dir = join(scratch.repo, '.rafa', 'effort');
  return new Map(readdirSync(dir).sort()
    .map((name) => [name, readFileSync(join(dir, name), 'base64')]));
}

/** The result a json run answered. */
function resultOf(run: CapturedRun): CalibrateResult {
  return (eventsOf(run.stdout).at(-1) as unknown as { data: CalibrateResult }).data;
}

/** The measured regimes of a json run. */
function measuredOf(run: CapturedRun): readonly MeasuredRegimeResult[] {
  return resultOf(run).regimes.flatMap((regime) => (regime.status === 'measured'
    ? [regime]
    : []));
}

/** The counted commits of `regime`, by hash. */
function countedBySha(regime: CalibrationRegime): ReadonlyMap<string, CountedCommit> {
  return new Map(COUNTED_COMMITS[regime].map((counted) => [calibrationSha(counted.commit), counted]));
}

describe('rafa effort calibrate, spawned: the refusals', () => {
  it('exits 1 for an epoch with no session, naming the observed span and leaving the store\'s bytes', () => {
    const world = plantWorld();
    const before = snapshot(world);

    const run = runRafa(world.scratch, world.scratch.repo, [
      'effort', 'calibrate', 'commit-issue', '--epoch=2026-11-01..2026-11-30', '--record',
    ]);

    expectExit(run, 1, world.scratch);
    expect(run.stderr).toContain('no session starts inside the epoch 2026-11-01T00:00:00.000Z to 2026-11-30T23:59:59.999Z');
    expect(run.stderr).toContain(`The sessions stored start from ${CALIBRATION_OBSERVED.from} to ${CALIBRATION_OBSERVED.to}.`);
    expect(world.gh.calls()).toEqual([]);
    expect(snapshot(world)).toEqual(before);
  }, CASE_TIMEOUT_MS);

  it('exits 1 for --record beside a live loop, leaving the store\'s bytes', () => {
    const world = plantWorld();
    const sessionId = '1434aaaa-0000-4000-8000-000000000001';
    // This process's own pid, which the child's probe finds alive.
    beginSession(world.scratch.repo, {
      sessionId,
      planStub: 'rafa-1434-live',
      plan: '.rafa/plans/PLAN-rafa-1434-live.md',
      branch: 'feat/rafa-1434-live',
      pid: process.pid,
      startedAt: '2026-10-12T09:00:00.000Z',
    });
    const before = snapshot(world);

    const run = calibrate(world, '--record');

    expectExit(run, 1, world.scratch);
    expect(run.stderr).toContain(`loop ${sessionId} (pid ${String(process.pid)}, plan rafa-1434-live) is running on this store.`);
    expect(run.stderr).toContain('Nothing was recorded.');
    expect(world.gh.calls()).toEqual([]);
    expect(snapshot(world)).toEqual(before);
  }, CASE_TIMEOUT_MS);
});

describe('rafa effort calibrate, spawned: pr.provider none', () => {
  it('prints both regimes as uncalibrated, and --record writes no row', () => {
    const world = plantWorld(NO_PROVIDER_CONFIG);

    const run = calibrate(world, '--record');

    expectExit(run, 0, world.scratch);
    for (const regime of REGIMES) {
      expect(run.stdout).toContain(`${regime}: uncalibrated. There is no pull request provider to measure against (pr.provider: none).`);
    }
    expect(run.stdout).toContain('No record was written, since no regime was measured.');
    expect(run.stdout).not.toContain('precision');
    expect(readCalibrations(world.scratch.repo)).toEqual([]);
    expect(world.gh.calls()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('rafa effort calibrate, spawned: a measurement', () => {
  it('prints the hand-counted precision and recall of each regime, leaving the store\'s bytes', () => {
    const world = plantWorld();
    const before = snapshot(world);

    const run = calibrate(world);

    expectExit(run, 0, world.scratch);
    expect(run.stdout).toContain(`${String(COUNTED_UNMEASURED.length)} commits no pull request brought in`);
    for (const regime of REGIMES) {
      const { truePositives, falsePositives, falseNegatives, sampleSize, precision, recall } = COUNTED_REGIMES[regime];
      expect(run.stdout).toContain([
        `${regime}: ${String(sampleSize)} commits measured`,
        `  precision ${precision.toFixed(3)}  (${String(truePositives)} right of ${String(truePositives + falsePositives)} found)`,
        `  recall    ${recall.toFixed(3)}  (${String(truePositives)} found of ${String(truePositives + falseNegatives)} true)`,
        '',
      ].join('\n'));
    }
    expect(world.gh.calls().length).toBeGreaterThan(0);
    expect(snapshot(world)).toEqual(before);
  }, CASE_TIMEOUT_MS);

  it('holds the table\'s measures and ten worst mismatches per regime under --output=json', () => {
    const world = plantWorld();

    const run = calibrate(world, '--output=json');

    expectExit(run, 0, world.scratch);
    expect(resultOf(run).unmeasured).toBe(COUNTED_UNMEASURED.length);
    const measured = measuredOf(run);
    expect(measured.map(({ regime }) => regime)).toEqual([...REGIMES]);
    for (const entry of measured) {
      expect(entry).toMatchObject(COUNTED_REGIMES[entry.regime]);
      expect(entry.worstMismatches).toHaveLength(MISMATCHES_HELD);
      expect(new Set(entry.worstMismatches.map(({ sha }) => sha)).size).toBe(MISMATCHES_HELD);
      const counted = countedBySha(entry.regime);
      for (const { sha, found, expected } of entry.worstMismatches) {
        expect(counted.get(sha)).toMatchObject({ found, expected });
        expect(found).not.toEqual(expected);
      }
    }
  }, CASE_TIMEOUT_MS);
});

describe('rafa effort calibrate, spawned: --record', () => {
  it('leaves one row per regime when run twice', () => {
    const world = plantWorld();

    const first = calibrate(world, '--record');
    expectExit(first, 0, world.scratch);
    const rows = readCalibrations(world.scratch.repo);
    const second = calibrate(world, '--record');
    expectExit(second, 0, world.scratch);

    expect(rows.map(({ regime }) => regime)).toEqual([...REGIMES]);
    for (const row of rows) {
      expect(row).toMatchObject(COUNTED_REGIMES[row.regime]);
      expect(first.stdout).toContain(`Recorded as ${row.id}.`);
      expect(second.stdout).toContain(`Already recorded as ${row.id} on ${row.measuredAt}.`);
    }
    expect(readCalibrations(world.scratch.repo)).toEqual(rows);
  }, CASE_TIMEOUT_MS);
});
