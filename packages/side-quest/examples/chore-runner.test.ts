/**
 * The chore runner under the real launcher, started through the package's
 * `side-quest-chore` bin line. The commands are `sh -c` stand-ins, never a
 * package manager.
 */
import type { RealQuest } from '../src/testdata/real-quest.js';

import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import manifest from '../package.json';
import { hangUpRealQuests, launchRealQuest, until } from '../src/testdata/real-quest.js';

const RUNNER = join(import.meta.dir, '..', manifest.bin['side-quest-chore']);
const USAGE = 'usage: side-quest-chore -- <command...>';

afterEach(hangUpRealQuests);

function launchRunner(command: readonly string[]): RealQuest {
  return launchRealQuest([RUNNER, '--', ...command]);
}

/** The events by name, a state by the state it says. */
function names({ events }: RealQuest): readonly string[] {
  return events.map((event) => event.event === 'state'
    ? event.state
    : event.event);
}

describe('the chore runner in a seat', () => {
  test('reports ready, busy, idle and a done result, and the output is on the terminal', async () => {
    const command = ['sh', '-c', 'echo updated 3 packages'];
    const runner = launchRunner(command);
    expect(await runner.quest.exited).toBe(0);
    expect(names(runner)).toEqual(['ready', 'busy', 'idle', 'result']);
    expect(runner.events.at(-1)).toEqual({ event: 'result', type: 'chore.done', typeVersion: 1, outcome: 'done', summary: 'exit 0', data: { exitCode: 0, command } });
    expect(runner.output()).toContain('updated 3 packages');
  });

  test('a failing command gives a failed result and its exit code', async () => {
    const { events, quest } = launchRunner(['sh', '-c', 'exit 7']);
    expect(await quest.exited).toBe(7);
    expect(events.at(-1)).toMatchObject({ outcome: 'failed', summary: 'exit 7', data: { exitCode: 7 } });
  });

  test.each(['stop', 'close'] as const)('%s during the command hangs it up and reports stopped', async (event) => {
    const runner = launchRunner(['sh', '-c', 'echo on; exec sleep 30']);
    await until(() => runner.output().includes('on'));
    expect(names(runner)).toEqual(['ready', 'busy']);
    runner.quest.send({ event, graceMs: 1_000 });
    // 128 and the number of SIGHUP, as a shell counts it.
    expect(await runner.quest.exited).toBe(129);
    expect(names(runner)).toEqual(['ready', 'busy', 'idle', 'result']);
    expect(runner.events.at(-1)).toMatchObject({ event: 'result', outcome: 'stopped', summary: 'exit 129' });
  });

  test('a command that saves and exits well at the hang-up is reported stopped with its own code', async () => {
    const { events, quest, output } = launchRunner(['sh', '-c', 'trap "echo saved; exit 0" HUP; echo on; while :; do sleep 0.05; done']);
    await until(() => output().includes('on'));
    quest.send({ event: 'stop', graceMs: 1_000 });
    expect(await quest.exited).toBe(0);
    expect(output()).toContain('saved');
    expect(events.at(-1)).toMatchObject({ outcome: 'stopped', summary: 'exit 0' });
  });

  test('an event that is no request to end leaves the command alone', async () => {
    const { events, quest, output } = launchRunner(['sh', '-c', 'echo on; read -r line; echo "read:$line"']);
    await until(() => output().includes('on'));
    quest.send({ event: 'pause', run: 'r', reason: 'x', inMs: 10 });
    quest.write('typed\r');
    expect(await quest.exited).toBe(0);
    expect(output()).toContain('read:typed');
    expect(events.at(-1)).toMatchObject({ outcome: 'done' });
  });

  test('Ctrl+C ends the command, and the runner stays to report it', async () => {
    const { events, quest, output } = launchRunner(['sh', '-c', 'echo on; exec sleep 30']);
    await until(() => output().includes('on'));
    quest.write('\x03');
    expect(await quest.exited).toBe(130);
    expect(events.at(-1)).toMatchObject({ outcome: 'failed', summary: 'exit 130' });
  });

  test('the command gets its arguments as they are, and is not told of a seat', async () => {
    const { quest, output } = launchRunner(['sh', '-c', 'printf "[%s]" "${SIDE_QUEST_PROTOCOL-unset}" "$@"', 'sh', 'a b', '--', '$HOME']);
    expect(await quest.exited).toBe(0);
    expect(output()).toBe('[unset][a b][--][$HOME]');
  });

  test('a program that is not there gives a failed result and says so', async () => {
    const runner = launchRunner(['no-such-program']);
    expect(await runner.quest.exited).toBe(127);
    expect(names(runner)).toEqual(['ready', 'busy', 'idle', 'result']);
    expect(runner.events.at(-1)).toMatchObject({ outcome: 'failed', summary: 'exit 127' });
    expect(runner.output()).toContain('no-such-program');
  });

  test.each([
    ['nothing at all', []],
    ['nothing after the --', ['--']],
    ['an option in place of the command', ['--help']],
    ['an option after the --', ['--', '--help']],
  ])('%s prints the usage and exits 2, with no event', async (_what, args) => {
    const { quest, events, output } = launchRealQuest([RUNNER, ...args]);
    expect(await quest.exited).toBe(2);
    expect(output()).toBe(`${USAGE}\r\n`);
    expect(events).toEqual([]);
  });
});

describe('the chore runner outside a seat', () => {
  const runAlone = (args: readonly string[], protocol?: string): ReturnType<typeof Bun.spawnSync> => Bun.spawnSync([RUNNER, ...args], { env: { ...process.env, SIDE_QUEST_PROTOCOL: protocol } });

  test('runs the command and exits with its code', () => {
    const { exitCode, stdout } = runAlone(['--', 'sh', '-c', 'echo ran; exit 7']);
    expect(exitCode).toBe(7);
    expect(String(stdout)).toBe('ran\n');
  });

  test('runs the command when it inherited the protocol from a quest, and no pipes', () => {
    const { exitCode, stdout, stderr } = runAlone(['--', 'sh', '-c', 'echo ran; exit 7'], '1');
    expect(exitCode).toBe(7);
    expect(String(stdout)).toBe('ran\n');
    expect(String(stderr)).toBe('');
  });

  test('prints the usage on its error output', () => {
    const { exitCode, stdout, stderr } = runAlone([]);
    expect(exitCode).toBe(2);
    expect(String(stdout)).toBe('');
    expect(String(stderr)).toBe(`${USAGE}\n`);
  });
});
