/**
 * The English words of what the board package prints, by message name.
 * `issue-list-rows.ts` beside it fills them for `rafa issue list`, and
 * `messages.ts` for the lines said while a command works.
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
  'progress.adds': 'adding issues',
  'progress.facts': 'reading facts',
  'progress.writes': 'writing fields',
  'progress.start': '{phase}: {total}',
  'progress.progress': '{phase}: {done}/{total}, {elapsed}',
  'progress.end': '{phase}: {done}/{total}, {refused} refused, {elapsed}',
  'progress.wait': 'pausing {seconds} s between writes (board.project.writePauseMs)',
  'retry': 'retrying {subject} ({attempt} of {of}): {reason}',
} as const;
