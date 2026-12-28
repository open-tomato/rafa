/**
 * The English words of what the loop says about what a task or a run left
 * behind, by message name (`messages-follow-up.ts`). `messages.en.ts`
 * joins them with the words of the other groups.
 *
 * `loop.triage-note` has no sentence here: `describeStartTriage`
 * (`start/triage.ts`) words each note, beside the warnings it words too.
 */

/** The words of the follow-up group. */
export const MESSAGES_FOLLOW_UP_EN = {
  'loop.conventions-added': {
    one: '   Conventions: added {count} line to the body of pull request {pull}.',
    other: '   Conventions: added {count} lines to the body of pull request {pull}.',
  },
  'loop.conventions-held': '   Conventions: pull request {pull} already holds every line.',
  'loop.decision-applied': '🧭 Applying --decide={strategy}, named on the line, to line {line}.',
  'loop.decision-started': '🧭 Deciding how the run goes on after the stop on line {line}: one read-only session (--continue).',
  'loop.follow-ups-added': {
    one: '   Follow-ups: added {count} line to {issue}, {title}.',
    other: '   Follow-ups: added {count} lines to {issue}, {title}.',
  },
  'loop.follow-ups-held': '   Follow-ups: {issue}, {title}, already holds every line.',
  'loop.follow-ups-line': '   {line}',
  'loop.follow-ups-opened': {
    one: '   Follow-ups: opened {issue}, {title}, with {count} line.',
    other: '   Follow-ups: opened {issue}, {title}, with {count} lines.',
  },
  'loop.follow-ups-untracked': '📝 {title}, with no tracker to hold them ({reason}):',
  'loop.lesson-promoted': '   Lesson `{lesson}` promoted to {path}.',
  'loop.passed-over-kept': '⏭  Passing over {tasks} task(s) the plan\'s last --continue run passed over, while they stay [BLOCKED].',
  'loop.passed-over-returned': '↩️  {tasks} task(s) the last --continue run passed over no longer read [BLOCKED], so this run takes them again.',
  'loop.stale-doc-absent': '   Stale docs: {issue} no longer holds the line unticked: {line}',
  'loop.stale-doc-added': '   Stale docs: added to {issue}, {title}: {line}',
  'loop.stale-doc-held': '   Stale docs: {issue}, {title}, already holds: {line}',
  'loop.stale-doc-kept': '   Stale docs: kept for the print after the last task ({reason}): {line}',
  'loop.stale-doc-opened': '   Stale docs: opened {issue}, {title}, with: {line}',
  'loop.stale-doc-ticked': '   Stale docs: ticked in {issue}: {line}',
  'loop.stale-doc-unticked': '   Stale docs: not ticked ({reason}): {line}',
  'loop.stale-docs-line': '   - [ ] {line}',
  'loop.stale-docs-untracked': '📝 Stale documentation the doc task could not settle, with no tracker to hold "{title}":',
  'loop.triage-note': '   {note}',
  'loop.triage-tracker': '   Triage: public bugs of this run go to the `{tracker}` tracker.',
  'loop.triage-tracker-fallback': '   Triage: public bugs of this run go to the `{tracker}` tracker, having passed over {passedOver}.',
  'loop.unpromoted-held': '   Pull request {pull} already names the lessons it does not carry.',
  'loop.unpromoted-written': '   Pull request {pull} now names the lessons it does not carry.',
} as const;
