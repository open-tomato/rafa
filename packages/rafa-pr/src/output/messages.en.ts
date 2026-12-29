/**
 * The English words of what the pr package says while it works, by message
 * name. `messages.ts` beside it holds one function per message and is the
 * file a module imports.
 *
 * A `{slot}` is where a value goes, and the translator's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line, the indentation it opens with included. The line on a merged
 * branch is two patterns, one after the other: where the base was pulled
 * (`pr.base-here`, `pr.base-elsewhere`), then what became of the branch,
 * which opens with its own punctuation. `{mark}` is the sign a finished
 * step opens with.
 *
 * The lines another module writes whole are not here: the two ticks', the
 * freed loop worktree's, the untracked paths', the release guard's and the
 * unblock reading's.
 */

/** The pr package's words, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'pr.merge-summary': '{pull} {title} — {branch} → {base} — {method}',
  'pr.merge-summary-untitled': '{pull} — {branch} → {base} — {method}',
  'pr.merged': 'Merged {pull} into {base} ({method}).',
  'pr.not-merged': 'Nothing was merged.',
  'pr.commented': 'Commented on {pull} that it was merged with no checks: {url}',
  'pr.no-board': 'no open {label} board lists {issues}, so nothing was ticked.',
  'pr.step-done': '{mark} {step}',
  'pr.step-skipped': '{step}: skipped — {why}',
  'pr.step-retried': '{step}: retrying after {command}',
  'pr.base-here': '{base} is checked out and pulled',
  'pr.base-elsewhere': '{base} is pulled in {path} and this checkout is detached at it',
  'pr.branch-kept': '; {branch} is kept locally and on {remote}, since {why}.',
  'pr.ready-both-gone': ', and {branch} is gone locally and on {remote}.',
  'pr.ready-local-gone': ', and {branch} is gone locally; {remote} had already deleted it.',
  'pr.ready-remote-gone': ', and {branch} is gone on {remote}; there was no local branch to delete.',
  'pr.ready-none-left': '; {branch} had no local branch, and {remote} had already deleted it.',
  'pr.freed': {
    one: '{mode}: the merge freed {count} issue, whose blockers GitHub cleared when {closed} closed, so nothing was written:',
    other: '{mode}: the merge freed {count} issues, whose blockers GitHub cleared when {closed} closed, so nothing was written:',
  },
  'pr.freed-issue': '   {issue} {title}',
  'pr.freed-issue-untitled': '   {issue}',
  'pr.follow-ups': 'Follow-ups:',
  'pr.follow-up': '   {command} — {why}',
} as const;
