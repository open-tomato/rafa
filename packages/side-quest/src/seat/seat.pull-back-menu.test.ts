/** The menu around a question of the host's, on the fakes: under its warning, and while it is open. */
import type { PullBackOutcome } from './pull-back.js';
import type { QuestRecord } from '../picker/records.js';
import type { SeatContext } from '../testdata/seat-context.js';
import type { FakeQuest } from '../testing/fakes.js';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { beginWait, never, openContractQuest, outdated, removeStateFolders, setup, timesPrinted, wait } from '../testdata/seat-context.js';

const RESUME_LINE = 'resume Check stale packages · ^] r';
const CELL = '▾ back to: pr wait 1812';

afterEach(removeStateFolders);

describe('the menu while the question is open', () => {
  let context: SeatContext;
  let quest: FakeQuest;
  let outcome: Promise<PullBackOutcome<never>>;

  beforeEach(async () => {
    context = await beginWait();
    quest = await openContractQuest(context);
    outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(10_000);
  });

  test('offers no quest, whose keys the question would read too', async () => {
    await context.surface.press('\x1d');
    expect(context.surface.printed.at(-1)).toBe('^] menu: l later · x stop Check stale packages · Esc back');
    await context.surface.press('r');
    expect(context.surface.calls.filter((call) => call === 'enterQuest')).toHaveLength(1);
  });

  test('takes one key, whatever it is, and leaves the ones after it to the question', async () => {
    await context.surface.press('\x1dyl');
    expect(Bun.peek.status(outcome)).toBe('pending');
    await context.surface.press('l');
    expect(Bun.peek.status(outcome)).toBe('pending');
    await context.surface.press('\x1d\x1bl');
    expect(Bun.peek.status(outcome)).toBe('pending');
  });

  test('"x" stops the quest and leaves the question open', async () => {
    await context.surface.press('\x1dx');
    expect(quest.sent.at(-1)).toEqual({ event: 'stop', graceMs: 5_000 });
    await quest.exit(0);
    expect(Bun.peek.status(outcome)).toBe('pending');
    expect(timesPrinted(context, CELL)).toBe(1);
  });

  test('is closed once the question has settled, and offers no "later" after it', async () => {
    await context.surface.press('\x1d');
    await context.clock.advance(300_000);
    expect((await outcome).kind).toBe('released');
    await context.surface.press('\x1d');
    expect(context.surface.printed.at(-1)).toBe('^] menu: q quests · r resume Check stale packages · x stop Check stale packages · Esc back');
  });
});

describe('the menu while the main thread warns', () => {
  test('is left open until the countdown ends, with the warning printed', async () => {
    const context = await beginWait();
    await context.surface.press('\x1dq1yes');
    const asked: string[] = [];
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => { asked.push('merge'); } });
    await context.clock.advance(9_999);
    expect(context.surface.printed.at(-1)).toBe('main thread needs you · switching in 10s · ^] = now');
    await context.surface.press('!');
    expect(context.surface.input).toBe('> yes!');
    expect(asked).toEqual([]);
    await context.clock.advance(1);
    expect(asked).toEqual(['merge']);
    await context.surface.press('\r');
    expect(context.launcher.quests).toEqual([]);
  });

  test('is closed by the chord, which asks at once', async () => {
    const context = await beginWait();
    await openContractQuest(context);
    await context.surface.press('\x1d');
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' });
    await context.surface.press('\x1d');
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
  });

  test('a quest shown again under the warning is told of the time that is left', async () => {
    const context = await beginWait();
    const quest = await openContractQuest(context);
    await context.surface.press('\x1d');
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    expect(quest.sent.at(-1)?.event).toBe('start');
    await context.clock.advance(4_000);
    await context.surface.press('\x1b');
    expect(quest.sent.slice(-2)).toEqual([
      { event: 'resume', run: 'pr-1812' },
      { event: 'pause', run: 'pr-1812', reason: 'r', inMs: 6_000 },
    ]);
    expect(context.surface.strip).toContain('switching in 6s');
    await context.clock.advance(6_000);
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
  });

  test.each(['p', 'm'])('"%s" asks at once, with one return cell and one offer', async (key) => {
    const context = await beginWait();
    const quest = await openContractQuest(context);
    await quest.emit({ event: 'state', state: 'busy' });
    await context.surface.press('\x1d');
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' });
    await context.surface.press(key);
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(timesPrinted(context, CELL)).toBe(1);
    expect(timesPrinted(context, RESUME_LINE)).toBe(1);
  });

  test('a quest list that never comes does not keep "later" from the person', async () => {
    const context = await setup({ list: never });
    context.seat.begin(wait);
    await context.surface.press('\x1dq');
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(10_000);
    await context.surface.press('\x1dl');
    expect((await outcome).kind).toBe('parked');
  });

  test('keys held back by a slow quest list bring no quest up under the question', async () => {
    const { promise, resolve } = Promise.withResolvers<readonly QuestRecord[]>();
    let isSlow = false;
    const context = await setup({ list: () => isSlow
      ? promise
      : Promise.resolve([outdated]) });
    context.seat.begin(wait);
    await openContractQuest(context);
    isSlow = true;
    await context.surface.press('\x1dq');
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(5_000);
    await context.surface.press('\x1dr');
    await context.clock.advance(5_000);
    resolve([outdated]);
    await context.clock.advance(0);
    expect(context.surface.calls.filter((call) => call === 'enterQuest')).toHaveLength(1);
    await context.surface.press('\x1dl');
    expect((await outcome).kind).toBe('parked');
  });

  test('a quest that was picked and has yet to start is called off by the question', async () => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    let isSlow = false;
    const context = await beginWait({ store: { hasState: () => isSlow
      ? promise
      : Promise.resolve(false) } });
    await context.surface.press('\x1dq1');
    isSlow = true;
    await context.surface.press('\r');
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(10_000);
    resolve(false);
    await context.clock.advance(0);
    expect(context.launcher.quests).toEqual([]);
    expect(context.surface.printed.at(-1)).toBe('    waiting on you:        r');
  });

  test('a quest list that comes late is not printed under the question', async () => {
    const { promise, resolve } = Promise.withResolvers<readonly never[]>();
    const context = await setup({ list: () => promise });
    context.seat.begin(wait);
    await context.surface.press('\x1dq');
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(10_000);
    resolve([]);
    await context.clock.advance(0);
    expect(context.surface.printed.at(-1)).toBe('    waiting on you:        r');
  });
});
