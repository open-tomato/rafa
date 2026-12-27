/**
 * The English words of what `rafa effort calibrate` prints, by message
 * name. `calibrate-report.ts` beside it fills them.
 *
 * A `{slot}` is where a value goes, and a pattern with `one` and `other`
 * is picked by its `count` (`packages/rafa/src/core/output/translate.ts`).
 * A pattern holds the words of one line, its indent included.
 */

/** The words of `rafa effort calibrate`. */
export const MESSAGES_EN = {
  'calibrate.head': '{method}@{version} ({factKind}) from {from} to {to}',
  'calibrate.unmeasured': {
    one: '{count} commit no pull request brought in, left out of every count.',
    other: '{count} commits no pull request brought in, left out of every count.',
  },
  'calibrate.unasked': {
    one: '{count} commit in the epoch, not measured.',
    other: '{count} commits in the epoch, none of them measured.',
  },
  'calibrate.regime': {
    one: '{regime}: {count} commit measured',
    other: '{regime}: {count} commits measured',
  },
  'calibrate.precision': '  precision {value}  ({right} right of {found} found)',
  'calibrate.precision-none': '  precision none, since the method found no link',
  'calibrate.recall': '  recall    {value}  ({right} found of {links} true)',
  'calibrate.recall-none': '  recall    none, since there was no true link to find',
  'calibrate.mismatches': '  Worst mismatches:',
  'calibrate.mismatch': '    {sha}  found {found}, expected {expected}  {subject}',
  'calibrate.issues-more': '{shown} and {more} more',
  'calibrate.no-issue': 'none',
  'calibrate.no-provider': '{regime}: uncalibrated. There is no pull request provider to measure against (pr.provider: none).',
  'calibrate.no-commits': '{regime}: uncalibrated. No pull request of this regime brought in a commit of the epoch.',
  'calibrate.written': '  Recorded as {id}.',
  'calibrate.held': '  Already recorded as {id} on {measuredAt}. The stored record stays, and nothing was written:',
  'calibrate.held-numbers': '    precision {precision}, recall {recall}, {right} right, {wrong} wrong, {missed} missed, sample {sample}',
  'calibrate.dry': 'Nothing was written. Run it again with --record to store the measurement.',
  'calibrate.record-none': 'No record was written, since no regime was measured.',
} as const;
