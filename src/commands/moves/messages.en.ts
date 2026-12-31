/**
 * The English words of what the `rafa moves` commands print, by message
 * name.
 *
 * A `{slot}` is where a value goes
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the
 * words of one line.
 */

/** The words of the `rafa moves` commands. */
export const MESSAGES_EN = {
  'propose.found': {
    one: '{count} move since {mergeBase}, the last commit shared with {base}:',
    other: '{count} moves since {mergeBase}, the last commit shared with {base}:',
  },
  'propose.none': 'Nothing to propose. Since {mergeBase}, the last commit shared with {base}, no file was renamed, or the project\'s moves hold each rename already.',
  'propose.owner': 'Fill in owner, who answers for the move. The config refuses an entry without one.',
  'propose.versions': 'The versions are suggestions: check validFrom, validTo and expires against the releases of this project.',
  'propose.paste': 'To keep an entry, paste it into the list of moves in the project\'s config: after "- " in YAML, with a comma between two in TypeScript.',
  'propose.unwritten': 'Nothing was written.',
  'propose.version-unread': 'the versions are counted from 0.0.0, since {problem}',
  'refused.base-reads-as-option': 'the base "{base}" opens with "-", so git would read it as an option. Name a branch, a tag or a commit',
  'refused.base-not-found': 'no branch, tag or commit is named "{base}", here or on origin. Fetch it, or name another base: {usage}',
  'refused.unrelated-histories': '"{base}" and HEAD share no commit. In a shallow clone, run git fetch --unshallow first',
  'refused.git-failed': 'git could not compare HEAD with "{base}": {said}',
  'refused.silent': 'it gave no reason',
} as const;
