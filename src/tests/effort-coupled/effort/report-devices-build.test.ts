/**
 * The devices `rafa effort report` carries, built by `buildReport` over
 * real stores: in each group, in the total, on each budgeted session and
 * in the table's `devices` column.
 *
 * Each store is minted through `withSqliteStore` with its id injected,
 * beside a home of its own, and a session another store wrote is planted
 * through `bun:sqlite` as a merge brings one in. The labels have their own
 * cases in `packages/rafa-effort/src/effort/report-devices.test.ts`, and
 * which device a session reads as in
 * `packages/rafa/src/effort/store/devices.test.ts`.
 *
 * The cases sit here because the store a config selects comes from the
 * adapters `src/adapter-registry.ts` registers, which the root's test
 * preload calls and the package's own does not.
 */
import type { EffortReport, ReportSessionRow } from '@open-tomato/rafa-effort/effort/report';
import type { GroupDevice } from '@open-tomato/rafa-effort/effort/report-group-devices';

import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { deviceRecordPath, mintDeviceRecord } from '@open-tomato/rafa/device/record';
import { emptyUsageTotals } from '@open-tomato/rafa/effort/session-log';
import { openNdjsonStore } from '@open-tomato/rafa/store';
import { writeDevice } from '@open-tomato/rafa/store/devices';
import { writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { buildReport } from '@open-tomato/rafa-effort/effort/report';
import { formatReportTable } from '@open-tomato/rafa-effort/effort/report-format';

const LAPTOP = '1a2b3c4d-0000-4000-8000-000000000001';
const STUDIO = '5e6f7a8b-0000-4000-8000-000000000002';
const FIRST = '2026-12-30T10:00:00.000Z';
const SECOND = '2026-12-30T11:00:00.000Z';

/** A device by `deviceId`, of one name or none, that ran `sessions`. */
function device(deviceId: string | null, deviceName: string | null, sessions: number): GroupDevice {
  return {
    deviceId,
    deviceName,
    deviceNames: deviceName === null
      ? []
      : [deviceName],
    sessions,
  };
}

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-report-devices-build-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let home = '';
let root = '';

beforeEach(() => {
  const base = mkdtempSync(join(tempBase, 'case-'));
  home = join(base, 'home');
  root = join(base, 'repo');
  mkdirSync(home);
  mkdirSync(root);
});

/** A task session of `planStub`, with nothing measured. */
function row(sessionId: string, planStub: string): ReportSessionRow {
  return {
    sessionId,
    planStub,
    branch: `feat/${planStub}`,
    kind: 'task',
    assistantRecordCount: 1,
    firstTimestamp: null,
    lastTimestamp: null,
    entrypointCounts: {},
    modelCounts: {},
    effortCounts: {},
    usage: { ...emptyUsageTotals(), inputTokens: 1 },
  };
}

/** Makes the case's store, minted as `store-a`, the laptop's when `linked`. */
function plantStore(linked = true): void {
  withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
    readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
    newStoreId: () => 'store-a',
  });
  if (linked) writeDevice(root, { deviceId: LAPTOP, name: 'laptop', seenAt: new Date(FIRST) });
}

/** Runs one statement on the case's store. */
function plant(sql: string, values: readonly (string | number | null)[]): void {
  const db = new Database(sqliteStorePath(root));
  try {
    db.query(sql).run(...values);
  } finally {
    db.close();
  }
}

/** Plants `sessions` as the store `origin` wrote them, or as ones from before origins for null. */
function plantSessions(origin: string | null, sessions: readonly ReportSessionRow[]): void {
  for (const [index, session] of sessions.entries()) {
    const originSeq = origin === null
      ? null
      : index + 100;
    plant(
      'INSERT INTO sessions (session_id, row_json, origin_store, origin_seq) VALUES (?, ?, ?, ?)',
      [session.sessionId, JSON.stringify(session), origin, originSeq],
    );
  }
}

/** Plants what a merge of `store-b`, on the studio, brings in: its link and its name. */
function plantStudio(name = 'studio'): void {
  plant(
    'INSERT INTO store_devices (store_id, device_id, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
    ['store-b', STUDIO, SECOND, 'store-b', 1],
  );
  plant(
    'INSERT INTO devices (device_id, name, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
    [STUDIO, name, SECOND, 'store-b', 1],
  );
}

/** Records a dispatch of `sessionId` with a budget. */
function plantBudget(sessionId: string): void {
  writeDispatch(root, {
    sessionId,
    planStub: 'demo',
    taskLine: 'A task',
    declaration: { raw: '{budget=1}', agent: null, model: null, effort: null, budget: 1, tools: null },
    flags: ['--max-budget-usd', '1'],
  });
}

/** Writes the project's config, selecting `backend`. */
function selectBackend(backend: 'sqlite' | 'ndjson'): void {
  mkdirSync(join(root, '.rafa'), { recursive: true });
  writeFileSync(join(root, '.rafa', 'config.yaml'), `store: ${backend}\n`);
}

/** Writes `sessions` as the NDJSON backend holds them. */
function plantNdjson(sessions: readonly ReportSessionRow[]): void {
  const path = openNdjsonStore(root).path('sessions');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, sessions.map((session) => `${JSON.stringify(session)}\n`).join(''));
}

/** The report over the case's root and home. */
function build(): Promise<EffortReport> {
  return buildReport({ repoRoot: root, home });
}

/** The `devices` cell of each group and of the total, by key. */
function cells(report: EffortReport): Record<string, string> {
  const [header = '', ...lines] = formatReportTable(report);
  const offset = header.indexOf('devices');
  return Object.fromEntries(lines.map((line) => [line.split(' ')[0] ?? '', line.slice(offset)]));
}

describe('the devices a report carries', () => {
  it('lists both devices of a plan run on two, each with its sessions, in the group and in the total', async () => {
    plantStore();
    plantStudio();
    plantSessions('store-b', [row('s-1', 'demo')]);
    plantSessions('store-a', [row('s-2', 'demo'), row('s-3', 'demo'), row('s-4', 'other')]);

    const report = await build();

    const both = [device(LAPTOP, 'laptop', 2), device(STUDIO, 'studio', 1)];
    expect(report.groups.map(({ key, devices }) => [key, devices])).toEqual([
      ['demo', both],
      ['other', [device(LAPTOP, 'laptop', 1)]],
    ]);
    expect(report.totals.devices).toEqual([device(LAPTOP, 'laptop', 3), device(STUDIO, 'studio', 1)]);
    expect(cells(report)).toEqual({ demo: '2 (laptop, studio)', other: '1 (laptop)', TOTAL: '2 (laptop, studio)' });
  });

  it('keeps two devices of one name apart where each ran a plan of its own', async () => {
    plantStore();
    plantStudio('laptop');
    plantSessions('store-a', [row('s-1', 'demo')]);
    plantSessions('store-b', [row('s-2', 'other')]);

    expect(cells(await build())).toEqual({
      demo: '1 (laptop·1a2b3c4d)',
      other: '1 (laptop·5e6f7a8b)',
      TOTAL: '2 (laptop·1a2b3c4d, laptop·5e6f7a8b)',
    });
  });

  it('reads sessions that all have a NULL origin as the holding store\'s device', async () => {
    plantStore();
    plantSessions(null, [row('s-1', 'demo'), row('s-2', 'demo')]);

    const report = await build();

    expect(report.totals.devices).toEqual([device(LAPTOP, 'laptop', 2)]);
    expect(cells(report)).toEqual({ demo: '1 (laptop)', TOTAL: '1 (laptop)' });
  });

  it('counts the sessions of every origin no row links as one unknown device', async () => {
    plantStore();
    plantSessions('store-a', [row('s-1', 'demo')]);
    plantSessions('store-c', [row('s-2', 'demo')]);
    plantSessions('store-d', [row('s-3', 'demo')]);

    const report = await build();

    expect(report.groups[0]?.devices).toEqual([device(null, null, 2), device(LAPTOP, 'laptop', 1)]);
    expect(cells(report).demo).toBe('2 (unknown, laptop)');
  });

  it('lists the devices of the sessions the filters keep', async () => {
    plantStore();
    plantStudio();
    plantSessions('store-a', [row('s-1', 'demo')]);
    plantSessions('store-b', [{ ...row('s-2', 'demo'), kind: 'other' }]);

    const report = await buildReport({ repoRoot: root, home, kinds: ['task'] });

    expect(report.totals.devices).toEqual([device(LAPTOP, 'laptop', 1)]);
  });

  it('gives every budgeted session its device, one not collected yet a null id', async () => {
    plantStore();
    plantStudio();
    plantSessions('store-a', [row('s-1', 'demo')]);
    plantSessions('store-b', [row('s-2', 'demo')]);
    for (const sessionId of ['s-1', 's-2', 's-new']) plantBudget(sessionId);

    const { budgets } = await build();

    expect(budgets.map(({ sessionId, deviceId, deviceName, deviceNames }) => [sessionId, deviceId, deviceName, deviceNames])).toEqual([
      ['s-1', LAPTOP, 'laptop', ['laptop']],
      ['s-2', STUDIO, 'studio', ['studio']],
      ['s-new', null, null, []],
    ]);
  });

  it('writes the same report under the ndjson backend, the devices still read from the SQLite store', async () => {
    const own = [row('s-1', 'demo'), row('s-2', 'other')];
    const merged = [row('s-3', 'demo')];
    plantStore();
    plantStudio();
    plantSessions('store-a', own);
    plantSessions('store-b', merged);
    plantBudget('s-3');
    selectBackend('sqlite');
    const fromSqlite = await build();

    plantNdjson([...own, ...merged]);
    selectBackend('ndjson');
    const fromNdjson = await build();

    expect(cells(fromNdjson).demo).toBe('2 (laptop, studio)');
    expect(fromNdjson).toEqual(fromSqlite);

    // The control: the rows are the NDJSON file's, one of which the SQLite store does not hold.
    plantNdjson([...own, row('s-ndjson-only', 'demo')]);
    expect(cells(await build()).demo).toBe('2 (laptop, unknown)');
  });

  it('names this machine\'s own device by the device.name in effect', async () => {
    mintDeviceRecord(home, { hostname: () => 'laptop.local', hostId: () => 'host-of-laptop', newId: () => LAPTOP });
    plantStore();
    plantSessions('store-a', [row('s-1', 'demo')]);

    expect(cells(await build()).demo).toBe('1 (laptop)');

    writeFileSync(join(home, '.rafa', 'config.yaml'), 'device:\n  name: attic\n');
    const renamed = await build();
    expect(cells(renamed).demo).toBe('1 (attic*)');
    expect(renamed.totals.devices).toEqual([{ deviceId: LAPTOP, deviceName: 'attic', deviceNames: ['laptop'], sessions: 1 }]);
  });

  it('leaves a home with no device record without one', async () => {
    plantStore();
    plantSessions('store-a', [row('s-1', 'demo')]);

    expect((await build()).deviceProblem).toBeNull();
    expect(readdirSync(home)).toEqual([]);
  });

  it('says why a device record could not be read, and lists the devices all the same', async () => {
    plantStore();
    plantSessions('store-a', [row('s-1', 'demo')]);
    const path = deviceRecordPath(home);
    mkdirSync(dirname(path));
    writeFileSync(path, 'not json');

    const report = await build();

    expect(report.deviceProblem).toBe(`${path}: the device record is not JSON`);
    expect(report.totals.devices).toEqual([device(LAPTOP, 'laptop', 1)]);
  });
});
