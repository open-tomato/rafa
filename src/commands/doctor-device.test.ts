/**
 * Tests for the device reading of `rafa doctor` (`./doctor-device.ts`):
 * the four states over a planted home, never the real one, and what the
 * command prints, answers and exits with for each.
 *
 * The case with no record is paired, under the same dispatch, with ones
 * whose record warns, so a reading that was never wired in would fail
 * there. A record of this machine is the control for one of another host.
 */
import type { DoctorResult } from './doctor-readings.js';
import type { CapturedRun, PlantedProject } from '../tests/cli-capture.js';

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { deviceRecordPath, mintDeviceRecord } from '@open-tomato/rafa/device/record';
import { readHostId } from '@open-tomato/rafa/store/store-identity';
import { SERVE_CLI_VERSION } from '@open-tomato/rafa-inventory/tiers/delivery';

import { dispatchInProject, eventsOf, plantProject } from '../tests/cli-capture.js';

import { otherHostWarning, readDoctorDevice } from './doctor-device.js';
import { createDoctorCommand } from './doctor.js';

const DEVICE_ID = '11111111-2222-4333-8444-555555555555';
const THIS_HOST = 'host-of-this-machine';
const OTHER_HOST = 'host-of-another-machine';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-doctor-dev-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let project: PlantedProject = { root: '', home: '' };

beforeEach(() => {
  project = plantProject(mkdtempSync(join(tempBase, 'case-')), 'pr:\n  provider: none\n');
});

/** Mints the case's record as the machine `hostId` names, and answers its path. */
function plantRecord(hostId: string): string {
  mintDeviceRecord(project.home, { newId: () => DEVICE_ID, hostname: () => 'laptop', hostId: () => hostId });
  return deviceRecordPath(project.home);
}

/** Writes `text` where the case's record goes, and answers its path. */
function plantText(text: string): string {
  const path = deviceRecordPath(project.home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** Runs `rafa doctor` with `words` in the case's project, on the machine {@link THIS_HOST} names. */
async function doctor(...words: readonly string[]): Promise<CapturedRun> {
  const command = createDoctorCommand({
    checks: {},
    deviceHostId: () => THIS_HOST,
    readClaudeVersion: () => Promise.resolve(SERVE_CLI_VERSION),
    inventory: { entry: () => join(project.home, 'runtime', 'cli.js') },
  });
  return dispatchInProject(['doctor', ...words], [], [command], project, { PATH: join(project.home, '.rafa', 'bin') });
}

/** The `data` of the one result event of `run`. */
function dataOf(run: CapturedRun): DoctorResult | undefined {
  const results = eventsOf(run.stdout).filter((event) => event.type === 'result') as { data?: DoctorResult }[];
  expect(results).toHaveLength(1);
  return results[0]?.data;
}

/** The lines of `run` at `warn` in text mode. */
function warningsOf(run: CapturedRun): readonly string[] {
  return `${run.stdout}\n${run.stderr}`.split('\n').filter((line) => line.startsWith('warn: '));
}

describe('readDoctorDevice', () => {
  it('reads no record as none, asks for no host id and makes no file', () => {
    let asked = 0;

    const reading = readDoctorDevice(project.home, {
      deviceHostId: () => {
        asked += 1;
        return THIS_HOST;
      },
    });

    expect(reading).toEqual({ state: 'none', deviceId: null, warning: null });
    expect(asked).toBe(0);
    expect(readdirSync(project.home)).toEqual([]);
  });

  it('reads a record of this machine as ok, and one of another host as other-host', () => {
    const path = plantRecord(THIS_HOST);

    expect(readDoctorDevice(project.home, { deviceHostId: () => THIS_HOST }))
      .toEqual({ state: 'ok', deviceId: DEVICE_ID, warning: null });
    expect(readDoctorDevice(project.home, { deviceHostId: () => OTHER_HOST }))
      .toEqual({ state: 'other-host', deviceId: DEVICE_ID, warning: otherHostWarning(path) });
  });

  it('compares with readHostId when no seam is handed in', () => {
    plantRecord(readHostId());
    expect(readDoctorDevice(project.home).state).toBe('ok');

    rmSync(deviceRecordPath(project.home));
    plantRecord(OTHER_HOST);
    expect(readDoctorDevice(project.home).state).toBe('other-host');
  });

  it('names both causes and the repair for a record of another host', () => {
    const warning = otherHostWarning('/home/someone/.rafa/device.json');

    expect(warning).toContain('~/.rafa/ was copied from another machine');
    expect(warning).toContain('this host was renamed');
    expect(warning).toContain('Delete /home/someone/.rafa/device.json, and the next rafa effort collect mints another');
  });

  it('reads a file that is no record, and a folder in its place, as unreadable, naming the path', () => {
    const path = plantText('{ "deviceId": ');
    const broken = readDoctorDevice(project.home);
    rmSync(path);
    mkdirSync(path);
    const folder = readDoctorDevice(project.home);

    for (const reading of [broken, folder]) {
      expect(reading).toMatchObject({ state: 'unreadable', deviceId: null });
      expect(reading.warning).toStartWith(`rafa doctor: ${path}: `);
    }
  });
});

describe('the device reading of rafa doctor', () => {
  it('prints nothing and makes no file on a machine with no record', async () => {
    const text = await doctor();
    const json = await doctor('--output=json');

    expect([text.exitCode, json.exitCode]).toEqual([0, 0]);
    expect(`${text.stdout}${text.stderr}`).not.toContain('device');
    expect(eventsOf(json.stdout).filter((event) => event.type === 'log')).toEqual([]);
    expect(dataOf(json)?.device).toEqual({ state: 'none', deviceId: null, warning: null });
    expect(existsSync(deviceRecordPath(project.home))).toBe(false);
  });

  it('prints nothing for a record of this machine, and carries it in the json result', async () => {
    plantRecord(THIS_HOST);

    const text = await doctor();
    const json = await doctor('--output=json');

    expect([text.exitCode, json.exitCode]).toEqual([0, 0]);
    expect(warningsOf(text)).toEqual([]);
    expect(dataOf(json)?.device).toEqual({ state: 'ok', deviceId: DEVICE_ID, warning: null });
  });

  it('warns once for a record of another host, exits 0 and leaves the file as it was', async () => {
    const path = plantRecord(OTHER_HOST);
    const bytes = readFileSync(path, 'utf8');
    const warning = otherHostWarning(path);

    const text = await doctor();
    const json = await doctor('--output=json');

    expect([text.exitCode, json.exitCode]).toEqual([0, 0]);
    expect(warningsOf(text)).toEqual([`warn: ${warning}`]);
    expect(eventsOf(json.stdout).filter((event) => event.type === 'log'))
      .toMatchObject([{ level: 'warn', message: warning }]);
    expect(dataOf(json)?.device).toEqual({ state: 'other-host', deviceId: DEVICE_ID, warning });
    expect(readFileSync(path, 'utf8')).toBe(bytes);
  });

  it('warns once for a record that cannot be read, naming the file, and exits 0', async () => {
    const path = plantText('not json');

    const text = await doctor();
    const json = await doctor('--output=json');

    expect([text.exitCode, json.exitCode]).toEqual([0, 0]);
    expect(warningsOf(text)).toHaveLength(1);
    expect(warningsOf(text)[0]).toStartWith(`warn: rafa doctor: ${path}: the device record is not JSON.`);
    expect(dataOf(json)?.device).toMatchObject({ state: 'unreadable', deviceId: null });
    expect(readFileSync(path, 'utf8')).toBe('not json');
  });

  it('still warns when doctor refuses, and the refusal keeps its exit code', async () => {
    const path = plantRecord(OTHER_HOST);

    const run = await doctor('--plan=missing.md');

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Nothing was checked.');
    expect(warningsOf(run)).toEqual([`warn: ${otherHostWarning(path)}`]);
  });
});
