/**
 * The learning library's entry: everything `src/learning/` offers a
 * caller, published as the package's `./learning` subpath.
 *
 * The library settles lessons pushed from task reports: {@link merge}
 * folds one source's payload into the held set by fixed rules, with
 * {@link MergeOptions} saying what converts or retracts a hypothesis,
 * {@link bless} picks the records a task may use,
 * {@link promotable} names the ones that recurred enough to promote, and
 * {@link sameActionGroups} reads the records taking one action across
 * triggers as one group.
 * {@link actionHash} and {@link triggerKey} are the identities the rules
 * compare by, and {@link GAP}, {@link SOURCE_STEP},
 * {@link CONFIDENCE_MIN} and {@link CONFIDENCE_MAX} the constants they
 * read.
 *
 * The record and result types are declared in `./types.js` and
 * re-exported here as types, so importing the entry adds no value for
 * them. `packages/rafa/src/ports/index.ts` exports core's declaration of
 * the seven the port passes, from `packages/rafa/src/ports/learning.ts`,
 * and `src/tests/learning-contract.test.ts` holds each pair mutually
 * assignable, so a service typing a `Learning`
 * adapter against `./ports` and one calling the library through
 * `./learning` read the same shapes.
 *
 * Like the rest of `src/learning/`, the entry imports nothing from the
 * rest of `src/`: it needs no `bun:` module, only `node:crypto`, and
 * importing it runs nothing.
 */
export type { BlessOptions, PromoteOptions } from './bless.js';
export type { MergeOptions } from './hypothesis.js';
export type {
  BlessedBundle,
  InstinctRecord,
  MergeDecision,
  MergeResult,
  MergeRule,
  SameActionGroup,
  SyncPayload,
} from './types.js';

export { bless, promotable } from './bless.js';
export { sameActionGroups } from './groups.js';
export {
  actionHash,
  CONFIDENCE_MAX,
  CONFIDENCE_MIN,
  GAP,
  SOURCE_STEP,
  triggerKey,
} from './identity.js';
export { merge } from './merge.js';
