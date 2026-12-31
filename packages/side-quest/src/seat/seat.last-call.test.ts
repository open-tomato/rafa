/** Who gets the last call of a wait, and when, on the fakes. `seat.pull-back.test.ts` holds its two plain cases. */
import type { FakeQuest } from '../testing/fakes.js';

import { afterEach, describe, expect, test } from 'bun:test';

import { beginWait, openContractQuest, openPlainQuest, openQuest, removeStateFolders, setup, waitWithoutRhythm } from '../testdata/seat-context.js';

const LAST_CALL_AT = 1_200_000 - 120_000;

afterEach(removeStateFolders);

/** The time left that each last call told of. */
function lastCalls({ sent }: FakeQuest): readonly number[] {
  return sent.flatMap((event) => event.event === 'last-call'
    ? [event.remainingMs]
    : []);
}

describe('the last call of a contract quest', () => {
  test('comes at once, after `start`, when the quest opens with less time left', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    await context.clock.advance(1_200_000 - 60_000);
    const quest = await openContractQuest(context);
    expect(quest.sent.map(({ event }) => event)).toEqual(['start', 'last-call']);
    expect(lastCalls(quest)).toEqual([60_000]);
  });

  test('comes at once in a wait that is shorter than the limit', async () => {
    const context = await beginWait({}, { ...waitWithoutRhythm, expectedMs: 30_000 });
    expect(lastCalls(await openContractQuest(context))).toEqual([30_000]);
  });

  test('comes once to a quest that opens at the very moment', async () => {
    const context = await setup();
    context.seat.begin({ ...waitWithoutRhythm, expectedMs: 120_000 });
    const quest = await openContractQuest(context);
    await context.clock.advance(1_000);
    expect(lastCalls(quest)).toEqual([120_000]);
  });

  test('comes to each quest of the wait', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    const first = await openContractQuest(context);
    await context.clock.advance(LAST_CALL_AT);
    await first.exit(0);
    const second = await openContractQuest(context);
    expect([first, second].map(lastCalls)).toEqual([[120_000], [120_000]]);
  });

  test('comes again in the next wait, to a quest that is hidden too', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    const quest = await openContractQuest(context);
    await context.clock.advance(LAST_CALL_AT);
    await context.surface.press('\x1dp');
    context.seat.over();
    context.seat.begin(waitWithoutRhythm);
    await context.clock.advance(LAST_CALL_AT);
    expect(lastCalls(quest)).toEqual([120_000, 120_000]);
  });

  test('does not come after "over", past the estimate, or with none', async () => {
    const over = await beginWait({}, waitWithoutRhythm);
    const kept = await openContractQuest(over);
    over.seat.over();
    await over.clock.advance(3_600_000);
    const late = await beginWait({}, waitWithoutRhythm);
    await late.clock.advance(1_200_000);
    const { expectedMs: estimate, ...unknown } = waitWithoutRhythm;
    expect(estimate).toBeDefined();
    const open = await beginWait({}, unknown);
    const waiting = await openContractQuest(open);
    await open.clock.advance(3_600_000);
    expect([kept, await openContractQuest(late), waiting].map(lastCalls)).toEqual([[], [], []]);
  });

  test('comes when the host\'s own limit says', async () => {
    const context = await beginWait({ options: { lastCallMs: 600_000 } }, waitWithoutRhythm);
    const quest = await openContractQuest(context);
    await context.clock.advance(600_000);
    expect(lastCalls(quest)).toEqual([600_000]);
  });

  test('never comes with a limit of nothing', async () => {
    const context = await beginWait({ options: { lastCallMs: 0 } }, waitWithoutRhythm);
    const quest = await openContractQuest(context);
    await context.clock.advance(3_600_000);
    expect(lastCalls(quest)).toEqual([]);
  });
});

describe('the last call on the strip', () => {
  test('counts down for a plain program, until the estimate has passed', async () => {
    const context = await beginWait({}, waitWithoutRhythm);
    await openPlainQuest(context);
    await context.clock.advance(LAST_CALL_AT - 1_500 - 1_000);
    expect(context.surface.strip).not.toContain('min left');
    await context.clock.advance(1_000);
    expect(context.surface.strip).toStartWith('pr wait 1812 · about 2 min left · 18m of ~20m ');
    await context.clock.advance(110_000);
    expect(context.surface.strip).toContain('about 1 min left');
    await context.clock.advance(10_000);
    expect(context.surface.strip).toStartWith('pr wait 1812 · 20m of ~20m ');
  });

  test('is not shown over a contract quest, or one that may still say `ready`', async () => {
    const context = await beginWait({}, { ...waitWithoutRhythm, expectedMs: 60_000 });
    const quest = await openQuest(context);
    await context.clock.advance(1_000);
    expect(context.surface.strip).not.toContain('min left');
    await quest.emit({ event: 'ready', protocol: 1 });
    await context.clock.advance(1_000);
    expect(context.surface.strip).toStartWith('pr wait 1812 · 2s of ~1m ');
  });
});
