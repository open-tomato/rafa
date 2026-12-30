/**
 * Tests for the trend report's readers (`report-trend-read.ts`):
 * `readTrendInputs` over projects planted under a temporary directory, with
 * an empty home beside each, and `trendReportOf` over hand-built inputs.
 *
 * The rows are stored as the collector's JSON holds them, the outcomes as
 * the loop's task report writer stores them, and the agents through the
 * dispatch writer from a task line declaring `{agent=...}`. A device and
 * its link are planted as a merge of another store brings them in.
 */
import type { TrendOptions, TrendSessionRow } from '@open-tomato/rafa-effort/effort/report-trend';
import type { TrendInputs } from '@open-tomato/rafa-effort/effort/report-trend-read';

import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { ConfigError } from '@open-tomato/rafa/core/config';
import { parseTaskDeclaration, resolveDeclarationFlags } from '@open-tomato/rafa/core/plan';
import { deviceRecordPath, mintDeviceRecord } from '@open-tomato/rafa/device/record';
import { emptyUsageTotals } from '@open-tomato/rafa/effort/session-log';
import { writeDevice } from '@open-tomato/rafa/store/devices';
import { writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { writeTaskReport } from '@open-tomato/rafa/store/reports';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { NO_SESSION_DEVICES } from '@open-tomato/rafa-effort/effort/report-group-devices';
import { summariseTrend } from '@open-tomato/rafa-effort/effort/report-trend';
import { readTrendInputs, trendReportOf } from '@open-tomato/rafa-effort/effort/report-trend-read';

import { plantProject, plantProjectConfig } from '../../cli-capture.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-trend-read-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const OPTIONS: TrendOptions = { days: 3, recentDays: 2, loops: null, by: null };

/** A task session of ten minutes on 2026-09-20. */
function row(sessionId: string, planStub: string | null): TrendSessionRow {
  return {
    sessionId,
    planStub,
    branch: null,
    kind: 'task',
    assistantRecordCount: 2,
    firstTimestamp: '2026-09-20T10:00:00.000Z',
    lastTimestamp: '2026-09-20T10:10:00.000Z',
    entrypointCounts: {},
    modelCounts: {},
    usage: emptyUsageTotals(),
  };
}

/** A project of a case's own. */
function plant(): ReturnType<typeof plantProject> {
  return plantProject(realpathSync(mkdtempSync(join(tempBase, 'case-'))));
}

/** Stores `sessions` as rows of the SQLite store's session table, the default backend. */
function storeRows(root: string, sessions: readonly TrendSessionRow[]): void {
  withSqliteStore(sqliteStorePath(root), 'write', true, (db) => {
    for (const session of sessions) {
      db.run('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)', [session.sessionId, JSON.stringify(session)]);
    }
  });
}

const LAPTOP = '1a2b3c4d-0000-4000-8000-000000000001';
const STUDIO = '5e6f7a8b-0000-4000-8000-000000000002';

/** Makes the store under `root` with an id: a planted project is no git repository, so it would get none to link. */
function mintStore(root: string): void {
  withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
    readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
    newStoreId: () => 'store-a',
  });
}

/** Links the store under `root` to the laptop, and gives `sessionId` to `store-b`, the studio's, both named `name`. */
function plantDevices(root: string, sessionId: string, name: string): void {
  const seenAt = '2026-09-20T09:00:00.000Z';
  writeDevice(root, { deviceId: LAPTOP, name, seenAt: new Date(seenAt) });
  withSqliteStore(sqliteStorePath(root), 'write', true, (db) => {
    db.run(
      'INSERT INTO store_devices (store_id, device_id, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
      ['store-b', STUDIO, seenAt, 'store-b', 1],
    );
    db.run(
      'INSERT INTO devices (device_id, name, first_seen_at, origin_store, origin_seq) VALUES (?, ?, ?, ?, ?)',
      [STUDIO, name, seenAt, 'store-b', 1],
    );
    db.run('UPDATE sessions SET origin_store = ?, origin_seq = ? WHERE session_id = ?', ['store-b', 1, sessionId]);
  });
}

/** Stores a dispatch of `sessionId` whose task line declares `agent`. */
function storeAgent(root: string, sessionId: string, agent: string): void {
  const { text, declaration } = parseTaskDeclaration(`Do it  {agent=${agent}}`);
  writeDispatch(root, {
    sessionId,
    planStub: 'demo',
    taskLine: text,
    declaration,
    flags: resolveDeclarationFlags(declaration, () => false).args,
  });
}

describe('readTrendInputs', () => {
  it('answers no rows, outcomes or agents for a project with no store', async () => {
    const { root, home } = plant();

    const inputs = await readTrendInputs(root, home);

    expect([...inputs.rows]).toEqual([]);
    expect(inputs.outcomes.size).toBe(0);
    expect(inputs.agents.size).toBe(0);
    expect(inputs.devices).toEqual(NO_SESSION_DEVICES);
    expect(existsSync(deviceRecordPath(home))).toBe(false);
  });

  it('reads the device of each session, so two stores of one device name split a loop in two', async () => {
    const { root, home } = plant();
    mintStore(root);
    storeRows(root, [row('s-1', 'demo'), row('s-2', 'demo')]);
    plantDevices(root, 's-2', 'laptop');

    const { loops } = trendReportOf(await readTrendInputs(root, home), { ...OPTIONS, by: 'device' });

    expect(loops.rows[0]?.groups?.map(({ deviceId, deviceName, tasks }) => [deviceId, deviceName, tasks])).toEqual([
      [LAPTOP, 'laptop', 1],
      [STUDIO, 'laptop', 1],
    ]);
    expect(loops.deviceNote).toContain('ran on 2 devices');
    expect(existsSync(deviceRecordPath(home))).toBe(false);
  });

  it('names this machine\'s own device by its device.name', async () => {
    const { root, home } = plant();
    mintStore(root);
    storeRows(root, [row('s-1', 'demo')]);
    mintDeviceRecord(home, { hostname: () => 'laptop.local', hostId: () => 'host-of-laptop', newId: () => LAPTOP });
    writeDevice(root, { deviceId: LAPTOP, name: 'laptop', seenAt: new Date('2026-09-20T09:00:00.000Z') });
    plantProjectConfig(home, 'device:\n  name: attic\n');

    const { devices } = trendReportOf(await readTrendInputs(root, home), OPTIONS).loops.rows[0] ?? {};

    expect(devices).toEqual([{ deviceId: LAPTOP, deviceName: 'attic', deviceNames: ['laptop'], sessions: 1 }]);
  });

  it('reads the stored session rows, each session\'s reported outcome and its dispatched agent by session id', async () => {
    const { root, home } = plant();
    storeRows(root, [row('s-1', 'demo'), row('s-2', 'demo')]);
    writeTaskReport(root, {
      dispatch: { sessionId: 's-1', planStub: 'demo', taskLine: '- [ ] A task' },
      outcome: 'blocked',
      report: { status: 'done' },
    });
    storeAgent(root, 's-2', 'tdd-guide');

    const inputs = await readTrendInputs(root, home);

    expect(inputs.rows.map((stored) => stored.sessionId)).toEqual(['s-1', 's-2']);
    expect(inputs.outcomes.get('s-1')).toBe('blocked');
    expect(inputs.outcomes.has('s-2')).toBe(false);
    expect(inputs.agents.get('s-2')).toBe('tdd-guide');
    expect(inputs.agents.has('s-1')).toBe(false);
  });

  it('throws a ConfigError, reading no row, for a config the loop cannot run on', () => {
    const { root, home } = plant();
    plantProjectConfig(root, 'not: [valid\n');

    expect(() => readTrendInputs(root, home)).toThrow(ConfigError);
  });
});

describe('trendReportOf', () => {
  it('answers what summariseTrend answers over the same rows, outcomes, agents and devices', () => {
    const inputs: TrendInputs = {
      rows: [row('s-1', 'demo'), row('s-2', 'other')],
      outcomes: new Map([['s-1', 'done']]),
      agents: new Map([['s-2', 'coder']]),
      devices: { ...NO_SESSION_DEVICES, sessions: new Map([['s-1', LAPTOP]]) },
    };

    const report = trendReportOf(inputs, OPTIONS);

    expect(report).toEqual(summariseTrend(inputs.rows, inputs.outcomes, inputs.agents, OPTIONS, inputs.devices));
    expect(report.loops.rows.map(({ devices }) => devices[0]?.deviceId)).toEqual([LAPTOP, null]);
  });

  it('reads the same inputs under different options without changing them', () => {
    const inputs: TrendInputs = { rows: [row('s-1', 'demo'), row('s-2', 'other')], outcomes: new Map(), agents: new Map(), devices: NO_SESSION_DEVICES };

    const narrow = trendReportOf(inputs, { ...OPTIONS, loops: 1 });
    const wide = trendReportOf(inputs, { ...OPTIONS, loops: 5 });

    expect(narrow.loops.rows).toHaveLength(1);
    expect(wide.loops.rows).toHaveLength(2);
    expect(inputs.rows).toHaveLength(2);
  });
});
