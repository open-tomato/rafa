/** The host needs the person: the warning, the question and what comes of it, on the fakes. */
import type { SeatContext, SeatOverrides } from '../testdata/seat-context.js';
import type { FakeQuest } from '../testing/fakes.js';

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { answerPullBack, beginWait, never, openContractQuest, openPlainQuest, removeStateFolders, setup, timesPrinted, wait, waitWithoutRhythm } from '../testdata/seat-context.js';

const ENTRY = { id: 'pr-1812:merge', run: 'pr-1812', key: 'merge', label: 'pr wait 1812', reason: 'checks green, merge?', state: 'open' } as const;
const RESUME_LINE = 'resume Check stale packages · ^] r';
const CELL = '▾ back to: pr wait 1812';

afterEach(removeStateFolders);

describe('a pull-back from a contract quest', () => {
  let context: SeatContext;
  let quest: FakeQuest;

  beforeEach(async () => {
    context = await beginWait();
    quest = await openContractQuest(context);
  });

  test('warns, pauses, switches after the countdown, and returns the answer', async () => {
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'checks green, merge?', ask: async () => 'yes' });
    await context.clock.advance(0);
    expect(quest.sent.at(-1)).toEqual({ event: 'pause', run: 'pr-1812', reason: 'checks green, merge?', inMs: 10_000 });
    expect(context.surface.strip).toContain('main thread needs you · switching in 10s · ^] = now');
    await context.clock.advance(9_999);
    expect(context.surface.calls).not.toContain('leaveQuest');
    await context.clock.advance(1);
    expect(context.surface.calls).toContain('leaveQuest');
    expect(context.surface.printed).toContain(CELL);
    expect(context.surface.printed).toContain('    waiting on you:        checks green, merge?');
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(await context.store.listEntries()).toEqual([]);
  });

  test('counts the seconds down on the strip, a report in between included', async () => {
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(3_000);
    expect(context.surface.strip).toContain('switching in 7s');
    await context.clock.advance(500);
    context.seat.status({ name: 'a', data: {}, summary: 'lint passed' });
    expect(context.surface.strip).toContain('switching in 7s');
    await context.clock.advance(6_000);
    expect(context.surface.strip).toContain('switching in 1s');
  });

  test('counts down after "over" too', async () => {
    context.seat.over();
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(4_000);
    expect(context.surface.strip).toContain('main thread needs you · switching in 6s');
  });

  test('the return cell shows what was reported under the warning, and moves the mark', async () => {
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    context.seat.status({ name: 'a', data: {}, summary: 'lint passed', mark: 'ok' });
    await context.clock.advance(9_999);
    expect(await context.store.readMark('pr-1812')).toBe(0);
    await context.clock.advance(1);
    expect(context.surface.printed).toContain('      ✓ lint passed');
    expect(await context.store.readMark('pr-1812')).toBe(1);
  });

  test('the chord ends the countdown at once, and the keys after it are nobody\'s', async () => {
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' });
    await context.surface.press('\x1dq');
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(context.surface.printed.at(-1)).toBe(RESUME_LINE);
    expect(quest.keys).toEqual([]);
  });

  test('the question is asked once its entry is open', async () => {
    const seen: unknown[] = [];
    void context.seat.needsYou({
      key: 'merge',
      reason: 'checks green, merge?',
      ask: async () => {
        seen.push(...await context.store.listEntries());
      },
    });
    await context.clock.advance(9_999);
    expect(await context.store.listEntries()).toEqual([]);
    await context.clock.advance(1);
    expect(seen).toEqual([ENTRY]);
  });

  test('a quest that ends under the warning ends it, with one return cell', async () => {
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' });
    await quest.exit(1);
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(context.surface.printed).toContain('side quest closed · state kept');
    expect(timesPrinted(context, CELL)).toBe(1);
    expect(context.surface.printed.at(-1)).toBe('    waiting on you:        r');
  });

  test('after an answer the quest is offered back and gets resume only when picked', async () => {
    await answerPullBack(context, 'not yet');
    expect(context.surface.printed.at(-1)).toBe(RESUME_LINE);
    expect(quest.sent.some((event) => event.event === 'resume')).toBe(false);
    await context.surface.press('\x1dr');
    expect(quest.sent.at(-1)).toEqual({ event: 'resume', run: 'pr-1812' });
  });

  test('a second question waits for the first to settle', async () => {
    const asked: string[] = [];
    const first = Promise.withResolvers<string>();
    const one = context.seat.needsYou({ key: 'one', reason: 'one?', ask: () => {
      asked.push('one');
      return first.promise;
    } });
    const two = context.seat.needsYou({ key: 'two', reason: 'two?', ask: async () => { asked.push('two'); } });
    await context.clock.advance(20_000);
    expect(asked).toEqual(['one']);
    first.reject(new Error('boom'));
    await expect(one).rejects.toThrow('boom');
    expect(await two).toEqual({ kind: 'answered', value: undefined });
    expect(asked).toEqual(['one', 'two']);
  });
});

describe('a busy quest', () => {
  let context: SeatContext;
  let quest: FakeQuest;

  beforeEach(async () => {
    context = await beginWait();
    quest = await openContractQuest(context);
    await quest.emit({ event: 'state', state: 'busy' });
    void context.seat.needsYou({ key: 'merge', reason: 'r', afk: { after: 'hold' }, ask: never });
  });

  test('delays the switch, for 30 seconds at most, and is not stopped', async () => {
    await context.clock.advance(10_000 + 29_999);
    expect(context.surface.calls).not.toContain('leaveQuest');
    await context.clock.advance(1);
    expect(context.surface.calls).toContain('leaveQuest');
    expect(quest.hungUp).toBe(false);
    expect(quest.sent.some((event) => event.event === 'stop')).toBe(false);
  });

  test('that goes idle is hidden as soon as the countdown allows', async () => {
    await context.clock.advance(10_000);
    expect(context.surface.strip).toContain('main thread needs you · quest is busy, 30s at most · ^] = now');
    await quest.emit({ event: 'state', state: 'idle' });
    expect(context.surface.calls).toContain('leaveQuest');
  });

  test('that goes idle under the countdown does not cut it short', async () => {
    await context.clock.advance(5_000);
    await quest.emit({ event: 'state', state: 'idle' });
    await context.clock.advance(4_999);
    expect(context.surface.calls).not.toContain('leaveQuest');
    await context.clock.advance(1);
    expect(context.surface.calls).toContain('leaveQuest');
  });

  test('is still waited for after the chord, and hidden by the chord typed again', async () => {
    await context.surface.press('\x1d');
    expect(context.surface.calls).not.toContain('leaveQuest');
    expect(context.surface.strip).toContain('quest is busy, 30s at most');
    await context.surface.press('\x1d');
    expect(context.surface.calls).toContain('leaveQuest');
    expect(timesPrinted(context, CELL)).toBe(1);
  });
});

describe('a pull-back nobody answers', () => {
  let context: SeatContext;

  beforeEach(async () => {
    context = await beginWait();
    await openContractQuest(context);
  });

  test('with nothing declared is released: the quest parked, the entry open', async () => {
    const outcome = context.seat.needsYou({
      key: 'merge',
      reason: 'checks green, merge?',
      ask: (signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); }),
    });
    await context.clock.advance(10_000 + 299_999);
    expect(Bun.peek.status(outcome)).toBe('pending');
    await context.clock.advance(1);
    expect(await outcome).toEqual({ kind: 'released', entry: 'pr-1812:merge' });
    expect(await context.store.listEntries()).toEqual([ENTRY]);
    expect((await context.store.readParked())?.questId).toBe('outdated');
  });

  test('takes its declared default after the AFK TTL', async () => {
    const outcome = context.seat.needsYou({ key: 'more', reason: 'keep waiting?', afk: { after: 'default', value: 'wait' }, ask: () => new Promise<string>(() => {}) });
    await context.clock.advance(310_000);
    expect(await outcome).toEqual({ kind: 'defaulted', value: 'wait' });
    expect(await context.store.listEntries()).toEqual([]);
  });

  test('with "hold" never resolves by time', async () => {
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', afk: { after: 'hold' }, ask: never });
    await context.clock.advance(24 * 3_600_000);
    expect(Bun.peek.status(outcome)).toBe('pending');
  });

  test('is not answered by an answer that comes too late', async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'checks green, merge?', ask: () => promise });
    await context.clock.advance(310_000);
    resolve('yes');
    await context.clock.advance(0);
    expect(await outcome).toEqual({ kind: 'released', entry: 'pr-1812:merge' });
    expect(await context.store.listEntries()).toEqual([ENTRY]);
  });
});

describe('"later" from the menu', () => {
  test('parks the entry and aborts the question', async () => {
    const context = await beginWait();
    await openContractQuest(context);
    let signal: AbortSignal | undefined;
    const outcome = context.seat.needsYou({
      key: 'merge',
      reason: 'r',
      ask: (given) => {
        signal = given;
        return never();
      },
    });
    await context.clock.advance(10_000);
    expect(signal?.aborted).toBe(false);
    await context.surface.press('\x1dl');
    expect(await outcome).toEqual({ kind: 'parked', entry: 'pr-1812:merge' });
    expect(signal?.aborted).toBe(true);
    expect((await context.store.listEntries())[0]?.state).toBe('parked');
    expect(context.surface.printed.at(-1)).toBe(RESUME_LINE);
  });
});

describe('a pull-back with no quest open', () => {
  test('prints the return cell and asks at once', async () => {
    const context = await beginWait();
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'merge?', ask: async () => 'yes' });
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(context.surface.printed.slice(-4)).toEqual([
      CELL,
      '    pending (from rafa):   if green, rafa pr merge 1812',
      '    while you were away:   nothing changed',
      '    waiting on you:        merge?',
    ]);
  });

  test('leaves no timer behind once it is answered, which would keep the host\'s process alive', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    const { setTimeout: setTimer } = context.clock;
    let calledOff = 0;
    const timers = spyOn(context.clock, 'setTimeout').mockImplementation((run, ms) => {
      const stop = setTimer(run, ms);
      return () => {
        calledOff += 1;
        stop();
      };
    });
    await context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' });
    expect(timers.mock.calls.map(([, ms]) => ms)).toEqual([300_000]);
    expect(calledOff).toBe(1);
  });

  test('the same run and key asked again reuses the entry, and the answer deletes it', async () => {
    const context = await beginWait();
    await context.store.openEntry({ ...ENTRY, reason: 'old', state: 'parked' });
    let during: unknown;
    await context.seat.needsYou({ key: 'merge', reason: ENTRY.reason, ask: async () => { during = await context.store.listEntries(); } });
    expect(during).toEqual([ENTRY]);
    expect(await context.seat.entries()).toEqual([]);
  });

  test('keeps a wait that begins under the question from opening or offering a quest', async () => {
    const context = await setup({ options: { autoStart: true } });
    context.seat.begin(wait);
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(0);
    expect(context.launcher.quests).toEqual([]);
    expect(context.surface.printed.at(-1)).toBe('    waiting on you:        r');
  });

  test('Ctrl+C is still an interrupt while the question is open', async () => {
    const interrupts: string[] = [];
    const context = await beginWait({ onInterrupt: () => interrupts.push('int') });
    void context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(0);
    await context.surface.press('\x03');
    expect(interrupts).toEqual(['int']);
  });

  test('before the first wait is refused', async () => {
    const { seat } = await setup();
    await expect(seat.needsYou({ key: 'merge', reason: 'r', ask: never })).rejects.toThrow('call begin before needsYou');
  });
});

describe('a pull-back with no terminal', () => {
  test('still runs the question under the AFK TTL, and prints the return cell', async () => {
    const context = await setup({ isTerminal: false });
    context.seat.begin(wait);
    expect(await context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' })).toEqual({ kind: 'answered', value: 'yes' });
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: never });
    await context.clock.advance(300_000);
    expect(await outcome).toEqual({ kind: 'released', entry: 'pr-1812:merge' });
    expect(context.surface.calls).toEqual([]);
    expect(timesPrinted(context, CELL)).toBe(2);
  });
});

describe('the last call', () => {
  test('goes out once when two minutes are left', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    const quest = await openContractQuest(context);
    await context.clock.advance(1_200_000 - 120_000 - 1);
    expect(quest.sent.filter(({ event }) => event === 'last-call')).toEqual([]);
    await context.clock.advance(1);
    const lastCall = { event: 'last-call', run: 'pr-1812', remainingMs: 120_000 } as const;
    expect(quest.sent.filter(({ event }) => event === 'last-call')).toEqual([lastCall]);
    await context.clock.advance(3_600_000);
    expect(quest.sent.filter(({ event }) => event === 'last-call')).toEqual([lastCall]);
  });

  test('of a plain program is a note on the strip', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    await openPlainQuest(context);
    await context.clock.advance(1_200_000 - 120_000);
    expect(context.surface.strip).toContain('about 2 min left');
  });
});

describe('a question that throws', () => {
  test('rejects the call, leaves the entry open and restores the terminal', async () => {
    const context = await beginWait();
    await openContractQuest(context);
    // Not `expect(…).rejects`: that holds the event loop until the call settles, and the clock would never move.
    const rejection = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => { throw new Error('boom'); } })
      .catch((error: unknown) => error);
    await context.clock.advance(10_000);
    expect(await rejection).toEqual(new Error('boom'));
    expect((await context.store.listEntries()).length).toBe(1);
    expect(context.surface.calls.at(-1)).toBe('restore');
  });
});

describe('what a quest writes while it is hidden', () => {
  const shownAgain = async (options: SeatOverrides['options'], open: (context: SeatContext) => Promise<FakeQuest>): Promise<{ readonly context: SeatContext; readonly quest: FakeQuest }> => {
    const context = await beginWait({ options });
    const quest = await open(context);
    await answerPullBack(context, 'no');
    ['0123', '456', '789'].forEach((text) => quest.output(text));
    await context.surface.press('\x1dr');
    return { context, quest };
  };

  test('a plain program keeps running, and gets it back with a change of size', async () => {
    const { context, quest } = await shownAgain({}, openPlainQuest);
    expect(quest.hungUp).toBe(false);
    expect(quest.resizes).toEqual([{ cols: 80, rows: 22 }, { cols: 80, rows: 23 }]);
    expect(context.surface.calls.slice(-2)).toEqual(['enterQuest', 'writeQuest:0123456789']);
  });

  test('is written again once, and not what came after it', async () => {
    const { context, quest } = await shownAgain({}, openPlainQuest);
    quest.output('new');
    await context.surface.press('\x1d\x1b');
    expect(context.surface.calls.slice(-3)).toEqual(['writeQuest:new', 'leaveQuest', 'enterQuest']);
  });

  test.each([
    [4, ['enterQuest', 'writeQuest:6789']],
    [0, ['leaveQuest', 'enterQuest']],
  ])('is kept up to the last %i bytes', async (replayBytes, calls) => {
    const { context } = await shownAgain({ replayBytes }, openPlainQuest);
    expect(context.surface.calls.slice(-2)).toEqual(calls);
  });

  test('a contract quest does not get it back, since resume makes it paint', async () => {
    const { context, quest } = await shownAgain({}, openContractQuest);
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.sent.at(-1)?.event).toBe('resume');
  });
});
