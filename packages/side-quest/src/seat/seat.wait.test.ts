/** A wait on the fakes: the offer, one quest under the strip, and what the host reports meanwhile. */
import type { QuestRecord } from '../picker/records.js';

import { writeFileSync } from 'node:fs';

import { afterEach, describe, expect, test } from 'bun:test';

import { openContractQuest, openQuest, outdated, removeStateFolders, setup, shell, sudoku, wait } from '../testdata/seat-context.js';

afterEach(removeStateFolders);

describe('begin', () => {
  test('holds the keyboard, records the watch, and prints one offer line', async () => {
    const { seat, surface, clock, store } = await setup();
    seat.begin(wait);
    await clock.advance(0);
    expect(surface.calls).toContain('holdKeyboard');
    expect(surface.printed).toEqual(['side quests (3) · ^] q']);
    expect(await store.watchSpans('pr-1812')).toEqual([{ from: 0 }]);
  });

  test('a window under three rows offers nothing', async () => {
    const { seat, surface, clock } = await setup({ size: { cols: 80, rows: 2 } });
    seat.begin(wait);
    await clock.advance(0);
    expect(surface.printed).toEqual([]);
  });

  test('with nothing to pick there is no offer line', async () => {
    const { seat, surface, clock } = await setup({ records: [] });
    seat.begin(wait);
    await clock.advance(0);
    expect(surface.printed).toEqual([]);
  });

  test('a surface that is not a terminal does nothing on begin and status', async () => {
    const { seat, surface, clock, store } = await setup({ isTerminal: false });
    seat.begin(wait);
    seat.status({ name: 'a', data: {}, summary: 'one' });
    seat.over();
    await clock.advance(0);
    expect(surface.calls).toEqual([]);
    expect(surface.printed).toEqual([]);
    expect(await store.statusesAfter('pr-1812', 0)).toEqual([]);
  });

  test('a second wait of the run goes on with its watch, and one of another run ends it', async () => {
    const { seat, clock, store } = await setup();
    seat.begin(wait);
    await clock.advance(1_000);
    seat.begin(wait);
    await clock.advance(1_000);
    seat.begin({ ...wait, run: 'pr-1813' });
    await clock.advance(0);
    expect(await store.watchSpans('pr-1812')).toEqual([{ from: 0, to: 2_000 }]);
    expect(await store.watchSpans('pr-1813')).toEqual([{ from: 2_000 }]);
  });

  test('a second wait offers the quest that is parked first', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openContractQuest(context, '2');
    await context.surface.press('\x1dp');
    context.seat.over();
    context.seat.begin(wait);
    await context.clock.advance(0);
    expect(context.surface.printed.at(-1)).toBe('resume Sudoku · ^] r · side quests (3) · ^] q');
    await context.surface.press('\x1dq1');
    expect(quest.sent.at(-1)).toEqual({ event: 'resume', run: 'pr-1812' });
    expect(context.launcher.quests).toHaveLength(1);
  });
});

describe('a quest list that comes late', () => {
  test('is not offered under the open menu, nor once the wait is over', async () => {
    const { promise, resolve } = Promise.withResolvers<readonly QuestRecord[]>();
    const { seat, surface, clock } = await setup({ list: () => promise, options: { autoStart: true } });
    seat.begin(wait);
    await surface.press('\x1d');
    resolve([outdated]);
    await clock.advance(0);
    expect(surface.printed).toEqual(['^] menu: q quests · Esc back']);
    await surface.press('\x1b');
    seat.begin(wait);
    seat.over();
    await clock.advance(0);
    expect(surface.printed).toHaveLength(1);
    expect(surface.calls).not.toContain('enterQuest');
  });
});

describe('autoStart', () => {
  test('opens the first quest that fits, with no key pressed', async () => {
    const context = await setup({ options: { autoStart: true }, records: [sudoku, outdated, shell] });
    context.seat.begin({ ...wait, expectedMs: 180_000 });
    await context.clock.advance(0);
    expect(context.launcher.quests.map(({ request }) => request.command)).toEqual([outdated.command]);
    expect(context.surface.printed).toEqual([]);
  });

  test('opens none when none fits, and offers the list', async () => {
    const context = await setup({ options: { autoStart: true }, records: [sudoku] });
    context.seat.begin({ ...wait, expectedMs: 180_000 });
    await context.clock.advance(0);
    expect(context.launcher.quests).toEqual([]);
    expect(context.surface.printed).toEqual(['side quests (1) · ^] q']);
  });

  test('a quest that was parked in this seat does not come back by itself', async () => {
    const context = await setup({ options: { autoStart: true } });
    context.seat.begin(wait);
    await context.clock.advance(0);
    await context.surface.press('\x1dp');
    context.seat.begin(wait);
    await context.clock.advance(0);
    expect(context.surface.calls.at(-1)).not.toBe('enterQuest');
    expect(context.surface.printed.at(-1)).toContain('resume Check stale packages · ^] r');
  });
});

describe('a quest', () => {
  test('starts one row short, with the protocol events', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    expect(quest.request.command).toEqual(['bun', 'outdated']);
    expect(quest.request.rows).toBe(23);
    expect(context.surface.calls).toContain('enterQuest');
    await quest.emit({ event: 'ready', protocol: 1 });
    expect(quest.sent[0]).toEqual({
      event: 'start',
      protocol: 1,
      run: 'pr-1812',
      wait: { label: 'pr wait 1812', expectedMs: 1_200_000, rhythmMs: 30_000 },
      pending: 'if green, rafa pr merge 1812',
      stateFile: context.store.stateFile('outdated'),
      resumed: false,
    });
  });

  test('with a state file from an earlier seat is started as resumed', async () => {
    const context = await setup();
    writeFileSync(context.store.stateFile('sudoku'), 'grid');
    context.seat.begin(wait);
    await context.surface.press('\x1dq');
    expect(context.surface.printed.join('\n')).toContain('resume:\n  1 Sudoku\nnow:\n  2 Check stale packages\n  3 Shell');
    await context.surface.press('1\r');
    const quest = context.launcher.quests[0];
    await quest?.emit({ event: 'ready', protocol: 1 });
    expect(quest?.sent[0]).toMatchObject({ event: 'start', resumed: true });
  });

  test('that never says ready gets no events', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    await context.clock.advance(1_500);
    context.seat.status({ name: 'ci.check', data: {}, summary: '5 of 7 passed' });
    await context.clock.advance(0);
    await quest.emit({ event: 'ready', protocol: 1 });
    expect(quest.sent).toEqual([]);
    expect(context.surface.strip).toContain('5 of 7 passed');
  });

  test('gets what the host reported before it said ready, after start', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    expect(quest.sent).toEqual([]);
    await quest.emit({ event: 'ready', protocol: 1 });
    expect(quest.sent.map(({ event }) => event)).toEqual(['start', 'status']);
  });

  test('gets the keys, Ctrl+C included, and not the chord', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    await context.surface.press('a\x03');
    await context.surface.press('\x1d');
    expect(quest.keys.join('')).toBe('a\x03');
  });

  test('writes to the screen while it is on it, and not under the menu', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    quest.output('shown');
    expect(context.surface.calls.at(-1)).toBe('writeQuest:shown');
    await context.surface.press('\x1d');
    quest.output('hidden');
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
  });

  test('takes a resize, one row short', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    context.surface.resizeTo(100, 30);
    expect(quest.resizes.at(-1)).toEqual({ cols: 100, rows: 29 });
    expect(context.surface.strip).toHaveLength(100);
  });

  test('that ends with a result reaches its handler, and a throwing handler changes nothing else', async () => {
    const seen: string[] = [];
    const stored: unknown[] = [];
    const context = await setup({
      store: { appendResponse: async (response) => { stored.push(response); } },
      handlers: {
        'chore.done': (response) => {
          seen.push(response.quest);
          throw new Error('x');
        },
      },
    });
    context.seat.begin(wait);
    const quest = await openContractQuest(context);
    const result = { event: 'result', type: 'chore.done', typeVersion: 1, outcome: 'done', summary: 'exit 0', data: { exitCode: 0 } } as const;
    await quest.emit(result);
    await quest.emit(result);
    await quest.exit(0);
    expect(seen).toEqual(['outdated']);
    expect(stored).toEqual([{ id: expect.any(String), run: 'pr-1812', quest: 'outdated', type: 'chore.done', typeVersion: 1, outcome: 'done', summary: 'exit 0', data: { exitCode: 0 } }]);
    expect(context.surface.calls.at(-1)).toBe('leaveQuest');
    expect(context.surface.printed).toContain('the host\'s handler of chore.done failed');
    expect(context.surface.printed.at(-1)).toBe('Check stale packages · exit 0');
    expect(await context.store.readParked()).toBeUndefined();
  });

  test('that ends without a result closes its seat and keeps its state', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context);
    await quest.exit(1);
    expect(context.surface.printed.at(-1)).toBe('side quest closed · state kept');
    expect(await context.store.readParked()).toEqual({ questId: 'outdated' });
    context.seat.status({ name: 'c', data: {}, summary: 'still running' });
    await context.clock.advance(0);
    expect(await context.store.statusesAfter('pr-1812', 0)).toHaveLength(1);
  });

  test('that is a plain program and ends well leaves nothing to resume', async () => {
    const context = await setup();
    context.seat.begin(wait);
    const quest = await openQuest(context, '3');
    await quest.exit(0);
    expect(context.surface.printed.at(-1)).toBe('side quest closed');
    expect(await context.store.readParked()).toBeUndefined();
  });
});
