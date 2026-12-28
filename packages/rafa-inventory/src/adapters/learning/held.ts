/**
 * The `local` Learning adapter's held set, in both directions: a parsed
 * `.md` instinct as the library's `InstinctRecord`, and a record the
 * library's `merge` produced as the `.md` instinct written back.
 *
 * The held set is the `.md` files under `.rafa/instincts/`, which
 * `rafa instinct check|list|show` read, and `packages/rafa-inventory/src/schema/instinct.ts`
 * reads and writes one file. The library settles records that carry the
 * merge fields alone, so each direction owns what the other leaves out.
 *
 * ## A file as a record
 *
 * {@link toHeldRecord} answers the port's fields in the port's order,
 * with `sources`, `artifact`, `promoted_to` and `hypothesis` each left
 * out when the file has none. The `action_hash` is the one the schema computed from
 * the Action section when it read the file, never a stored one.
 *
 * A file never says `flagged`, because the plan has `merge` decide it
 * afresh on every merge and an operator's flag lives in `flags.ndjson` by
 * id. The one status a file may name is `retracted`, and
 * {@link toHeldRecord} answers it, or `active` for a file naming none.
 * {@link toHeldRecords} reads the rest off the whole held set the way
 * `merge` settles it: a trigger (by {@link triggerKey}) held with more
 * than one action is `flagged`, every record on it, and a trigger held
 * with one action is `active`. A record `merge` sets aside, a hypothesis
 * or a `retracted` one, keeps its own status and its action is not
 * counted, so it flags no lesson beside it. A merge leaves several live
 * actions on a trigger only when it flagged them, so the set read back
 * answers what the merge produced. Two demoted files sharing a trigger with different
 * actions read as flagged too, which is what the next merge on that
 * trigger would settle them as.
 *
 * ## A record as a file
 *
 * {@link toHeldInstinct} takes the record's merge fields and the rest
 * from the held set: `kind`, `domain`, `scope`, `source`, `evidence`
 * and `cause`, and `project_id` with them, come from the EARLIEST held
 * member of the record, by `created_at` and then `id`, the order
 * `merge` ages members by. A member is a held instinct on the record's
 * trigger (by {@link triggerKey}) whose action hash is the record's:
 * exactly the held records a `same-action` merge collapses into it. A
 * set-aside record's one member is its own file, by `id`, and a lesson is
 * never described by a set-aside record: one converted from a hypothesis
 * reads as the live finding that confirmed it. A record with no held
 * member, as a `new-trigger` or a converted one is, takes those fields
 * from the `fallback` the caller passes, and without one there is nothing
 * to write it with, so the answer is null. {@link payloadDescription}
 * picks that fallback from a payload by the same rule.
 *
 * Of the statuses only `retracted` is written, as above. `hypothesis`,
 * `usage_count`, `sources`, `artifact` and `promoted_to` are the record's own, an absent
 * `sources` written as none, and the action hash is computed again from
 * the record's `action` by {@link actionHash} rather than copied, so an
 * `Instinct` this module answers carries the hash its file would read.
 *
 * Nothing here opens a file, reads a clock or changes a value passed in.
 */
import type { Instinct } from '../../schema/instinct.js';
import type { InstinctRecord } from '@open-tomato/rafa/ports';

import { isSetAside } from '../../learning/hypothesis.js';
import { actionHash, triggerKey } from '../../learning/index.js';
import { hypothesisFields, RETRACTED_STATUS } from '../../schema/instinct-hypothesis.js';

/**
 * The fields of a `.md` instinct the library's record does not carry,
 * which a record written back takes from its earliest held member.
 */
export type HeldDescription = Pick<
  Instinct,
  'kind' | 'domain' | 'scope' | 'source' | 'evidence' | 'cause' | 'projectId'
>;

/**
 * A payload record as this adapter reads it: the port's record, and the
 * fields of the `.md` form it does not carry, for a record written with
 * no held member to take them from. See the module note.
 */
export interface DescribedInstinctRecord extends InstinctRecord {
  description?: HeldDescription;
}

/** Orders two strings by code unit, as `merge` does. */
function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/** Oldest first: by `created_at`, then `id`. */
function byAge(left: Instinct, right: Instinct): number {
  return compareText(left.createdAt, right.createdAt) || compareText(left.id, right.id);
}

/**
 * `instinct` as the library reads it: the port's fields in the port's
 * order, `active` unless the file says `retracted`, with each optional
 * field left out when the file has none.
 *
 * @param instinct - a record `parseInstinct` answered.
 * @returns a new record; `instinct` is not changed.
 */
export function toHeldRecord(instinct: Instinct): InstinctRecord {
  return {
    id: instinct.id,
    trigger: instinct.trigger,
    action: instinct.action,
    action_hash: instinct.actionHash,
    confidence: instinct.confidence,
    usage_count: instinct.usageCount,
    ...instinct.sources.length > 0
      ? { sources: [...instinct.sources] }
      : {},
    ...instinct.artifact === null
      ? {}
      : { artifact: instinct.artifact },
    signal: instinct.signal,
    status: instinct.status ?? 'active',
    ...instinct.promotedTo === null
      ? {}
      : { promoted_to: instinct.promotedTo },
    ...instinct.hypothesis === undefined
      ? {}
      : { hypothesis: { run: instinct.hypothesis.run } },
    created_at: instinct.createdAt,
    updated_at: instinct.updatedAt,
  };
}

/**
 * The held set as the library reads it, in the order given, each record
 * `flagged` when its trigger is held with more than one action and
 * `active` otherwise. A set-aside record counts for neither and keeps its
 * own status.
 *
 * @param held - every `.md` instinct the held set holds.
 * @returns one new record per instinct.
 */
export function toHeldRecords(held: readonly Instinct[]): InstinctRecord[] {
  const actions = new Map<string, Set<string>>();
  for (const instinct of held.filter((each) => !isSetAside(each))) {
    const key = triggerKey(instinct.trigger);
    actions.set(key, (actions.get(key) ?? new Set<string>()).add(instinct.actionHash));
  }
  return held.map((instinct) => {
    const record = toHeldRecord(instinct);
    return !isSetAside(instinct) && actions.get(triggerKey(instinct.trigger))!.size > 1
      ? { ...record, status: 'flagged' }
      : record;
  });
}

/**
 * Whether `member` may describe `record`: on its trigger with its action
 * and, by whether `record` is set aside, its own file or a live lesson.
 */
function describes(
  member: Parameters<typeof isSetAside>[0] & Pick<InstinctRecord, 'id' | 'trigger'>,
  memberHash: string,
  record: InstinctRecord,
): boolean {
  return memberHash === record.action_hash
    && triggerKey(member.trigger) === triggerKey(record.trigger)
    && isSetAside(member) === isSetAside(record)
    && (!isSetAside(record) || member.id === record.id);
}

/**
 * The earliest held member of `record`: the oldest held instinct on its
 * trigger carrying its action hash, or null when the held set has none.
 * A set-aside record's is its own file alone, and no other's is one.
 *
 * @param record - a record `merge` produced.
 * @param held - the `.md` instincts held before the merge.
 */
export function earliestHeldMember(
  record: InstinctRecord,
  held: readonly Instinct[],
): Instinct | null {
  const members = held.filter((instinct) => describes(instinct, instinct.actionHash, record));
  return [...members].sort(byAge)[0] ?? null;
}

/**
 * The description of the earliest payload record that may describe
 * `record`, by {@link earliestHeldMember}'s rule, and carries one, or
 * undefined when none does.
 *
 * @param record - a record `merge` produced.
 * @param payload - the records the merge was handed, as they were pushed.
 */
export function payloadDescription(
  record: InstinctRecord,
  payload: readonly DescribedInstinctRecord[],
): HeldDescription | undefined {
  const members = payload.filter((candidate) => candidate.description !== undefined
    && describes(candidate, candidate.action_hash, record));
  const byRecordAge = (left: InstinctRecord, right: InstinctRecord): number => (
    compareText(left.created_at, right.created_at) || compareText(left.id, right.id));
  return [...members].sort(byRecordAge)[0]?.description;
}

/**
 * `record` as the `.md` instinct written back, described by its earliest
 * held member or, when it has none, by `fallback`.
 *
 * @param record - a record `merge` produced.
 * @param held - the `.md` instincts held before the merge.
 * @param fallback - what describes a record no held instinct is a
 *   member of, such as a `new-trigger` record.
 * @returns the instinct to write, or null when neither a held member
 *   nor `fallback` describes the record.
 */
export function toHeldInstinct(
  record: InstinctRecord,
  held: readonly Instinct[],
  fallback?: HeldDescription,
): Instinct | null {
  const description: HeldDescription | undefined = earliestHeldMember(record, held) ?? fallback;
  if (description === undefined) {
    return null;
  }
  return {
    id: record.id,
    trigger: record.trigger,
    kind: description.kind,
    domain: description.domain,
    confidence: record.confidence,
    usageCount: record.usage_count,
    sources: [...record.sources ?? []],
    artifact: record.artifact ?? null,
    signal: record.signal,
    scope: description.scope,
    projectId: description.projectId,
    source: description.source,
    evidence: [...description.evidence],
    promotedTo: record.promoted_to ?? null,
    ...hypothesisFields({
      ...record.hypothesis === undefined
        ? {}
        : { hypothesis: record.hypothesis },
      ...record.status === RETRACTED_STATUS
        ? { status: RETRACTED_STATUS }
        : {},
    }),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    action: record.action,
    cause: description.cause,
    actionHash: actionHash(record.action),
  };
}
