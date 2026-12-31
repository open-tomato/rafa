/** The end of the host on the fakes: with no quest, with one open, and with chores that had to wait. */
import type { SeatContext } from '../testdata/seat-context.js';
import type { FakeQuest } from '../testing/fakes.js';

import { writeFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { beginWait, never, openContractQuest, openPlainQuest, removeStateFolders, setup, timesPrinted, wait } from '../testdata/seat-context.js';

const STOP = { event: 'stop', graceMs: 5_000 } as const;
const CELL = '▾ back to: pr wait 1812';
const QUESTION = 'Check stale packages is open: k keep going · s stop and save · c close';
/** With it no chore is held back, so `end` offers none. */
const safeWait = { ...wait, changesSafe: true };

afterEach(removeStateFolders);

/** Whether `end` has resolved. */
function isDone(ending: Promise<void>): boolean {
  return Bun.peek.status(ending) === 'fulfilled';
}

describe('end with no quest', () => {
  let context: SeatContext;

  beforeEach(async () => { context = await beginWait({}, safeWait); });

  test('prints the return cell, stops watching and releases the keyboard', async () => {
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    await context.seat.end({ finished: false });
    expect(context.surface.printed).toContain(CELL);
    expect(context.surface.calls.at(-1)).toBe('releaseKeyboard');
    expect(await context.store.watchSpans('pr-1812')).toEqual([{ from: 0, to: 0 }]);
    expect(await context.store.statusesAfter('pr-1812', 0)).toHaveLength(1);
  });

  test('finished removes the run\'s record', async () => {
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    await context.seat.end({ finished: true });
    expect(await context.store.statusesAfter('pr-1812', 0)).toEqual([]);
    expect(await context.store.watchSpans('pr-1812')).toEqual([]);
  });

  test('takes no later status, and a second call prints nothing more', async () => {
    await context.seat.end({ finished: true });
    context.seat.status({ name: 'a', data: {}, summary: 'late' });
    await context.seat.end({ finished: true });
    expect(await context.store.statusesAfter('pr-1812', 0)).toEqual([]);
    expect(timesPrinted(context, CELL)).toBe(1);
  });

  test('before any wait does nothing', async () => {
    const { seat, surface } = await setup();
    await seat.end({ finished: true });
    expect(surface.printed).toEqual([]);
    expect(surface.calls).toEqual([]);
  });

  test('a wait begun afterwards works as the first one did', async () => {
    await context.seat.end({ finished: false });
    await context.clock.advance(1_000);
    context.seat.begin(safeWait);
    await context.clock.advance(0);
    expect((await openContractQuest(context)).sent[0]?.event).toBe('start');
    expect(await context.store.watchSpans('pr-1812')).toEqual([{ from: 0, to: 0 }, { from: 1_000 }]);
  });
});

describe('end with a quest open', () => {
  let context: SeatContext;
  let quest: FakeQuest;

  beforeEach(async () => {
    context = await beginWait({}, safeWait);
    quest = await openContractQuest(context);
  });

  test('prints the return cell and then the question', async () => {
    void context.seat.end({ finished: true });
    await context.clock.advance(0);
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
    expect(timesPrinted(context, CELL)).toBe(1);
  });

  test('"stop and save" sends stop, waits for the exit, and keeps the state', async () => {
    const ending = context.seat.end({ finished: true });
    await context.surface.press('s');
    expect(quest.sent.at(-1)).toEqual(STOP);
    expect(isDone(ending)).toBe(false);
    await quest.exit(0);
    await ending;
    expect(await context.store.readParked()).toEqual({ questId: 'outdated' });
  });

  test('"close" sends close and drops the state', async () => {
    writeFileSync(context.store.stateFile('outdated'), 'state');
    const ending = context.seat.end({ finished: true });
    await context.surface.press('c');
    expect(quest.sent.at(-1)).toEqual({ event: 'close', graceMs: 5_000 });
    expect(await context.store.hasState('outdated')).toBe(true);
    await quest.exit(0);
    await ending;
    expect(await context.store.hasState('outdated')).toBe(false);
    expect(await context.store.readParked()).toBeUndefined();
  });

  test('a quest that ignores stop is hung up after the grace time', async () => {
    const ending = context.seat.end({ finished: true });
    await context.surface.press('s');
    await context.clock.advance(4_999);
    expect(quest.hungUp).toBe(false);
    await context.clock.advance(1);
    expect(quest.hungUp).toBe(true);
    await quest.exit(1);
    await ending;
  });

  test('"keep going" gives the quest the window and resolves when it exits', async () => {
    const ending = context.seat.end({ finished: true });
    await context.surface.press('k');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(context.surface.strip).toContain('wait is over');
    await context.surface.press('sc');
    expect(quest.keys).toEqual(['sc']);
    await context.clock.advance(3_600_000);
    expect(isDone(ending)).toBe(false);
    await quest.exit(0);
    await context.clock.advance(0);
    expect(isDone(ending)).toBe(true);
    expect(timesPrinted(context, CELL)).toBe(1);
    expect(context.surface.calls.at(-1)).toBe('releaseKeyboard');
  });

  test('a key that is no answer, the chord included, leaves the question open', async () => {
    const ending = context.seat.end({ finished: true });
    await context.surface.press('z\x1b\x1d');
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
    await context.surface.press('s');
    expect(quest.sent.at(-1)).toEqual(STOP);
    await quest.exit(0);
    await ending;
  });

  test('a quest that ends under the question takes it back', async () => {
    const ending = context.seat.end({ finished: true });
    await context.clock.advance(0);
    await quest.exit(0);
    await ending;
    expect(context.surface.printed.at(-1)).toBe('side quest closed · state kept');
  });

  test('one that is parked is asked about too', async () => {
    await context.surface.press('\x1dp');
    const ending = context.seat.end({ finished: true });
    await context.surface.press('k');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    await quest.exit(0);
    await ending;
  });

  test('one that was asked to stop before is waited for, with nothing to ask', async () => {
    await context.surface.press('\x1dx');
    const ending = context.seat.end({ finished: true });
    await context.clock.advance(0);
    expect(isDone(ending)).toBe(false);
    expect(context.surface.printed).not.toContain(QUESTION);
    await context.clock.advance(5_000);
    expect(quest.hungUp).toBe(true);
    await quest.exit(1);
    await ending;
  });

  test.each(['p', 'm'])('"%s" in the menu of a kept quest asks again', async (key) => {
    const ending = context.seat.end({ finished: true });
    await context.clock.advance(0);
    await context.surface.press('k');
    await context.surface.press('\x1d');
    expect(context.surface.printed.at(-1)).toBe('^] menu: p park · m main thread now · x stop Check stale packages · Esc back');
    await context.surface.press(key);
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
    expect(timesPrinted(context, QUESTION)).toBe(2);
    await context.surface.press('s');
    await quest.exit(0);
    await ending;
    expect(timesPrinted(context, CELL)).toBe(1);
  });

  test('nobody answers: a contract quest is stopped and saved after the AFK TTL', async () => {
    const ending = context.seat.end({ finished: true });
    await context.clock.advance(299_999);
    expect(quest.sent.at(-1)?.event).toBe('start');
    await context.clock.advance(1);
    expect(quest.sent.at(-1)).toEqual(STOP);
    await quest.exit(0);
    await ending;
    expect(await context.store.readParked()).toEqual({ questId: 'outdated' });
  });
});

describe('end with a plain program open', () => {
  test('nobody answers: it gets the hang-up', async () => {
    const context = await beginWait({}, safeWait);
    const plain = await openPlainQuest(context);
    const ending = context.seat.end({ finished: true });
    await context.clock.advance(300_000);
    expect(plain.hungUp).toBe(true);
    await plain.exit(0);
    await ending;
  });
});

describe('end with a busy quest', () => {
  let context: SeatContext;
  let quest: FakeQuest;
  let ending: Promise<void>;

  beforeEach(async () => {
    context = await beginWait({}, safeWait);
    quest = await openContractQuest(context);
    await quest.emit({ event: 'state', state: 'busy' });
    ending = context.seat.end({ finished: true });
  });

  test('shows it and waits for it, with no limit', async () => {
    await context.clock.advance(24 * 3_600_000);
    expect(isDone(ending)).toBe(false);
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(context.surface.strip).toContain('finishing: Check stale packages');
    expect(quest.sent.some(({ event }) => event === 'stop')).toBe(false);
  });
});

describe('end after a release', () => {
  let context: SeatContext;
  let quest: FakeQuest;

  beforeEach(async () => {
    context = await beginWait();
    quest = await openContractQuest(context);
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(310_000);
  });

  test('asks nothing and waits for nobody', async () => {
    const printedBefore = context.surface.printed.length;
    const ending = context.seat.end({ finished: false });
    await context.clock.advance(0);
    expect(quest.sent.at(-1)).toEqual(STOP);
    await quest.exit(0);
    await ending;
    const printed = context.surface.printed.slice(printedBefore);
    expect(printed.join('\n')).not.toContain('keep going');
    expect(printed.join('\n')).not.toContain('after this wait');
    expect(printed).toContain('    waiting on you:        r');
  });
});

describe('chores held for "after this wait"', () => {
  let context: SeatContext;
  let ending: Promise<void>;

  beforeEach(async () => {
    context = await beginWait();
    ending = context.seat.end({ finished: true });
    await context.clock.advance(0);
  });

  test('are offered at the end, and Esc skips them', async () => {
    expect(context.surface.printed.join('\n')).toContain('after this wait:\n  1 Update packages\nEsc skip');
    await context.surface.press('\x1b');
    await ending;
    expect(context.launcher.quests).toEqual([]);
  });

  test('the offer lapses after the AFK TTL, and nothing runs', async () => {
    await context.clock.advance(299_999);
    expect(isDone(ending)).toBe(false);
    await context.clock.advance(1);
    await ending;
    expect(context.launcher.quests).toEqual([]);
  });

  test('the one that is picked runs, and is waited for', async () => {
    await context.surface.press('1');
    const chore = context.launcher.quests[0];
    expect(chore?.request.command).toEqual(['bun', 'update']);
    await chore?.emit({ event: 'ready', protocol: 1 });
    await chore?.emit({ event: 'state', state: 'busy' });
    expect(context.surface.strip).toContain('finishing: Update packages');
    await context.clock.advance(3_600_000);
    expect(isDone(ending)).toBe(false);
    await chore?.exit(0);
    await ending;
    expect(context.surface.calls.at(-1)).toBe('releaseKeyboard');
  });
});
