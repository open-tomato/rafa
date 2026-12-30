/**
 * What `rafa loop start` records of the device it runs on, spawned as
 * `bun src/rafa.ts loop start` in scratch repositories, each under a
 * scratch HOME with no device record. The recording itself is tested
 * beside its module (`packages/rafa/src/device/recording.test.ts`); these
 * cases read when the loop calls it, with what, and what a refused run
 * leaves. A run refused for a missing hub adoption is held in
 * `loop-start-adoption-spawned.test.ts`, over the clones it plants.
 */
import type { CapturedRun } from './cli-capture.js';
import type { Planting, Scratch } from './loop-scratch.js';

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { defaultDeviceName } from '@open-tomato/rafa/device/name';
import { deviceRecordPath, readDeviceRecord } from '@open-tomato/rafa/device/record';
import { readDeviceNames, readStoreDevices } from '@open-tomato/rafa/store/devices';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { expectExit, plantProjectConfig } from './cli-capture.js';
import { PLAN_FLAG, PLAN_OPEN, runLoopStart, scratchPlanter, SESSION_FLAGS, STUB } from './loop-scratch.js';

/** A case spawning the loop more than once. */
const CASE_TIMEOUT = { timeout: 90_000 };

/** What the notice of a mint opens with, and the failure's one line. */
const NOTICE = 'device name: ';
const FAILURE = 'which device this is could not be recorded';

const planter = scratchPlanter('rafa-loop-start-device-');
afterAll(planter.remove);

/**
 * A repository on a plan branch with one open task, less what `changes`
 * names. Its stand-in `claude` lists the scratch HOME's `.rafa/` in the
 * call log, so the log shows what was there when the first session ran.
 */
function plant(changes: Partial<Planting> = {}): Scratch {
  return planter.plant({
    branch: `feat/${STUB}`,
    plan: PLAN_OPEN,
    claudeBody: ({ callLog }) => [
      'while read -r _line; do :; done',
      `/bin/ls "$HOME/.rafa" >> '${callLog}'`,
      'exit 3',
    ],
    ...changes,
  });
}

/** Runs the loop over the plan of `scratch`. */
function start(scratch: Scratch, ...flags: readonly string[]): CapturedRun {
  return runLoopStart(scratch, 'text', [...SESSION_FLAGS, ...flags]);
}

/** The lines of `run`, on either stream, holding `part`. */
function linesWith(run: CapturedRun, part: string): readonly string[] {
  return `${run.stdout}\n${run.stderr}`.split('\n').filter((line) => line.includes(part));
}

/** Every device row the store under `root` holds: the device of each link, and each name. */
function deviceRows(root: string): { readonly links: readonly string[]; readonly names: readonly string[] } {
  return {
    links: [...readStoreDevices(root).values()].map(({ deviceId }) => deviceId),
    names: [...readDeviceNames(root).values()].flat().map(({ name }) => name),
  };
}

/** Expects `scratch` to hold no device record, no store and no session call. */
function expectNothingLeft(scratch: Scratch): void {
  expect(existsSync(deviceRecordPath(scratch.home))).toBe(false);
  expect(existsSync(join(scratch.repo, '.rafa', 'effort'))).toBe(false);
  expect(existsSync(scratch.callLog)).toBe(false);
}

describe('rafa loop start and the device it runs on', () => {
  it('leaves no record when the branch guard refuses it, and records when that guard is waived', () => {
    const scratch = plant({ branch: 'main' });

    const refused = start(scratch);

    expectExit(refused, 1, { ...scratch });
    expect(refused.stderr).toContain('--any-branch');
    expect(linesWith(refused, NOTICE)).toEqual([]);
    expectNothingLeft(scratch);

    // The control: the same repository, past the guard.
    expectExit(start(scratch, '--any-branch'), 0, { ...scratch });
    expect(deviceRows(scratch.repo).links).toEqual([readDeviceRecord(scratch.home)?.deviceId ?? 'none']);
  }, CASE_TIMEOUT);

  it('leaves no record when the preflight refuses it', () => {
    const scratch = plant({ plan: `# Plan: ${STUB}\n\n- [ ] A task  {agent=no-such-agent}\n` });

    const refused = start(scratch);

    expectExit(refused, 1, { ...scratch });
    expect(refused.stderr).toContain('no-such-agent');
    expect(linesWith(refused, NOTICE)).toEqual([]);
    expect(existsSync(deviceRecordPath(scratch.home))).toBe(false);
  }, CASE_TIMEOUT);

  it('records before the first session and says the notice once, and a second run adds no row and no notice', () => {
    const scratch = plant();

    const first = start(scratch);

    expectExit(first, 0, { ...scratch });
    const record = readDeviceRecord(scratch.home);
    const recorded = deviceRows(scratch.repo);
    expect(record?.name).toBe(defaultDeviceName(hostname()));
    expect(recorded).toEqual({ links: [record?.deviceId ?? 'none'], names: [record?.name ?? 'none'] });
    expect(linesWith(first, NOTICE)).toHaveLength(1);
    expect(readFileSync(scratch.callLog, 'utf8').split('\n')).toContain('device.json');

    const second = start(scratch);

    expectExit(second, 0, { ...scratch });
    expect(linesWith(second, NOTICE)).toEqual([]);
    expect(deviceRows(scratch.repo)).toEqual(recorded);
    expect(readDeviceRecord(scratch.home)).toEqual(record);
  }, CASE_TIMEOUT);

  it('records the name device.name sets in the user scope', () => {
    const scratch = plant();
    plantProjectConfig(scratch.home, 'device:\n  name: studio\n');

    const run = start(scratch);

    expectExit(run, 0, { ...scratch });
    expect(linesWith(run, NOTICE)[0]).toContain('device name: studio (');
    expect(deviceRows(scratch.repo).names).toEqual(['studio']);
  }, CASE_TIMEOUT);

  it('warns once and runs its session when the record cannot be written', () => {
    const scratch = plant();
    symlinkSync(join(scratch.home, 'nowhere'), deviceRecordPath(scratch.home));

    const run = start(scratch);

    expectExit(run, 0, { ...scratch });
    expect(linesWith(run, FAILURE)).toHaveLength(1);
    expect(existsSync(scratch.callLog)).toBe(true);
    expect(deviceRows(scratch.repo)).toEqual({ links: [], names: [] });
  }, CASE_TIMEOUT);

  it('records into the main checkout\'s store when it is started in a linked worktree', () => {
    const scratch = plant({ branch: 'main' });
    const worktree = join(dirname(scratch.repo), 'linked');
    execFileSync('git', ['worktree', 'add', '-q', '-b', `feat/${STUB}`, worktree], {
      cwd: scratch.repo,
      stdio: 'pipe',
      env: { ...process.env, HOME: scratch.home, GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
    });
    const plan = PLAN_FLAG.slice('--plan='.length);
    mkdirSync(dirname(join(worktree, plan)));
    copyFileSync(join(scratch.repo, plan), join(worktree, plan));

    const run = start({ ...scratch, repo: worktree });

    expectExit(run, 0, { ...scratch });
    expect(existsSync(scratch.callLog)).toBe(true);
    expect(deviceRows(scratch.repo).links).toEqual([readDeviceRecord(scratch.home)?.deviceId ?? 'none']);
    expect(existsSync(join(worktree, '.rafa'))).toBe(false);
  }, CASE_TIMEOUT);
});
