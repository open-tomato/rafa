/**
 * The check of a served caller against the project its request acts on:
 * the one place that decides whether a route's action is open to the
 * caller there. `server.ts` asks it for every route behind the identity
 * port, once the caller is served and before the store is asked for
 * anything; the identity port answers what a caller holds and knows no
 * route (`identity/port.ts`).
 *
 * ## The project a request acts on
 *
 * A route says whether its request names a project
 * ({@link GuardedRoute.namesProject}). One that does acts on the project
 * the query's `project` names, or on the first listed one when it names
 * none, since that is where the store serves it. On a single-project hub
 * every request acts on the `default` project, whatever root commit it
 * names, so a level held on `default` serves a device naming its own
 * root commit. A route naming no project, `/v1/status`, acts on the
 * listed projects where the caller may take its action.
 *
 * ## The order of the checks
 *
 *   1. `400` for a query name the route does not read, one given twice,
 *      and a `project` that is not a root commit sha.
 *   2. `403`, as {@link AccessForbidden}, for a caller who may not take
 *      the action on the project the request acts on, or, on a route
 *      naming no project, on any listed one.
 *   3. `404`, as the store's `HubProjectNotServed`, for a project the
 *      hub does not list.
 *
 * The `403` line is the same for a listed and an unlisted project, so it
 * never says which projects a hub serves. It names a project only when
 * the request did, so a request naming none is not told the first one's
 * id. The `404` is for a caller the line tells nothing new: one who may
 * take the action on the named project itself, as a level on every
 * project or on one the hub no longer lists gives, or on every project
 * the hub lists.
 *
 * `may` is never read here: it holds actions taken on some project, and
 * says neither which nor that the hub still lists it.
 *
 * @module
 */
import type { HubAction, IdentityServed } from './identity/port.js';
import type { HubServedProject } from './store/port.js';

import { DEFAULT_PROJECT_ID } from './config.js';
import { checkListed, checkQuery, readProject } from './server-query.js';

/** What the check reads of a route behind the identity port. */
export interface GuardedRoute {
  /** The action the route takes. */
  readonly action: HubAction;
  /** Whether its request names a project, by the query's `project`; see the module note. */
  readonly namesProject: boolean;
  /** The query parameters it reads; any other is refused. */
  readonly query: readonly string[];
}

/** What a route is handed of the check that let its caller through. */
export interface RouteAccess {
  /** The project the request named, or undefined when it named none, as the store reads it. */
  readonly project: string | undefined;
  /**
   * The listed projects where the caller may take the route's action, in
   * listed order, or null on a single-project hub. Never empty on a
   * route naming no project.
   */
  readonly held: readonly HubServedProject[] | null;
}

/** A served caller who may not take the route's action on the project the request acts on: `403`. */
export class AccessForbidden extends Error {
  override readonly name = 'AccessForbidden';
}

/** The refusal of `action` to `caller`, naming the project only when the request `named` it. */
function forbidden(caller: string, { action, namesProject }: GuardedRoute, named: string | undefined): AccessForbidden {
  if (!namesProject) return new AccessForbidden(`${caller} may not take ${action} on this hub.`);
  return new AccessForbidden(named === undefined
    ? `${caller} may not take ${action} for a request naming no project.`
    : `${caller} may not take ${action} on project ${named}.`);
}

/**
 * Checks the request of `url` to `route` for the caller `served`, on a
 * hub listing `listed`, null for a single-project one, in the order the
 * module note gives.
 *
 * @throws {RequestRefused} `400`, for a query the route cannot read.
 * @throws {AccessForbidden} `403`, for a caller who may not take the action there.
 * @throws {HubProjectNotServed} `404`, for a project the hub does not list.
 */
export function checkAccess(served: IdentityServed, route: GuardedRoute, url: URL, listed: readonly HubServedProject[] | null): RouteAccess {
  checkQuery(url, route.query);
  const project = route.namesProject
    ? readProject(url)
    : undefined;

  const listedIds = (listed ?? []).map(({ id }) => id);
  const [first = DEFAULT_PROJECT_ID] = listedIds;
  const actsOn = listed === null
    ? DEFAULT_PROJECT_ID
    : project ?? first;
  const mayOn = served.mayOn([actsOn, ...listedIds]);
  const opens = (id: string): boolean => mayOn.get(id)?.includes(route.action) ?? false;

  const held = listed?.filter(({ id }) => opens(id)) ?? null;
  const holdsEveryListed = held !== null && held.length === listedIds.length;
  const open = route.namesProject || held === null
    ? opens(actsOn) || holdsEveryListed
    : held.length > 0;
  if (!open) throw forbidden(served.caller.id, route, project);

  if (project !== undefined) checkListed(project, listed);
  return { project, held };
}
