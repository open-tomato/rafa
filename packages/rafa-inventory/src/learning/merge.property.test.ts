/**
 * Property tests for `merge`: the held set does not depend on the order
 * payloads arrive in, and a source pushing the same payload twice
 * changes nothing the first push did not.
 *
 * The fixtures keep every action within the gap of its trigger's leader,
 * so no push discards one: a discarded action comes back with only later
 * sources, which the merge module note names as order dependent.
 *
 * The last block starts from two held hypotheses, with every pushed
 * record a live task report: one is converted, one is left waiting.
 */

import type { MergeOptions } from './hypothesis.js';
import type { InstinctRecord, MergeResult, SyncPayload } from './types.js';

import { describe, expect, test } from 'bun:test';

import { actionHash, CONFIDENCE_MIN, triggerKey } from './identity.js';
import { merge } from './merge.js';

const NOW = '2026-09-25T12:00:00.000Z';
const EARLIER = '2026-09-20T08:00:00.000Z';
const BACKFILLED = '2026-09-10T08:00:00.000Z';

function record(id: string, trigger: string, action: string, confidence: number): InstinctRecord {
  return {
    id,
    trigger,
    action,
    action_hash: actionHash(action),
    confidence,
    usage_count: 1,
    signal: 'loud',
    status: 'active',
    created_at: EARLIER,
    updated_at: EARLIER,
  };
}

const T1 = 'when running bun test under a fresh worktree';
const T2 = 'when the lint gate reports an unused import';

/** Three sources: two agree on one action, one disagrees, plus a second trigger. */
const PAYLOADS: readonly SyncPayload[] = [
  { source_id: 'session-a', instincts: [record('a-1', T1, 'run bun install first', 0.5), record('a-2', T2, 'remove the import', 0.6)] },
  { source_id: 'session-b', instincts: [record('b-1', T1, 'Run bun install first ', 0.5)] },
  { source_id: 'session-c', instincts: [record('c-1', T1, 'copy node_modules', 0.55), record('c-2', T2, 'Remove the import', 0.6)] },
];

/** Every ordering of `items`. */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) {
    return [[...items]];
  }
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)])
    .map((rest) => [item, ...rest]));
}

/** The held set after `result`: untouched records, then each touched trigger's produced. */
function heldAfter(held: readonly InstinctRecord[], result: MergeResult): InstinctRecord[] {
  const produced = new Map(result.decisions.map((decision) => [triggerKey(decision.incoming.trigger), decision.produced]));
  const untouched = held.filter((each) => !produced.has(triggerKey(each.trigger)));
  return [...untouched, ...[...produced.values()].flat()];
}

function push(
  held: readonly InstinctRecord[],
  payloads: readonly SyncPayload[],
  options: MergeOptions = {},
): InstinctRecord[] {
  return payloads.reduce((current, each) => heldAfter(current, merge(current, each, NOW, options)), [...held]);
}

/** A held set as comparable data: order and `updated_at` are not part of the answer. */
function canonical(held: readonly InstinctRecord[]): unknown[] {
  return held
    .map((each) => ({ ...each, updated_at: undefined }))
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((each) => JSON.parse(JSON.stringify(each)));
}

describe('permutation', () => {
  const orders = permutations(PAYLOADS);
  const expected = canonical(push([], PAYLOADS));

  test('there are six orders', () => {
    expect(orders).toHaveLength(6);
  });

  test('the fixtures settle to more than one record, so equality says something', () => {
    expect(expected.length).toBeGreaterThan(2);
  });

  test.each(orders.map((order) => [order.map((each) => each.source_id).join(' → '), order] as const))(
    'pushed %s leaves the same held set',
    (_label, order) => {
      expect(canonical(push([], order))).toEqual(expected);
    },
  );
});

describe('idempotence', () => {
  test.each(PAYLOADS.map((each) => [each.source_id, each] as const))(
    '%s pushed twice equals pushed once',
    (_label, each) => {
      const once = push([], [each]);
      const twice = push([], [each, each]);
      expect(canonical(twice)).toEqual(canonical(once));
    },
  );

  test('a repeat leaves usage_count at the number of distinct sources', () => {
    const held = push([], [...PAYLOADS, ...PAYLOADS]);
    expect(canonical(held)).toEqual(canonical(push([], PAYLOADS)));
    for (const each of held) {
      expect(each.usage_count).toBe(each.sources?.length ?? each.usage_count);
    }
  });
});

/** A hypothesis as it is held: its run its one source, older than every pushed record. */
function hypothesis(id: string, trigger: string, action: string, run: string): InstinctRecord {
  return {
    ...record(id, trigger, action, CONFIDENCE_MIN),
    hypothesis: { run },
    sources: [run],
    created_at: BACKFILLED,
    updated_at: BACKFILLED,
  };
}

describe('held hypotheses', () => {
  const confirmed = hypothesis('h-confirmed', T1, 'run bun install first', 'run-1');
  const unpushed = hypothesis('h-unpushed', T1, 'delete the lockfile', 'run-2');
  const seeded = [confirmed, unpushed];
  const options: MergeOptions = {
    taskReports: new Set(PAYLOADS.flatMap((each) => each.instincts.map((pushed) => pushed.id))),
  };
  const orders = permutations(PAYLOADS)
    .map((order) => [order.map((each) => each.source_id).join(' → '), order] as const);
  const expected = canonical(push(seeded, PAYLOADS, options));

  test.each(orders)('pushed %s leaves the same held set', (_label, order) => {
    expect(canonical(push(seeded, order, options))).toEqual(expected);
  });

  test.each(orders)('pushed %s converts the confirmed one, its run counted once', (_label, order) => {
    const held = push(seeded, order, options);

    const converted = held.find((each) => each.id === confirmed.id);

    expect(converted?.hypothesis).toBeUndefined();
    expect(converted?.sources).toEqual(['run-1', 'session-a', 'session-b']);
    expect(converted?.usage_count).toBe(3);
    expect(converted?.confidence).toBe(0.53);
    expect(held.filter((each) => each.action_hash === confirmed.action_hash)).toHaveLength(1);
  });

  test.each(orders)('pushed %s keeps every live action and the unpushed hypothesis as it was', (_label, order) => {
    const held = push(seeded, order, options);

    const onTrigger = held.filter((each) => triggerKey(each.trigger) === triggerKey(T1));
    const live = onTrigger.filter((each) => each.hypothesis === undefined);

    expect(live.map((each) => each.status)).toEqual(['flagged', 'flagged']);
    expect(onTrigger.filter((each) => each.hypothesis !== undefined)).toEqual([unpushed]);
  });

  test.each(orders)('pushed %s, then repeated, changes nothing', (_label, order) => {
    const once = push(seeded, order, options);

    const again = push(once, order, options);

    expect(again).toHaveLength(once.length);
    expect(canonical(again)).toEqual(canonical(once));
  });

  test.each(PAYLOADS.map((each) => [each.source_id, each] as const))(
    '%s pushed twice onto them equals pushed once',
    (_label, each) => {
      const once = push(seeded, [each], options);

      const twice = push(once, [each], options);

      expect(canonical(twice)).toEqual(canonical(once));
    },
  );
});
