/**
 * What `rafa effort collect` records of the device it runs on, spawned as
 * the real binary over a scratch repository with one commit. Its HOME is a
 * planted one, so the device record of the machine running the suite is
 * neither read nor made. The recording itself is tested beside its module
 * (`packages/rafa/src/device/recording.test.ts`); these cases read when
 * the command calls it, with what, and what a refusal leaves.
 *
 * The hub case loads a sync module from the project, whose pull writes the
 * device rows it finds in the store to a file. So the file shows what was
 * stored at the moment the contact ran.
 */
import type { ScratchRepo } from '../../cli-capture.js';

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { defaultDeviceName } from '@open-tomato/rafa/device/name';
import { deviceRecordPath, readDeviceRecord } from '@open-tomato/rafa/device/record';
import { writeLockSection } from '@open-tomato/rafa/project/lock';
import { openSqliteStore } from '@open-tomato/rafa/store';
import { readDeviceNames, readStoreDevices } from '@open-tomato/rafa/store/devices';

import { NOTICE_IDS, writeDismissed } from '../../../notices/notices.js';
import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from '../../cli-capture.js';

/** A case spawning the command more than once. */
const RUN_TIMEOUT = { timeout: 60_000 };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-collect-device-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** What the notice of a mint opens with, and the failure's one line. */
const NOTICE = 'device name: ';
const FAILURE = 'which device this is could not be recorded';

/** A project with one commit and a home whose notices are dismissed, under `config` when it is given. */
function plant(config?: string): ScratchRepo {
  const scratch = plantScratchRepo(tempBase, { trackedConfig: true });
  writeDismissed(scratch.home, NOTICE_IDS);
  if (config !== undefined) plantProjectConfig(scratch.repo, config);
  return scratch;
}

/** Runs `rafa effort collect` over the commits of `scratch`. */
function collect(scratch: ScratchRepo, ...flags: readonly string[]): ReturnType<typeof runRafa> {
  return runRafa(scratch, scratch.repo, ['effort', 'collect', '--no-sessions', ...flags]);
}

/** The lines of `text` holding `part`. */
function linesWith(text: string, part: string): readonly string[] {
  return text.split('\n').filter((line) => line.includes(part));
}

/** Every device row the store of `scratch` holds: each link, and each name. */
function deviceRows(scratch: ScratchRepo): { readonly links: readonly unknown[]; readonly names: readonly string[] } {
  return {
    links: [...readStoreDevices(scratch.repo).values()],
    names: [...readDeviceNames(scratch.repo).values()].flat().map(({ name }) => name),
  };
}

describe('rafa effort collect and the device it runs on', () => {
  it('leaves no record and no store when it is refused', () => {
    const scratch = plant();
    const other = plant();
    writeLockSection(scratch.repo, 'hub', {
      id: '11111111-0000-4000-8000-000000000001',
      project: 'a'.repeat(40),
      adoption: 'required',
    });

    const unadopted = collect(scratch);
    const undated = collect(other, '--since=nope');

    expectExit(unadopted, 1, scratch);
    expect(unadopted.stderr).toContain('rafa hub adopt');
    expectExit(undated, 1, other);
    for (const { home, repo } of [scratch, other]) {
      expect(existsSync(deviceRecordPath(home))).toBe(false);
      expect(existsSync(join(repo, '.rafa', 'effort'))).toBe(false);
    }

    // The control: the same project without the lock records.
    rmSync(join(scratch.repo, 'rafa.lock'));
    expectExit(collect(scratch), 0, scratch);
    expect(existsSync(deviceRecordPath(scratch.home))).toBe(true);
  }, RUN_TIMEOUT);

  it('mints the record and prints the notice once, after the summary, and a second run adds no row and no notice', () => {
    const scratch = plant();

    const first = collect(scratch);

    expectExit(first, 0, scratch);
    const record = readDeviceRecord(scratch.home);
    const recorded = deviceRows(scratch);
    expect(record?.name).toBe(defaultDeviceName(hostname()));
    expect(recorded.links).toEqual([expect.objectContaining({ deviceId: record?.deviceId ?? 'none' })]);
    expect(recorded.names).toEqual([record?.name ?? 'none']);
    const lines = first.stdout.split('\n');
    expect(linesWith(first.stdout, NOTICE)).toHaveLength(1);
    expect(lines.findIndex((line) => line.includes(NOTICE)))
      .toBeGreaterThan(lines.findIndex((line) => line.startsWith('  commits')));

    const second = collect(scratch);

    expectExit(second, 0, scratch);
    expect(second.stdout + second.stderr).not.toContain(NOTICE);
    expect(deviceRows(scratch)).toEqual(recorded);
    expect(readDeviceRecord(scratch.home)).toEqual(record);
  }, RUN_TIMEOUT);

  it('records the name device.name sets in the user scope', () => {
    const scratch = plant();
    plantProjectConfig(scratch.home, 'device:\n  name: studio\n');

    const run = collect(scratch);

    expectExit(run, 0, scratch);
    expect(linesWith(run.stdout, NOTICE)[0]).toContain('device name: studio (');
    expect(deviceRows(scratch).names).toEqual(['studio']);
  }, RUN_TIMEOUT);

  it('ends a json run that mints on its one result', () => {
    const scratch = plant();

    const run = collect(scratch, '--output=json');

    expectExit(run, 0, scratch);
    const events = eventsOf(run.stdout);
    expect(events.filter(({ type }) => type === 'result')).toEqual(events.slice(-1));
    expect(linesWith(run.stdout, NOTICE)).toHaveLength(1);
  }, RUN_TIMEOUT);

  it('warns once and exits 0 when the record cannot be written, with the commits stored', () => {
    const scratch = plant();
    symlinkSync(join(scratch.home, 'nowhere'), deviceRecordPath(scratch.home));

    const run = collect(scratch);

    expectExit(run, 0, scratch);
    expect(linesWith(run.stdout + run.stderr, FAILURE)).toHaveLength(1);
    expect(run.stdout + run.stderr).not.toContain(NOTICE);
    expect(openSqliteStore(scratch.repo).read('commits')).toHaveLength(1);
    expect(deviceRows(scratch)).toEqual({ links: [], names: [] });
  }, RUN_TIMEOUT);

  it('has the device rows in the store before the hub contact runs', () => {
    const scratch = plant(`${JSON.stringify({
      effort: { sync: 'service' },
      hub: { url: 'http://127.0.0.1:9' },
      modules: [{ path: './tools/device-probe' }],
      allowList: ['device-probe'],
    })}\n`);
    const seen = join(scratch.home, 'seen.json');
    plantProbe(scratch.repo, seen);

    const run = collect(scratch);

    expectExit(run, 0, scratch);
    const { deviceId } = readDeviceRecord(scratch.home) ?? {};
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({
      links: [expect.objectContaining({ deviceId })],
      names: [[expect.objectContaining({ deviceId, name: defaultDeviceName(hostname()) })]],
    });
  }, RUN_TIMEOUT);
});

/** Plants the sync module of the hub case under `repo`: its pull writes the store's device rows to `seen`. */
function plantProbe(repo: string, seen: string): void {
  const devices = fileURLToPath(import.meta.resolve('@open-tomato/rafa/store/devices'));
  const dir = join(repo, 'tools', 'device-probe');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'device-probe',
    version: '0.1.0',
    rafa: {
      manifestVersion: 1,
      types: ['sync'],
      provides: { sync: { kind: 'service', entry: './sync.ts' } },
      requires: { rafa: '>=0.1 <1', ports: { sync: 1 } },
    },
  }));
  writeFileSync(join(dir, 'sync.ts'), [
    'import { writeFileSync } from \'node:fs\';',
    `import { readDeviceNames, readStoreDevices } from ${JSON.stringify(devices)};`,
    'export default ({ repoRoot }) => ({',
    '  kind: \'service\',',
    '  push: async () => ({ status: \'pushed\', path: null }),',
    '  pull: async () => {',
    '    const rows = { links: [...readStoreDevices(repoRoot).values()], names: [...readDeviceNames(repoRoot).values()] };',
    `    writeFileSync(${JSON.stringify(seen)}, JSON.stringify(rows));`,
    '    return { status: \'nothing-to-sync\' };',
    '  },',
    '});',
    '',
  ].join('\n'));
}
