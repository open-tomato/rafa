/**
 * The values of the two `learning.hypothesis` keys and their readers:
 * how long a hypothesis, a lesson a backfill run made up, may go
 * unmatched before it is retracted, and what that length counts.
 *
 * `core-section.ts` declares the two settings over them, and
 * `sections.ts` exports every name here. They sit in a file of their own
 * because `config-sections.ts` is near the 800-line cap of
 * `context/source.md`.
 *
 *   - `learning.hypothesis.retractAfter` is a whole number of 1 or more,
 *     or the word `disabled`, which keeps every hypothesis until a
 *     finding settles it. `0` and `-1` are refused and not read as
 *     "off": a limit of 0 would retract each hypothesis on the first
 *     push after its run, and `disabled` is already the word for off.
 *   - `learning.hypothesis.retractUnit` is `loops` alone. `stretches` is
 *     refused in words of its own, since a person may mean it: nothing
 *     counts stretches, so a limit in them would never be reached.
 */
import type { Reader } from './config-sections.js';

import { oneOf, recurrenceCount, refused } from './config-sections.js';

/** The word that keeps a hypothesis however long nothing matches it. */
export const RETRACT_DISABLED = 'disabled';

/** How many units a hypothesis may go unmatched, or {@link RETRACT_DISABLED}. */
export type RetractAfter = number | typeof RETRACT_DISABLED;

/** The units `learning.hypothesis.retractAfter` may count, in the order a refusal lists them. */
export const RETRACT_UNITS = ['loops'] as const;

/** What `learning.hypothesis.retractAfter` counts. */
export type RetractUnit = (typeof RETRACT_UNITS)[number];

/** The unit refused in words of its own; see the module note. */
const UNCOUNTED_UNIT = 'stretches';

/** Accepts a whole number of 1 or more, or `disabled`; see the module note. */
export const retractAfter: Reader<RetractAfter> = (raw, at) => raw === RETRACT_DISABLED
  || recurrenceCount(raw, at).value !== undefined
  ? { value: raw as RetractAfter, problems: [], extras: [] }
  : refused(at, raw, `a count, a whole number of 1 or more, or ${RETRACT_DISABLED}`);

/** Accepts one of {@link RETRACT_UNITS}, and says why `stretches` is none; see the module note. */
export const retractUnit: Reader<RetractUnit> = (raw, at) => raw === UNCOUNTED_UNIT
  ? refused(at, raw, `${RETRACT_UNITS.join(', ')}: no stretch add-on exists to count ${UNCOUNTED_UNIT}`)
  : oneOf(RETRACT_UNITS)(raw, at);
