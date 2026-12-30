/** The end of the host on the fakes, at its edges: a busy quest that goes idle, an open question, no terminal, and faults. */
import type { SeatContext } from '../testdata/seat-context.js';
import type { FakeQuest } from '../testing/fakes.js';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { beginWait, never, openContractQuest, removeStateFolders, setup, timesPrinted, wait } from '../testdata/seat-context.js';

const STOP = { event: 'stop', graceMs: 5_000 } as const;
const QUESTION = 'Check stale packages is open: k keep going · s stop and save · c close';
/** With it no chore is held back, so `end` offers none. */
const safeWait = { ...wait, changesSafe: true };

afterEach(removeStateFolders);

/** Whether `end` has resolved. */
function isDone(ending: Promise<void>): boolean {
  return Bun.peek.status(ending) === 'fulfilled';
}

describe('a busy quest at the end', () => {
  let context: SeatContext;
  let quest: FakeQuest;
  let ending: Promise<void>;

  beforeEach(async () => {
    context = await beginWait({}, safeWait);
    quest = await openContractQuest(context);
    await quest.emit({ event: 'state', state: 'busy' });
    ending = context.seat.end({ finished: true });
    await context.clock.advance(0);
  });

  test('asks nothing when it ends soon after its work', async () => {
    await quest.emit({ event: 'state', state: 'idle' });
    expect(context.surface.strip).toContain('wait is over');
    await context.clock.advance(4_999);
    await quest.exit(0);
    await ending;
    expect(context.surface.printed).not.toContain(QUESTION);
  });

  test('asks about it when it stays, and not while it is busy again', async () => {
    await quest.emit({ event: 'state', state: 'idle' });
    await context.clock.advance(1_000);
    await quest.emit({ event: 'state', state: 'busy' });
    await context.clock.advance(60_000);
    expect(context.surface.printed).not.toContain(QUESTION);
    await quest.emit({ event: 'state', state: 'idle' });
    await context.clock.advance(5_000);
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
  });

  test('can be stopped from the menu', async () => {
    await context.surface.press('\x1dx');
    expect(quest.sent.at(-1)).toEqual(STOP);
    await quest.exit(1);
    await ending;
  });

  test('asks the person who leaves it, and goes on when nobody answers', async () => {
    await context.surface.press('\x1dm');
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
    await context.clock.advance(300_000);
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.sent.some(({ event }) => event === 'stop')).toBe(false);
    await quest.emit({ event: 'state', state: 'idle' });
    await context.clock.advance(5_000);
    expect(quest.sent.at(-1)).toEqual(STOP);
    expect(timesPrinted(context, QUESTION)).toBe(1);
    await quest.exit(0);
    await ending;
  });
});

describe('the end after a release', () => {
  let context: SeatContext;
  let quest: FakeQuest;

  beforeEach(async () => {
    context = await beginWait({}, safeWait);
    quest = await openContractQuest(context);
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(310_000);
  });

  test('asks as ever once a key was typed', async () => {
    await context.surface.press(' ');
    void context.seat.end({ finished: false });
    await context.clock.advance(0);
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
  });

  test('lets a busy quest finish its work', async () => {
    await quest.emit({ event: 'state', state: 'busy' });
    const ending = context.seat.end({ finished: false });
    await context.clock.advance(3_600_000);
    expect(quest.sent.some(({ event }) => event === 'stop')).toBe(false);
    await quest.exit(0);
    await ending;
  });
});

describe('end while a question is open', () => {
  test('waits for the host\'s own to settle', async () => {
    const context = await beginWait({}, safeWait);
    const { promise, resolve } = Promise.withResolvers<string>();
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: () => promise });
    const ending = context.seat.end({ finished: true });
    await context.clock.advance(1_000);
    expect(isDone(ending)).toBe(false);
    resolve('yes');
    await ending;
    expect(await context.seat.entries()).toEqual([]);
  });

  test('takes the silence question back', async () => {
    const context = await beginWait({}, safeWait);
    await context.clock.advance(90_000);
    expect(context.surface.printed.at(-1)).toContain('the run is silent');
    await context.seat.end({ finished: true });
    expect(context.surface.printed.at(-1)).toBe('    nothing is waiting');
    expect(await context.seat.entries()).toEqual([]);
  });
});

describe('the end without a working seat', () => {
  test('with no terminal still prints the cell and deletes the record', async () => {
    const { seat, surface, store } = await setup({ isTerminal: false });
    await store.appendStatus('pr-1812', 0, { name: 'a', data: {}, summary: 'earlier' });
    seat.begin(wait);
    await seat.end({ finished: true });
    expect(surface.printed).toContain('      · earlier');
    expect(surface.printed.join('\n')).not.toContain('after this wait');
    expect(await store.statusesAfter('pr-1812', 0)).toEqual([]);
    expect(surface.calls).not.toContain('holdKeyboard');
  });

  test('a store that fails gives the terminal back and resolves', async () => {
    const broken = await beginWait({ store: { statusesAfter: async () => { throw new Error('disk full'); } } }, safeWait);
    const quest = await openContractQuest(broken);
    const ending = broken.seat.end({ finished: false });
    await broken.clock.advance(0);
    expect(broken.surface.printed.at(-1)).toBe('side quests are off: disk full');
    expect(quest.sent.at(-1)).toEqual(STOP);
    await quest.exit(0);
    await ending;
    expect(broken.surface.calls).toContain('restore');
  });

  test('a fault while it waits stops the quest and gives the terminal back', async () => {
    const throwing = await beginWait({}, safeWait);
    const open = await openContractQuest(throwing);
    const ending = throwing.seat.end({ finished: true });
    await throwing.surface.press('k');
    Object.assign(throwing.surface, { drawStrip: () => { throw new Error('no screen'); } });
    throwing.surface.resizeTo(90, 30);
    await throwing.clock.advance(0);
    expect(throwing.surface.printed.at(-1)).toBe('side quests are off: no screen');
    expect(open.sent.at(-1)).toEqual(STOP);
    await open.exit(0);
    await ending;
  });

  test('a chore that cannot be started gives the terminal back and resolves', async () => {
    const broken = await beginWait({ launcherThrows: true });
    const ending = broken.seat.end({ finished: true });
    await broken.clock.advance(0);
    await broken.surface.press('1');
    await ending;
    expect(broken.surface.printed.at(-1)).toBe('side quests are off: no such program');
  });
});
