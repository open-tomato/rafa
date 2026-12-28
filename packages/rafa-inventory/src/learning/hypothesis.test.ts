/**
 * Tests for how `merge` settles a trigger once a hypothesis is held: what
 * a set-aside record is kept from, the conversion and the retraction.
 *
 * The cases go through `merge`, since the steps of `hypothesis.ts` mean
 * nothing apart from the settle they stand around. The negative cases
 * come first, and each has its control: the push that does convert, the
 * pair of live lessons that does flag, or the count that does retract.
 */

import type { MergeOptions } from './hypothesis.js';
import type { InstinctRecord, MergeResult, SyncPayload } from './types.js';

import { describe, expect, test } from 'bun:test';

import { bless, promotable } from './bless.js';
import { actionHash, triggerKey } from './identity.js';
import { merge } from './merge.js';

/** The time every case merges at. */
const NOW = '2026-12-27T12:00:00.000Z';

/** The time every held fixture was written at. */
const EARLIER = '2026-12-20T08:00:00.000Z';

/** The time every pushed finding was written at. */
const LATER = '2026-12-26T08:00:00.000Z';

const TRIGGER = 'when running bun test under a fresh worktree';
const OTHER_TRIGGER = 'when tsc skips tests';
const ACTION = 'run bun install first';
const OTHER_ACTION = 'copy node_modules from main';

/** The backfill run most hypotheses here come from. */
const RUN = 'backfill-1';

/** A live lesson on {@link TRIGGER}, with the fields a case does not set. */
function record(id: string, action: string, confidence: number, extra: Partial<InstinctRecord> = {}): InstinctRecord {
  return {
    id,
    trigger: TRIGGER,
    action,
    action_hash: actionHash(action),
    confidence,
    usage_count: 1,
    signal: 'loud',
    status: 'active',
    created_at: EARLIER,
    updated_at: EARLIER,
    ...extra,
  };
}

/** A hypothesis as the held set holds one. */
function hypothesis(id: string, action: string, extra: Partial<InstinctRecord> = {}, run: string = RUN): InstinctRecord {
  return record(id, action, 0.3, { sources: [run], hypothesis: { run }, ...extra });
}

/** A finding as a session pushes one. */
function finding(id: string, action: string = ACTION, confidence = 0.5): InstinctRecord {
  return record(id, action, confidence, { created_at: LATER, updated_at: LATER });
}

/** One source's payload. */
function payload(sourceId: string, ...instincts: InstinctRecord[]): SyncPayload {
  return { source_id: sourceId, instincts };
}

/** The options naming `ids` as the payload's `task-report` records. */
function reports(...ids: string[]): MergeOptions {
  return { taskReports: new Set(ids) };
}

/** The options of a push that may retract: each id's elapsed count, and the limit. */
function elapsed(counts: Record<string, number>, retractAfter?: MergeOptions['retractAfter']): MergeOptions {
  const known: MergeOptions = { elapsed: new Map(Object.entries(counts)) };
  return retractAfter === undefined
    ? known
    : { ...known, retractAfter };
}

/** The held set after `result`: untouched triggers with their retractions, then each touched one's produced. */
function heldAfter(held: readonly InstinctRecord[], result: MergeResult): InstinctRecord[] {
  const produced = new Map(result.decisions.map((decision) => [triggerKey(decision.incoming.trigger), decision.produced]));
  const retracted = new Map((result.retracted ?? []).map((each) => [each.id, each]));
  const untouched = held
    .filter((each) => !produced.has(triggerKey(each.trigger)))
    .map((each) => retracted.get(each.id) ?? each);
  return [...untouched, ...[...produced.values()].flat()];
}

describe('no conversion', () => {
  test('on a second hypothesis with the same action, from another run', () => {
    const first = hypothesis('h1', ACTION);
    const second = hypothesis('h2', ACTION, {}, 'backfill-2');
    // Named a task report as well, so only its own hypothesis stops it.
    const result = merge([first], payload('backfill-2', second), NOW, reports('h2'));

    expect(result.decisions[0]!.rule).toBe('new-trigger');
    expect(result.decisions[0]!.produced).toEqual([first, second]);
    expect(result.decisions[0]!.produced[0]).toBe(first);
  });

  test('on a record the options do not name as a task report', () => {
    const held = hypothesis('h1', ACTION);
    const pushed = finding('f1');

    for (const options of [undefined, {}, reports('another')]) {
      const result = merge([held], payload('s1', pushed), NOW, options);

      expect(result.decisions[0]!.rule).toBe('new-trigger');
      expect(result.decisions[0]!.produced).toEqual([{ ...pushed, sources: ['s1'] }, held]);
    }
    // The control: the same push, named one, converts.
    expect(merge([held], payload('s1', pushed), NOW, reports('f1')).decisions[0]!.rule).toBe('hypothesis-converted');
  });

  test('on a task report taking another action, or on another trigger', () => {
    const held = hypothesis('h1', ACTION);
    const otherAction = merge([held], payload('s1', finding('f1', OTHER_ACTION)), NOW, reports('f1'));
    const otherTrigger = merge(
      [held],
      payload('s1', { ...finding('f1'), trigger: OTHER_TRIGGER }),
      NOW,
      reports('f1'),
    );

    expect(otherAction.decisions[0]!.rule).toBe('new-trigger');
    expect(otherAction.decisions[0]!.produced.map((each) => each.id)).toEqual(['f1', 'h1']);
    expect(otherTrigger.decisions[0]!.rule).toBe('new-trigger');
    expect(otherTrigger.decisions[0]!.produced.map((each) => each.id)).toEqual(['f1']);
  });
});

describe('a set-aside record beside a live lesson', () => {
  test('at 0.30 beside 0.40 with another action flags neither', () => {
    const waiting = hypothesis('h1', ACTION);
    const pushed = finding('f1', OTHER_ACTION, 0.4);
    const result = merge([waiting], payload('s1', pushed), NOW, reports('f1'));

    expect(result.decisions[0]!.produced.map((each) => [each.id, each.status])).toEqual([
      ['f1', 'active'],
      ['h1', 'active'],
    ]);
    // The control: two live lessons at those confidences are flagged.
    const live = merge([record('l1', ACTION, 0.3)], payload('s1', pushed), NOW, reports('f1'));
    expect(live.decisions[0]!.rule).toBe('flagged');
  });

  test('is not discarded by a live lesson more than 0.10 higher', () => {
    const waiting = hypothesis('h1', ACTION);
    const pushed = finding('f1', OTHER_ACTION, 0.8);
    const result = merge([waiting], payload('s1', pushed), NOW, reports('f1'));

    expect(result.discarded).toEqual([]);
    expect(result.decisions[0]!.produced[1]).toBe(waiting);
    // The control: a live lesson at 0.30 is discarded there.
    const live = merge([record('l1', ACTION, 0.3)], payload('s1', pushed), NOW, reports('f1'));
    expect(live.discarded.map((each) => each.id)).toEqual(['l1']);
  });

  test('does not come back as active once retracted', () => {
    const crossed = hypothesis('h1', ACTION, { status: 'retracted' });
    const byItsRun = merge([crossed], payload(RUN, hypothesis('h9', ACTION)), NOW);
    const byOther = merge([crossed], payload('s1', finding('f1', OTHER_ACTION)), NOW, reports('f1'));

    expect(byItsRun.decisions[0]!.produced).toEqual([crossed]);
    expect(byItsRun.decisions[0]!.produced[0]).toBe(crossed);
    expect(byOther.decisions[0]!.produced[1]).toBe(crossed);
  });

  test('waits on its retracted status alone, and converts with the sources it has', () => {
    const crossed = record('r1', ACTION, 0.3, { status: 'retracted', sources: ['s0'] });
    const waits = merge([crossed], payload('s1', finding('f1')), NOW);
    const converts = merge([crossed], payload('s1', finding('f1')), NOW, reports('f1'));

    expect(waits.decisions[0]!.produced[1]).toBe(crossed);
    expect(converts.decisions[0]!.produced).toHaveLength(1);
    expect(converts.decisions[0]!.produced[0]).toMatchObject({ status: 'active', sources: ['s0', 's1'] });
  });

  test('leaves the live lessons as they stood when it is all a push brings', () => {
    const live = record('l1', OTHER_ACTION, 0.5, { status: 'flagged' });
    const result = merge([live], payload(RUN, hypothesis('h1', ACTION)), NOW);

    // Settled again, a lone live lesson would come back `active`.
    expect(result.decisions[0]!.rule).toBe('new-trigger');
    expect(result.decisions[0]!.produced[0]).toBe(live);
    expect(result.decisions[0]!.produced[1]!.id).toBe('h1');
  });
});

describe('no retraction', () => {
  const held = [hypothesis('h1', ACTION)];
  const push = payload('s1', { ...finding('f1'), trigger: OTHER_TRIGGER });

  test.each([
    ['with no options', undefined],
    ['with retractAfter left out', elapsed({ h1: 99 })],
    ['with retractAfter disabled', elapsed({ h1: 99 }, 'disabled')],
    ['with no elapsed count for the record', elapsed({ another: 99 }, 5)],
    ['one loop short of the limit', elapsed({ h1: 4 }, 5)],
  ] as const)('%s', (_label, options) => {
    const result = merge(held, push, NOW, options);

    expect(result).not.toHaveProperty('retracted');
    expect(heldAfter(held, result)).toContain(held[0]!);
  });

  test('of a live lesson, or of a record already retracted', () => {
    const settled = [record('l1', ACTION, 0.5), hypothesis('h1', OTHER_ACTION, { status: 'retracted' })];
    const result = merge(settled, push, NOW, elapsed({ l1: 99, h1: 99 }, 5));

    expect(result).not.toHaveProperty('retracted');
  });
});

describe('a pushed hypothesis', () => {
  test('is pinned to its run, one use and the lowest confidence, whatever was pushed', () => {
    const pushed = record('h1', ACTION, 0.9, { sources: ['x', 'y'], usage_count: 7, hypothesis: { run: RUN } });
    const result = merge([], payload('session-1', pushed), NOW);

    expect(result.decisions).toEqual([{
      incoming: pushed,
      rule: 'new-trigger',
      produced: [{ ...pushed, sources: [RUN], usage_count: 1, confidence: 0.3 }],
    }]);
  });

  test('its run already pushed reads same-action and changes nothing', () => {
    const held = hypothesis('h1', ACTION);
    const result = merge([held], payload(RUN, hypothesis('h2', ACTION, { created_at: LATER })), NOW);

    expect(result.decisions[0]!.rule).toBe('same-action');
    expect(result.decisions[0]!.produced).toHaveLength(1);
    expect(result.decisions[0]!.produced[0]).toBe(held);
  });

  test('twice in one payload is held once', () => {
    const result = merge([], payload(RUN, hypothesis('h1', ACTION), hypothesis('h2', ACTION)), NOW);

    expect(result.decisions.map((decision) => decision.rule)).toEqual(['new-trigger', 'same-action']);
    expect(result.decisions[0]!.produced.map((each) => each.id)).toEqual(['h1']);
  });

  test('its run pushes again once converted adds nothing to the lesson', () => {
    const waiting = hypothesis('h1', ACTION);
    const lesson = heldAfter([waiting], merge([waiting], payload('s1', finding('f1')), NOW, reports('f1')));
    const result = merge(lesson, payload(RUN, waiting), NOW);

    expect(result.decisions[0]!.rule).toBe('same-action');
    expect(result.decisions[0]!.produced).toEqual(lesson);
  });
});

describe('conversion', () => {
  test('of a hypothesis its run pushed three times counts the run once', () => {
    let held: InstinctRecord[] = [];
    for (const id of ['h1', 'h2', 'h3']) {
      held = heldAfter(held, merge(held, payload(RUN, hypothesis(id, ACTION)), NOW));
    }
    const result = merge(held, payload('s1', finding('f1')), NOW, reports('f1'));

    expect(result.decisions[0]!.rule).toBe('hypothesis-converted');
    expect(result.decisions[0]!.produced).toHaveLength(1);
    const [lesson] = result.decisions[0]!.produced;
    // (0.30 + 0.50) / 2 + 0.05.
    expect(lesson).toMatchObject({
      id: 'h1',
      confidence: 0.45,
      usage_count: 2,
      sources: [RUN, 's1'],
      status: 'active',
      updated_at: NOW,
    });
    expect(lesson).not.toHaveProperty('hypothesis');
  });

  test('of a retracted one makes an active lesson, and wins over the retraction', () => {
    const crossed = hypothesis('h1', ACTION, { status: 'retracted' });
    const due = hypothesis('h1', ACTION);
    const options = { ...elapsed({ h1: 5 }, 5), ...reports('f1') };

    for (const waiting of [crossed, due]) {
      const result = merge([waiting], payload('s1', finding('f1')), NOW, options);
      const [lesson] = result.decisions[0]!.produced;

      expect(result.decisions[0]!.rule).toBe('hypothesis-converted');
      expect(result).not.toHaveProperty('retracted');
      expect(lesson).toMatchObject({ status: 'active', confidence: 0.45, usage_count: 2 });
      expect(lesson).not.toHaveProperty('hypothesis');
    }
  });

  test('takes in the hypotheses of two runs, each run one source', () => {
    const held = [hypothesis('h1', ACTION), hypothesis('h2', ACTION, {}, 'backfill-2')];
    const result = merge(held, payload('s1', finding('f1')), NOW, reports('f1'));

    expect(result.decisions[0]!.produced).toHaveLength(1);
    // (0.30 + 0.30 + 0.50) / 3 + 0.10, in whole hundredths.
    expect(result.decisions[0]!.produced[0]).toMatchObject({
      confidence: 0.47,
      usage_count: 3,
      sources: [RUN, 'backfill-2', 's1'],
    });
  });

  test('takes in a hypothesis pushed beside the finding', () => {
    const result = merge([], payload('s1', hypothesis('h1', ACTION), finding('f1')), NOW, reports('f1'));

    expect(result.decisions.map((decision) => decision.rule)).toEqual(['new-trigger', 'hypothesis-converted']);
    expect(result.decisions[1]!.produced).toHaveLength(1);
    expect(result.decisions[1]!.produced[0]).toMatchObject({ usage_count: 2, sources: [RUN, 's1'] });
  });

  test('names the decision whatever rule then settled the trigger', () => {
    const held = [hypothesis('h1', ACTION), record('l1', OTHER_ACTION, 0.5, { sources: ['s0'] })];
    const flagged = merge(held, payload('s1', finding('f1')), NOW, reports('f1'));
    const leader = record('l1', OTHER_ACTION, 0.8, { sources: ['s0'] });
    const discarded = merge([held[0]!, leader], payload('s1', finding('f1')), NOW, reports('f1'));

    expect(flagged.decisions[0]!.rule).toBe('hypothesis-converted');
    expect(flagged.decisions[0]!.produced.map((each) => each.status)).toEqual(['flagged', 'flagged']);
    expect(discarded.decisions[0]!.rule).toBe('hypothesis-converted');
    expect(discarded.discarded.map((each) => each.id)).toEqual(['h1']);
  });

  test('leaves the trigger\'s other hypothesis waiting', () => {
    const other = hypothesis('h2', OTHER_ACTION);
    const result = merge([hypothesis('h1', ACTION), other], payload('s1', finding('f1')), NOW, reports('f1'));

    expect(result.decisions[0]!.produced.map((each) => each.id)).toEqual(['h1', 'h2']);
    expect(result.decisions[0]!.produced[1]).toBe(other);
  });
});

describe('retraction', () => {
  test('at the limit reaches a trigger the payload does not touch', () => {
    const waiting = hypothesis('h1', ACTION);
    const push = payload('s1', { ...finding('f1'), trigger: OTHER_TRIGGER });
    const result = merge([waiting], push, NOW, elapsed({ h1: 5 }, 5));

    expect(result.retracted).toEqual([{ ...waiting, status: 'retracted', updated_at: NOW }]);
    expect(result.decisions.map((decision) => decision.incoming.id)).toEqual(['f1']);
  });

  test('on a touched trigger is what the trigger is held as', () => {
    const waiting = hypothesis('h1', ACTION);
    const push = payload('s1', finding('f1', OTHER_ACTION));
    const result = merge([waiting], push, NOW, { ...elapsed({ h1: 6 }, 5), ...reports('f1') });

    expect(result.retracted).toHaveLength(1);
    expect(result.decisions[0]!.produced[1]).toBe(result.retracted![0]!);
  });

  test('keeps the record held, blessed nowhere and no source', () => {
    const waiting = hypothesis('h1', ACTION);
    const live = record('l1', ACTION, 0.6, { trigger: OTHER_TRIGGER, sources: ['s0'] });
    const held = heldAfter([waiting, live], merge([waiting, live], payload('s1'), NOW, elapsed({ h1: 5 }, 5)));

    expect(held.map((each) => [each.id, each.status])).toEqual([['h1', 'retracted'], ['l1', 'active']]);
    expect(held[0]!.hypothesis).toEqual({ run: RUN });
    expect(bless(held, { minConfidence: 0.3 }).instincts).toEqual([live]);
    expect(promotable([held[0]!], { after: 1, minConfidence: 0.3 })).toEqual([]);
    expect(promotable(held, { after: 2, minConfidence: 0.3 })).toEqual([]);
    // The control: the live lesson alone reaches one source.
    expect(promotable(held, { after: 1, minConfidence: 0.3 })).toEqual([live]);
  });
});

describe('merge with hypotheses', () => {
  test('changes no record it is given', () => {
    const held = [hypothesis('h1', ACTION), hypothesis('h2', OTHER_ACTION), record('l1', 'reinstall bun', 0.5)];
    const pushed = [finding('f1'), hypothesis('h3', 'reinstall bun', { confidence: 0.9 })];
    const before = structuredClone({ held, pushed });

    merge(held, payload('s1', ...pushed), NOW, { ...elapsed({ h1: 9, h2: 9 }, 5), ...reports('f1') });

    expect({ held, pushed }).toEqual(before);
  });
});
