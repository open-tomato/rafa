/**
 * The English words of what the run package says while it works, by
 * message name. `messages.ts` beside it holds one function per message and
 * is the file a module imports.
 *
 * A `{slot}` is where a value goes, and each function's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line: a blank line around them is the message's to draw.
 *
 * The `loop.task-ended-…` words are said on a terminal alone, as the last
 * row of a task's live line (`taskEnded` in `messages.ts`).
 */

/** The run package's words, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'loop.lessons-pushed': '   Pushed {count} lesson(s) to the `{adapter}` learning adapter: {rules}.',
  'loop.nothing-to-commit': '   Nothing to commit: the task changed no tracked file.',
  'loop.paused': '⏸️  Session {session} is paused before its next task: `rafa loop resume` goes on, and `rafa loop stop` ends the run.',
  'loop.resumed': '▶️  Session {session} resumed.',
  'loop.task-committed': '   Committed {sha} {subject}',
  'loop.task-committed-unnamed': '   Committed unknown sha {subject}',
  'loop.task-done': '✅ Task done: {task}',
  'loop.task-ended-budget': '⛔ Task stopped on its budget: {task}',
  'loop.task-ended-checkout-moved': '⛔ Task stopped, the checkout moved: {task}',
  'loop.task-ended-commit-refused': '❌ Task not committed, git refused it: {task}',
  'loop.task-ended-failed': '❌ Task session failed: {task}',
  'loop.task-ended-held': '⛔ Task held by its own report: {task}',
  'loop.task-ended-interrupted': '⚠️  Task interrupted: {task}',
  'loop.task-ended-nothing-left': '⛔ Task left neither a report nor a commit: {task}',
  'loop.task-resumed': '⚠️  Resuming blocked task: {task}',
  'loop.task-routed': '   Routed as: {flags}',
  'loop.task-routed-partly': '   Routed as: {flags} ({suppressed} left to the agent)',
  'loop.task-started': '🔄 Executing task: {task}',
} as const;
