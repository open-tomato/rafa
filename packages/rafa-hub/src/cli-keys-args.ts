/**
 * The arguments of `rafa-hub keys`: {@link keysCommandOf} reads them into
 * the one {@link KeysCommand} `cli-keys.ts` sends to the hub, and `bin.ts`
 * asks it whether the arguments name a command at all.
 *
 * It answers one of three things:
 *
 *   - a {@link KeysCommand}, ready to send but for its name, which
 *     `cli-keys.ts` checks;
 *   - a {@link KeysRefusal} for a command whose `--project` flags are
 *     wrong: none on a create, a grant or a revoke, two on a grant or a
 *     revoke, one project twice, no project's id, no level or an unknown
 *     one, a level on a revoke, and any on a command that takes none;
 *   - null for everything else, which the usage line answers.
 *
 * A refusal repeats a project only when it is a project's id, and never a
 * level, since a person may have pasted a key into either.
 *
 * Whether the hub lists a project, and whether the user may grant it, is
 * the hub's to answer. `*`, every project, is read like an id, so a key
 * made before the picks can have it revoked; the hub refuses to grant it.
 */
import type { HubKeyPick } from './identity/key-store.js';

import { HUB_LEVELS } from './identity/port.js';
import { isLevel, isPickProject } from './server-keys.js';

/** The flag naming the hub `rafa-hub keys` reaches, its URL after the `=`. */
export const HUB_FLAG = '--hub=';

/** The flag naming a project, and its level on a create and a grant, after the `=`. */
export const PROJECT_FLAG = '--project=';

/** What `rafa-hub keys` does, by its first argument. */
export type KeysSubcommand = 'list' | 'projects' | 'create' | 'grant' | 'revoke' | 'pause' | 'delete';

/** The subcommands of `rafa-hub keys`, in the order its usage line names them. */
export const KEYS_SUBCOMMANDS: readonly KeysSubcommand[] = Object.freeze(['list', 'projects', 'create', 'grant', 'revoke', 'pause', 'delete']);

/** What `rafa-hub keys` takes, as a refused argument list says it. */
export const KEYS_USAGE = 'rafa-hub keys <list | projects | create <name> --project=<id>:<level>... | grant <name> --project=<id>:<level> | revoke <name> --project=<id> | pause <name> | delete <name>> [--hub=<url>]';

/** What one subcommand is sent with; each `name` is as typed and not yet checked. */
type KeysAction =
  | { readonly subcommand: 'list' }
  | { readonly subcommand: 'projects' }
  | { readonly subcommand: 'pause' | 'delete'; readonly name: string }
  | { readonly subcommand: 'create'; readonly name: string; readonly picks: readonly HubKeyPick[] }
  | { readonly subcommand: 'grant'; readonly name: string; readonly pick: HubKeyPick }
  | { readonly subcommand: 'revoke'; readonly name: string; readonly project: string };

/** One `rafa-hub keys` run, as its arguments name it. */
export type KeysCommand = KeysAction & {
  /** The `--hub` flag's URL, or null when it is left out. */
  readonly hub: string | null;
};

/** A `rafa-hub keys` run whose `--project` flags are wrong. */
export interface KeysRefusal {
  readonly subcommand: KeysSubcommand;
  /** Why, in one line, repeating no level and no text that is not a project's id. */
  readonly refused: string;
}

/** Where a person reads the ids and levels they may give. */
const SEE_PROJECTS = 'run rafa-hub keys projects for the projects you may grant';

/** How a pick is written. */
const PICK_FORM = `${PROJECT_FLAG}<id>:<level>, the level ${HUB_LEVELS.join(' or ')}`;

/** What a `--project` holding no project's id is told. */
const NO_ID = `a --project names no project's id; ${SEE_PROJECTS}`;

/** The pick `written` (`<id>:<level>`) holds, or the refusal's line. */
function readPick(written: string): HubKeyPick | string {
  const colon = written.lastIndexOf(':');
  const project = colon === -1
    ? written
    : written.slice(0, colon);
  const level = colon === -1
    ? ''
    : written.slice(colon + 1);
  if (!isPickProject(project)) return NO_ID;
  if (level === '') return `project ${project} has no level; write it as ${PICK_FORM}`;
  return isLevel(level)
    ? { project, level }
    : `project ${project} has an unknown level; write it as ${PICK_FORM}`;
}

/** The picks `written` hold, each project once, or the first refusal's line. */
function readPicks(written: readonly string[]): readonly HubKeyPick[] | string {
  const read = written.map(readPick);
  const refused = read.find((pick) => typeof pick === 'string');
  if (refused !== undefined) return refused;

  const picks = read.filter((pick) => typeof pick !== 'string');
  const twice = picks.find(({ project }, at) => picks.findIndex((other) => other.project === project) !== at);
  return twice === undefined
    ? picks
    : `project ${twice.project} is given twice; give each project once`;
}

/** Create's action over the `--project` values `written`, or the refusal's line. */
function createAction(name: string, written: readonly string[]): KeysAction | string {
  if (written.length === 0) return `a key is created with at least one ${PICK_FORM}; ${SEE_PROJECTS}`;
  const picks = readPicks(written);
  return typeof picks === 'string'
    ? picks
    : { subcommand: 'create', name, picks };
}

/** Grant's action over the `--project` values `written`, or the refusal's line. */
function grantAction(name: string, written: readonly string[]): KeysAction | string {
  const [only] = written;
  if (only === undefined || written.length > 1) return `grant takes one ${PICK_FORM}; ${SEE_PROJECTS}`;
  const pick = readPick(only);
  return typeof pick === 'string'
    ? pick
    : { subcommand: 'grant', name, pick };
}

/** Revoke's action over the `--project` values `written`, or the refusal's line. */
function revokeAction(name: string, written: readonly string[]): KeysAction | string {
  const [project] = written;
  if (project === undefined || written.length > 1) return `revoke takes one ${PROJECT_FLAG}<id>; rafa-hub keys list shows those a key holds`;
  if (project.includes(':')) return `revoke takes no level; write the project as ${PROJECT_FLAG}<id>`;
  return isPickProject(project)
    ? { subcommand: 'revoke', name, project }
    : 'a --project names no project\'s id; rafa-hub keys list shows those a key holds';
}

/** The action of `subcommand` over its words and `--project` values, the refusal's line, or null for a wrong count of words. */
function actionOf(subcommand: KeysSubcommand, words: readonly string[], projects: readonly string[]): KeysAction | string | null {
  const none = projects.length === 0
    ? null
    : `${subcommand} takes no --project`;
  if (subcommand === 'list' || subcommand === 'projects') {
    return words.length === 0
      ? none ?? { subcommand }
      : null;
  }
  const [name] = words;
  if (name === undefined || words.length > 1) return null;
  switch (subcommand) {
    case 'create': return createAction(name, projects);
    case 'grant': return grantAction(name, projects);
    case 'revoke': return revokeAction(name, projects);
    case 'pause':
    case 'delete': return none ?? { subcommand, name };
  }
}

/**
 * The `rafa-hub keys` run `args` (the arguments past `keys`) name: one
 * subcommand, a name after each but `list` and `projects`, the
 * `--project` flags it takes, and at most one `--hub=<url>`, the flags
 * anywhere among them. See the module note for a refusal and for null.
 */
export function keysCommandOf(args: readonly string[]): KeysCommand | KeysRefusal | null {
  const flags = args.filter((arg) => arg.startsWith('--'));
  const [word, ...words] = args.filter((arg) => !arg.startsWith('--'));
  const hubs = flags.filter((flag) => flag.startsWith(HUB_FLAG)).map((flag) => flag.slice(HUB_FLAG.length));
  const projects = flags.filter((flag) => flag.startsWith(PROJECT_FLAG)).map((flag) => flag.slice(PROJECT_FLAG.length));
  if (hubs.length + projects.length !== flags.length || hubs.length > 1 || hubs.includes('')) return null;

  const subcommand = KEYS_SUBCOMMANDS.find((known) => known === word);
  if (subcommand === undefined) return null;
  const action = actionOf(subcommand, words, projects);
  if (action === null) return null;
  return typeof action === 'string'
    ? { subcommand, refused: action }
    : { ...action, hub: hubs[0] ?? null };
}
