/**
 * What a signed-in user may grant a key: the projects they may pick for
 * it, and the highest level they may give on each.
 *
 * This is the one place that decides it. The key routes
 * (`server-keys.ts`) refuse a pick it does not offer and answer its list
 * on `GET /v1/keys/projects`, and the login routes (`server-login.ts`)
 * are handed the same function, so a page and a route never disagree.
 *
 * The hub's login knows a user's name and no project, so every user may
 * grant every project the hub lists, at `full`. A project is named by
 * its id: its root commit sha, or `default` on a hub with
 * `hub.projects` left out. Every project at once, `*`, is never offered:
 * the hub gives it to the keys of a file older than the picks and to the
 * keys `hub.auth.apiKeys` names, and nobody picks it.
 *
 * @module
 */
import type { HubLevel } from './identity/port.js';
import type { HubServedProject } from './store/port.js';

/** One project a user may grant. */
export interface GrantableProject {
  /** The project's id, as a pick names it. */
  readonly project: string;
  /** The project's name, as `/v1/status` answers it. */
  readonly name: string;
  /** The highest level the user may give on it. */
  readonly level: HubLevel;
}

/**
 * Answers what the user the hub's login names `user` may grant, in the
 * order the hub lists its projects; asked on every request that needs
 * it, and nothing is kept between two.
 */
export type KeyGrants = (user: string) => Promise<readonly GrantableProject[]>;

/** The grants of a hub serving `projects`: each at `full`, whoever asks. */
export function openKeyGrants(projects: readonly HubServedProject[]): KeyGrants {
  const grantable: readonly GrantableProject[] = Object.freeze(projects.map(({ id, name }) => Object.freeze({ project: id, name, level: 'full' as const })));
  return () => Promise.resolve(grantable);
}
