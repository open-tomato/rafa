/**
 * One seat through a whole wait and the next, on the file store: a quest is
 * picked, the host reports, the person is pulled back and answers, the wait
 * ends, a second one offers the parked quest first, and the host ends.
 *
 * The clock, the surface and the launcher are fakes. The records are real
 * files, and what the seat left in them is read through a second store on
 * the same folder. The steps build on each other, so each test walks from
 * the start as far as the step it holds.
 */
import type { TypedResponse } from '../handlers/dispatch.js';
import type { SeatStore } from '../store/store.js';
import type { SeatContext } from '../testdata/seat-context.js';
import type { FakeQuest } from '../testing/fakes.js';

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createFileStore } from '../store/file-store.js';
import { removeStateFolders, setup, timesPrinted, wait } from '../testdata/seat-context.js';

const RUN = 'pr-1812';
const NOTE = 'then start the hub task';
const REASON = 'checks green, merge?';
const CELL = '▾ back to: pr wait 1812';
const RESUME_LINE = 'resume Sudoku · ^] r';
const QUESTION = 'Sudoku is open: k keep going · s stop and save · c close';
const RESUME = { event: 'resume', run: RUN } as const;
const STOP = { event: 'stop', graceMs: 5_000 } as const;
const PASSED = { name: 'ci.check.passed', data: { passed: 5, of: 7 }, summary: '5 of 7 passed', mark: 'ok' } as const;
const ENTRY = { id: 'pr-1812:merge', run: RUN, key: 'merge', label: 'pr wait 1812', reason: REASON, state: 'open' } as const;

/** What the walk has made by the time it stops. */
interface Walk extends SeatContext {
  readonly quest: FakeQuest;
  /** The responses the host's handler got, as they stand now. */
  readonly handled: () => readonly TypedResponse[];
}

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'side-quest-walk-'));
});

afterEach(() => {
  removeStateFolders();
  rmSync(dir, { recursive: true, force: true });
});

/** A second store on the seat's folder: what it reads went through the files. */
function reader(): SeatStore {
  return createFileStore(dir);
}

/** The wait begins, and the person picks sudoku, second on the list, with a note. */
async function pick(): Promise<Walk> {
  let handled: readonly TypedResponse[] = [];
  const context = await setup({
    store: createFileStore(dir),
    handlers: { 'game.over': (response) => { handled = [...handled, response]; } },
  });
  context.seat.begin(wait);
  await context.clock.advance(0);
  await context.surface.press('\x1dq');
  await context.surface.press('2');
  await context.surface.press(`${NOTE}\r`);
  const quest = context.launcher.quests[0];
  if (quest === undefined) throw new Error('no quest was started');
  await quest.emit({ event: 'ready', protocol: 1 });
  return { ...context, quest, handled: () => handled };
}

/** Half a minute on, the host reports a check. */
async function report(): Promise<Walk> {
  const walk = await pick();
  await walk.clock.advance(30_000);
  walk.seat.status(PASSED);
  await walk.clock.advance(0);
  return walk;
}

/** Another half a minute on, the host needs the person, who answers. The entry is read while the question is open. */
async function pullBackAndAnswer(): Promise<Walk> {
  const walk = await report();
  await walk.clock.advance(30_000);
  const answer = Promise.withResolvers<string>();
  const outcome = walk.seat.needsYou({ key: 'merge', reason: REASON, ask: () => answer.promise });
  await walk.clock.advance(10_000);
  answer.resolve('yes');
  await outcome;
  return walk;
}

/** The host goes on alone for a while, then enters the next wait of the same run. */
async function secondWait(): Promise<Walk> {
  const walk = await pullBackAndAnswer();
  walk.seat.over();
  await walk.clock.advance(60_000);
  walk.seat.begin(wait);
  await walk.clock.advance(0);
  return walk;
}

/** The person goes back to the quest, and the host ends with the thing waited for done. */
async function endWithQuestOpen(): Promise<{ readonly walk: Walk; readonly ending: Promise<void> }> {
  const walk = await secondWait();
  await walk.surface.press('\x1dr');
  const ending = walk.seat.end({ finished: true });
  await walk.clock.advance(0);
  return { walk, ending };
}

describe('pick', () => {
  test('offers the three quests that may run now in one line', async () => {
    const { surface } = await pick();
    expect(surface.printed[0]).toBe('side quests (3) · ^] q');
    expect(surface.printed.join('\n')).toContain('now:\n  1 Check stale packages\n  2 Sudoku\n  3 Shell');
    expect(surface.printed.join('\n')).toContain('after this wait:\n  Update packages');
  });

  test('starts the picked quest on the quest screen with the run\'s state file', async () => {
    const { quest, surface } = await pick();
    expect(quest.request.command).toEqual(['bun', 'sudoku.ts']);
    expect(surface.calls).toContain('enterQuest');
    expect(quest.sent).toHaveLength(1);
    expect(quest.sent[0]).toMatchObject({ event: 'start', run: RUN, resumed: false, stateFile: join(dir, 'quests', 'sudoku', 'state') });
  });

  test('keeps the pick and the note in the folder', async () => {
    await pick();
    expect(await reader().readParked()).toEqual({ questId: 'sudoku', note: NOTE });
    expect(await reader().watchSpans(RUN)).toEqual([{ from: 0 }]);
  });
});

describe('status', () => {
  test('goes to the strip and to the quest', async () => {
    const { quest, surface } = await report();
    expect(surface.strip).toContain('pr wait 1812 · 5 of 7 passed');
    expect(quest.sent.at(-1)).toEqual({ event: 'status', run: RUN, message: PASSED });
  });

  test('is stored, and not marked as shown while the quest has the window', async () => {
    await report();
    expect(await reader().statusesAfter(RUN, 0)).toEqual([{ seq: 1, at: 30_000, message: PASSED }]);
    expect(await reader().readMark(RUN)).toBe(0);
  });
});

describe('pull-back and answer', () => {
  test('pauses the quest, leaves its screen and prints the return cell', async () => {
    const { quest, surface } = await pullBackAndAnswer();
    expect(quest.sent.at(-1)).toEqual({ event: 'pause', run: RUN, reason: REASON, inMs: 10_000 });
    expect(surface.calls).toContain('leaveQuest');
    const cell = surface.printed.slice(surface.printed.indexOf(CELL));
    expect(cell).toContain('    pending (from rafa):   if green, rafa pr merge 1812');
    expect(cell).toContain(`    your note:             "${NOTE}"`);
    expect(cell).toContain('      ✓ 5 of 7 passed');
    expect(cell).toContain(`    waiting on you:        ${REASON}`);
  });

  test('closes the entry, moves the mark and offers the quest back', async () => {
    const { quest, surface } = await pullBackAndAnswer();
    expect(await reader().listEntries()).toEqual([]);
    expect(await reader().readMark(RUN)).toBe(1);
    expect(surface.printed.at(-1)).toBe(RESUME_LINE);
    expect(quest.sent).not.toContainEqual(RESUME);
    expect(quest.hungUp).toBe(false);
  });

  test('holds the entry in the folder while the question is open', async () => {
    const walk = await report();
    void walk.seat.needsYou({ key: 'merge', reason: REASON, afk: { after: 'hold' }, ask: () => new Promise<string>(() => {}) });
    await walk.clock.advance(10_000);
    expect(await reader().listEntries()).toEqual([ENTRY]);
  });
});

describe('over and the second wait', () => {
  test('after over the main thread keeps the window and the quest lives', async () => {
    const walk = await pullBackAndAnswer();
    const callsBefore = walk.surface.calls.length;
    walk.seat.over();
    await walk.clock.advance(3_600_000);
    expect(walk.surface.calls.slice(callsBefore)).not.toContain('enterQuest');
    expect(walk.quest.hungUp).toBe(false);
    expect(timesPrinted(walk, CELL)).toBe(1);
  });

  test('offers the parked quest first and does not bring it back by itself', async () => {
    const { quest, surface, launcher } = await secondWait();
    expect(surface.printed.at(-1)).toBe(`${RESUME_LINE} · side quests (3) · ^] q`);
    await surface.press('\x1dq');
    expect(surface.printed.join('\n')).toContain('resume:\n  1 Sudoku\nnow:\n  2 Check stale packages\n  3 Shell');
    expect(quest.sent).not.toContainEqual(RESUME);
    expect(launcher.quests).toHaveLength(1);
  });

  test('picked from the list it gets resume, in the same process', async () => {
    const { quest, surface, launcher } = await secondWait();
    await surface.press('\x1dq');
    await surface.press('1');
    expect(quest.sent.at(-1)).toEqual(RESUME);
    expect(surface.calls.at(-1)).toBe('enterQuest');
    expect(launcher.quests).toHaveLength(1);
  });

  test('goes on with the watch and the record of the same run', async () => {
    await secondWait();
    expect(await reader().watchSpans(RUN)).toEqual([{ from: 0 }]);
    expect(existsSync(join(dir, 'runs', RUN))).toBe(true);
  });
});

describe('end', () => {
  test('prints the return cell, forgets the finished run and then asks about the quest', async () => {
    const { walk } = await endWithQuestOpen();
    expect(walk.quest.sent.at(-1)).toEqual(RESUME);
    expect(walk.surface.calls.at(-1)).toBe('leaveQuest');
    expect(walk.surface.printed.at(-1)).toBe(QUESTION);
    expect(timesPrinted(walk, CELL)).toBe(2);
    const lastCell = walk.surface.printed.slice(walk.surface.printed.lastIndexOf(CELL));
    expect(lastCell).toContain('    while you were away:   nothing changed');
    expect(lastCell).toContain('    nothing is waiting');
    expect(existsSync(join(dir, 'runs', RUN))).toBe(false);
  });

  test('stopped and saved, the quest stays parked and the finished run is forgotten', async () => {
    const { walk, ending } = await endWithQuestOpen();
    writeFileSync(join(dir, 'quests', 'sudoku', 'state'), 'the board');
    await walk.surface.press('s');
    expect(walk.quest.sent.at(-1)).toEqual(STOP);
    await walk.quest.exit(0);
    await walk.clock.advance(0);
    // The chore that had to wait is offered now; Esc skips it.
    await walk.surface.press('\x1b');
    await ending;
    expect(await reader().readParked()).toEqual({ questId: 'sudoku', note: NOTE });
    expect(readFileSync(join(dir, 'quests', 'sudoku', 'state'), 'utf8')).toBe('the board');
    expect(existsSync(join(dir, 'runs', RUN))).toBe(false);
    expect(await reader().listEntries()).toEqual([]);
    expect(walk.surface.calls.at(-1)).toBe('releaseKeyboard');
    expect(walk.launcher.quests).toHaveLength(1);
  });

  test('a response sent on the way out reaches the handler and the folder', async () => {
    const { walk, ending } = await endWithQuestOpen();
    const result = { type: 'game.over', typeVersion: 1, outcome: 'stopped', summary: 'board saved', data: { filled: 40 } } as const;
    await walk.surface.press('s');
    await walk.quest.emit({ event: 'result', ...result });
    await walk.quest.exit(0);
    await walk.clock.advance(0);
    await walk.surface.press('\x1b');
    await ending;
    const logged = readFileSync(join(dir, 'responses.ndjson'), 'utf8').trim();
    expect(JSON.parse(logged)).toMatchObject({ run: RUN, quest: 'sudoku', ...result });
    expect(walk.handled()).toHaveLength(1);
    expect(walk.handled()[0]).toMatchObject({ run: RUN, quest: 'sudoku', ...result });
    expect(await reader().readParked()).toEqual({ questId: 'sudoku', note: NOTE });
  });
});
