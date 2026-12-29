/**
 * The hub's key routes: the routes a login drives the
 * {@link HubKeyStore} through, behind a {@link HubLogin} and never the
 * identity port, so a key never manages keys and a login never syncs.
 * {@link openKeyRoutes} answers them; `server.ts` hands it every request
 * whose path {@link isKeyPath} claims.
 *
 * ## Routes
 *
 *   - `GET /v1/keys`: every key, deleted ones included, oldest first,
 *     each as its name, `createdBy`, `createdAt`, `lastUsedAt` (null when
 *     never used), `paused`, `deleted` and `projects`, its picks as
 *     `[{ project, level }]`, as `{ keys: [...] }`.
 *   - `GET /v1/keys/projects`: what the login's user may grant, as
 *     `{ projects: [{ project, name, level }] }`, `level` the highest
 *     one ({@link KeyRoutesOptions.grants}).
 *   - `POST /v1/keys`, body `{ "name": "<key name>", "projects":
 *     [{ "project": "<id>", "level": "read" | "full" }] }`: mints a key
 *     created by the login's user, holding those picks, and answers
 *     `201` with `{ key, plain }`, the plain key this once; no other
 *     answer holds it. `projects` is required, so a key never opens a
 *     project nobody picked.
 *   - `POST /v1/keys/<name>/projects`, body one `{ "project", "level" }`:
 *     sets the key's pick on that project, answering `{ key }`.
 *   - `DELETE /v1/keys/<name>/projects/<project>`, body `{}`: removes the
 *     key's pick on that project, whether or not the hub still lists it,
 *     answering `{ key }`.
 *   - `POST /v1/keys/<name>/pause`, body `{}`: pauses the key, answering
 *     `{ key }`.
 *   - `DELETE /v1/keys/<name>`, body `{}`: marks the key deleted, keeping
 *     its name and last use, answering `{ key }`.
 *
 * Every answer is the server's envelope, `{ "success": true, "data": … }`
 * or `{ "success": false, "error": "<one line>" }`, with `Cache-Control:
 * no-store`, so neither a key list nor a plain key is kept by a cache.
 * No route takes a query parameter.
 *
 * `projects` is a key name like any other: `DELETE /v1/keys/projects`
 * deletes the key so named, `/v1/keys/projects/pause` pauses it and
 * `/v1/keys/projects/projects` sets a pick on it. Only `GET
 * /v1/keys/projects` is no key's, since no key has a `GET` route.
 *
 * ## The checks, in order
 *
 *   1. `404` for a path under `/v1/keys/` no route serves, and `405` with
 *      `Allow` for a route asked with another method.
 *   2. A mutating route (`POST`, `DELETE`) is refused `403` when its
 *      `Origin` is not the hub's own: the request's origin or one of
 *      {@link KeyRoutesOptions.origins}, such as the public origin of
 *      `hub.auth.login.oauth.callbackUrl` behind a proxy. A request with
 *      no `Origin`, as the CLI sends, passes unless its `Sec-Fetch-Site`
 *      says another site sent it. Then `415` unless its `Content-Type` is
 *      `application/json`, which a form on another site cannot send
 *      without a preflight the hub never answers. Both are read before
 *      the login, so a page on another site cannot drive them with a
 *      browser's cached basic credentials or cookie, nor make the hub
 *      verify a password.
 *   3. `400` for any query parameter.
 *   4. `401` with the login's headers (its challenge) for an
 *      `unauthenticated` login, `503` for an `unavailable` one.
 *   5. `400` for a body that is not a JSON object of the route's fields,
 *      or over {@link MAX_KEY_BODY_BYTES} ({@link createBodyCap} on the
 *      create route, room for a pick on each project), and for a name off
 *      `KEY_NAME`, whose refusal never repeats the name, since a person
 *      may have pasted a key into it.
 *   6. `400` for a create with no `projects`, or one that is no list,
 *      and for a pick the user may not give: an unknown level, a
 *      project the user may not grant, which every unlisted one and `*`
 *      are, or a level above the user's highest there. `404` for a revoke
 *      of a project no pick can name. A project that is no id is never
 *      repeated either.
 *   7. The store's {@link HubKeyRefused}: `400` for `invalid-name` (a
 *      reserved name), `no-pick` and `project-twice`, `409` for
 *      `name-taken`, `deleted` and `last-pick`, `404` for `unknown` and
 *      `unknown-pick`. Any other store error rejects, for the server to
 *      log and answer `500`.
 *
 * ## Logs
 *
 * A create, pause and delete each log one line, `key.created`,
 * `key.paused` and `key.deleted`, holding the key's name and the login's
 * user alone. A grant logs `key.granted` and a revoke `key.revoked`, with
 * the pick's `project` and its level as `projectLevel`, since `level` is
 * the line's own: the level now held, and the one removed. None holds a key, a digest, a password or a cookie. The
 * server's own `request` line is the caller's: {@link KeyRouteAnswer}
 * holds the user, the refusal and the fields it adds.
 */
import type { HubKeyPick, HubKeyRefusalReason, HubKeyStore } from './identity/key-store.js';
import type { HubLevel, IdentityRefusalReason } from './identity/port.js';
import type { GrantableProject, KeyGrants } from './key-grants.js';
import type { HubLogin, LoginRefusalReason } from './login/basic.js';
import type { HubLog } from './server.js';

import { DEFAULT_PROJECT_ID, ROOT_COMMIT } from './config.js';
import { EVERY_PROJECT, HubKeyRefused, KEY_NAME } from './identity/key-store.js';
import { HUB_LEVELS } from './identity/port.js';
import { checkQuery, RequestRefused } from './server-query.js';

/** The path the key list and the create route answer on; a key's routes sit below it. */
export const KEYS_ROUTE = '/v1/keys';

/** What the signed-in user may grant is read here, by `GET` alone; every other method is a key named `projects`. */
export const GRANTABLE_ROUTE = '/v1/keys/projects';

/** The largest body a key route reads, in bytes; the create route reads {@link createBodyCap}. */
export const MAX_KEY_BODY_BYTES = 4096;

/** What {@link createBodyCap} adds for one project, in bytes: a pick on a root commit sha, indented or not. */
export const PICK_BODY_BYTES = 128;

/** The headers every key route answers beside its own. */
const NO_STORE: Readonly<Record<string, string>> = Object.freeze({ 'cache-control': 'no-store' });

/** A key's own route: `/v1/keys/<name>`, `/pause` or `/projects` below it, its name one path segment. */
const KEY_PATH = /^\/v1\/keys\/([^/]+)(?:\/(pause|projects))?$/;

/** The route of a key's one pick: `/v1/keys/<name>/projects/<project>`, each one path segment. */
const PICK_PATH = /^\/v1\/keys\/([^/]+)\/projects\/([^/]+)$/;

/** The `Sec-Fetch-Site` values a request with no `Origin` may carry: none, or the hub's own page. */
const OWN_FETCH_SITES: ReadonlySet<string> = new Set(['same-origin', 'none']);

/** The status each login refusal is answered with. */
const LOGIN_STATUS: Readonly<Record<LoginRefusalReason, number>> = Object.freeze({
  unauthenticated: 401,
  unavailable: 503,
});

/** The status each store refusal is answered with. */
const STORE_STATUS: Readonly<Record<HubKeyRefusalReason, number>> = Object.freeze({
  'invalid-name': 400,
  'name-taken': 409,
  unknown: 404,
  deleted: 409,
  'no-pick': 400,
  'project-twice': 400,
  'unknown-pick': 404,
  'last-pick': 409,
});

/** What a name off `KEY_NAME` is told, repeating nothing it sent. */
const INVALID_NAME = 'A key name is a lower-case letter or digit, then up to 63 of those, ".", "_" or "-".';

/** The fields of one pick, in a create's `projects` and as a grant's body. */
const PICK_FIELDS: readonly string[] = Object.freeze(['project', 'level']);

/** What a create's `projects` has to be. */
const PICKS_SHAPE = '[{ "project": "<id>", "level": "read" or "full" }]';

/** What a cross-site request is told. */
const CROSS_ORIGIN = 'The key routes answer the hub\'s own page and the CLI only; this request came from another site.';

/** What {@link openKeyRoutes} is opened with. */
export interface KeyRoutesOptions {
  /** Who may drive the routes; asked on every request reaching one. */
  readonly login: HubLogin;
  /** The keys the routes list, create, pause, delete and set the picks of. */
  readonly store: HubKeyStore;
  /** What the login's user may grant (`key-grants.ts`); asked on a create, a grant and the list of projects. */
  readonly grants: KeyGrants;
  /** Where the `key.*` lines go; see the module note. */
  readonly log: HubLog;
  /**
   * Origins the hub is reached at beyond each request's own, each a URL
   * whose origin is read, such as `hub.auth.login.oauth.callbackUrl`
   * behind a reverse proxy, whose requests carry its internal origin.
   */
  readonly origins?: readonly string[];
}

/** One key route's answer, with what the server's `request` line adds. */
export interface KeyRouteAnswer {
  readonly response: Response;
  /** The login's user, once the login served the request. */
  readonly user?: string;
  /** Why the request was refused before a store call: by the login, or `forbidden` for another site. */
  readonly refusal?: IdentityRefusalReason;
  /** The log fields the route adds: the key's name, and the error a `4xx` answered. */
  readonly fields?: Readonly<Record<string, unknown>>;
}

/** The key routes, opened. */
export interface HubKeyRoutes {
  /** Answers `request`, whose path {@link isKeyPath} claims; rejects on a store error no route expects. */
  readonly serve: (request: Request) => Promise<KeyRouteAnswer>;
}

/** A key route, as its path and method name it. */
type KeyRoute =
  | { readonly kind: 'list' }
  | { readonly kind: 'grantable' }
  | { readonly kind: 'create' }
  | { readonly kind: 'pause'; readonly name: string }
  | { readonly kind: 'delete'; readonly name: string }
  | { readonly kind: 'grant'; readonly name: string }
  | { readonly kind: 'revoke'; readonly name: string; readonly project: string };

/** The routes that change nothing, so take a request from any site and no body. */
const READING: ReadonlySet<KeyRoute['kind']> = new Set(['list', 'grantable']);

/** Whether `pathname` is the key routes': {@link KEYS_ROUTE} or below it. */
export function isKeyPath(pathname: string): boolean {
  return pathname === KEYS_ROUTE || pathname.startsWith(`${KEYS_ROUTE}/`);
}

/** A JSON answer of `status`, never cached. */
function answer(status: number, body: unknown, headers: Readonly<Record<string, string>> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** A failure envelope of `status` saying `error`. */
function failure(status: number, error: string, headers: Readonly<Record<string, string>> = {}): Response {
  return answer(status, { success: false, error }, headers);
}

/** The refused answer of `status`, its error logged beside it. */
function refusedWith(status: number, error: string, extra: Omit<KeyRouteAnswer, 'response'> = {}): KeyRouteAnswer {
  return { ...extra, response: failure(status, error), fields: { ...extra.fields, error } };
}

/** The text the path segment `segment` spells, empty when it is badly encoded, which names nothing. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return '';
  }
}

/** The routes at `pathname`, each under the method it answers, or undefined for a path no route serves. */
function routesAt(pathname: string): ReadonlyMap<string, KeyRoute> | undefined {
  if (pathname === KEYS_ROUTE) return new Map([['GET', { kind: 'list' }], ['POST', { kind: 'create' }]]);

  const pick = PICK_PATH.exec(pathname);
  if (pick !== null) {
    const [, name = '', project = ''] = pick;
    return new Map([['DELETE', { kind: 'revoke', name: decoded(name), project: decoded(project) }]]);
  }
  const own = KEY_PATH.exec(pathname);
  if (own === null) return undefined;

  const [, segment = '', below] = own;
  const name = decoded(segment);
  if (below === 'pause') return new Map([['POST', { kind: 'pause', name }]]);
  if (below === 'projects') return new Map([['POST', { kind: 'grant', name }]]);
  const remove: readonly [string, KeyRoute] = ['DELETE', { kind: 'delete', name }];
  return pathname === GRANTABLE_ROUTE
    ? new Map([['GET', { kind: 'grantable' }], remove])
    : new Map([remove]);
}

/** The origins `extra` names, each read as a URL; throws a `TypeError` for one that is not. */
export function originsOf(extra: readonly string[]): ReadonlySet<string> {
  return new Set(extra.map((written) => {
    if (!URL.canParse(written)) throw new TypeError(`openKeyRoutes: origin ${JSON.stringify(written)} is not a URL.`);
    return new URL(written).origin;
  }));
}

/** Whether `request` came from the hub's own page, the CLI or `origins`; see the module note. */
export function sameOrigin(request: Request, origins: ReadonlySet<string>): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) {
    const site = request.headers.get('sec-fetch-site');
    return site === null || OWN_FETCH_SITES.has(site.toLowerCase());
  }
  return origin === new URL(request.url).origin || origins.has(origin);
}

/** Whether `request` says its body is JSON: `application/json`, with or without parameters. */
function saysJson(request: Request): boolean {
  const type = request.headers.get('content-type') ?? '';
  const [essence = ''] = type.split(';');
  return essence.trim().toLowerCase() === 'application/json';
}

/** The largest create body a user who may grant `projects` projects sends, in bytes: a pick on each fits. */
export function createBodyCap(projects: number): number {
  return MAX_KEY_BODY_BYTES + projects * PICK_BODY_BYTES;
}

/** `value` as a JSON object holding none but `fields`, `what` naming it in a `400` otherwise. */
function readObject(value: unknown, what: string, fields: readonly string[]): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RequestRefused(400, `${what} is not a JSON object.`);
  }
  const unknown = Object.keys(value).find((field) => !fields.includes(field));
  if (unknown !== undefined) {
    const expected = fields.length === 0
      ? 'this route takes {}'
      : `expected ${fields.join(', ')}`;
    throw new RequestRefused(400, `${what} names ${JSON.stringify(unknown)}; ${expected}.`);
  }
  return value as Readonly<Record<string, unknown>>;
}

/** The JSON object `request` carries in at most `cap` bytes, holding none but `fields`; refused `400` otherwise. */
async function readBody(request: Request, fields: readonly string[], cap: number = MAX_KEY_BODY_BYTES): Promise<Readonly<Record<string, unknown>>> {
  const over = new RequestRefused(400, `The body is over ${String(cap)} bytes.`);
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > cap) throw over;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > cap) throw over;

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new RequestRefused(400, 'The body is not JSON; expected a JSON object.');
  }
  return readObject(parsed, 'The body', fields);
}

/** Refuses `name` off `KEY_NAME`, repeating nothing of it. */
function checkName(name: unknown): string {
  if (typeof name !== 'string' || !KEY_NAME.test(name)) throw new RequestRefused(400, INVALID_NAME);
  return name;
}

/** Whether `project` is one a pick can name: a root commit sha, the default project's id or {@link EVERY_PROJECT}. */
export function isPickProject(project: string): boolean {
  return project === EVERY_PROJECT || project === DEFAULT_PROJECT_ID || ROOT_COMMIT.test(project);
}

/** Whether `value` is a level's name. */
export function isLevel(value: unknown): value is HubLevel {
  return HUB_LEVELS.some((level) => level === value);
}

/** The refusal of a pick on `project`, which the user may not grant, repeating it only when it is an id. */
function notGrantable(what: string, project: string): RequestRefused {
  const named = isPickProject(project)
    ? `project ${project}`
    : 'a project';
  return new RequestRefused(400, `${what} names ${named} you may not grant on this hub; GET ${GRANTABLE_ROUTE} lists those you may.`);
}

/** The pick `raw` holds, `what` naming it in a refusal: `400` for one the user of `grantable` may not give. */
function readPick(raw: unknown, what: string, grantable: readonly GrantableProject[]): HubKeyPick {
  const { project, level } = readObject(raw, what, PICK_FIELDS);
  if (typeof project !== 'string') throw new RequestRefused(400, `${what} names no project; expected a project's id.`);
  if (!isLevel(level)) throw new RequestRefused(400, `${what} holds no level; expected ${HUB_LEVELS.join(' or ')}.`);

  const held = grantable.find((offered) => offered.project === project);
  if (held === undefined) throw notGrantable(what, project);
  if (HUB_LEVELS.indexOf(level) > HUB_LEVELS.indexOf(held.level)) {
    throw new RequestRefused(400, `${what} gives ${level} on project ${project}, where you may grant ${held.level} at most.`);
  }
  return { project, level };
}

/** The picks a create's `projects` holds; `400` for a body with none and for one that is no list. */
function readPicks(raw: unknown, grantable: readonly GrantableProject[]): readonly HubKeyPick[] {
  if (raw === undefined) {
    throw new RequestRefused(400, `The body names no projects; expected projects as ${PICKS_SHAPE}, and GET ${GRANTABLE_ROUTE} lists those you may grant.`);
  }
  if (!Array.isArray(raw)) throw new RequestRefused(400, `projects is not a list; expected ${PICKS_SHAPE}.`);
  return raw.map((pick: unknown, at) => readPick(pick, `projects[${String(at)}]`, grantable));
}

/** The answer of `status` holding `data`, to `user`, with the log fields `fields`. */
function answered(status: number, data: unknown, user: string, fields?: Readonly<Record<string, unknown>>): KeyRouteAnswer {
  const response = answer(status, { success: true, data });
  return fields === undefined
    ? { response, user }
    : { response, user, fields };
}

/**
 * Opens the key routes over `options`; see the module note. Throws a
 * `TypeError` for an entry of `origins` that is not a URL.
 */
export function openKeyRoutes(options: KeyRoutesOptions): HubKeyRoutes {
  const { login, store, grants, log } = options;
  const origins = originsOf(options.origins ?? []);

  const create = async (request: Request, user: string): Promise<KeyRouteAnswer> => {
    const grantable = await grants(user);
    const body = await readBody(request, ['name', 'projects'], createBodyCap(grantable.length));
    const name = checkName(body.name);
    const { key, plain } = await store.create(name, user, readPicks(body.projects, grantable));
    log({ level: 'info', event: 'key.created', name, user });
    return answered(201, { key, plain }, user, { name });
  };

  /** Sets the pick `request` holds on the key named `written`. */
  const grant = async (written: string, request: Request, user: string): Promise<KeyRouteAnswer> => {
    const body = await readBody(request, PICK_FIELDS);
    const name = checkName(written);
    const pick = readPick(body, 'The body', await grants(user));
    const key = await store.grant(name, pick);
    log({ level: 'info', event: 'key.granted', name, project: pick.project, projectLevel: pick.level, user });
    return answered(200, { key }, user, { name, project: pick.project });
  };

  /** Removes the pick on `project` from the key named `written`; the hub need not list `project`. */
  const revoke = async (written: string, project: string, request: Request, user: string): Promise<KeyRouteAnswer> => {
    await readBody(request, []);
    const name = checkName(written);
    if (!isPickProject(project)) throw new RequestRefused(404, `Key ${name} holds no such pick: the path names no project's id.`);
    const { key, pick } = await store.revoke(name, project);
    log({ level: 'info', event: 'key.revoked', name, project, projectLevel: pick.level, user });
    return answered(200, { key }, user, { name, project });
  };

  /** Pauses or deletes the key named `written`. */
  const stop = async (kind: 'pause' | 'delete', written: string, request: Request, user: string): Promise<KeyRouteAnswer> => {
    await readBody(request, []);
    const name = checkName(written);
    const key = kind === 'pause'
      ? await store.pause(name)
      : await store.delete(name);
    const event = kind === 'pause'
      ? 'key.paused'
      : 'key.deleted';
    log({ level: 'info', event, name, user });
    return answered(200, { key }, user, { name });
  };

  /** Runs the route, the login having served `user`. */
  const run = async (route: KeyRoute, request: Request, user: string): Promise<KeyRouteAnswer> => {
    switch (route.kind) {
      case 'list': return answered(200, { keys: await store.list() }, user);
      case 'grantable': return answered(200, { projects: await grants(user) }, user);
      case 'create': return await create(request, user);
      case 'grant': return await grant(route.name, request, user);
      case 'revoke': return await revoke(route.name, route.project, request, user);
      case 'pause':
      case 'delete': return await stop(route.kind, route.name, request, user);
    }
  };

  const serve = async (request: Request): Promise<KeyRouteAnswer> => {
    const url = new URL(request.url);
    const at = routesAt(url.pathname);
    if (at === undefined) return refusedWith(404, `No route serves ${url.pathname}.`);
    const route = at.get(request.method);
    if (route === undefined) {
      const allow = [...at.keys()].join(', ');
      return { response: failure(405, `${url.pathname} answers ${allow} only.`, { allow }) };
    }
    if (!READING.has(route.kind)) {
      if (!sameOrigin(request, origins)) return refusedWith(403, CROSS_ORIGIN, { refusal: 'forbidden' });
      if (!saysJson(request)) return refusedWith(415, 'The body must be sent as Content-Type: application/json.');
    }

    try {
      checkQuery(url, []);
    } catch (error) {
      if (error instanceof RequestRefused) return refusedWith(error.status, error.message);
      throw error;
    }

    const checked = await login.check(request);
    if (!checked.served) {
      const { reason, message, headers } = checked.refusal;
      return { response: failure(LOGIN_STATUS[reason], message, headers), refusal: reason };
    }
    const { user } = checked;
    try {
      return await run(route, request, user);
    } catch (error) {
      if (error instanceof RequestRefused) return refusedWith(error.status, error.message, { user });
      if (error instanceof HubKeyRefused) return refusedWith(STORE_STATUS[error.reason], error.message, { user, fields: { name: error.keyName } });
      throw error;
    }
  };

  return { serve };
}
