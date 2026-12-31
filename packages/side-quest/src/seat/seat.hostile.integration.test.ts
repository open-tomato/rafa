/**
 * A seat over quests that misbehave, on the real launcher: each quest is one
 * of the hostile bash fixtures, under a real pseudo-terminal with its two
 * event pipes. Whatever the quest did, once it is gone the person has the
 * normal screen back and the seat still takes what the host says.
 *
 * The surface is the terminal one on stand-in streams, which record what is
 * written and each change of raw mode; `screen-model.ts` reads the writes
 * back as a screen. The clock is the fake one: the seat's timers move only
 * when a test says so, and the only real waiting is for a process.
 */
import type { Seat } from './seat.js';
import type { QuestRecord } from '../picker/records.js';
import type { SeatStore } from '../store/store.js';
import type { TerminalStreams } from '../surface/terminal-surface.js';
import type { Screen } from '../testdata/screen-model.js';
import type { FakeClock } from '../testing/fakes.js';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createBunLauncher } from '../launcher/launcher.js';
import { createFileStore } from '../store/file-store.js';
import { createTerminalSurface } from '../surface/terminal-surface.js';
import { applyText, createScreen } from '../testdata/screen-model.js';
import { waitWithoutRhythm } from '../testdata/seat-context.js';
import { createFakeClock } from '../testing/fakes.js';

import { DEFAULT_SEAT_OPTIONS } from './options.js';
import { createSeat } from './seat.js';

const WINDOW = { cols: 80, rows: 24 };
const PATIENCE_MS = 3_000;
const POLL_MS = 10;
/** More than one event line may hold. */
const FLOOD_BYTES = 200_000;
const RUN = 'pr-1812';
const CHECKS = { name: 'ci.check.passed', data: {}, summary: '5 of 7 passed' } as const;
const REASON = 'checks green, merge?';
const CLOSED_KEPT = 'side quest closed · state kept';

const ENTER_QUEST = '\x1b[?1049h';
const LEAVE_QUEST = '\x1b[?1049l';
/** Where each drawing of the strip begins. */
const STRIP_ROW = '\x1b[1;1H';

/** Modes and styles the screen model reads none of: what a surface switches off as it leaves a quest. */
const QUEST_MODES_OFF = '\x1b[?1;1000;1002;1003;1004;1006;2004l\x1b[?7;25h\x1b>\x1b(B';

/** A quest that runs one of the fixtures, with the variables the fixture asks for. */
function fixtureQuest(name: string, fixture: string, vars: readonly string[] = []): QuestRecord {
  const script = join(import.meta.dir, '..', 'testdata', fixture);
  return { id: fixture, name, command: ['env', ...vars, 'bash', script], kind: 'chore', changes: false, source: 'team' };
}

/** A quest that exits with `line` half said on its event pipe: no newline ever follows it. */
function cutOffQuest(line: string): QuestRecord {
  return fixtureQuest('Cut off', 'cut-off-quest.sh', [`CUT_LINE=${line}`]);
}

const CUT_RESULT = '{"event":"result","type":"fixture.done","typeVersion":1,"outcome":"done","data":{},"summary":"all do';
/** The same result with every byte but the newline, so that only its end is missing. */
const UNENDED_RESULT = `${CUT_RESULT}ne"}`;

/** A terminal on streams that keep every write and every change of raw mode. */
interface Terminal {
  readonly streams: TerminalStreams;
  readonly written: () => string;
  readonly isRaw: () => boolean;
  readonly isReading: () => boolean;
  /** Types keys, which arrive as one chunk. */
  readonly type: (keys: string) => void;
}

function recordingTerminal(): Terminal {
  let written = '';
  let isRaw = false;
  let isReading = false;
  let listeners: readonly ((bytes: Uint8Array) => void)[] = [];
  const decoder = new TextDecoder();
  const streams: TerminalStreams = {
    input: {
      isTTY: true,
      setRawMode: (on) => { isRaw = on; },
      on: (_event, listener) => { listeners = [...listeners, listener]; },
      off: (_event, listener) => { listeners = listeners.filter((kept) => kept !== listener); },
      resume: () => { isReading = true; },
      pause: () => { isReading = false; },
    },
    output: {
      isTTY: true,
      columns: WINDOW.cols,
      rows: WINDOW.rows,
      write: (text) => {
        written += typeof text === 'string'
          ? text
          : decoder.decode(text);
      },
      on: () => undefined,
    },
  };
  return {
    streams,
    written: () => written,
    isRaw: () => isRaw,
    isReading: () => isReading,
    type: (keys) => listeners.forEach((listener) => listener(new TextEncoder().encode(keys))),
  };
}

/** The screen as everything written so far left it. */
function screenOf(terminal: Terminal): Screen {
  const readable = terminal.written().replaceAll(QUEST_MODES_OFF, '');
  return applyText(createScreen(WINDOW.cols, WINDOW.rows), readable).screen;
}

/** What a terminal nothing was done to shows: the normal screen, the whole of it scrolling, rows counted from the top. */
const RESTORED = { alternate: false, top: 1, bottom: WINDOW.rows, originMode: false };

function modesOf(terminal: Terminal): typeof RESTORED {
  const { alternate, top, bottom, originMode } = screenOf(terminal);
  return { alternate, top, bottom, originMode };
}

/** Every line of the normal screen's scrollback, as far as the surface printed it. */
function printedLines(terminal: Terminal): readonly string[] {
  return terminal.written().split('\r\n')
    .map((line) => Bun.stripANSI(line));
}

/** A seat on the real launcher, in a wait, and what it is on. */
interface Run {
  readonly seat: Seat;
  readonly clock: FakeClock;
  readonly store: SeatStore;
  readonly terminal: Terminal;
  /** The exit codes of the quests that have ended. */
  readonly exitCodes: () => readonly number[];
}

let dir = '';
let processes: readonly { hangUp(): void; readonly exited: Promise<number> }[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'side-quest-hostile-'));
});

afterEach(async () => {
  processes.forEach((quest) => quest.hangUp());
  await Promise.all(processes.map((quest) => quest.exited));
  processes = [];
  rmSync(dir, { recursive: true, force: true });
});

/** Polls until the check holds, and fails when it does not in time. It waits for a process, never for a rule's timer. */
async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + PATIENCE_MS;
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`not so after ${PATIENCE_MS} ms: ${check.toString()}`);
    await Bun.sleep(POLL_MS);
  }
}

/** Begins a wait with the quest on offer, and picks it with no note. */
async function openQuest(record: QuestRecord): Promise<Run> {
  const terminal = recordingTerminal();
  const clock = createFakeClock();
  const store = createFileStore(dir);
  const bun = createBunLauncher();
  let exitCodes: readonly number[] = [];
  const seat = createSeat({
    surface: createTerminalSurface(terminal.streams),
    store,
    clock,
    quests: { list: async () => [record] },
    launcher: {
      launch(request, listeners) {
        const quest = bun.launch(request, listeners);
        processes = [...processes, quest];
        void quest.exited.then((code) => { exitCodes = [...exitCodes, code]; });
        return quest;
      },
    },
  });
  seat.begin(waitWithoutRhythm);
  await until(() => terminal.written().includes('side quests (1)'));
  terminal.type('\x1dq');
  await until(() => terminal.written().includes(`1 ${record.name}`));
  terminal.type('1\r');
  await until(() => processes.length === 1);
  return { seat, clock, store, terminal, exitCodes: () => exitCodes };
}

/** The host reports once more and then needs the person, who answers; the countdown is run out if one stands. */
async function reportAndAsk({ seat, clock, store, terminal }: Run): Promise<void> {
  seat.status(CHECKS);
  const outcome = seat.needsYou({ key: 'merge', reason: REASON, ask: async () => 'yes' });
  await clock.advance(DEFAULT_SEAT_OPTIONS.countdownMs);

  expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
  expect((await store.statusesAfter(RUN, 0)).map(({ message }) => message)).toEqual([CHECKS]);
  expect(await store.listEntries()).toEqual([]);
  expect(printedLines(terminal)).toContain(`    waiting on you:        ${REASON}`);
  expect(modesOf(terminal)).toEqual(RESTORED);
}

/** The host ends, and with it the seat gives the keyboard back. */
async function endHost({ seat, terminal }: Run): Promise<void> {
  await seat.end({ finished: true });
  expect(terminal.isRaw()).toBe(false);
  expect(terminal.isReading()).toBe(false);
  expect(modesOf(terminal)).toEqual(RESTORED);
}

describe('a quest that exits in the middle of an event', () => {
  test.each([
    ['cut inside the line', CUT_RESULT],
    ['whole but for its newline', UNENDED_RESULT],
  ])('a result %s is not taken, and the quest is said to be closed with its state kept', async (_how, line) => {
    const run = await openQuest(cutOffQuest(line));
    await until(() => printedLines(run.terminal).includes(CLOSED_KEPT));

    expect(run.exitCodes()).toEqual([9]);
    expect(printedLines(run.terminal).filter((printed) => printed === CLOSED_KEPT)).toHaveLength(1);
    expect(run.terminal.written()).not.toContain('all do');
    expect(await run.store.readParked()).toEqual({ questId: 'cut-off-quest.sh' });
    await endHost(run);
  });

  test('the terminal is put back, with the keyboard still held for the wait', async () => {
    const run = await openQuest(cutOffQuest(CUT_RESULT));
    await until(() => printedLines(run.terminal).includes(CLOSED_KEPT));

    // The quest was on the screen: without that, the restoring below would hold nothing.
    expect(run.terminal.written()).toContain(ENTER_QUEST);
    expect(run.terminal.written()).toContain('cut-off');
    expect(modesOf(run.terminal)).toEqual(RESTORED);
    // Nor is a strip drawn on the host's screen later, though its times would have moved on.
    await run.clock.advance(5_000);
    const sinceLeft = run.terminal.written().slice(run.terminal.written().lastIndexOf(LEAVE_QUEST));
    expect(sinceLeft).not.toContain(STRIP_ROW);
    expect(sinceLeft).not.toContain(ENTER_QUEST);
    expect(run.terminal.isRaw()).toBe(true);
    await endHost(run);
  });

  test('the seat takes a status and a question afterwards', async () => {
    const run = await openQuest(cutOffQuest(CUT_RESULT));
    await until(() => printedLines(run.terminal).includes(CLOSED_KEPT));

    await reportAndAsk(run);
    await endHost(run);
  });
});

describe('the other hostile quests', () => {
  test('one that floods its event pipe has the line dropped, and leaves the seat as it was', async () => {
    const run = await openQuest(fixtureQuest('Flood', 'flood-quest.sh', [`FLOOD_BYTES=${FLOOD_BYTES}`]));
    await until(() => printedLines(run.terminal).includes('side quest closed'));

    // The line was a result: taken, its summary would have been said in place of that last line.
    expect(run.exitCodes()).toEqual([0]);
    await reportAndAsk(run);
    await endHost(run);
  });

  test('one that stays busy and answers nothing is hidden for a question and keeps running', async () => {
    const run = await openQuest(fixtureQuest('Busy', 'busy-quest.sh'));
    // What the quest echoes of `start` shows that it was heard to be ready.
    await until(() => run.terminal.written().includes('got:{"event":"start"'));

    run.seat.status(CHECKS);
    await until(() => run.terminal.written().includes('got:{"event":"status"'));
    const outcome = run.seat.needsYou({ key: 'merge', reason: REASON, ask: async () => 'yes' });
    await run.clock.advance(DEFAULT_SEAT_OPTIONS.countdownMs);
    await run.clock.advance(DEFAULT_SEAT_OPTIONS.busyLimitMs);

    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(run.exitCodes()).toEqual([]);
    expect(modesOf(run.terminal)).toEqual(RESTORED);

    // It answers no `stop` either: past the grace time its terminal is closed.
    run.terminal.type('\x1dx');
    await run.clock.advance(DEFAULT_SEAT_OPTIONS.graceMs);
    await until(() => printedLines(run.terminal).includes(CLOSED_KEPT));
    await endHost(run);
  });

  test('one that goes for the strip\'s row and then hangs is stopped from the menu', async () => {
    const run = await openQuest(fixtureQuest('Breaker', 'screen-breaking-quest.sh'));
    await until(() => run.terminal.written().includes('<full-reset>'));

    // It says no `ready`: once its time for that is up it is a plain program, and `x` hangs it up.
    await run.clock.advance(DEFAULT_SEAT_OPTIONS.readyWaitMs);
    run.terminal.type('\x1dx');
    await until(() => printedLines(run.terminal).includes('side quest closed'));

    expect(modesOf(run.terminal)).toEqual(RESTORED);
    await reportAndAsk(run);
    await endHost(run);
  });
});
