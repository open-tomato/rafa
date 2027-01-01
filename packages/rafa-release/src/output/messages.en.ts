/**
 * The English words of what the release package prints, by message name.
 * `settle-report.ts` beside it fills them for `rafa release settle`.
 *
 * A `{slot}` is where a value goes, and the translator's type asks for it
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the words
 * of one line, the indentation it opens with included. `{mark}` is the sign
 * of how a step went. A sentence the release step wrote itself, such as the
 * one naming the tags, goes into a slot whole.
 */

/** The release package's words, and the source its other languages are typed from. */
export const MESSAGES_EN = {
  'settle.strategy': 'Strategy: {strategy}',
  'settle.base': 'Base: {ref} at {commit}, version {version}',
  'settle.base-malformed': 'Base: {ref} at {commit}',
  'settle.fragments': 'Fragments, in the order the base received them:',
  'settle.fragments-none': 'Fragments: none waiting',
  'settle.fragment': '  {place}. {path} — {level}, "{title}", added {date} in {commit}',
  'settle.fragment-package': '  {place}. {path} — {level}, "{title}" for {package}, added {date} in {commit}',
  'settle.version': 'Version: {from} → {to}',
  'settle.version-package': 'Version: {package} {from} → {to}',
  'settle.changelog-created': 'Changelog: {changelog} is missing, so the release commit creates it under "{heading}".',
  'settle.lock-created': 'Lock: {lock} is missing, so the release commit creates it at {to}.',
  'settle.lock-added': 'Lock: {lock} records no rafa version, so the release commit adds it at {to}.',
  'settle.lock-planned': 'Lock: {lock} would move from {from} to {to}.',
  'settle.lock-moved': 'Lock: {lock} moved to {to}.',
  'settle.dry-run': 'Dry run: settle would commit "{subject}" on {branch}; nothing was written.',
  'settle.nothing': 'Nothing to settle: no fragment waits that ships a release.',
  'settle.pushed': '{mark} Pushed "{subject}" ({commit}) to {branch}.',
  'settle.pushed-rebuilt': '{mark} Pushed "{subject}" ({commit}) to {branch}, after one rebuild over a base that moved.',
  'settle.superseded': '{mark} {sentence}',
  'settle.pull': '{mark} Release pull request {pull} {action}, "{title}" into {branch}: {url}',
  'settle.pull-held': '{mark} Release pull request {pull} {action}, "{title}" into {branch}; the branch already held this release: {url}',
  'settle.tagged': '{mark} {sentence}',
  'settle.tag-skipped': 'Tag: {sentence}',
  'settle.nothing-to-tag': 'Nothing to tag either: every unit keeps its version.',
  'settle.nothing-to-tag-skill': '  {skill}',
  'settle.next': 'Next:',
  'settle.step': '  {command} — {why}',
  'settle.step-skill': '    {skill}',
  'settle.skill': 'skill: {skill}',
} as const;
