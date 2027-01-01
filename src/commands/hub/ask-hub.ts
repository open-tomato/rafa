/**
 * What `rafa hub lock` and `rafa hub adopt` ask a hub before they write
 * anything: the key kept for it ({@link storedKey}), and whether it is the
 * hub `rafa.lock` names and serves the project ({@link askHub}). Each
 * refuses through the command's own {@link Refuse}, so the line opens with
 * the command that was typed.
 *
 * ## Which hubs serve the project
 *
 * A hub lists on its status the projects the key opens, so one missing
 * from the list has two readings and the line says both: the hub does not
 * list it, or the key does not open it. A hub that lists none, or
 * `default` alone, serves one project whatever its root commit, and is
 * refused nothing here.
 */
import type { HubChoice } from './hub-choice.js';
import type { HubStatus } from './login-client.js';
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { RafaConfig } from '@open-tomato/rafa/core/config';

import { hubTimeoutMs } from '@open-tomato/rafa/config-schema-hub';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { LOCK_FILE } from '@open-tomato/rafa/project/lock';

import { createHubLoginClient } from './login-client.js';
import { defaultSecretReader, SECRET_SERVICE } from './secrets.js';

/** How long the hub may take when `hub.timeout` spells no time, which no config that loads does. */
const HUB_TIMEOUT_MS = 3000;

/** The id a hub lists its one project under when its config names no projects. */
const SINGLE_PROJECT = 'default';

/** The status of a request the key may not make. */
const FORBIDDEN = 403;

/** Makes a command's refusal, on one line holding the sentences. */
export type Refuse = (...sentences: readonly string[]) => Error;

/** What {@link askHub} holds the hub to. */
export interface HubExpectation {
  /** The project's id, as a sync names it. */
  readonly project: string;
  /** How long one call may take, in milliseconds. */
  readonly timeoutMs: number;
  /** The id `rafa.lock` names, or null for a project that is not locked. */
  readonly required: string | null;
  /** The sentence that says what to do about a hub with another id. */
  readonly otherHub: string;
  /** The sentence added when the hub refuses the key its status, with none added when left out. */
  readonly forbidden?: string;
}

/** A hub that passed {@link askHub}. */
export interface ServingHub {
  /** The id the hub answers. */
  readonly hubId: string;
  /** The id the hub knows the project by, which a grant names. */
  readonly grantedAs: string;
  /** Whether its status lists projects, so that a request to it names one. */
  readonly listsProjects: boolean;
}

/** The time one call to the hub may take, off `hub.timeout`. */
export function hubTimeoutOf({ hubTimeout }: Pick<RafaConfig, 'hubTimeout'>): number {
  return hubTimeoutMs(hubTimeout) ?? HUB_TIMEOUT_MS;
}

/** The command that opens `project` to a key at the level a sync needs, `<key>` standing for a name this machine does not know. */
export function grantCommand(keyName: string | null, project: string): string {
  return `rafa-hub keys grant ${keyName ?? '<key>'} --project=${project}:full`;
}

/** The key kept for the hub, or a refusal naming the login. */
export async function storedKey(env: RafaContext['env'], { tokenSecret: name, url }: Pick<HubChoice, 'tokenSecret' | 'url'>, refuse: Refuse): Promise<string> {
  let key: string | null;
  try {
    key = await defaultSecretReader(env)({ service: SECRET_SERVICE, name });
  } catch (error) {
    throw refuse(messageOf(error));
  }
  if (key !== null && key !== '') return key;
  throw refuse(`no key for the hub at ${url} is stored under service "${SECRET_SERVICE}", name "${name}"`, `Next step: rafa hub login ${url}`);
}

/** Whether a hub whose status lists `projects` serves one project whatever its root commit. */
function servesOne(projects: HubStatus['projects']): boolean {
  return projects === null || (projects.length === 1 && projects[0] === SINGLE_PROJECT);
}

/**
 * What the hub says of itself to `key`, once it answers an id, that id is
 * the one `rafa.lock` names and the hub serves the project; a refusal
 * otherwise. See the module note.
 *
 * @example
 * const { hubId } = await askHub(chosen, key, { project, timeoutMs: 3000, required: null, otherHub: '' }, refusal);
 */
export async function askHub(
  { url, keyName }: Pick<HubChoice, 'url' | 'keyName'>,
  key: string,
  { project, timeoutMs, required, otherHub, forbidden }: HubExpectation,
  refuse: Refuse,
): Promise<ServingHub> {
  const status = await createHubLoginClient({ url, timeoutMs }).status(key);
  if (status.outcome === 'unauthenticated') throw refuse(status.message, `Next step: rafa hub login ${url}`);
  if (status.outcome === 'refused' && status.status === FORBIDDEN && forbidden !== undefined) throw refuse(status.message, forbidden);
  if (status.outcome !== 'answered') throw refuse(status.message);
  const { hubId, projects } = status;
  if (hubId === null) throw refuse(`the hub at ${url} answers no id, so it is older than this command`, 'Next step: upgrade the hub');
  if (required !== null && required !== hubId) {
    throw refuse(`${LOCK_FILE} names the hub ${required}, and the hub at ${url} is ${hubId}`, otherHub);
  }
  const single = servesOne(projects);
  if (single || projects?.includes(project) === true) {
    return {
      hubId,
      grantedAs: single
        ? SINGLE_PROJECT
        : project,
      listsProjects: projects !== null,
    };
  }
  throw refuse(
    `the hub at ${url} does not list the project ${project}, or this machine's key does not open it`,
    `Next step, on the hub: add it under hub.projects, or run ${grantCommand(keyName, project)}`,
  );
}
