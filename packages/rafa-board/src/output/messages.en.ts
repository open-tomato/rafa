/**
 * The English words of what the board package prints, by message name.
 * `issue-list-rows.ts` beside it fills them for `rafa issue list`.
 *
 * A `{slot}` is where a value goes, and the translator's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line. The words heading a table's columns stay with the table.
 */

/** The board package's words, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'issues.tracker': 'Tracker: {tracker}',
  'issues.upstream': '{head} on {upstream}',
  'issues.roadmap': 'Roadmap: #{number}',
  'issues.none': 'No issues.',
} as const;
