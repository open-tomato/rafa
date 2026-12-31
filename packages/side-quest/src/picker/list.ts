/**
 * Which quests the picker offers at a wait, and in what order.
 */
import type { QuestRecord } from './records.js';
import type { ParkedQuest } from '../store/store.js';

/** What the picker's list is made from. */
export interface PickerInput {
  /** The quests on offer, in the host's order. */
  readonly records: readonly QuestRecord[];
  /** The quest to go back to; left out when there is none. */
  readonly parked?: ParkedQuest;
  /** The ids of the quests that have a state file. */
  readonly savedIds: readonly string[];
  /** The time left of the wait; left out when the host has no estimate. */
  readonly remainingMs?: number;
  /** Whether a quest may change the repository or the system during this wait. */
  readonly changesSafe: boolean;
}

/** The picker's three groups. A record is in one of them at most once. */
export interface PickerList {
  /** Quests that were started before: the parked one first, then the saved ones. */
  readonly resume: readonly QuestRecord[];
  /** The other quests, what fits the time left first. */
  readonly now: readonly QuestRecord[];
  /** Quests that change something, while that is not safe. */
  readonly afterThisWait: readonly QuestRecord[];
}

/** The records whose usual length fits, then those of unknown length, then the too long ones. */
function byFit(records: readonly QuestRecord[], remainingMs: number): readonly QuestRecord[] {
  return [
    ...records.filter(({ usualMs }) => usualMs !== undefined && usualMs <= remainingMs),
    ...records.filter(({ usualMs }) => usualMs === undefined),
    ...records.filter(({ usualMs }) => usualMs !== undefined && usualMs > remainingMs),
  ];
}

/**
 * Sorts the quests into the picker's groups. A parked or saved id that has
 * no record any more is left out, and a quest that must wait for the end of
 * this wait is in that group alone, even when it was started before.
 *
 * @param input - The quests and what is known of the wait.
 * @returns The three groups; each keeps the given order where no rule says otherwise.
 */
export function buildPickerList(input: PickerInput): PickerList {
  const { records, parked, savedIds, remainingMs, changesSafe } = input;
  const allowed = records.filter(({ changes }) => changesSafe || !changes);
  const startedIds = new Set(parked === undefined
    ? savedIds
    : [parked.questId, ...savedIds]);
  const others = allowed.filter(({ id }) => !startedIds.has(id));
  return {
    resume: [...startedIds].flatMap((startedId) => allowed.filter(({ id }) => id === startedId)),
    now: remainingMs === undefined
      ? others
      : byFit(others, remainingMs),
    afterThisWait: records.filter(({ changes }) => changes && !changesSafe),
  };
}
