/**
 * Which device merged sessions came from, end to end: two clones of one
 * fixture repository, each under a scratch HOME of its own, as two
 * machines. Every step is `bun src/rafa.ts` spawned: each clone runs
 * `effort collect` over its planted session logs, hands its store over
 * with `effort copy`, joins the other's with `effort merge`, and reads
 * `effort report`, `effort report --trend --by=device` and
 * `effort dashboard` in text and json.
 *
 * Both machines ran tasks of one plan, so the loop splits by device. Each
 * holds a device record minted with an id and a name of its own, so the
 * labels are known to the letter and owe nothing to this host's name, and
 * each copy is taken before either merge, so neither direction reads what
 * the other left. The labels' rule is held beside it
 * (`report-devices.test.ts`), and what a command records in
 * `device-recording-spawned.test.ts`.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { Dashboard } from '@open-tomato/rafa-effort/effort/dashboard';
import type { EffortReport } from '@open-tomato/rafa-effort/effort/report';
import type { ReportDevice } from '@open-tomato/rafa-effort/effort/report-devices';
import type { TrendReport } from '@open-tomato/rafa-effort/effort/report-trend';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { mintDeviceRecord } from '@open-tomato/rafa/device/record';
import { sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';
import { plantSession, sessionRecord } from './loop-session-fixtures.js';

/** A case, or the shared setup, spawning many commands. */
const CASE_TIMEOUT = 180_000;

const STUB = 'shared-run';
const BRANCH = `feat/${STUB}`;
const PLAN_PATH = `.rafa/plans/PLAN-${STUB}.md`;
const PROJECT_CONFIG = 'version: 1\npr:\n  provider: none\n';

/** The `device.name` both machines start with. */
const SHARED_NAME = 'laptop';

/** How many two-minute task sessions each machine has for the outlier baseline. */
const BASELINE_SESSIONS = 5;

/** One machine: what its device record holds, and when and how long it worked. */
interface Machine {
  /** Opens the id of each of its sessions. */
  readonly key: 'one' | 'other';
  readonly deviceId: string;
  /** The name its device record was minted with. */
  readonly recordName: string;
  readonly baselineDay: string;
  /** The minutes of its one recent session, far over the baseline's two. */
  readonly longMinutes: number;
}

const ONE: Machine = {
  key: 'one',
  deviceId: '1a2b3c4d-0000-4000-8000-000000000001',
  recordName: 'tower',
  baselineDay: '2026-12-10',
  longMinutes: 40,
};

const OTHER: Machine = {
  key: 'other',
  deviceId: '5e6f7a8b-0000-4000-8000-000000000002',
  recordName: 'workbench',
  baselineDay: '2026-12-11',
  longMinutes: 30,
};

/** The two labels of a shared name, and the `devices` cell naming both. */
const ONE_SHARED = 'laptop·1a2b3c4d';
const OTHER_SHARED = 'laptop·5e6f7a8b';
const SHARED_CELL = `2 (${ONE_SHARED}, ${OTHER_SHARED})`;

/** A machine's clone of the fixture repository, under its own HOME. */
interface Clone extends ScratchRepo {
  readonly machine: Machine;
}

interface Pair {
  readonly one: Clone;
  readonly other: Clone;
}

/** The three readings of one clone's store, each in text and json. */
interface Reading {
  readonly report: EffortReport;
  readonly reportText: string;
  readonly trend: TrendReport;
  readonly trendText: string;
  readonly dashboard: Dashboard;
  readonly dashboardText: string;
}

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-device-reports-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** Runs git in `cwd` under the isolated environment of `scratch`. */
function git(scratch: ScratchRepo, cwd: string, ...args: readonly string[]): void {
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      HOME: scratch.home,
      GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
    },
  });
}

/** The fixture repository both machines clone: one commit holding the project config and the plan. */
function plantOrigin(): ScratchRepo {
  const origin = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  plantProjectConfig(origin.repo, PROJECT_CONFIG);
  mkdirSync(join(origin.repo, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(origin.repo, PLAN_PATH), `# Plan: ${STUB}\n\n- [ ] A task\n`);
  git(origin, origin.repo, 'add', '-A');
  git(origin, origin.repo, 'commit', '-q', '-m', 'first');
  return origin;
}

/** Sets `device.name` in the user config of the clone's HOME, or removes it, as a person would. */
function setDeviceName(clone: ScratchRepo, name: string | null): void {
  const device = name === null
    ? ''
    : `device:\n  name: ${name}\n`;
  plantProjectConfig(clone.home, `version: 1\n${device}`);
}

/** Writes the log of one task session of `clone`, `minutes` long from `start`. */
function plantLog(clone: ScratchRepo, sessionId: string, start: string, minutes: number): void {
  const turn = (timestamp: string): unknown => ({
    type: 'assistant',
    timestamp,
    gitBranch: BRANCH,
    entrypoint: 'sdk-cli',
    isSidechain: false,
    message: {
      model: 'claude-opus-5',
      usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
  const lines = [
    { type: 'queue-operation', operation: 'enqueue', content: `Your scoped task is: ${sessionId}` },
    turn(start),
    turn(new Date(Date.parse(start) + minutes * 60_000).toISOString()),
  ];
  const dir = sessionLogDir(clone.repo, clone.home);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
}

/**
 * A clone of `origin` for `machine`: its device record, `device.name` set
 * to the shared name, and the logs of its task sessions.
 */
function plantClone(origin: ScratchRepo, machine: Machine): Clone {
  const scratch = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  rmSync(scratch.repo, { recursive: true });
  git(scratch, tempBase, 'clone', '-q', origin.repo, scratch.repo);
  mintDeviceRecord(scratch.home, { hostname: () => machine.recordName, newId: () => machine.deviceId });
  setDeviceName(scratch, SHARED_NAME);
  for (let index = 0; index < BASELINE_SESSIONS; index += 1) {
    plantLog(scratch, `${machine.key}-base-${String(index)}`, `${machine.baselineDay}T1${String(index)}:00:00.000Z`, 2);
  }
  plantLog(scratch, `${machine.key}-long`, '2026-12-20T10:00:00.000Z', machine.longMinutes);
  return { ...scratch, machine };
}

/** Runs `rafa effort <words>` in `clone`, expecting exit 0. */
function effort(clone: ScratchRepo, ...words: readonly string[]): CapturedRun {
  const run = runRafa(clone, clone.repo, ['effort', ...words]);
  expectExit(run, 0, clone);
  return run;
}

/** The `data` of the result event of `rafa effort <words>` in json mode. */
function resultData<T>(clone: ScratchRepo, ...words: readonly string[]): T {
  const run = effort(clone, ...words, '--output=json');
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: T } | undefined;
  if (result?.data === undefined) throw new Error(`effort ${words.join(' ')} answered no result: ${run.stdout}`);
  return result.data;
}

/** Collects in `clone`, and records its long session as dispatched with a budget, so report json lists it. */
function collect(clone: Clone): void {
  effort(clone, 'collect');
  writeDispatch(clone.repo, {
    sessionId: `${clone.machine.key}-long`,
    planStub: STUB,
    taskLine: 'A long task',
    declaration: { raw: '{budget=2}', agent: null, model: null, effort: null, budget: 2, tools: null },
    flags: [],
  });
}

/** A copy of the store of `clone`, as a machine hands it to another. Answers the file. */
function exportStore(clone: ScratchRepo): string {
  const dir = mkdtempSync(join(tempBase, 'export-'));
  effort(clone, 'copy', `--to=${dir}`);
  return join(dir, 'effort.sqlite');
}

/**
 * Merges the store at `file` into that of `clone`. The backup an earlier
 * merge left is removed first: its name is stamped to the second, and a
 * second merge within that second refuses over it.
 */
function mergeInto(clone: ScratchRepo, file: string): void {
  const storeDir = join(clone.repo, '.rafa', 'effort');
  for (const name of readdirSync(storeDir)) {
    if (name.startsWith('effort.sqlite.before-merge-')) rmSync(join(storeDir, name));
  }
  expect(effort(clone, 'merge', file).stdout).toContain('✅ Merged.');
}

/** Two clones that have each collected and then merged the other's store, copied before either merge. */
function plantMergedPair(): Pair {
  const origin = plantOrigin();
  const pair = { one: plantClone(origin, ONE), other: plantClone(origin, OTHER) };
  collect(pair.one);
  collect(pair.other);
  const fromOne = exportStore(pair.one);
  const fromOther = exportStore(pair.other);
  mergeInto(pair.one, fromOther);
  mergeInto(pair.other, fromOne);
  return pair;
}

/** `one` collects under the name now in effect there, and `other` merges its store. */
function handOver({ one, other }: Pair): void {
  effort(one, 'collect');
  mergeInto(other, exportStore(one));
}

/** The three readings of `clone`, each in text and json. */
function readAll(clone: ScratchRepo): Reading {
  return {
    report: resultData<EffortReport>(clone, 'report'),
    reportText: effort(clone, 'report').stdout,
    trend: resultData<TrendReport>(clone, 'report', '--trend', '--by=device'),
    trendText: effort(clone, 'report', '--trend', '--by=device').stdout,
    dashboard: resultData<Dashboard>(clone, 'dashboard'),
    dashboardText: effort(clone, 'dashboard').stdout,
  };
}

/** The id and names of `device`, and nothing else it carries. */
function deviceFields({ deviceId, deviceName, deviceNames }: ReportDevice): ReportDevice {
  return { deviceId, deviceName, deviceNames };
}

/** Every session a reading's json lists one by one, list by list, each sorted by id. */
function sessionLists({ report, trend, dashboard }: Reading): Record<string, readonly (ReportDevice & { sessionId: string })[]> {
  const sorted = <T extends { sessionId: string }>(sessions: readonly T[]): readonly T[] => [...sessions]
    .sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return {
    budgets: sorted(report.budgets),
    trendOutliers: sorted(trend.trend.outliers.sessions),
    dashboardOutliers: sorted(dashboard.trend.outliers.sessions),
    liveLoops: sorted(dashboard.status.loops),
  };
}

/** What a reading says of devices over the merged rows, leaving out what is this machine's own. */
function mergedDevices(reading: Reading): unknown {
  const { report, trend, dashboard } = reading;
  const { budgets, trendOutliers } = sessionLists(reading);
  return {
    groups: report.groups.map(({ key, devices }) => ({ key, devices })),
    totals: report.totals.devices,
    budgets: budgets!.map((session) => [session.sessionId, deviceFields(session)]),
    outliers: trendOutliers!.map((session) => [session.sessionId, deviceFields(session)]),
    loops: trend.loops.rows.map(({ key, devices, groups }) => ({
      key,
      devices,
      groups: groups?.map((group) => [group.key, group.tasks, group.deviceName, group.deviceNames]),
    })),
    dashboardLoops: dashboard.loops.rows.map(({ key, devices }) => ({ key, devices })),
  };
}

/** The lines of `text` holding `part`. */
function linesWith(text: string, part: string): readonly string[] {
  return text.split('\n').filter((line) => line.includes(part));
}

/** Expects each text reading to name the devices by `cell`: the group and the total, then the one loop in each other. */
function expectCell({ reportText, trendText, dashboardText }: Reading, cell: string): void {
  expect(linesWith(reportText, cell)).toHaveLength(2);
  expect(linesWith(trendText, cell)).toHaveLength(1);
  expect(linesWith(dashboardText, cell)).toHaveLength(1);
}

/** The status widget's line naming this device by `label`. */
function statusLine(label: string): string {
  return `  device ${label}; only the loops running on this device are listed`;
}

/** The device of the report's totals whose id is that of `machine`. */
function totalsDevice({ report }: Reading, machine: Machine): ReportDevice {
  const found = report.totals.devices.find(({ deviceId }) => deviceId === machine.deviceId);
  if (found === undefined) throw new Error(`no device ${machine.deviceId} in the report's totals`);
  return deviceFields(found);
}

/** The json fields of `machine` written by `names`, newest first, its name the newest unless `name` says. */
function device(machine: Machine, names: readonly string[], name: string = names[0]!): ReportDevice {
  return { deviceId: machine.deviceId, deviceName: name, deviceNames: names };
}

describe('two machines of one device.name, merged from either side', () => {
  let pair: Pair;
  let one: Reading;
  let other: Reading;

  beforeAll(() => {
    pair = plantMergedPair();
    // A loop running on each, after the merges, which refuse beside one. This process's pid reads as alive.
    for (const clone of [pair.one, pair.other]) {
      plantSession(clone.repo, sessionRecord({
        sessionId: `${clone.machine.key}-live`, planStub: STUB, plan: PLAN_PATH, branch: BRANCH, pid: process.pid,
      }));
    }
    one = readAll(pair.one);
    other = readAll(pair.other);
  }, CASE_TIMEOUT);

  it('are two devices, each written by its name and the start of its id', () => {
    for (const reading of [one, other]) {
      expectCell(reading, SHARED_CELL);
      expect(reading.report.totals.devices).toEqual([
        { ...device(ONE, [SHARED_NAME]), sessions: BASELINE_SESSIONS + 1 },
        { ...device(OTHER, [SHARED_NAME]), sessions: BASELINE_SESSIONS + 1 },
      ]);
    }
    expect(linesWith(one.dashboardText, statusLine(ONE_SHARED))).toHaveLength(1);
    expect(linesWith(other.dashboardText, statusLine(OTHER_SHARED))).toHaveLength(1);
    expect(deviceFields(one.dashboard.status)).toEqual(device(ONE, [SHARED_NAME]));
    expect(deviceFields(other.dashboard.status)).toEqual(device(OTHER, [SHARED_NAME]));
  });

  it('split the loop both ran into one sub-row each', () => {
    for (const { trend, trendText } of [one, other]) {
      expect(trend.loops.rows.map(({ key, tasks }) => [key, tasks])).toEqual([[STUB, 2 * (BASELINE_SESSIONS + 1)]]);
      expect(trend.loops.rows[0]!.groups?.map((group) => [group.key, group.deviceName, group.tasks])).toEqual([
        [ONE.deviceId, SHARED_NAME, BASELINE_SESSIONS + 1],
        [OTHER.deviceId, SHARED_NAME, BASELINE_SESSIONS + 1],
      ]);
      for (const label of [ONE_SHARED, OTHER_SHARED]) {
        expect(trendText.split('\n').filter((line) => line.startsWith(`  ${label} `))).toHaveLength(1);
      }
    }
  });

  it('give every session the json lists its deviceId and deviceName', () => {
    for (const [reading, own] of [[one, ONE], [other, OTHER]] as const) {
      const lists = sessionLists(reading);

      expect(Object.fromEntries(Object.entries(lists).map(([name, sessions]) => [name, sessions.map(({ sessionId }) => sessionId)])))
        .toEqual({
          budgets: ['one-long', 'other-long'],
          trendOutliers: ['one-long', 'other-long'],
          dashboardOutliers: ['one-long', 'other-long'],
          liveLoops: [`${own.key}-live`],
        });
      for (const session of Object.values(lists).flat()) {
        const ran = session.sessionId.startsWith(`${ONE.key}-`)
          ? ONE
          : OTHER;
        expect(deviceFields(session)).toEqual(device(ran, [SHARED_NAME]));
      }
    }
  });

  it('read the same devices whichever side merged the other', () => {
    expect(mergedDevices(other)).toEqual(mergedDevices(one));
  });
});

describe('a device whose name changes after the merge', () => {
  it('shows its latest name with * after two renames between two collects', () => {
    const pair = plantMergedPair();

    setDeviceName(pair.one, 'desk');
    setDeviceName(pair.one, 'studio');
    handOver(pair);

    for (const reading of [readAll(pair.one), readAll(pair.other)]) {
      expectCell(reading, `2 (${SHARED_NAME}, studio*)`);
      // The name no collect ran under is nowhere.
      expect(totalsDevice(reading, ONE)).toEqual(device(ONE, ['studio', SHARED_NAME]));
      expect(totalsDevice(reading, OTHER)).toEqual(device(OTHER, [SHARED_NAME]));
      for (const session of [...reading.report.budgets, ...reading.trend.trend.outliers.sessions]) {
        const expected = session.sessionId === 'one-long'
          ? 'studio'
          : SHARED_NAME;
        expect(session.deviceName).toBe(expected);
      }
    }
  }, CASE_TIMEOUT);

  it('shows its record\'s name again once device.name is removed', () => {
    const pair = plantMergedPair();
    setDeviceName(pair.one, 'studio');
    handOver(pair);

    // Removed, and nothing collected yet: this machine follows the name in effect, the other what was recorded.
    setDeviceName(pair.one, null);
    const own = readAll(pair.one);
    expectCell(own, `2 (${SHARED_NAME}, tower*)`);
    expect(linesWith(own.dashboardText, statusLine('tower*'))).toHaveLength(1);
    expect(totalsDevice(own, ONE)).toEqual(device(ONE, ['studio', SHARED_NAME], ONE.recordName));
    expectCell(readAll(pair.other), `2 (${SHARED_NAME}, studio*)`);

    // Collected, the record's name is the latest recorded one on both.
    handOver(pair);
    for (const reading of [readAll(pair.one), readAll(pair.other)]) {
      expectCell(reading, `2 (${SHARED_NAME}, tower*)`);
      expect(totalsDevice(reading, ONE)).toEqual(device(ONE, [ONE.recordName, 'studio', SHARED_NAME]));
    }

    // Taken up again after another name, it adds no row: only this machine can tell, by its name in effect.
    setDeviceName(pair.one, 'desk');
    handOver(pair);
    setDeviceName(pair.one, null);
    handOver(pair);
    const again = readAll(pair.one);
    expectCell(again, `2 (${SHARED_NAME}, tower*)`);
    expect(totalsDevice(again, ONE)).toEqual(device(ONE, ['desk', ONE.recordName, 'studio', SHARED_NAME], ONE.recordName));
    expectCell(readAll(pair.other), `2 (desk*, ${SHARED_NAME})`);
  }, CASE_TIMEOUT);
});
