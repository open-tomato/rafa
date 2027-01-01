/**
 * The records the Learning port passes, and the answers it gives: core's
 * declaration of the seven types `packages/rafa/src/ports/index.ts` names for it.
 *
 * The learning library declares the same seven in
 * `packages/rafa-inventory/src/learning/types.ts` and keeps them there. That
 * folder imports nothing outside itself, and core imports nothing above it,
 * so neither side can take the other's declaration: each declares its own,
 * and
 * `src/tests/learning-contract.test.ts` holds every pair mutually
 * assignable, so a field added, dropped or retyped on one side alone
 * fails to compile there.
 *
 * Types only, as `index.ts` and `log-level.ts` beside it are: the module
 * holds no runtime value, so importing it runs nothing. The fields are
 * snake case, as the distributed-learning spec spells the record a sync
 * payload carries.
 */

/**
 * One instinct: a trigger, the action to take on it, and how far to
 * trust that action.
 */
export interface InstinctRecord {
  id: string;
  trigger: string;
  action: string;
  /** `sha256(trim(lower(action)))`: two records share an action by it. */
  action_hash: string;
  /** From 0.3 to 0.9. */
  confidence: number;
  /**
   * The weight a merge gives the confidence. Once a record carries
   * {@link InstinctRecord.sources}, it equals that list's length.
   */
  usage_count: number;
  /**
   * The distinct `source_id`s that confirmed the record. A merge takes
   * the union, which is what makes a source pushing one record twice
   * count once. Left out by a record written before sources were kept.
   */
  sources?: string[];
  /** The recurrence key; phase 2's field. */
  artifact?: string;
  signal: 'loud' | 'silent';
  /**
   * A `flagged` record is excluded from every blessed bundle. A
   * `retracted` one is a hypothesis no live finding matched in time: it
   * is kept, with its {@link InstinctRecord.hypothesis}, never deleted.
   */
  status: 'active' | 'flagged' | 'retracted';
  /**
   * The path of the page the wrap-up wrote the record into. A promoted
   * record leaves every blessed bundle, because the page now carries it.
   */
  promoted_to?: string;
  /**
   * Marks a lesson a backfill run made up rather than one a live finding
   * confirmed, `run` naming that run and never blank. Left out by every
   * ordinary lesson.
   */
  hypothesis?: { run: string };
  created_at: string;
  updated_at: string;
}

/**
 * What one source pushes. Under the `local` adapter the source is the
 * task's session id, so two tasks of one plan are two sources.
 */
export interface SyncPayload {
  source_id: string;
  instincts: InstinctRecord[];
}

/** What a pull answers: the instincts blessed for injection. */
export interface BlessedBundle {
  version: string;
  instincts: InstinctRecord[];
}

/**
 * The rule a merge applied to one incoming record, one per row of the
 * spec's merge table plus the record whose trigger nothing shares and
 * the one that converts a hypothesis:
 *
 *   - `new-trigger`: no held record shares the trigger, so it is kept. A
 *     hypothesis its run had not pushed reads it on any trigger.
 *   - `same-action`: the same `action_hash`, so the confidences are
 *     weighted by usage and the sources joined. A hypothesis its run
 *     already pushed reads it too, and changes nothing.
 *   - `higher-confidence`: a different action, confidences more than
 *     0.10 apart, so the higher one wins.
 *   - `flagged`: a different action, confidences within 0.10, so both
 *     are kept and flagged.
 *   - `hypothesis-converted`: a live finding with the trigger and
 *     `action_hash` of a hypothesis, which becomes an ordinary lesson.
 *     It names the decision whatever rule then settled the trigger.
 */
export type MergeRule =
  | 'new-trigger'
  | 'same-action'
  | 'higher-confidence'
  | 'flagged'
  | 'hypothesis-converted';

/** Which rule applied to one incoming record, and what it produced. */
export interface MergeDecision {
  incoming: InstinctRecord;
  rule: MergeRule;
  /** The records the trigger is held as once the rule has applied. */
  produced: InstinctRecord[];
}

/**
 * What a merge did, so a consumer can log each decision.
 *
 * The spec names `discarded` and describes the rest, a list saying which
 * rule applied to each incoming record and what it produced, without
 * naming it; `decisions`, {@link MergeDecision} and the
 * {@link MergeRule} names are the learning library's, and this module
 * spells them as the library does.
 */
export interface MergeResult {
  /** One per incoming record, in the payload's order. */
  decisions: MergeDecision[];
  /** The records a higher-confidence action displaced; none is deleted. */
  discarded: InstinctRecord[];
  /**
   * The hypotheses this merge set `retracted`, as they are now held, on
   * any trigger. Left out by a merge that retracts nothing.
   */
  retracted?: InstinctRecord[];
}

/**
 * Every unflagged held record taking one action, across triggers: what
 * the library's `sameActionGroups` answers, derived from the held set and
 * never stored. A hypothesis and a `retracted` record are no member.
 */
export interface SameActionGroup {
  /** The `action_hash` every member shares. */
  action_hash: string;
  /**
   * The group's records, `flagged` and set-aside ones left out, by
   * confidence, then `usage_count`, both highest first, then `id`.
   */
  members: InstinctRecord[];
  /**
   * The union of the members' sources, in code-unit order; a member
   * naming none counts as its own `id`.
   */
  sources: string[];
  /**
   * The members' pooled confidence, by `merge`'s same-action
   * arithmetic, at two decimals: three sources at 0.5 read 0.6.
   */
  confidence: number;
  /** The record the group is named by: the first of `members`. */
  named: InstinctRecord;
}
