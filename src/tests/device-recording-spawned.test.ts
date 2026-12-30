/**
 * The device record and the store's device rows across commands, each
 * spawned as `bun src/rafa.ts` in a fixture repository with one commit,
 * under a scratch HOME. What one command does is held beside it
 * (`src/commands/init-device.test.ts`,
 * `packages/rafa/src/device/recording.test.ts`,
 * `loop-start-device-spawned.test.ts`); these cases read what a sequence
 * of commands leaves, with `device.name` renamed or the record deleted
 * between them.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import { defaultDeviceName } from '@open-tomato/rafa/device/name';
import { DEVICE_FILE, deviceRecordPath, readDeviceRecord } from '@open-tomato/rafa/device/record';
import { readStoreDevices } from '@open-tomato/rafa/store/devices';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

/** A case spawning several commands. */
const CASE_TIMEOUT = { timeout: 120_000 };

/** What the notice of a mint holds, whichever device it names. */
const NOTICE_MARK = 'used for effort synchronization';

const COLLECT = ['effort', 'collect', '--no-sessions'];

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-device-recording-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/**
 * A repository with one commit, so its store gets an id, with its own
 * empty HOME. It is a rafa project unless `project` is false.
 */
function plant(project = true): ScratchRepo {
  const scratch = plantScratchRepo(tempBase, { project, gitOnlyPath: true });
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'first'], {
    cwd: scratch.repo,
    stdio: 'pipe',
    env: { ...process.env, HOME: scratch.home, GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
  });
  return scratch;
}

/** Runs `words` in the repository of `scratch`, expecting exit 0. */
function run(scratch: ScratchRepo, words: readonly string[]): CapturedRun {
  const result = runRafa(scratch, scratch.repo, words);
  expectExit(result, 0, scratch);
  return result;
}

/** Sets `device.name` in the user config of the scratch HOME, as a person would. */
function rename(scratch: ScratchRepo, name: string): void {
  plantProjectConfig(scratch.home, `version: 1\ndevice:\n  name: ${name}\n`);
}

/** The lines of `runs`, on either stream, holding the notice of a mint. */
function notices(...runs: readonly CapturedRun[]): readonly string[] {
  return runs
    .flatMap(({ stdout, stderr }) => `${stdout}\n${stderr}`.split('\n'))
    .filter((line) => line.includes(NOTICE_MARK));
}

/** The id of the record under the scratch HOME. Throws when there is none. */
function deviceIdOf(scratch: ScratchRepo): string {
  const record = readDeviceRecord(scratch.home);
  if (record === null) throw new Error(`no device record under ${scratch.home}`);
  return record.deviceId;
}

/** Every row of `sql` over the store of `scratch`. */
function rows<Row>(scratch: ScratchRepo, sql: string): readonly Row[] {
  const db = new Database(sqliteStorePath(scratch.repo), { readonly: true });
  try {
    return db.query<Row, []>(sql).all();
  } finally {
    db.close();
  }
}

/** The name of every `devices` row, in append order. */
function names(scratch: ScratchRepo): readonly string[] {
  return rows<{ name: string }>(scratch, 'SELECT name FROM devices ORDER BY seq').map(({ name }) => name);
}

/** The device of every `store_devices` row, in append order. */
function links(scratch: ScratchRepo): readonly string[] {
  return rows<{ id: string }>(scratch, 'SELECT device_id AS id FROM store_devices ORDER BY seq').map(({ id }) => id);
}

/** The device the store of `scratch` reads as being on now. */
function currentDeviceIds(scratch: ScratchRepo): readonly string[] {
  return [...readStoreDevices(scratch.repo).values()].map(({ deviceId }) => deviceId);
}

/** The bytes of the store's file. */
function storeBytes(scratch: ScratchRepo): Buffer {
  return readFileSync(sqliteStorePath(scratch.repo));
}

/** Every file called `device.json` under `dir`, links not followed. */
function recordsUnder(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return recordsUnder(path);
    return entry.name === DEVICE_FILE
      ? [path]
      : [];
  });
}

describe('the device recording across commands', () => {
  it('rafa init then rafa effort collect share one record and print the notice once', () => {
    const scratch = plant(false);

    const init = run(scratch, ['init', '--yes']);
    const minted = readDeviceRecord(scratch.home);
    const collect = run(scratch, COLLECT);

    const id = deviceIdOf(scratch);
    expect(readDeviceRecord(scratch.home)).toEqual(minted);
    expect(notices(init)).toHaveLength(1);
    expect(notices(collect)).toEqual([]);
    expect(links(scratch)).toEqual([id]);
    expect(names(scratch)).toEqual([defaultDeviceName(hostname()) ?? 'none']);
  }, CASE_TIMEOUT);

  it('a rename followed by no recording leaves the store file unchanged', () => {
    const scratch = plant();
    run(scratch, COLLECT);
    const before = storeBytes(scratch);
    const recorded = names(scratch);

    rename(scratch, 'studio');
    run(scratch, ['effort', 'report']);
    run(scratch, ['init', '--yes']);

    expect(storeBytes(scratch).equals(before)).toBe(true);
    expect(names(scratch)).toEqual(recorded);
  }, CASE_TIMEOUT);

  it('one collect after a rename adds one devices row, and no notice', () => {
    const scratch = plant();
    run(scratch, COLLECT);
    const [first] = names(scratch);
    const id = deviceIdOf(scratch);

    rename(scratch, 'studio');
    const collect = run(scratch, COLLECT);

    expect(names(scratch)).toEqual([first!, 'studio']);
    expect(links(scratch)).toEqual([id]);
    expect(deviceIdOf(scratch)).toBe(id);
    expect(notices(collect)).toEqual([]);
  }, CASE_TIMEOUT);

  it('two renames between two collects add only the last name', () => {
    const scratch = plant();
    run(scratch, COLLECT);
    const [first] = names(scratch);

    rename(scratch, 'studio');
    rename(scratch, 'bench');
    run(scratch, COLLECT);

    expect(names(scratch)).toEqual([first!, 'bench']);
  }, CASE_TIMEOUT);

  it('a collect after the record is deleted links the store to the new device id', () => {
    const scratch = plant();
    run(scratch, COLLECT);
    const oldId = deviceIdOf(scratch);

    rmSync(deviceRecordPath(scratch.home));
    const collect = run(scratch, COLLECT);

    const newId = deviceIdOf(scratch);
    expect(newId).not.toBe(oldId);
    expect(links(scratch)).toEqual([oldId, newId]);
    expect(currentDeviceIds(scratch)).toEqual([newId]);
    expect(notices(collect)).toHaveLength(1);
  }, CASE_TIMEOUT);

  it('leaves a record in the HOME of its run and nowhere else', () => {
    const one = plant(false);
    const other = plant();
    const scratchRoot = (scratch: ScratchRepo): string => dirname(scratch.home);

    run(one, ['init', '--yes']);
    run(one, COLLECT);

    expect(recordsUnder(scratchRoot(one))).toEqual([deviceRecordPath(one.home)]);
    expect(existsSync(deviceRecordPath(other.home))).toBe(false);
    expect(recordsUnder(scratchRoot(other))).toEqual([]);

    run(other, COLLECT);

    expect(recordsUnder(scratchRoot(other))).toEqual([deviceRecordPath(other.home)]);
    expect(deviceIdOf(other)).not.toBe(deviceIdOf(one));
  }, CASE_TIMEOUT);
});
