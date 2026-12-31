/**
 * The English words of what the loop itself says while it works
 * (`src/start.ts`), of what `rafa stretch item --resume` says, and of what
 * the help prints around the commands' own declarations
 * (`src/cli/help.ts`). The first two are messages: their keys are message
 * names, and `messages.ts` beside it holds one function for each, which is
 * the file a module imports to say one. The `help.` keys are no messages:
 * the help reads them here, through a translator of its own. What the
 * modules of the run package say is in `packages/rafa-run/src/output/`.
 *
 * A `{slot}` is where a value goes, and each function's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line: a blank line around them is the message's to draw.
 */

/** The words of these messages, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'help.default': 'default {value}',
  'help.deprecated': 'since {since}; use "{spelling}"',
  'help.heading.actions': 'Actions',
  'help.heading.arguments': 'Arguments',
  'help.heading.commands': 'Commands',
  'help.heading.deprecated': 'Deprecated',
  'help.heading.description': 'Description',
  'help.heading.examples': 'Examples',
  'help.heading.flags': 'Flags',
  'help.heading.global-flags': 'Global flags',
  'help.heading.outputs': 'Outputs',
  'help.heading.quick-start': 'Quick start',
  'help.heading.see-also': 'See also',
  'help.heading.spends': 'Spends',
  'help.heading.subjects': 'Subjects',
  'help.heading.usage': 'Usage',
  'help.required': 'required',
  'help.spends-legend': 'starts Claude Code sessions, which spend your Claude usage',
  'help.tagline': 'run a plan through the ralph loop, one task per session',
  'help.usage.action': 'arguments, flags, examples',
  'help.usage.subject': 'actions for a subject',
  'loop.interrupted': '⚠️  Interrupted. Task marked as blocked. Run again to resume.',
  'loop.plan-injected': '🧭 Task sessions are handed the plan as `{mode}` ({source}); the wrap-up is handed all of it.',
  'loop.tracker-created': '📋 Creating new plan tracker at {tracker}...',
  'loop.tracker-resumed': '📋 Resuming from existing {tracker}...',
  'stretch.pull-request-read': 'read #{number} from {file}',
} as const;
