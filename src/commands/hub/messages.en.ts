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
} as const;
