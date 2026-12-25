/**
 * The English words of what the run package says while it works, by
 * message name. `messages.ts` beside it holds one function per message and
 * is the file a module imports.
 *
 * A `{slot}` is where a value goes, and each function's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line: a blank line around them is the message's to draw.
 */

/** The run package's words, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'loop.paused': '⏸️  Session {session} is paused before its next task: `rafa loop resume` goes on, and `rafa loop stop` ends the run.',
  'loop.resumed': '▶️  Session {session} resumed.',
} as const;
