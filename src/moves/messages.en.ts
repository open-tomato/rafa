/**
 * The English words of what the checks on a record of moves print, by
 * message name.
 *
 * A `{slot}` is where a value goes
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the
 * words of one line. `{old}` and `{new}` come with their quotes.
 */

/** The words of the moves messages. */
export const MESSAGES_EN = {
  'old-name.path': 'The path {old} moved to {new}.',
  'old-name.config-key': 'The config key {old} was renamed to {new}.',
  'old-name.commit': 'Moved in commit {commit}',
  'old-name.fix-command': 'To fix it, run: {command}',
  'old-name.fix-path': 'To fix it, rename {old} to {new}.',
  'old-name.fix-config-key': 'To fix it, rename the key {old} to {new} in the rafa config.',
  'old-name.warn-only': 'To be warned instead of stopped, set in the rafa config: {setting}',
} as const;
