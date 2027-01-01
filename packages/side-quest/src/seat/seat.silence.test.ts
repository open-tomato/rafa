/** A run that says nothing: when the seat brings the person back by itself, and what a word of the host's undoes. */
import type { SeatContext, SeatOverrides } from '../testdata/seat-context.js';
import type { FakeQuest } from '../testing/fakes.js';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { beginWait, openContractQuest, openQuest, removeStateFolders, setup, timesPrinted, wait, waitWithoutRhythm } from '../testdata/seat-context.js';

const ENTRY = { id: 'pr-1812:silent', run: 'pr-1812', key: 'silent', label: 'pr wait 1812', reason: 'run silent', state: 'open' } as const;
const WORD = { name: 'a', data: {}, summary: 'back' } as const;
const QUESTION = 'the run is silent: k keep waiting · r back to Check stale packages';
const RESUME_LINE = 'resume Check stale packages · ^] r';
const HEARD_LINE = 'the run reports again';
const CELL = '▾ back to: pr wait 1812';

let told: number;
let context: SeatContext;
let quest: FakeQuest;

/** Begins the wait that counts what the host is told, with a contract quest open. */
async function beginSilent(overrides?: SeatOverrides): Promise<void> {
  told = 0;
  context = await beginWait(overrides, { ...wait, onSilent: () => { told += 1; } });
  quest = await openContractQuest(context);
}

afterEach(removeStateFolders);

describe('three rhythms of silence', () => {
  beforeEach(() => beginSilent());

  test('raise the seat\'s own pull-back and tell the host', async () => {
    await context.clock.advance(89_999);
    expect(told).toBe(0);
    await context.clock.advance(1);
    expect(told).toBe(1);
    expect(context.surface.strip).toContain('main thread needs you');
    expect(quest.sent.at(-1)).toEqual({ event: 'pause', run: 'pr-1812', reason: 'run silent', inMs: 10_000 });
    await context.clock.advance(10_000);
    expect(context.surface.printed).toContain('    waiting on you:        run silent for 1m 40s');
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
    expect(await context.seat.entries()).toEqual([ENTRY]);
  });

  test('count from the last status, and from "keep waiting" for the next check', async () => {
    await context.clock.advance(60_000);
    context.seat.status(WORD);
    await context.clock.advance(89_999);
    expect(told).toBe(0);
    await context.clock.advance(10_001);
    await context.surface.press('k');
    expect(told).toBe(1);
    await context.clock.advance(89_999);
    expect(told).toBe(1);
    await context.clock.advance(1);
    expect(told).toBe(2);
    // No quest is on the screen now, so there is no countdown.
    expect(context.surface.printed).toContain('    waiting on you:        run silent for 3m 10s');
  });

  test('"keep waiting" closes the entry and offers the quest', async () => {
    await context.clock.advance(100_000);
    await context.surface.press('xk');
    expect(await context.seat.entries()).toEqual([]);
    expect(context.surface.printed.at(-1)).toBe(RESUME_LINE);
  });

  test('"back" shows the quest, with no offer of it, and arms the check again', async () => {
    await context.clock.advance(100_000);
    await context.surface.press('rz');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.sent.at(-1)).toEqual({ event: 'resume', run: 'pr-1812' });
    expect(quest.keys).toEqual([]);
    expect(timesPrinted(context, RESUME_LINE)).toBe(0);
    expect(await context.seat.entries()).toEqual([]);
    await context.clock.advance(90_000);
    expect(told).toBe(2);
    expect(context.surface.strip).toContain('main thread needs you');
  });

  test('"back" is no answer once the quest is gone', async () => {
    await context.clock.advance(100_000);
    await quest.exit(1);
    await context.surface.press('r');
    expect(await context.seat.entries()).toEqual([ENTRY]);
    await context.surface.press('k');
    expect(await context.seat.entries()).toEqual([]);
  });

  test('"later" from the menu parks the entry, and the check stays off', async () => {
    await context.clock.advance(100_000);
    await context.surface.press('\x1dl');
    expect(await context.seat.entries()).toEqual([{ ...ENTRY, state: 'parked' }]);
    await context.clock.advance(3_600_000);
    expect(told).toBe(1);
  });

  test('nobody answers: the entry "run silent" stays and the host keeps running', async () => {
    await context.clock.advance(90_000 + 10_000 + 300_000);
    expect(await context.seat.entries()).toEqual([ENTRY]);
    expect(context.surface.printed.at(-1)).toBe(RESUME_LINE);
    await context.clock.advance(3_600_000);
    expect(told).toBe(1);
  });

  test('a late status closes the silence entry and arms the check again', async () => {
    await context.clock.advance(400_000);
    context.seat.status(WORD);
    await context.clock.advance(0);
    expect(await context.seat.entries()).toEqual([]);
    await context.clock.advance(90_000);
    expect(told).toBe(2);
  });
});

describe('a word of the host\'s', () => {
  beforeEach(() => beginSilent());

  test('under the countdown calls the switch off, and the quest is told to go on', async () => {
    await context.clock.advance(95_000);
    context.seat.status(WORD);
    expect(context.surface.strip).toStartWith('pr wait 1812 · back · ');
    expect(quest.sent.slice(-3).map(({ event }) => event)).toEqual(['pause', 'resume', 'status']);
    await context.clock.advance(89_999);
    expect(context.surface.calls).not.toContain('leaveQuest');
    expect(context.surface.printed).not.toContain(HEARD_LINE);
    expect(await context.seat.entries()).toEqual([]);
    expect(told).toBe(1);
    await context.clock.advance(1);
    expect(told).toBe(2);
  });

  test('under the wait for a busy quest calls it off too', async () => {
    await quest.emit({ event: 'state', state: 'busy' });
    await context.clock.advance(105_000);
    context.seat.status(WORD);
    await context.clock.advance(60_000);
    expect(context.surface.calls).not.toContain('leaveQuest');
  });

  test('under the open menu says that the warning is over, and leaves the menu open', async () => {
    await context.surface.press('\x1d');
    await context.clock.advance(95_000);
    context.seat.status(WORD);
    expect(context.surface.printed.at(-1)).toBe(HEARD_LINE);
    await context.surface.press('\x1b');
    expect(context.surface.calls.at(-1)).toBe('enterQuest');
    expect(quest.sent.at(-1)?.event).toBe('resume');
  });

  test('takes the open question back, once, and closes its entry', async () => {
    await context.clock.advance(100_000);
    context.seat.status(WORD);
    context.seat.status(WORD);
    await context.clock.advance(0);
    expect(context.surface.printed.slice(-2)).toEqual([HEARD_LINE, RESUME_LINE]);
    expect(timesPrinted(context, HEARD_LINE)).toBe(1);
    expect(await context.seat.entries()).toEqual([]);
    await context.clock.advance(90_000);
    expect(told).toBe(2);
  });

  test('closes the entry that an earlier process left', async () => {
    const { seat, store, clock } = await setup();
    await store.openEntry(ENTRY);
    seat.begin(wait);
    await clock.advance(0);
    expect(await seat.entries()).toEqual([ENTRY]);
    seat.status(WORD);
    await clock.advance(0);
    expect(await seat.entries()).toEqual([]);
  });

  test('writes nothing about a silence that never was, after the first', async () => {
    const deleted: string[] = [];
    const { seat, clock } = await beginWait({ store: { deleteEntry: async (id) => { deleted.push(id); } } });
    ['one', 'two', 'three'].forEach((summary) => seat.status({ ...WORD, summary }));
    await clock.advance(0);
    expect(deleted).toEqual([ENTRY.id]);
  });
});

describe('a question of the host\'s', () => {
  beforeEach(() => beginSilent());

  test('takes the place of the silence question', async () => {
    await context.clock.advance(100_000);
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'merge?', ask: async () => 'yes' });
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(await context.seat.entries()).toEqual([]);
  });

  test('suspends the check while it is open, reports in between included', async () => {
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    void context.seat.needsYou({ key: 'one', reason: 'one?', afk: { after: 'hold' }, ask: () => first.promise });
    void context.seat.needsYou({ key: 'two', reason: 'two?', afk: { after: 'hold' }, ask: () => second.promise });
    context.seat.status(WORD);
    await context.clock.advance(3_600_000);
    first.resolve('yes');
    await context.clock.advance(3_600_000);
    expect(told).toBe(0);
    second.resolve('yes');
    await context.clock.advance(89_999);
    expect(told).toBe(0);
    await context.clock.advance(1);
    expect(told).toBe(1);
    expect(context.surface.printed).toContain('    waiting on you:        run silent for 1m 30s');
  });
});

describe('the check stops', () => {
  beforeEach(() => beginSilent());

  test('at "over", and a status after it does not start it again', async () => {
    context.seat.over();
    context.seat.status(WORD);
    await context.clock.advance(3_600_000);
    expect(told).toBe(0);
    context.seat.begin(wait);
    await context.clock.advance(90_000);
    expect(context.surface.strip).toContain('main thread needs you');
  });

  test('at "over" with the question open, which is taken back', async () => {
    await context.clock.advance(100_000);
    context.seat.over();
    await context.clock.advance(3_600_000);
    expect(await context.seat.entries()).toEqual([]);
    expect(told).toBe(1);
  });

  test('when a fault turns the seat off', async () => {
    const rejection = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => { throw new Error('boom'); } })
      .catch((error: unknown) => error);
    await context.clock.advance(10_000);
    expect(await rejection).toEqual(new Error('boom'));
    context.seat.status(WORD);
    await context.clock.advance(3_600_000);
    expect(told).toBe(0);
    expect(quest.sent.some(({ event }) => event === 'last-call')).toBe(false);
  });

  test('at the next wait, which counts for itself', async () => {
    await context.clock.advance(100_000);
    context.seat.begin({ ...wait, run: 'pr-1813', label: 'pr wait 1813' });
    await context.clock.advance(0);
    expect(await context.seat.entries()).toEqual([]);
    await context.clock.advance(90_000);
    expect((await context.seat.entries()).map(({ id }) => id)).toEqual(['pr-1813:silent']);
    expect(told).toBe(1);
  });
});

describe('the check is off', () => {
  const quietFor = async (overrides: SeatOverrides, info = wait): Promise<number> => {
    let count = 0;
    const { seat, clock, surface } = await beginWait(overrides, { ...info, onSilent: () => { count += 1; } });
    await clock.advance(24 * 3_600_000);
    expect(surface.printed.join('\n')).not.toContain('silent');
    await expect(seat.entries()).resolves.toEqual([]);
    return count;
  };

  test('in a wait with no rhythm, or a rhythm of nothing', async () => {
    expect(await quietFor({}, waitWithoutRhythm)).toBe(0);
    expect(await quietFor({}, { ...wait, rhythmMs: 0 })).toBe(0);
  });

  test('with no terminal', async () => {
    expect(await quietFor({ isTerminal: false })).toBe(0);
  });
});

describe('the silence question', () => {
  test('with no quest to go back to has one answer', async () => {
    const { clock, surface } = await beginWait();
    await clock.advance(90_000);
    expect(surface.printed.slice(-2)).toEqual(['    waiting on you:        run silent for 1m 30s', 'the run is silent: k keep waiting']);
  });

  test('comes when the host\'s own factor says', async () => {
    const { clock, surface } = await beginWait({ options: { silenceFactor: 1 } });
    await clock.advance(30_000);
    expect(surface.printed.at(-1)).toBe('the run is silent: k keep waiting');
  });

  test('is asked also when `onSilent` throws', async () => {
    const context = await beginWait({}, { ...wait, onSilent: () => { throw new Error('boom'); } });
    await openQuest(context);
    await context.clock.advance(100_000);
    expect(context.surface.printed).toContain('the host\'s onSilent failed');
    expect(timesPrinted(context, CELL)).toBe(1);
    expect(context.surface.printed.at(-1)).toBe(QUESTION);
  });

  test('is called off by a status that `onSilent` sends', async () => {
    const context = await setup();
    context.seat.begin({ ...wait, onSilent: () => context.seat.status(WORD) });
    await openQuest(context);
    await context.clock.advance(100_000);
    expect(context.surface.calls).not.toContain('leaveQuest');
  });
});
