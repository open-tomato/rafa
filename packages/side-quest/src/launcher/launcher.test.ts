/**
 * The launcher under a real pseudo-terminal, with bash fixtures from
 * `src/testdata/` as the quests. Nothing here is faked, so the waits are
 * real: each polls for what it expects and fails after {@link PATIENCE_MS}.
 */
import type { LaunchRequest, QuestProcess } from './launcher.js';
import type { QuestEvent } from '../contract/events.js';

import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { MAX_EVENT_LINE_BYTES } from '../contract/events.js';

import { createBunLauncher } from './launcher.js';

const TESTDATA = join(import.meta.dir, '..', 'testdata');
const PATIENCE_MS = 3_000;
const POLL_MS = 10;
/** Longer than a fixture of one line takes to start and exit. */
const BUSY_MS = 200;

/** What a launch gave so far. */
interface Launched {
  readonly quest: QuestProcess;
  readonly events: readonly QuestEvent[];
  readonly output: () => string;
  readonly closed: () => number;
}

/** The quests of the running test, hung up after it. */
let launched: readonly QuestProcess[] = [];

afterEach(async () => {
  const quests = launched;
  launched = [];
  quests.forEach((quest) => quest.hangUp());
  await Promise.all(quests.map((quest) => quest.exited));
});

/** Polls until the check holds, and fails when it does not in time. */
async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + PATIENCE_MS;
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`not so after ${PATIENCE_MS} ms: ${check.toString()}`);
    await Bun.sleep(POLL_MS);
  }
}

/** This process's environment, without the variable the launcher adds. */
function hostEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env)
    .flatMap(([name, value]) => value === undefined || name === 'SIDE_QUEST_PROTOCOL'
      ? []
      : [[name, value]]));
}

function launch(command: readonly string[], request: Partial<LaunchRequest> = {}): Launched {
  const events: QuestEvent[] = [];
  const decoder = new TextDecoder();
  let output = '';
  let closed = 0;
  const quest = createBunLauncher().launch({ command, cols: 80, rows: 24, env: hostEnv(), ...request }, {
    onOutput: (bytes) => { output += decoder.decode(bytes, { stream: true }); },
    onEvent: (event) => { events.push(event); },
    onPipesClosed: () => { closed += 1; },
  });
  launched = [...launched, quest];
  return { quest, events, output: () => output, closed: () => closed };
}

function launchFixture(name: string, options: { readonly printEnv?: string } = {}): Launched {
  return launch(['bash', join(TESTDATA, name)], options.printEnv === undefined
    ? {}
    : { env: { ...hostEnv(), PRINT_ENV: options.printEnv } });
}

describe('createBunLauncher', () => {
  test('a contract quest sees a terminal, says ready, and receives events', async () => {
    const { output, events, quest } = launchFixture('contract-quest.sh');
    await until(() => events.length === 1);
    expect(events[0]).toEqual({ event: 'ready', protocol: 1 });
    await until(() => output().includes('tty:yes'));
    quest.send({ event: 'pause', run: 'r', reason: 'x', inMs: 10 });
    await until(() => output().includes('got:{"event":"pause"'));
    quest.send({ event: 'stop', graceMs: 1 });
    expect(await quest.exited).toBe(0);
    expect(events.at(-1)).toMatchObject({ event: 'result', type: 'fixture.done', outcome: 'stopped' });
  });

  test('the quest is told the protocol through its environment', async () => {
    const { output } = launchFixture('contract-quest.sh', { printEnv: 'SIDE_QUEST_PROTOCOL' });
    await until(() => output().includes('SIDE_QUEST_PROTOCOL=1'));
  });

  test('the quest starts in the window and the folder the request names', async () => {
    const { output, quest } = launch(['bash', '-c', 'stty size; pwd -P'], { cols: 91, rows: 17, cwd: '/' });
    expect(await quest.exited).toBe(0);
    expect(output()).toBe('17 91\r\n/\r\n');
  });

  test('keys reach the quest as its terminal\'s input', async () => {
    const { output, quest } = launch(['bash', '-c', 'read -r line; echo "read:$line"']);
    quest.write('one ');
    quest.write(new TextEncoder().encode('two\r'));
    await until(() => output().includes('read:one two'));
  });

  test('a resize reaches a plain program', async () => {
    const { output, quest } = launchFixture('plain-quest.sh');
    await until(() => output().includes('plain'));
    quest.resize(100, 30);
    await until(() => output().includes('size:30 100'));
    quest.hangUp();
    await quest.exited;
  });

  test('the pipes closing is reported once, and a late send does not throw', async () => {
    const { quest, closed } = launchFixture('contract-quest.sh');
    quest.hangUp();
    await quest.exited;
    await until(() => closed() === 1);
    expect(() => quest.send({ event: 'resume', run: 'r' })).not.toThrow();
  });

  test('every call on a quest that is gone does nothing', async () => {
    const { quest, closed } = launch(['bash', '-c', 'exit 7']);
    expect(await quest.exited).toBe(7);
    expect(() => {
      quest.write('x');
      quest.resize(100, 30);
      quest.send({ event: 'resume', run: 'r' });
      quest.hangUp();
    }).not.toThrow();
    expect(closed()).toBe(1);
  });

  test('a send to a running quest that closed its pipe does not throw', async () => {
    const { quest, events } = launch(['bash', '-c', 'exec 4<&-; echo \'{"event":"state","state":"busy"}\' >&3; read -r line; exit 5']);
    await until(() => events.length === 1);
    expect(() => {
      quest.send({ event: 'resume', run: 'r' });
      quest.send({ event: 'resume', run: 'r' });
    }).not.toThrow();
    quest.write('\r');
    expect(await quest.exited).toBe(5);
  });

  test('a quest that closes its event pipe and runs on is reported closed at that time', async () => {
    const { quest, closed } = launch(['bash', '-c', 'exec 3>&-; read -r line; exit 6']);
    await until(() => closed() === 1);
    quest.write('\r');
    expect(await quest.exited).toBe(6);
    expect(closed()).toBe(1);
  });

  test.each([
    ['that fits the pipe', 10],
    ['larger than the pipe', 20_000],
  ])('a result %s, written right before the exit, is delivered before exited resolves', async (_size, letters) => {
    const result: QuestEvent = { event: 'result', type: 't', typeVersion: 1, outcome: 'done', summary: 'é'.repeat(letters), data: {} };
    const { quest, events, output, closed } = launch(['bash', '-c', 'printf "%s\\n" "$LINE" >&3; echo bye'], { env: { ...hostEnv(), LINE: JSON.stringify(result) } });
    // The host is busy meanwhile, so a small result and the exit wait for it together.
    Bun.sleepSync(BUSY_MS);
    expect(await quest.exited).toBe(0);
    expect(events).toEqual([result]);
    expect(output()).toBe('bye\r\n');
    expect(closed()).toBe(1);
  });

  test('events a quest never reads are dropped at its exit, with no error', async () => {
    const errors: unknown[] = [];
    const note = (error: unknown): void => { errors.push(error); };
    process.on('unhandledRejection', note);
    const { quest } = launch(['bash', '-c', 'read -r line; exit 3']);
    const message = { name: 'n', data: {}, summary: 'x'.repeat(10_000) };
    Array.from({ length: 100 }).forEach(() => quest.send({ event: 'status', run: 'r', message }));
    quest.write('\r');
    expect(await quest.exited).toBe(3);
    await Bun.sleep(POLL_MS);
    process.off('unhandledRejection', note);
    expect(errors).toEqual([]);
  });

  test.each([
    ['is silent', 'sleep 5'],
    ['floods them', 'yes >&3'],
  ])('a process the quest left behind that holds its pipes and %s does not hold up exited', async (_what, left) => {
    const { quest, events, closed, output } = launch(['bash', '-c', `trap "" HUP; echo '{"event":"ready","protocol":1}' >&3; ${left} & echo "left:$!"`]);
    const code = await Promise.race([quest.exited, Bun.sleep(PATIENCE_MS).then(() => 'held up')]);
    const pid = Number(output().match(/left:(\d+)/)?.[1]);
    // A missing number would signal this process's own group.
    expect(pid).toBeGreaterThan(1);
    // The control: signal 0 throws when no such process is there to hold the pipe.
    expect(process.kill(pid, 0)).toBe(true);
    process.kill(pid, 'SIGKILL');
    expect(code).toBe(0);
    expect(events).toEqual([{ event: 'ready', protocol: 1 }]);
    expect(closed()).toBe(1);
  });

  test('the program is found on the PATH of the request, or from its folder', async () => {
    const onPath = launch(['contract-quest.sh'], { env: { ...hostEnv(), PATH: `${TESTDATA}:${process.env.PATH ?? ''}` } });
    await until(() => onPath.events.length === 1);
    const inFolder = launch(['./contract-quest.sh'], { cwd: TESTDATA });
    await until(() => inFolder.events.length === 1);
  });

  test('the arguments reach the quest as they are', async () => {
    const args = ['a b', '$HOME', '', '*', '\'"'];
    const { quest, output } = launch(['bash', '-c', 'printf "[%s]" "$@"', 'name', ...args]);
    expect(await quest.exited).toBe(0);
    expect(output()).toBe(args.map((arg) => `[${arg}]`).join(''));
  });

  test('the first line a quest reads is the first event sent', async () => {
    const { quest, output } = launch(['bash', '-c', 'IFS= read -r line <&4; echo "first:$line"']);
    quest.send({ event: 'resume', run: 'r' });
    await quest.exited;
    expect(output()).toBe('first:{"event":"resume","run":"r"}\r\n');
  });

  test.each([
    ['is not there', ['no-such-quest']],
    ['is empty', []],
  ])('a command that %s throws', (_what, command) => {
    expect(() => launch(command)).toThrow('No program to start the quest with');
  });
});

describe('createBunLauncher with a hostile quest', () => {
  const wholeResult = '{"event":"result","type":"fixture.done","typeVersion":1,"outcome":"done","summary":"","data":{}}';

  test.each([
    ['inside its JSON', wholeResult.slice(0, wholeResult.indexOf('ome"'))],
    // Only the newline is missing, so a host that read the tail at the pipe's end would deliver it.
    ['right before its newline', wholeResult],
  ])('one that exits in the middle of an event line, cut %s, gives no event for that line', async (_where, cutLine) => {
    const { quest, events, output, closed } = launch(
      ['bash', join(TESTDATA, 'cut-off-quest.sh')],
      { env: { ...hostEnv(), CUT_LINE: cutLine } },
    );
    expect(await quest.exited).toBe(9);
    expect(output()).toBe('cut-off\r\n');
    expect(events).toEqual([{ event: 'ready', protocol: 1 }]);
    expect(closed()).toBe(1);
  });

  test('one that says busy and never idle runs on past a stop, until it is hung up', async () => {
    const { quest, events, output, closed } = launchFixture('busy-quest.sh');
    let gone = false;
    void quest.exited.then(() => { gone = true; });
    await until(() => events.length === 2);
    quest.send({ event: 'stop', graceMs: 1 });
    quest.send({ event: 'close', graceMs: 1 });
    await until(() => output().includes('got:{"event":"close"'));
    await Bun.sleep(BUSY_MS);
    expect(gone).toBe(false);
    expect(closed()).toBe(0);

    quest.hangUp();
    expect(await quest.exited).not.toBe(0);
    expect(events).toEqual([{ event: 'ready', protocol: 1 }, { event: 'state', state: 'busy' }]);
    expect(closed()).toBe(1);
  });

  test.each([
    ['drops a line over the cap and delivers the event after it', MAX_EVENT_LINE_BYTES * 4, ['state']],
    // The control: the same line under the cap is an event like any other.
    ['delivers the same line when it is under the cap', 10, ['result', 'state']],
  ])('one that floods its event pipe: the launcher %s', async (_what, letters, delivered) => {
    const { quest, events, output, closed } = launch(
      ['bash', join(TESTDATA, 'flood-quest.sh')],
      { env: { ...hostEnv(), FLOOD_BYTES: String(letters) } },
    );
    expect(await quest.exited).toBe(0);
    expect(output()).toBe('flooded\r\n');
    expect(events.map((event): string => event.event)).toEqual(delivered);
    expect(events.at(-1)).toEqual({ event: 'state', state: 'idle' });
    expect(closed()).toBe(1);
  });
});
