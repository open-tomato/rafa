/**
 * The English words of what the loop itself says while it works
 * (`src/start.ts`), by message name. `messages.ts` beside it holds one
 * function per message and is the file a module imports. What the modules
 * of the run package say is in `packages/rafa-run/src/output/`.
 *
 * A `{slot}` is where a value goes, and each function's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line: a blank line around them is the message's to draw.
 */

/** The loop's words, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'loop.interrupted': '⚠️  Interrupted. Task marked as blocked. Run again to resume.',
  'loop.plan-injected': '🧭 Task sessions are handed the plan as `{mode}` ({source}); the wrap-up is handed all of it.',
  'loop.tracker-created': '📋 Creating new plan tracker at {tracker}...',
  'loop.tracker-resumed': '📋 Resuming from existing {tracker}...',
} as const;
