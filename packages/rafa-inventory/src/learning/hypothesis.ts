/**
 * What `merge` does with a hypothesis: a lesson a backfill run made up,
 * held until a live finding confirms it.
 *
 * A record carrying `hypothesis`, or whose status is `retracted`, is set
 * aside while its trigger is settled, so it neither flags nor displaces a
 * live lesson and none displaces it. `merge` calls the steps here in this
 * order, around its four rules:
 *
 *   1. {@link pinHypothesis} on each pushed hypothesis.
 *   2. {@link takeAside} per trigger: the set-aside records taken out, and
 *      those a live finding converts handed back as members of the
 *      finding's action.
 *   3. {@link retractDue} over the whole held set, on a trigger the
 *      payload touches or not.
 *   4. The records still waiting are added back once the live ones have
 *      settled, each as it was held or as step 3 left it.
 *
 * ## Readings the rules leave open
 *
 *   - **Pinned.** A hypothesis is held with its run as its one source,
 *     `usage_count` 1 and {@link CONFIDENCE_MIN}, whatever the payload
 *     said; the payload's `source_id` does not join it. A converted one
 *     is pinned again as it joins, so its run weighs as one source
 *     however the held record was written.
 *   - **What converts.** Only a pushed record that
 *     {@link MergeOptions.taskReports} names and that is not set aside
 *     itself. It converts every set-aside record of its trigger and
 *     `action_hash`, `retracted` ones and ones pushed beside it included,
 *     so two runs join as two sources.
 *   - **A run pushing again** changes nothing: a pushed hypothesis whose
 *     run a record on its trigger and action already has as a source is
 *     left out, a lesson its run was converted into included.
 *   - **Retraction** is at the limit, not past it, and a conversion in
 *     the same push wins over it. It sets `status` and `updated_at` only.
 *
 * Like the rest of `src/learning/`, this module imports nothing from the
 * rest of `src/`, reads no clock and uses no randomness: how many loop
 * runs went by comes in as {@link MergeOptions.elapsed}. No record passed
 * in is changed.
 */

import type { InstinctRecord, MergeRule } from './types.js';

import { CONFIDENCE_MIN } from './identity.js';
import { sourcesOf } from './pool.js';

/**
 * What `merge` reads about hypotheses. Each field left out skips its
 * step: with no `taskReports` nothing converts, and with no `elapsed` or
 * no `retractAfter` nothing is retracted.
 */
export interface MergeOptions {
  /**
   * The `id`s of the payload's records that came from a live task report,
   * the only ones that convert a hypothesis.
   */
  readonly taskReports?: ReadonlySet<string>;
  /**
   * How many loop runs went by since each held hypothesis was written, by
   * its `id`. One it does not name is not retracted.
   */
  readonly elapsed?: ReadonlyMap<string, number>;
  /**
   * The elapsed count, 1 or more, at which an unmatched hypothesis is
   * retracted; `disabled` keeps every one.
   */
  readonly retractAfter?: number | 'disabled';
}

/** One trigger's records with the set-aside ones taken out. */
export interface TakenAside {
  /** The live held records, then the held ones a finding converts, as members. */
  readonly held: readonly InstinctRecord[];
  /** The live pushed records, then the pushed ones a finding converts, as members. */
  readonly incoming: readonly InstinctRecord[];
  /** The records still set aside, as they were held or pinned. */
  readonly waiting: readonly InstinctRecord[];
  /** The held records converted, as they were held. */
  readonly converted: readonly InstinctRecord[];
  /**
   * The rule of each pushed record these steps decide, by the record: a
   * hypothesis, and a finding that converts one. The four rules name the
   * others.
   */
  readonly rules: ReadonlyMap<InstinctRecord, MergeRule>;
}

/**
 * Whether a record is kept out of the settle: a hypothesis, or
 * `retracted`. The local adapter reads a held file by it too.
 */
export function isSetAside(record: Partial<Pick<InstinctRecord, 'hypothesis' | 'status'>>): boolean {
  return record.hypothesis !== undefined || record.status === 'retracted';
}

/** Whether a record is live: what the four rules settle. */
function isLive(record: InstinctRecord): boolean {
  return !isSetAside(record);
}

/** What a hypothesis is pinned to: `run` its one source, at the lowest confidence. */
function pinnedTo(run: string): Pick<InstinctRecord, 'sources' | 'usage_count' | 'confidence'> {
  return { sources: [run], usage_count: 1, confidence: CONFIDENCE_MIN };
}

/**
 * A hypothesis as it is held: its run its one source, used once, at the
 * lowest confidence. Any other record is answered as it is.
 */
export function pinHypothesis(record: InstinctRecord): InstinctRecord {
  return record.hypothesis === undefined
    ? record
    : { ...record, ...pinnedTo(record.hypothesis.run) };
}

/** A set-aside record as a live member of its action: pinned, `active`, no `hypothesis`. */
function asMember(record: InstinctRecord): InstinctRecord {
  const { hypothesis, ...member } = record;
  return hypothesis === undefined
    ? { ...member, status: 'active' }
    : { ...member, ...pinnedTo(hypothesis.run), status: 'active' };
}

/** Whether `known` takes `record`'s action and already counts its every source. */
function alreadyCounts(known: InstinctRecord, record: InstinctRecord): boolean {
  return known.action_hash === record.action_hash
    && sourcesOf(record).every((source) => sourcesOf(known).includes(source));
}

/**
 * The records of one trigger, sorted into those the four rules settle and
 * those that wait; see the module note.
 *
 * @param held - the trigger's held records.
 * @param incoming - its pushed ones, each hypothesis already pinned.
 * @param taskReports - {@link MergeOptions.taskReports}.
 */
export function takeAside(
  held: readonly InstinctRecord[],
  incoming: readonly InstinctRecord[],
  taskReports: ReadonlySet<string> = new Set(),
): TakenAside {
  const rules = new Map<InstinctRecord, MergeRule>();
  const fresh: InstinctRecord[] = [];
  for (const record of incoming.filter(isSetAside)) {
    const isRepeat = [...held, ...fresh].some((known) => alreadyCounts(known, record));
    rules.set(record, isRepeat
      ? 'same-action'
      : 'new-trigger');
    if (!isRepeat) {
      fresh.push(record);
    }
  }
  const heldAside = held.filter(isSetAside);
  const live = incoming.filter(isLive);
  const waitingActions = new Set([...heldAside, ...fresh].map((record) => record.action_hash));
  const converters = live.filter((record) => taskReports.has(record.id) && waitingActions.has(record.action_hash));
  for (const record of converters) {
    rules.set(record, 'hypothesis-converted');
  }
  const convertedActions = new Set(converters.map((record) => record.action_hash));
  const converts = (record: InstinctRecord): boolean => convertedActions.has(record.action_hash);
  const converted = heldAside.filter(converts);
  return {
    held: [...held.filter(isLive), ...converted.map(asMember)],
    incoming: [...live, ...fresh.filter(converts).map(asMember)],
    waiting: [...heldAside, ...fresh].filter((record) => !converts(record)),
    converted,
    rules,
  };
}

/**
 * The held hypotheses whose elapsed count has reached the limit, each
 * mapped to itself `retracted`, in the held set's order.
 *
 * @param held - the whole held set.
 * @param converted - the held records this push converts, never retracted.
 * @param options - the counts and the limit.
 * @param now - the `updated_at` each retracted record takes.
 */
export function retractDue(
  held: readonly InstinctRecord[],
  converted: ReadonlySet<InstinctRecord>,
  options: MergeOptions,
  now: string,
): ReadonlyMap<InstinctRecord, InstinctRecord> {
  const { elapsed, retractAfter } = options;
  if (elapsed === undefined || retractAfter === undefined || retractAfter === 'disabled') {
    return new Map();
  }
  const isDue = (record: InstinctRecord): boolean => {
    const count = elapsed.get(record.id);
    return record.hypothesis !== undefined
      && record.status !== 'retracted'
      && !converted.has(record)
      && count !== undefined
      && count >= retractAfter;
  };
  return new Map(held.filter(isDue)
    .map((record) => [record, { ...record, status: 'retracted', updated_at: now }]));
}
