/** What the host reports and says of its wait, the interrupt, and faults, on the fakes. */
import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { answerPullBack, beginWait, openContractQuest, openQuest, removeStateFolders, setup, timesPrinted, wait } from '../testdata/seat-context.js';

afterEach(removeStateFolders);

describe('status', () => {
  test('is stored, forwarded to a contract quest, and moves the mark only when no quest is open', async () => {
    const context = await setup();
    context.seat.begin(wait);
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    await context.clock.advance(0);
    expect(await context.store.readMark('pr-1812')).toBe(1);
    const quest = await openContractQuest(context);
    context.seat.status({ name: 'b', data: {}, summary: 'two' });
    await context.clock.advance(0);
    expect(quest.sent.at(-1)).toEqual({ event: 'status', run: 'pr-1812', message: { name: 'b', data: {}, summary: 'two' } });
    expect(await context.store.readMark('pr-1812')).toBe(1);
    expect((await context.store.statusesAfter('pr-1812', 0)).map(({ seq }) => seq)).toEqual([1, 2]);
  });

  test('under the open menu was not seen, and the return cell shows it', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await openQuest(context);
    await context.surface.press('\x1d');
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    await context.clock.advance(0);
    expect(await context.store.readMark('pr-1812')).toBe(0);
    await context.surface.press('m');
    expect(context.surface.printed).toContain('      · one');
    expect(await context.store.readMark('pr-1812')).toBe(1);
  });

  test('does not take the mark past one that nobody saw', async () => {
    const context = await setup();
    await context.store.appendStatus('pr-1812', 0, { name: 'a', data: {}, summary: 'before the crash' });
    context.seat.begin(wait);
    context.seat.status({ name: 'b', data: {}, summary: 'after it' });
    await context.clock.advance(0);
    expect(await context.store.readMark('pr-1812')).toBe(0);
  });

  test('statuses in one turn are stored in the order they were made', async () => {
    const context = await setup();
    context.seat.begin(wait);
    ['one', 'two', 'three'].forEach((summary) => context.seat.status({ name: 'a', data: {}, summary }));
    await context.clock.advance(0);
    expect((await context.store.statusesAfter('pr-1812', 0)).map(({ message }) => message.summary)).toEqual(['one', 'two', 'three']);
    expect(await context.store.readMark('pr-1812')).toBe(3);
  });

  test('before the first wait does nothing', async () => {
    const { seat, surface, clock } = await setup();
    seat.status({ name: 'a', data: {}, summary: 'one' });
    seat.over();
    await clock.advance(0);
    expect(surface.calls).toEqual([]);
  });
});

describe('the strip', () => {
  test('counts the wait and the time since the report, second by second', async () => {
    const context = await setup({ size: { cols: 120, rows: 24 } });
    context.seat.begin(wait);
    await context.clock.advance(5_000);
    await openQuest(context);
    expect(context.surface.strip).toStartWith('pr wait 1812 · 5s of ~20m ');
    expect(context.surface.strip).toEndWith('^] menu');
    context.seat.status({ name: 'a', data: {}, summary: '5 of 7 passed' });
    expect(context.surface.strip).toStartWith('pr wait 1812 · 5 of 7 passed · 5s of ~20m · last report 0s ago');
    await context.clock.advance(3_000);
    expect(context.surface.strip).toStartWith('pr wait 1812 · 5 of 7 passed · 8s of ~20m · last report 3s ago');
  });

  test('is not drawn while the quest is hidden', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await openQuest(context);
    await context.surface.press('\x1dp');
    const { strip } = context.surface;
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    await context.clock.advance(5_000);
    expect(context.surface.strip).toBe(strip);
  });
});

describe('over', () => {
  test('stops the wait\'s timers and says so on the strip', async () => {
    const context = await setup();
    context.seat.begin(wait);
    await openQuest(context);
    const draw = spyOn(context.surface, 'drawStrip');
    await context.clock.advance(2_000);
    expect(draw).toHaveBeenCalledTimes(2);
    context.seat.over();
    await context.clock.advance(3_600_000);
    expect(context.surface.strip).toContain('wait over · main thread working');
    expect(draw).toHaveBeenCalledTimes(3);
  });

  test('keeps the quest on the screen, and what the host reports next is on the strip', async () => {
    const context = await setup();
    context.seat.begin(wait);
    context.seat.status({ name: 'a', data: {}, summary: 'checks green' });
    await openQuest(context);
    context.seat.over();
    expect(context.surface.strip).not.toContain('checks green');
    context.seat.status({ name: 'b', data: {}, summary: 'merging' });
    expect(context.surface.strip).toContain('wait over · main thread working · merging');
    expect(context.surface.calls).not.toContain('leaveQuest');
    context.seat.begin({ ...wait, label: 'pr wait 1813' });
    expect(context.surface.strip).toStartWith('pr wait 1813 · 0s of ~20m');
  });
});

describe('Ctrl+C', () => {
  test('with no quest open is handed back as an interrupt', async () => {
    const interrupts: string[] = [];
    const { seat, surface } = await setup({ onInterrupt: () => interrupts.push('int') });
    seat.begin(wait);
    await surface.press('\x03');
    expect(interrupts).toEqual(['int']);
  });

  test('is handed back while the quest list has yet to arrive', async () => {
    const interrupts: string[] = [];
    const { seat, surface } = await setup({ onInterrupt: () => interrupts.push('int'), list: () => new Promise(() => {}) });
    seat.begin(wait);
    await surface.press('\x1dq');
    await surface.press('\x03');
    expect(interrupts).toEqual(['int']);
  });
});

describe('entries', () => {
  test('lists what the store holds', async () => {
    const context = await setup({ isTerminal: false });
    const entry = { id: 'pr-1:merge', run: 'pr-1', key: 'merge', label: 'pr wait 1', reason: 'merge?', state: 'open' } as const;
    await context.store.openEntry(entry);
    expect(await context.seat.entries()).toEqual([entry]);
  });
});

describe('a fault', () => {
  test('of the launcher restores the terminal, and the next wait has side quests again', async () => {
    const context = await setup({ launcherThrows: true });
    context.seat.begin(wait);
    await context.surface.press('\x1dq1\r');
    expect(context.surface.calls.at(-1)).toBe('restore');
    expect(context.surface.printed.at(-1)).toBe('side quests are off: no such program');
    context.seat.begin(wait);
    await context.clock.advance(0);
    expect(context.surface.printed.at(-1)).toBe('side quests (3) · ^] q');
  });

  test('of the store takes the quest off the screen, is told once, and leaves the host running', async () => {
    const context = await setup({ store: { appendStatus: () => Promise.reject(new Error('disk full')) } });
    context.seat.begin(wait);
    const quest = await openQuest(context);
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    context.seat.status({ name: 'a', data: {}, summary: 'two' });
    await context.clock.advance(0);
    expect(context.surface.calls.slice(-2)).toEqual(['leaveQuest', 'restore']);
    expect(context.surface.printed.filter((line) => line.startsWith('side quests are off'))).toEqual(['side quests are off: disk full']);
    quest.output('late');
    expect(context.surface.calls.at(-1)).toBe('restore');
  });

  test('of the quest list restores the terminal', async () => {
    const { seat, surface, clock } = await setup({ list: () => Promise.reject(new Error('no list')) });
    seat.begin(wait);
    await clock.advance(0);
    expect(surface.calls.at(-1)).toBe('restore');
    expect(surface.printed).toEqual(['side quests are off: no list']);
  });

  test('in a call of the host\'s restores the terminal and reaches the host', async () => {
    const { seat, surface } = await setup({ store: { listEntries: () => Promise.reject(new Error('no entries')) } });
    seat.begin(wait);
    await expect(seat.entries()).rejects.toThrow('no entries');
    expect(surface.calls.at(-1)).toBe('restore');
  });

  test('of a question that throws before it gives a promise reaches the host, and leaves the entry open', async () => {
    const context = await beginWait();
    await expect(context.seat.needsYou({ key: 'merge', reason: 'r', ask: () => { throw new Error('boom'); } })).rejects.toThrow('boom');
    expect((await context.store.listEntries()).length).toBe(1);
  });

  test('of the store costs the person no question, and the host no answer', async () => {
    const context = await beginWait({ store: {
      openEntry: () => Promise.reject(new Error('disk full')),
      deleteEntry: () => Promise.reject(new Error('disk full')),
    } });
    await openContractQuest(context);
    expect(await answerPullBack(context, 'yes')).toEqual({ kind: 'answered', value: 'yes' });
    expect(timesPrinted(context, 'side quests are off: disk full')).toBe(1);
    // The seat is off, so its chord opens nothing.
    expect(context.surface.printed).not.toContain('resume Check stale packages · ^] r');
  });

  test('under the warning of a question ends it, and the question is asked', async () => {
    const context = await beginWait({ store: { appendStatus: () => Promise.reject(new Error('disk full')) } });
    await openContractQuest(context);
    const outcome = context.seat.needsYou({ key: 'merge', reason: 'r', ask: async () => 'yes' });
    context.seat.status({ name: 'a', data: {}, summary: 'one' });
    expect(await outcome).toEqual({ kind: 'answered', value: 'yes' });
    expect(context.surface.calls.slice(-2)).toEqual(['leaveQuest', 'restore']);
  });

  test('in the options is thrown at once', async () => {
    await expect(setup({ options: { escapeKey: 'alt+x' } })).rejects.toThrow('not a chord');
  });
});
