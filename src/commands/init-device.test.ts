/**
 * Tests for the device record `rafa init` mints (`init.ts`), through the
 * command over a planted home, never the real one. What a mint writes is
 * held in `packages/rafa/src/device/record.test.ts`; read here is when
 * `init` mints, what it says, and which files of the home it leaves alone.
 *
 * A case that expects no record is paired with one expecting a record of
 * the same reading, so a reader that found nothing anywhere would fail.
 */
import type { InitResult } from './init.js';
import type { CapturedRun } from '../tests/cli-capture.js';

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { deviceMinted } from '@open-tomato/rafa/device/messages';
import { defaultDeviceName } from '@open-tomato/rafa/device/name';
import { deviceRecordPath, readDeviceRecord } from '@open-tomato/rafa/device/record';

import { userConfigText } from '../project/scaffold.js';
import { dispatchCaptured, eventsOf } from '../tests/cli-capture.js';

import { createInitCommand, DEFAULT_INIT_SEAMS } from './init.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-init-device-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** What every notice holds, whichever device it names. */
const NOTICE_MARK = 'used for effort synchronization';

let home = '';
let repo = '';

beforeEach(() => {
  const base = mkdtempSync(join(tempBase, 'case-'));
  home = join(base, 'home');
  repo = join(base, 'repo');
  mkdirSync(home);
  mkdirSync(repo);
});

/** Runs `rafa init` with `words` in the case's repository and home. */
async function init(...words: readonly string[]): Promise<CapturedRun> {
  const command = createInitCommand({
    ...DEFAULT_INIT_SEAMS,
    cwd: () => repo,
    home: () => home,
    entry: () => join(repo, 'dist', 'cli.js'),
    isTerminal: () => false,
    gitToplevel: () => repo,
    readRemote: () => null,
  });
  return dispatchCaptured(['init', ...words], [], [command], { PATH: join(home, '.rafa', 'bin') });
}

/** Plants `text` as the file `name` of the user scope, and answers its path. */
function plantUserFile(name: string, text: string): string {
  mkdirSync(join(home, '.rafa'), { recursive: true });
  const path = join(home, '.rafa', name);
  writeFileSync(path, text);
  return path;
}

/** The lines of `stdout` naming a device. */
function noticesIn(stdout: string): readonly string[] {
  return stdout.split('\n').filter((line) => line.includes(NOTICE_MARK));
}

/** The names in the user scope, sorted. */
function userScope(): readonly string[] {
  return readdirSync(join(home, '.rafa')).sort((a, b) => a.localeCompare(b));
}

describe('the device record of rafa init', () => {
  it('is minted by the first run, which says the line once, and not again by a second', async () => {
    const first = await init('--yes');
    const record = readDeviceRecord(home);
    const bytes = readFileSync(deviceRecordPath(home), 'utf8');
    const second = await init('--yes');

    expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
    if (record === null) throw new Error('init minted no record');
    expect(record.name).toBe(defaultDeviceName(hostname()));
    expect(noticesIn(first.stdout)).toEqual([deviceMinted(record).summary]);
    expect(second.stdout).not.toMatch(/device name|which device/);
    expect(readFileSync(deviceRecordPath(home), 'utf8')).toBe(bytes);
  });

  it('is minted by a rerun over a project set up before, which still says Nothing changed.', async () => {
    await init('--yes');
    rmSync(deviceRecordPath(home));

    const rerun = await init('--yes');

    expect(noticesIn(rerun.stdout)).toHaveLength(1);
    expect(rerun.stdout).toContain('\nNothing changed.\n');
    expect(existsSync(deviceRecordPath(home))).toBe(true);
  });

  it('is minted with no effort store made for it', async () => {
    await init('--yes');

    expect(readdirSync(join(repo, '.rafa', 'effort'))).toEqual([]);
  });

  it('leaves both user config files byte for byte, naming the device the way they do', async () => {
    const yaml = plantUserFile('config.yaml', '# mine\nversion: 1\ndevice:\n  name: "studio"   # kept\n');
    const module = plantUserFile('rafa.config.ts', 'export default {\n  loop: { maxTasks: 3 },\n};\n');
    const before = [yaml, module].map((path) => readFileSync(path, 'utf8'));

    const run = await init('--yes');

    expect(run.exitCode).toBe(0);
    expect([yaml, module].map((path) => readFileSync(path, 'utf8'))).toEqual(before);
    expect(noticesIn(run.stdout)).toHaveLength(1);
    expect(run.stdout).toContain('device name: studio (');
    expect(readDeviceRecord(home)?.name).toBe(defaultDeviceName(hostname()));
  });

  it('makes no config file of its own: the one init writes is its template, and there is no rafa.config.ts', async () => {
    await init('--yes');

    expect(userScope()).toEqual(['config.yaml', 'device.json', 'instincts']);
    expect(readFileSync(join(home, '.rafa', 'config.yaml'), 'utf8')).toBe(userConfigText());
  });

  it('is minted in json mode ahead of the one result, which ends the output', async () => {
    const first = await init('--yes', '--output=json');
    const second = await init('--yes', '--output=json');

    const types = eventsOf(first.stdout).map((event) => event.type);
    expect(types.filter((type) => type === 'result')).toHaveLength(1);
    expect(types.at(-1)).toBe('result');
    expect(noticesIn(first.stdout)).toHaveLength(1);
    expect(noticesIn(second.stdout)).toEqual([]);
    expect(eventsOf(second.stdout).at(-1)?.type).toBe('result');
    const result = eventsOf(first.stdout).at(-1) as { readonly data?: unknown } | undefined;
    expect((result?.data as InitResult).root).toBe(repo);
  });
});

describe('a device record that fails', () => {
  /** Expects `run` to have set the project up with one warning naming `reason`, and no notice. */
  function expectSetUpWithWarning(run: CapturedRun, reason: string): void {
    expect(run.exitCode).toBe(0);
    expect(existsSync(join(repo, '.rafa', 'config.yaml'))).toBe(true);
    const warnings = run.stdout.split('\n').filter((line) => line.startsWith('warn: ') && line.includes('which device this is'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(reason);
    expect(noticesIn(run.stdout)).toEqual([]);
  }

  it('is a warning when it cannot be read, and the file is left', async () => {
    const path = plantUserFile('device.json', '{ "deviceId": ');

    expectSetUpWithWarning(await init('--yes'), `${path}: the device record is not JSON`);
    expect(readFileSync(path, 'utf8')).toBe('{ "deviceId": ');
  });

  it('is a warning when it cannot be written', async () => {
    mkdirSync(join(home, '.rafa'));
    symlinkSync(join(home, 'nowhere'), deviceRecordPath(home));

    expectSetUpWithWarning(await init('--yes'), 'the device record could not be written');
  });
});

describe('a refused rafa init', () => {
  it.each([
    ['no terminal and no flag', [], 'no terminal to choose a root on'],
    ['a value --board does not take', ['--yes', '--board=later'], '--board takes no value'],
    ['a root that is the home', ['--root=../home'], 'is the home directory'],
  ])('mints nothing and says nothing of a device: %s', async (_what, words, reason) => {
    const run = await init(...words);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(reason);
    expect(`${run.stdout}${run.stderr}`).not.toMatch(/device name|which device/);
    expect(existsSync(deviceRecordPath(home))).toBe(false);
  });

  it('mints nothing over a config it cannot use, and mints once the config is repaired', async () => {
    const path = plantUserFile('config.yaml', 'store: 7\n');

    const refused = await init('--yes');
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain('the config cannot be used');
    expect(existsSync(deviceRecordPath(home))).toBe(false);

    writeFileSync(path, 'version: 1\n');
    expect((await init('--yes')).exitCode).toBe(0);
    expect(existsSync(deviceRecordPath(home))).toBe(true);
  });
});
