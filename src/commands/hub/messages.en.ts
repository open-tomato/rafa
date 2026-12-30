/**
 * The English words of what the `rafa hub` commands print, by message
 * name. Each command fills its own.
 *
 * A `{slot}` is where a value goes
 * (`packages/rafa/src/core/output/translate.ts`). A pattern holds the
 * words of one line, its indent included.
 */

/** The words of the `rafa hub` commands. */
export const MESSAGES_EN = {
  'login.oauth': 'This hub signs people in through a browser. Open {page}, create a key for this machine there, and paste it here.',
  'login.no-key-routes': 'This hub makes no keys. Paste the key or token whoever runs it gave you. A hub that asks GitHub who you are takes a GitHub token, such as the one "gh auth token" prints.',
  'login.moved': 'This machine knew the hub {hubId} at {from}. From now on every project whose rafa.lock names that hub syncs with {url}. If that is not the same hub, run: rafa hub login {from}',
  'login.done': 'Logged in to {url}, the hub {hubId}. The key is in this machine\'s secret store as {tokenSecret}.',
  'login.unlocked': 'A project whose rafa.lock names this hub finds the key by itself. Any other project needs effort.sync: service, and hub.url and hub.tokenSecret in ~/.rafa/config.yaml:',
  'login.yaml-hub': 'hub:',
  'login.yaml-url': '  url: {url}',
  'login.yaml-token-secret': '  tokenSecret: {tokenSecret}',
  'lock.written': 'Wrote {path}. Every clone holding it must adopt its store to the hub {hubId}, as the project {project}.',
  'lock.login': 'This machine has no login for that hub yet. Run: rafa hub login {url}',
  'lock.commit': 'Commit it to ask that of every clone:',
  'lock.git-add': '  git add {file}',
  'lock.matches': '{path} names the hub {hubId}, and its project section matches the config.',
  'adopt.table': '{table}: {shared} shared, {held} held',
  'adopt.total': 'Total: {shared} shared, {held} held',
  'adopt.git': 'git could not say what is on origin ({problem}), so the rows that need it are counted as held',
  'adopt.conflicts': '{conflicts} rows differ from the hub\'s copy. The store lists them in merge_conflicts.',
  'adopt.done': 'Adopted: this store syncs with the hub {hubId} at {url}, as the project {project}. A held row goes with the push after its branch is seen on origin.',
  'adopt.dry-run': 'Dry run: nothing was written, sent or pulled. The key opens the project {project} on the hub at {url}. Next step: rafa hub adopt',
} as const;
