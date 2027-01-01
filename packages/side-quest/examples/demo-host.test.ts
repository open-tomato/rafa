/**
 * The demo host on the fakes and a fake clock, then its program with piped
 * output, where the seat draws nothing and the run takes a moment.
 */
import type { DemoPlan } from './demo-host.js';
import type { Clock, Seat, SeatMessage } from '../index.js';
import type { SeatContext, SeatOverrides } from '../src/testdata/seat-context.js';

import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createFakeLauncher, DEFAULT_SEAT_OPTIONS, parseQuestRecords } from '../index.js';
import manifest from '../package.json';
import { never, openContractQuest, removeStateFolders, setup, sudoku } from '../src/testdata/seat-context.js';

import { createKeyAsk, inPackageFolder, parseDemoArgs, runDemo } from './demo-host.js';

const PACKAGE_DIR = join(import.meta.dir, '..');
const DEMO = join(PACKAGE_DIR, manifest.bin['side-quest-demo']);
const EXAMPLE_QUESTS = join(import.meta.dir, 'quests.example.json');
const REASON = 'checks green, merge?';
const DEFAULTS: DemoPlan = { minutes: 3, rhythmMs: 10_000, ends: 'green', changesSafe: false, dir: '.side-quest', quests: EXAMPLE_QUESTS };

/** A run of one minute that offers no quest at its end. */
function plan(changes: Partial<DemoPlan> = {}): DemoPlan {
  return { ...DEFAULTS, minutes: 1, changesSafe: true, ...changes };
}

/** The demo host on a seat of fakes, and what it told both sides. */
interface Demo extends SeatContext {
  /** Every message the demo passed to `seat.status`. */
  readonly reported: readonly SeatMessage[];
  /** When each one came. */
  readonly reportedAt: readonly number[];
  /** What it printed itself. */
  readonly lines: readonly string[];
  readonly run: (changes?: Partial<DemoPlan>, ask?: Parameters<typeof runDemo>[3]) => Promise<number>;
}

async function setupDemo(overrides: SeatOverrides = { records: [] }): Promise<Demo> {
  const context = await setup(overrides);
  const { seat, clock }: { seat: Seat; clock: Clock } = context;
  const reported: SeatMessage[] = [];
  const reportedAt: number[] = [];
  const lines: string[] = [];
  const watched: Seat = {
    ...seat,
    status(message: SeatMessage): void {
      reported.push(message);
      reportedAt.push(clock.now());
      seat.status(message);
    },
  };
  return {
    ...context,
    reported,
    reportedAt,
    lines,
    run: (changes, ask = async () => 'yes') => runDemo(plan(changes), watched, clock, ask, (line) => { lines.push(line); }),
  };
}

const summaries = ({ reported }: Demo): readonly string[] => reported.map(({ summary }) => summary);
const isSettled = (running: Promise<number>): boolean => Bun.peek.status(running) !== 'pending';

afterEach(removeStateFolders);

describe('parseDemoArgs', () => {
  test('the arguments are read, and a bad one is refused', () => {
    expect(parseDemoArgs(['--minutes', '2', '--needs-you-at', '1', '--end', 'red'])).toMatchObject({ minutes: 2, needsYouAtMs: 60_000, ends: 'red', rhythmMs: 10_000 });
    expect(parseDemoArgs(['--end', 'blue'])).toEqual({ error: '--end takes green or red' });
    expect(parseDemoArgs(['--minutes', '0'])).toEqual({ error: '--minutes takes a number above 0' });
  });

  test('with no arguments every value is the default', () => {
    expect(parseDemoArgs([])).toEqual(DEFAULTS);
  });

  test('every flag is read, a part of a minute and of a second too', () => {
    const args = ['--minutes', '0.5', '--rhythm', '0.25', '--needs-you-at', '0.1', '--silent-at', '0.2', '--end', 'green', '--changes-safe', '--dir', 'd', '--quests', 'q.json'];
    expect(parseDemoArgs(args)).toEqual({ minutes: 0.5, rhythmMs: 250, needsYouAtMs: 6_000, silentFromMs: 12_000, ends: 'green', changesSafe: true, dir: 'd', quests: 'q.json' });
  });

  test.each(['--minutes', '--rhythm', '--needs-you-at', '--silent-at'])('%s refuses what is no time above 0', (flag) => {
    // The last one is above 0 and under a millisecond: a rhythm of 0 would never get to the end.
    ['0', '=-1', 'soon', '', 'Infinity', '0.000001'].forEach((value) => {
      const args = value.startsWith('=')
        ? [flag + value]
        : [flag, value];
      expect(parseDemoArgs(args)).toEqual({ error: `${flag} takes a number above 0` });
    });
  });

  test.each([
    [['--dir', ''], '--dir takes a folder'],
    [['--nope'], 'Unknown option \'--nope\''],
    [['--minutes'], 'argument missing'],
    [['green'], 'Unexpected argument \'green\''],
  ])('%j is refused with one line', (args, reason) => {
    const parsed = parseDemoArgs(args);
    const error = 'error' in parsed
      ? parsed.error
      : '';
    expect(error).toContain(reason);
    expect(error).not.toContain('\n');
  });
});

describe('a run on the demo host', () => {
  let demo: Demo;

  beforeEach(async () => { demo = await setupDemo(); });

  test('a green run reports each rhythm, asks to merge, and returns 0', async () => {
    const running = demo.run();
    await demo.clock.advance(60_000);
    expect(await running).toBe(0);
    expect(summaries(demo)).toEqual(['check 1 of 6 passed', 'check 2 of 6 passed', 'check 3 of 6 passed', 'check 4 of 6 passed', 'check 5 of 6 passed', 'check 6 of 6 passed']);
    expect(demo.reportedAt).toEqual([10_000, 20_000, 30_000, 40_000, 50_000, 60_000]);
    expect(demo.reported.every(({ mark }) => mark === 'ok')).toBe(true);
    expect(demo.surface.printed).toContain(`    waiting on you:        ${REASON}`);
    expect(demo.lines).toEqual(['demo: green, merge answered with yes']);
    expect(await demo.seat.entries()).toEqual([]);
    expect(await demo.store.statusesAfter('demo', 0)).toEqual([]);
  });

  test('the last check comes at the end when the rhythm does not divide the run', async () => {
    const running = demo.run({ rhythmMs: 25_000 });
    await demo.clock.advance(60_000);
    expect(await running).toBe(0);
    expect(demo.reportedAt).toEqual([25_000, 50_000, 60_000]);
    expect(summaries(demo).at(-1)).toBe('check 3 of 3 passed');
  });

  test('a red run marks its last status as a failure, asks nothing and returns 1', async () => {
    const running = demo.run({ ends: 'red' }, () => { throw new Error('asked'); });
    await demo.clock.advance(60_000);
    expect(await running).toBe(1);
    expect(demo.reported.map(({ mark }) => mark)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'fail']);
    expect(summaries(demo).at(-1)).toBe('check 6 of 6 failed');
    expect(demo.lines).toEqual(['demo: red']);
    expect(await demo.store.statusesAfter('demo', 0)).toEqual([]);
  });

  test('the question on the way is asked at its time, and the reports go on under it', async () => {
    const answer = Promise.withResolvers<string>();
    const asked: number[] = [];
    const running = demo.run({ needsYouAtMs: 15_000 }, (question) => {
      expect(question).toBe(REASON);
      asked.push(demo.clock.now());
      return asked.length === 1
        ? answer.promise
        : Promise.resolve('no');
    });
    await demo.clock.advance(45_000);
    expect(demo.reportedAt).toEqual([10_000, 20_000, 30_000, 40_000]);
    answer.resolve('yes');
    await demo.clock.advance(15_000);
    expect(await running).toBe(0);
    expect(asked).toEqual([15_000, 60_000]);
    expect(demo.lines).toEqual(['demo: green, merge answered with no']);
  });

  test('a run whose question is still open at its end waits for the answer', async () => {
    const answer = Promise.withResolvers<string>();
    const running = demo.run({ needsYouAtMs: 15_000, ends: 'red' }, () => answer.promise);
    await demo.clock.advance(120_000);
    expect(isSettled(running)).toBe(false);
    expect(demo.reported).toHaveLength(6);
    answer.resolve('yes');
    expect(await running).toBe(1);
  });

  test('a question set for the end or later is only the one of the end', async () => {
    let asked = 0;
    const running = demo.run({ needsYouAtMs: 60_000 }, async () => {
      asked += 1;
      return 'yes';
    });
    await demo.clock.advance(60_000);
    expect(await running).toBe(0);
    expect(asked).toBe(1);
  });

  test('a released pull-back returns 3 and leaves the entry for the next run to print', async () => {
    const running = demo.run({}, never);
    await demo.clock.advance(60_000 + DEFAULT_SEAT_OPTIONS.afkTtlMs);
    expect(await running).toBe(3);
    expect(demo.lines).toEqual(['demo: left open, the next run says what for']);
    expect(await demo.store.statusesAfter('demo', 0)).toHaveLength(6);

    const next = await setupDemo({ records: [], store: demo.store });
    const again = next.run();
    await next.clock.advance(0);
    expect(next.lines).toEqual([`needs you: ${REASON}`]);
    await next.clock.advance(60_000);
    expect(await again).toBe(0);
    expect(await next.seat.entries()).toEqual([]);
  });

  test('one released on the way ends the run there, with no report after it', async () => {
    const running = demo.run({ minutes: 10, needsYouAtMs: 15_000 }, never);
    await demo.clock.advance(15_000 + DEFAULT_SEAT_OPTIONS.afkTtlMs);
    expect(await running).toBe(3);
    const count = demo.reported.length;
    expect(count).toBe(31);
    await demo.clock.advance(600_000);
    expect(demo.reported).toHaveLength(count);
  });

  test('"later" parks the pull-back and returns 3', async () => {
    const running = demo.run({ needsYouAtMs: 15_000 }, never);
    await demo.clock.advance(15_000);
    await demo.surface.press('\x1dl');
    expect(await running).toBe(3);
    expect(await demo.store.listEntries()).toMatchObject([{ id: 'demo:merge', state: 'parked' }]);
  });

  test('an ask that fails fails the run', async () => {
    const running = demo.run({ needsYouAtMs: 15_000 }, async () => { throw new Error('no keys'); });
    // Bun's own `rejects` holds the test until the run has failed, and the clock would never move.
    const failure = running.then(() => undefined, (error: unknown) => error);
    await demo.clock.advance(15_000);
    expect(await failure).toEqual(new Error('no keys'));
  });
});

describe('a run with a quest open', () => {
  const openSudoku = async (demo: Demo): Promise<void> => {
    await demo.clock.advance(0);
    await openContractQuest(demo);
  };

  test('a silent run stops reporting and the seat raises the silence pull-back', async () => {
    const demo = await setupDemo({ records: [sudoku] });
    void demo.run({ minutes: 5, silentFromMs: 25_000 });
    await openSudoku(demo);
    await demo.clock.advance(49_999);
    expect(summaries(demo)).toEqual(['check 1 of 30 passed', 'check 2 of 30 passed']);
    expect(demo.surface.strip).not.toContain('needs you');
    await demo.clock.advance(1);
    expect(demo.surface.strip).toContain('needs you');
    await demo.clock.advance(DEFAULT_SEAT_OPTIONS.countdownMs);
    expect(demo.surface.printed).toContain('    waiting on you:        run silent for 40s');
    expect(demo.reported).toHaveLength(2);
  });

  test('the quest hears of the wait, and the question takes the window after the countdown', async () => {
    const demo = await setupDemo({ records: [sudoku] });
    void demo.run({ needsYouAtMs: 20_000 });
    await openSudoku(demo);
    expect(demo.launcher.quests[0]?.sent[0]).toMatchObject({ event: 'start', run: 'demo', wait: { label: 'demo', expectedMs: 60_000, rhythmMs: 10_000 } });
    await demo.clock.advance(20_000 + DEFAULT_SEAT_OPTIONS.countdownMs - 1);
    expect(demo.surface.calls).not.toContain('leaveQuest');
    await demo.clock.advance(1);
    expect(demo.surface.calls).toContain('leaveQuest');
    expect(demo.surface.printed).toContain('resume Sudoku · ^] r');
  });
});

describe('createKeyAsk', () => {
  let input: EventEmitter;
  let printed: string[];
  const type = (keys: string): boolean => input.emit('data', new TextEncoder().encode(keys));
  const ask = (signal: AbortSignal = new AbortController().signal): Promise<string> => createKeyAsk(input, (line) => { printed.push(line); })(REASON, signal);

  beforeEach(() => {
    input = new EventEmitter();
    printed = [];
  });

  test.each([['y', 'yes'], ['n', 'no'], ['\x1d\x1b[Aqx\rny', 'no']])('%j answers %s', async (keys, answer) => {
    const answered = ask();
    expect(printed).toEqual([`${REASON} y/n`]);
    type(keys);
    expect(await answered).toBe(answer);
    expect(input.listenerCount('data')).toBe(0);
  });

  test('passes over every other key and goes on listening', async () => {
    const answered = ask();
    ['\x1d', 'l', 'Y', 'N', '\r', '\x03', '\u00f9'].forEach(type);
    await Bun.sleep(0);
    expect(Bun.peek.status(answered)).toBe('pending');
    type('y');
    expect(await answered).toBe('yes');
  });

  test('stops listening when its signal aborts', async () => {
    const taking = new AbortController();
    const answered = ask(taking.signal);
    taking.abort();
    expect(input.listenerCount('data')).toBe(0);
    await expect(answered).rejects.toThrow();
  });

  test('asks nothing when it was taken back before', async () => {
    await expect(ask(AbortSignal.abort())).rejects.toThrow();
    expect(printed).toEqual([]);
    expect(input.listenerCount('data')).toBe(0);
  });
});

describe('the example quests', () => {
  test('the example records all parse', async () => {
    const { records, problems } = parseQuestRecords(await Bun.file(EXAMPLE_QUESTS).json());
    expect(problems).toEqual([]);
    expect(records.map(({ id, kind, usualMs, changes }) => ({ id, kind, usualMs, changes }))).toEqual([
      { id: 'sudoku', kind: 'game', usualMs: 600_000, changes: false },
      { id: 'outdated', kind: 'chore', usualMs: 60_000, changes: false },
      { id: 'update', kind: 'chore', usualMs: 120_000, changes: true },
      { id: 'shell', kind: 'chore', usualMs: undefined, changes: false },
    ]);
  });

  test('each program they name is in the package, which is where the launcher starts them', async () => {
    const { records } = parseQuestRecords(await Bun.file(EXAMPLE_QUESTS).json());
    const scripts = records.flatMap(({ command }) => command.filter((part) => part.endsWith('.ts')));
    const launcher = createFakeLauncher();
    inPackageFolder(launcher).launch({ command: ['sh'], cols: 80, rows: 24, env: {} }, { onOutput: () => undefined, onEvent: () => undefined, onPipesClosed: () => undefined });
    const { cwd = '' } = launcher.quests[0]?.request ?? {};
    expect(isAbsolute(cwd)).toBe(true);
    expect(scripts).toEqual(['examples/sudoku/sudoku.ts', 'examples/chore-runner.ts', 'examples/chore-runner.ts']);
    expect(scripts.filter((script) => !existsSync(join(cwd, script)))).toEqual([]);
  });
});

describe('the program', () => {
  let scratch = '';

  beforeEach(() => { scratch = mkdtempSync(join(tmpdir(), 'side-quest-demo-')); });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  const runProgram = (args: readonly string[], keys: string = ''): { exitCode: number; stdout: string; stderr: string } => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([DEMO, ...args], { cwd: scratch, stdin: Buffer.from(keys) });
    return { exitCode, stdout: String(stdout), stderr: String(stderr) };
  };
  const QUICK = ['--minutes', '0.001', '--rhythm', '0.02', '--changes-safe'];

  test('is executable', () => {
    expect(statSync(DEMO).mode & 0o111).toBe(0o111);
  });

  test('a bad argument gives its error and the usage, and exits 2', () => {
    const { exitCode, stdout, stderr } = runProgram(['--end', 'blue']);
    expect(exitCode).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).toStartWith('--end takes green or red\nusage: side-quest-demo ');
    expect(existsSync(join(scratch, '.side-quest'))).toBe(false);
  });

  test('a green run with piped output asks, takes the answer and exits 0', () => {
    const { exitCode, stdout, stderr } = runProgram(QUICK, 'y');
    expect(stderr).toBe('');
    expect(stdout).toContain(`${REASON} y/n\n`);
    expect(stdout).toEndWith('demo: green, merge answered with yes\n');
    expect(stdout).not.toContain('\x1b');
    expect(exitCode).toBe(0);
    // The question's entry was written and closed again, in the folder of the caller.
    expect(existsSync(join(scratch, '.side-quest', 'needs-you.json'))).toBe(true);
  });

  test('a red run exits 1, and --dir is where its records go', () => {
    const { exitCode, stdout } = runProgram([...QUICK, '--end', 'red', '--dir', 'records', '--needs-you-at', '0.0005'], 'n');
    expect(stdout).toEndWith('demo: red\n');
    expect(exitCode).toBe(1);
    expect(existsSync(join(scratch, 'records', 'needs-you.json'))).toBe(true);
  });
});
