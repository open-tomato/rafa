/**
 * The key routes (`server-keys.ts`): the list, the create answering the
 * plain key once, the pause and the delete, what the user may grant, and
 * a pick set and removed, each behind the login; every pick refused; the
 * same-origin and JSON-body checks refusing before the login is asked;
 * the body, name, query, path and method refusals; the store's
 * refusals by status; and no log line holding a key or its digest.
 *
 * Every case opens its own key store in `:memory:` and a stand-in login
 * serving `Authorization: Basic ok` as {@link USER}, counting its checks,
 * over the grants of a hub listing {@link ALPHA} and {@link BETA};
 * the challenge case opens the real basic login over a `:memory:` login
 * store.
 */
import type { HubKeyPick, HubKeyRefusalReason, HubKeyStore } from './identity/key-store.js';
import type { KeyGrants } from './key-grants.js';
import type { HubLogin, LoginAnswer } from './login/basic.js';
import type { KeyRouteAnswer } from './server-keys.js';
import type { HubLogEntry } from './server.js';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { HubKeyRefused, keyDigest, openSqliteKeyStore } from './identity/key-store.js';
import { openSqliteLoginStore } from './identity/login-store.js';
import { openKeyGrants } from './key-grants.js';
import { BASIC_CHALLENGE, openBasicLogin } from './login/basic.js';
import { createBodyCap, GRANTABLE_ROUTE, isKeyPath, KEYS_ROUTE, MAX_KEY_BODY_BYTES, openKeyRoutes } from './server-keys.js';

const HUB = 'http://hub.test';
const USER = 'ada';
const SIGNED_IN = 'Basic ok';
const JSON_TYPE = 'application/json';
const ALPHA = 'a'.repeat(40);
const BETA = 'b'.repeat(40);
/** A project id the hub does not list. */
const UNLISTED = 'c'.repeat(40);
const GRANTS = openKeyGrants([{ id: ALPHA, name: 'alpha' }, { id: BETA, name: 'beta' }]);
/** The picks of a create whose picks no case is about. */
const PICKS: readonly HubKeyPick[] = [{ project: ALPHA, level: 'full' }];
/** The pick of a key older than the picks, which no route gives. */
const EVERY: HubKeyPick = { project: '*', level: 'full' };
const FIXED_NOW = new Date('2026-11-17T10:00:00.000Z');

/** A request to `path` on the hub, signed in unless `headers` says otherwise. */
function hubRequest(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  const sent: Record<string, string> = { authorization: SIGNED_IN, ...headers };
  if (body !== undefined && !('content-type' in sent)) sent['content-type'] = JSON_TYPE;
  const text = body === undefined || typeof body === 'string'
    ? body
    : JSON.stringify(body);
  return new Request(`${HUB}${path}`, { method, headers: sent, body: text });
}

/** The JSON body an answer holds. */
async function bodyOf(answer: KeyRouteAnswer): Promise<Record<string, unknown>> {
  return await answer.response.json() as Record<string, unknown>;
}

let store: HubKeyStore;
let logged: HubLogEntry[];
let checks: number;

/** A login serving {@link SIGNED_IN} as {@link USER}, counting each check. */
const standIn: HubLogin = {
  mode: 'basic',
  check: (request) => {
    checks += 1;
    const answer: LoginAnswer = request.headers.get('authorization') === SIGNED_IN
      ? { served: true, user: USER }
      : { served: false, refusal: { reason: 'unauthenticated', message: 'Sign in.', headers: { 'WWW-Authenticate': BASIC_CHALLENGE } } };
    return Promise.resolve(answer);
  },
};

/** The routes over this case's store, log and login. */
function routes(login: HubLogin = standIn, origins?: readonly string[]) {
  return openKeyRoutes({ login, store, grants: GRANTS, log: (entry) => logged.push(entry), ...origins === undefined
    ? {}
    : { origins } });
}

/** Creates `name` holding {@link PICKS} through the routes, answering the plain key. */
async function created(name: string): Promise<string> {
  const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name, projects: PICKS }));
  expect(answer.response.status).toBe(201);
  const { data } = await bodyOf(answer) as { data: { plain: string } };
  return data.plain;
}

/** Creates `name` holding `projects` through the routes. */
async function createdWith(name: string, projects: readonly HubKeyPick[]): Promise<void> {
  const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name, projects }));
  expect(answer.response.status).toBe(201);
}

/** The picks the store holds for the key named `name`. */
async function picksOf(name: string): Promise<readonly HubKeyPick[] | undefined> {
  return (await store.list()).find((key) => key.name === name)?.projects;
}

beforeEach(() => {
  store = openSqliteKeyStore({ path: ':memory:', now: () => FIXED_NOW, reservedNames: ['reserved'] });
  logged = [];
  checks = 0;
});

afterEach(() => {
  store.close();
});

describe('isKeyPath', () => {
  it('claims the key list and every path below it, and nothing beside it', () => {
    expect(isKeyPath('/v1/keys')).toBe(true);
    expect(isKeyPath('/v1/keys/ci')).toBe(true);
    expect(isKeyPath('/v1/keys/ci/pause')).toBe(true);
    expect(isKeyPath('/v1/keysmith')).toBe(false);
    expect(isKeyPath('/v1/effort/push')).toBe(false);
  });
});

describe('GET /v1/keys', () => {
  it('lists every key with its name, creator, creation, last use, paused or deleted, and its picks', async () => {
    await created('ci');
    await created('laptop');
    await store.stampUse('ci');
    await routes().serve(hubRequest('POST', '/v1/keys/laptop/pause', {}));
    await created('old');
    await routes().serve(hubRequest('DELETE', '/v1/keys/old', {}));

    const answer = await routes().serve(hubRequest('GET', KEYS_ROUTE));
    expect(answer.response.status).toBe(200);
    expect(answer.user).toBe(USER);
    const at = FIXED_NOW.toISOString();
    const projects = PICKS;
    expect(await bodyOf(answer)).toEqual({
      success: true,
      data: {
        keys: [
          { name: 'ci', createdBy: USER, createdAt: at, lastUsedAt: at, paused: false, deleted: false, projects },
          { name: 'laptop', createdBy: USER, createdAt: at, lastUsedAt: null, paused: true, deleted: false, projects },
          { name: 'old', createdBy: USER, createdAt: at, lastUsedAt: null, paused: false, deleted: true, projects },
        ],
      },
    });
  });

  it('answers an empty list on a hub with no key, never cached', async () => {
    const answer = await routes().serve(hubRequest('GET', KEYS_ROUTE));
    expect(await bodyOf(answer)).toEqual({ success: true, data: { keys: [] } });
    expect(answer.response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('a store refusal', () => {
  it('is answered with the status of its reason, saying its message', async () => {
    const statuses: Readonly<Record<HubKeyRefusalReason, number>> = {
      'invalid-name': 400,
      'no-pick': 400,
      'project-twice': 400,
      unknown: 404,
      'unknown-pick': 404,
      'name-taken': 409,
      deleted: 409,
      'last-pick': 409,
    };
    for (const [reason, status] of Object.entries(statuses) as [HubKeyRefusalReason, number][]) {
      const refusing: HubKeyStore = { ...store, create: () => Promise.reject(new HubKeyRefused(reason, 'ci', `refused as ${reason}`)) };
      const { serve } = openKeyRoutes({ login: standIn, store: refusing, grants: GRANTS, log: (entry) => logged.push(entry) });
      const answer = await serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: PICKS }));
      expect([reason, answer.response.status]).toEqual([reason, status]);
      expect(await bodyOf(answer)).toEqual({ success: false, error: `refused as ${reason}` });
    }
    expect(logged).toEqual([]);
  });
});

describe('POST /v1/keys', () => {
  it('refuses a body without projects with 400, saying what it lacks, and creates nothing', async () => {
    const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci' }));
    expect(answer.response.status).toBe(400);
    expect(await bodyOf(answer)).toEqual({
      success: false,
      error: 'The body names no projects; expected projects as [{ "project": "<id>", "level": "read" or "full" }], and GET /v1/keys/projects lists those you may grant.',
    });
    expect(await store.list()).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('answers 201 with the plain key once, the one the store serves by digest, created by the login user', async () => {
    const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: PICKS }));
    expect(answer.response.status).toBe(201);
    expect(answer.response.headers.get('cache-control')).toBe('no-store');
    const { data } = await bodyOf(answer) as { data: { key: { name: string; createdBy: string }; plain: string } };
    expect(data.plain).toMatch(/^rafa_[A-Za-z0-9_-]{43}$/);
    expect(data.key).toMatchObject({ name: 'ci', createdBy: USER, paused: false, deleted: false });
    expect((await store.findByDigest(keyDigest(data.plain)))?.name).toBe('ci');

    const listed = await (await routes().serve(hubRequest('GET', KEYS_ROUTE))).response.text();
    expect(listed).not.toContain(data.plain);
    expect(listed).not.toContain(keyDigest(data.plain));
  });

  it('logs key.created with the name and the login user alone', async () => {
    await created('ci');
    expect(logged).toEqual([{ level: 'info', event: 'key.created', name: 'ci', user: USER }]);
  });

  it('refuses a name a key holds, a deleted one included, with 409', async () => {
    await created('ci');
    await created('gone');
    await routes().serve(hubRequest('DELETE', '/v1/keys/gone', {}));
    for (const name of ['ci', 'gone']) {
      const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name, projects: PICKS }));
      expect(answer.response.status).toBe(409);
      expect(answer.fields).toMatchObject({ name });
    }
  });

  it('refuses a name off the pattern with 400, never repeating it, and creates nothing', async () => {
    for (const name of ['CI', 'rafa_Secret-Pasted+Key', '', '-ci', 'a'.repeat(65), 7, null]) {
      const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name, projects: PICKS }));
      expect(answer.response.status).toBe(400);
      const text = await answer.response.text();
      if (typeof name === 'string' && name !== '') expect(text).not.toContain(name);
      expect(JSON.stringify(answer.fields)).not.toContain('Secret');
    }
    expect(await store.list()).toEqual([]);
  });

  it('refuses a name hub.auth.apiKeys holds with 400', async () => {
    const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'reserved', projects: PICKS }));
    expect(answer.response.status).toBe(400);
    expect(await store.list()).toEqual([]);
  });

  it('refuses a body with no name, or naming another field, with 400', async () => {
    expect((await routes().serve(hubRequest('POST', KEYS_ROUTE, { projects: PICKS }))).response.status).toBe(400);
    const extra = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: PICKS, createdBy: 'mallory' }));
    expect(extra.response.status).toBe(400);
    expect(await bodyOf(extra)).toEqual({ success: false, error: 'The body names "createdBy"; expected name, projects.' });
    expect(await store.list()).toEqual([]);
  });
});

describe('POST /v1/keys/<name>/pause', () => {
  it('pauses the key, answering its row, and logs key.paused with the name and user alone', async () => {
    await created('ci');
    logged = [];
    const answer = await routes().serve(hubRequest('POST', '/v1/keys/ci/pause', {}));
    expect(answer.response.status).toBe(200);
    expect(await bodyOf(answer)).toMatchObject({ success: true, data: { key: { name: 'ci', paused: true, deleted: false } } });
    expect(answer.fields).toEqual({ name: 'ci' });
    expect(logged).toEqual([{ level: 'info', event: 'key.paused', name: 'ci', user: USER }]);
  });

  it('answers 404 for an unknown key and 409 for a deleted one, logging no pause', async () => {
    await created('gone');
    await routes().serve(hubRequest('DELETE', '/v1/keys/gone', {}));
    logged = [];
    expect((await routes().serve(hubRequest('POST', '/v1/keys/nobody/pause', {}))).response.status).toBe(404);
    expect((await routes().serve(hubRequest('POST', '/v1/keys/gone/pause', {}))).response.status).toBe(409);
    expect(logged).toEqual([]);
  });

  it('refuses a body naming any field with 400, pausing nothing', async () => {
    await created('ci');
    const answer = await routes().serve(hubRequest('POST', '/v1/keys/ci/pause', { name: 'ci' }));
    expect(answer.response.status).toBe(400);
    expect((await store.list())[0]?.paused).toBe(false);
  });
});

describe('DELETE /v1/keys/<name>', () => {
  it('marks the key deleted, keeping it listed with its last use, and logs key.deleted', async () => {
    await created('ci');
    await store.stampUse('ci');
    logged = [];
    const answer = await routes().serve(hubRequest('DELETE', '/v1/keys/ci', {}));
    expect(answer.response.status).toBe(200);
    expect(await bodyOf(answer)).toMatchObject({ data: { key: { name: 'ci', deleted: true, lastUsedAt: FIXED_NOW.toISOString() } } });
    expect(logged).toEqual([{ level: 'info', event: 'key.deleted', name: 'ci', user: USER }]);
    expect(await store.list()).toHaveLength(1);
  });

  it('answers 404 for an unknown key, and 400 for a path name off the pattern', async () => {
    expect((await routes().serve(hubRequest('DELETE', '/v1/keys/nobody', {}))).response.status).toBe(404);
    expect((await routes().serve(hubRequest('DELETE', '/v1/keys/NoBody', {}))).response.status).toBe(400);
    expect((await routes().serve(hubRequest('DELETE', '/v1/keys/%E0%A4%A', {}))).response.status).toBe(400);
  });
});

describe('a pick no user may give', () => {
  /** Each pick refused, with what its refusal says of it. */
  const refused: readonly [string, unknown, string][] = [
    ['an unlisted project', { project: UNLISTED, level: 'read' }, `project ${UNLISTED} you may not grant`],
    ['every project at once', { project: '*', level: 'read' }, 'project * you may not grant'],
    ['a project that is no id', { project: 'rafa_Secret-Pasted', level: 'read' }, 'a project you may not grant'],
    ['an unknown level', { project: ALPHA, level: 'admin' }, 'expected read or full'],
    ['no level', { project: ALPHA }, 'expected read or full'],
    ['no project', { level: 'read' }, 'names no project'],
    ['another field', { project: ALPHA, level: 'read', repository: 'x' }, 'expected project, level'],
    ['a list', [ALPHA, 'read'], 'is not a JSON object'],
  ];

  it('is refused 400 in a create, naming its place in the list, and creates nothing', async () => {
    for (const [what, pick, said] of refused) {
      const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: [{ project: BETA, level: 'full' }, pick] }));
      const { error } = await bodyOf(answer) as { error: string };
      expect([what, answer.response.status, error]).toEqual([what, 400, expect.stringContaining(said)]);
      expect(error).toStartWith('projects[1] ');
      expect(JSON.stringify([error, answer.fields])).not.toContain('Secret');
    }
    expect(await store.list()).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('is refused 400 in a grant, leaving the key as it was', async () => {
    await createdWith('ci', [{ project: BETA, level: 'full' }]);
    logged = [];
    for (const [what, pick, said] of refused) {
      const answer = await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', pick));
      const { error } = await bodyOf(answer) as { error: string };
      expect([what, answer.response.status, error]).toEqual([what, 400, expect.stringContaining(said)]);
      expect(JSON.stringify([error, answer.fields])).not.toContain('Secret');
    }
    expect(await picksOf('ci')).toEqual([{ project: BETA, level: 'full' }]);
    expect(logged).toEqual([]);
  });

  it('is refused 400 above the highest level the user may grant there, and served at it', async () => {
    const readOnly: KeyGrants = (user) => Promise.resolve(user === USER
      ? [{ project: ALPHA, name: 'alpha', level: 'read' }]
      : []);
    const { serve } = openKeyRoutes({ login: standIn, store, grants: readOnly, log: (entry) => logged.push(entry) });

    const above = await serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: [{ project: ALPHA, level: 'full' }] }));
    expect(above.response.status).toBe(400);
    expect(await bodyOf(above)).toMatchObject({ error: `projects[0] gives full on project ${ALPHA}, where you may grant read at most.` });
    expect((await serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: [{ project: ALPHA, level: 'read' }] }))).response.status).toBe(201);
  });
});

describe('GET /v1/keys/projects', () => {
  it('answers 401 with no login, naming no project', async () => {
    const answer = await routes().serve(hubRequest('GET', GRANTABLE_ROUTE, undefined, { authorization: 'none' }));
    expect(answer.response.status).toBe(401);
    expect(await answer.response.text()).not.toContain(ALPHA);
  });

  it('answers each project the user may grant with its name and highest level, never cached', async () => {
    const answer = await routes().serve(hubRequest('GET', GRANTABLE_ROUTE));
    expect(answer.response.status).toBe(200);
    expect(answer.response.headers.get('cache-control')).toBe('no-store');
    expect(answer.user).toBe(USER);
    expect(await bodyOf(answer)).toEqual({
      success: true,
      data: { projects: [{ project: ALPHA, name: 'alpha', level: 'full' }, { project: BETA, name: 'beta', level: 'full' }] },
    });
  });

  it('answers the list even when a key is named projects', async () => {
    await created('projects');
    const answer = await routes().serve(hubRequest('GET', GRANTABLE_ROUTE));
    expect(await bodyOf(answer)).toMatchObject({ data: { projects: [{ project: ALPHA }, { project: BETA }] } });
  });
});

describe('POST /v1/keys with projects', () => {
  it('refuses no pick, a project picked twice and a projects that is no list with 400, creating nothing', async () => {
    const twice = [{ project: ALPHA, level: 'read' }, { project: ALPHA, level: 'full' }];
    for (const projects of [[], twice, null, ALPHA, { project: ALPHA, level: 'read' }]) {
      const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects }));
      expect([projects, answer.response.status]).toEqual([projects, 400]);
    }
    expect(await store.list()).toEqual([]);
  });

  it('creates a key holding those picks alone, answering and listing them', async () => {
    const projects = [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'full' }] as const;
    const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects }));
    expect(answer.response.status).toBe(201);
    expect(await bodyOf(answer)).toMatchObject({ data: { key: { name: 'ci', projects } } });
    const listed = await routes().serve(hubRequest('GET', KEYS_ROUTE));
    expect(await bodyOf(listed)).toMatchObject({ data: { keys: [{ name: 'ci', projects }] } });
  });

  it('takes a pick for each of 100 listed projects, indented, a body over the other routes\' cap', async () => {
    const hundred = Array.from({ length: 100 }, (_, at) => ({ id: at.toString(16).padStart(40, '0'), name: `project ${String(at)}` }));
    const projects = hundred.map(({ id }) => ({ project: id, level: 'full' }));
    const body = JSON.stringify({ name: 'a'.repeat(64), projects }, null, 2);
    expect(body.length).toBeGreaterThan(MAX_KEY_BODY_BYTES);

    const hundredRoutes = openKeyRoutes({ login: standIn, store, grants: openKeyGrants(hundred), log: (entry) => logged.push(entry) });
    const answer = await hundredRoutes.serve(hubRequest('POST', KEYS_ROUTE, body));
    expect(answer.response.status).toBe(201);
    expect(await picksOf('a'.repeat(64))).toHaveLength(100);

    const control = await routes().serve(hubRequest('POST', KEYS_ROUTE, body));
    expect(control.response.status).toBe(400);
    expect(await bodyOf(control)).toEqual({ success: false, error: `The body is over ${String(createBodyCap(2))} bytes.` });
  });
});

describe('POST /v1/keys/<name>/projects', () => {
  it('answers 404 for an unknown key, 409 for a deleted one and 400 for a name off the pattern, logging no grant', async () => {
    await createdWith('gone', [{ project: ALPHA, level: 'read' }]);
    await routes().serve(hubRequest('DELETE', '/v1/keys/gone', {}));
    logged = [];
    const statuses = [];
    for (const name of ['nobody', 'gone', 'NoBody']) {
      statuses.push((await routes().serve(hubRequest('POST', `/v1/keys/${name}/projects`, { project: BETA, level: 'full' }))).response.status);
    }
    expect(statuses).toEqual([404, 409, 400]);
    expect(await picksOf('gone')).toEqual([{ project: ALPHA, level: 'read' }]);
    expect(logged).toEqual([]);
  });

  it('refuses a body over the cap of a key route with 400', async () => {
    await created('ci');
    const body = `${JSON.stringify({ project: ALPHA, level: 'read' })}${' '.repeat(MAX_KEY_BODY_BYTES)}`;
    const answer = await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', body));
    expect(answer.response.status).toBe(400);
    expect(await picksOf('ci')).toEqual(PICKS);
  });

  it('adds a pick, then sets its level, answering the key and logging each key.granted', async () => {
    await createdWith('ci', [{ project: ALPHA, level: 'full' }]);
    logged = [];
    const added = await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', { project: BETA, level: 'read' }));
    expect(added.response.status).toBe(200);
    expect(await bodyOf(added)).toMatchObject({ data: { key: { projects: [{ project: ALPHA, level: 'full' }, { project: BETA, level: 'read' }] } } });
    expect(added.fields).toEqual({ name: 'ci', project: BETA });

    await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', { project: BETA, level: 'full' }));
    expect(await picksOf('ci')).toEqual([{ project: ALPHA, level: 'full' }, { project: BETA, level: 'full' }]);
    expect(logged).toEqual([
      { level: 'info', event: 'key.granted', name: 'ci', project: BETA, projectLevel: 'read', user: USER },
      { level: 'info', event: 'key.granted', name: 'ci', project: BETA, projectLevel: 'full', user: USER },
    ]);
  });
});

describe('DELETE /v1/keys/<name>/projects/<project>', () => {
  it('answers 404 for an unknown key and for a pick the key does not hold, repeating no text that is no id', async () => {
    await createdWith('ci', [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
    logged = [];
    for (const path of [`nobody/projects/${ALPHA}`, `ci/projects/${UNLISTED}`, 'ci/projects/*', 'ci/projects/rafa_Secret-Pasted', 'ci/projects/%E0%A4%A']) {
      const answer = await routes().serve(hubRequest('DELETE', `/v1/keys/${path}`, {}));
      expect([path, answer.response.status]).toEqual([path, 404]);
      expect(JSON.stringify([await bodyOf(answer), answer.fields])).not.toContain('Secret');
    }
    expect(await picksOf('ci')).toHaveLength(2);
    expect(logged).toEqual([]);
  });

  it('answers 409 for a deleted key and for the last pick, naming pause and delete, and keeps both', async () => {
    await createdWith('gone', [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
    await routes().serve(hubRequest('DELETE', '/v1/keys/gone', {}));
    await createdWith('ci', [{ project: ALPHA, level: 'read' }]);
    logged = [];

    expect((await routes().serve(hubRequest('DELETE', `/v1/keys/gone/projects/${ALPHA}`, {}))).response.status).toBe(409);
    const last = await routes().serve(hubRequest('DELETE', `/v1/keys/ci/projects/${ALPHA}`, {}));
    expect(last.response.status).toBe(409);
    expect(await bodyOf(last)).toMatchObject({ error: expect.stringMatching(/pause or delete/) as unknown });
    expect(await picksOf('gone')).toHaveLength(2);
    expect(await picksOf('ci')).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  it('refuses a body naming any field with 400, removing nothing', async () => {
    await createdWith('ci', [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
    expect((await routes().serve(hubRequest('DELETE', `/v1/keys/ci/projects/${ALPHA}`, { level: 'read' }))).response.status).toBe(400);
    expect(await picksOf('ci')).toHaveLength(2);
  });

  it('removes one pick, answering the key and logging key.revoked with the level it held', async () => {
    await createdWith('ci', [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'full' }]);
    logged = [];
    const answer = await routes().serve(hubRequest('DELETE', `/v1/keys/ci/projects/${BETA}`, {}));
    expect(answer.response.status).toBe(200);
    expect(await bodyOf(answer)).toMatchObject({ data: { key: { name: 'ci', projects: [{ project: ALPHA, level: 'read' }] } } });
    expect(answer.fields).toEqual({ name: 'ci', project: BETA });
    expect(logged).toEqual([{ level: 'info', event: 'key.revoked', name: 'ci', project: BETA, projectLevel: 'full', user: USER }]);
  });

  it('removes a pick on a project the hub no longer lists, which it refuses to grant', async () => {
    await store.create('ci', USER, [{ project: UNLISTED, level: 'full' }, { project: ALPHA, level: 'read' }]);
    expect((await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', { project: UNLISTED, level: 'read' }))).response.status).toBe(400);
    expect((await routes().serve(hubRequest('DELETE', `/v1/keys/ci/projects/${UNLISTED}`, {}))).response.status).toBe(200);
    expect(await picksOf('ci')).toEqual([{ project: ALPHA, level: 'read' }]);
  });

  it('removes the pick on every project, written * or %2A, once the key holds another', async () => {
    for (const [name, written] of [['one', '*'], ['two', '%2A']] as const) {
      await store.create(name, USER, [EVERY]);
      expect((await routes().serve(hubRequest('DELETE', `/v1/keys/${name}/projects/${written}`, {}))).response.status).toBe(409);
      await routes().serve(hubRequest('POST', `/v1/keys/${name}/projects`, { project: ALPHA, level: 'full' }));
      expect((await routes().serve(hubRequest('DELETE', `/v1/keys/${name}/projects/${written}`, {}))).response.status).toBe(200);
      expect(await picksOf(name)).toEqual([{ project: ALPHA, level: 'full' }]);
    }
  });
});

describe('a key named projects', () => {
  it('is granted, revoked, paused and deleted by the routes of any key', async () => {
    await createdWith('projects', [{ project: ALPHA, level: 'read' }]);
    const sent: readonly [string, string, unknown][] = [
      ['POST', '/v1/keys/projects/projects', { project: BETA, level: 'full' }],
      ['DELETE', `/v1/keys/projects/projects/${ALPHA}`, {}],
      ['POST', '/v1/keys/projects/pause', {}],
      ['DELETE', '/v1/keys/projects', {}],
    ];
    for (const [method, path, body] of sent) {
      expect([path, (await routes().serve(hubRequest(method, path, body))).response.status]).toEqual([path, 200]);
    }
    expect(await store.list()).toMatchObject([{ name: 'projects', paused: true, deleted: true, projects: [{ project: BETA, level: 'full' }] }]);
    expect(logged.map(({ event }) => event)).toEqual(['key.created', 'key.granted', 'key.revoked', 'key.paused', 'key.deleted']);
  });
});

describe('the same-origin check', () => {
  const mutating: readonly [string, string, unknown][] = [
    ['POST', KEYS_ROUTE, { name: 'ci', projects: PICKS }],
    ['POST', '/v1/keys/kept/pause', {}],
    ['DELETE', '/v1/keys/kept', {}],
    ['POST', '/v1/keys/kept/projects', { project: ALPHA, level: 'full' }],
    ['DELETE', `/v1/keys/kept/projects/${ALPHA}`, {}],
  ];

  const crossSite: readonly Record<string, string>[] = [
    { origin: 'https://evil.example' },
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
  ];

  it('refuses each mutating route from another site with 403 before the login is asked', async () => {
    await created('kept');
    checks = 0;
    for (const [method, path, body] of mutating) {
      for (const headers of crossSite) {
        const answer = await routes().serve(hubRequest(method, path, body, headers));
        expect(answer.response.status).toBe(403);
        expect(answer.refusal).toBe('forbidden');
      }
    }
    expect(checks).toBe(0);
    expect(await store.list()).toMatchObject([{ name: 'kept', paused: false, deleted: false, projects: PICKS }]);
  });

  it('serves the hub\'s own origin, no Origin (the CLI) and an origin the opener lists', async () => {
    const proxied = routes(standIn, ['https://hub.example/login/oauth/callback']);
    const own = await proxied.serve(hubRequest('POST', KEYS_ROUTE, { name: 'own', projects: PICKS }, { origin: HUB, 'sec-fetch-site': 'same-origin' }));
    const cli = await proxied.serve(hubRequest('POST', KEYS_ROUTE, { name: 'cli', projects: PICKS }));
    const listed = await proxied.serve(hubRequest('POST', KEYS_ROUTE, { name: 'listed', projects: PICKS }, { origin: 'https://hub.example' }));
    expect([own.response.status, cli.response.status, listed.response.status]).toEqual([201, 201, 201]);
  });

  it('control: the listed origin is refused by routes opened without it', async () => {
    const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'listed', projects: PICKS }, { origin: 'https://hub.example' }));
    expect(answer.response.status).toBe(403);
  });

  it('throws at open for an origin that is not a URL', () => {
    expect(() => routes(standIn, ['hub.example'])).toThrow(TypeError);
  });
});

describe('the JSON-body check', () => {
  it('refuses a mutating route sent as a form or text with 415 before the login is asked', async () => {
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, JSON.stringify({ name: 'ci', projects: PICKS }), { 'content-type': type }));
      expect(answer.response.status).toBe(415);
    }
    const none = new Request(`${HUB}/v1/keys/ci`, { method: 'DELETE', headers: { authorization: SIGNED_IN } });
    expect((await routes().serve(none)).response.status).toBe(415);
    expect(checks).toBe(0);
    expect(await store.list()).toEqual([]);
  });

  it('refuses a grant and a revoke sent as a form with 415 before the login is asked', async () => {
    await createdWith('ci', [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
    checks = 0;
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const grant = await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', JSON.stringify({ project: ALPHA, level: 'full' }), form));
    const revoke = await routes().serve(hubRequest('DELETE', `/v1/keys/ci/projects/${ALPHA}`, '{}', form));
    expect([grant.response.status, revoke.response.status]).toEqual([415, 415]);
    expect(checks).toBe(0);
    expect(await picksOf('ci')).toEqual([{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
  });

  it('takes application/json with parameters, in any case', async () => {
    const answer = await routes().serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: PICKS }, { 'content-type': 'Application/JSON; charset=utf-8' }));
    expect(answer.response.status).toBe(201);
  });

  it('refuses a body that is not JSON, not an object, or over the cap with 400', async () => {
    for (const body of ['{"name":', '["ci"]', 'null', '"ci"', '']) {
      expect((await routes().serve(hubRequest('POST', KEYS_ROUTE, body))).response.status).toBe(400);
    }
    const big = JSON.stringify({ name: 'ci', projects: PICKS }).padEnd(createBodyCap(2) + 1);
    expect((await routes().serve(hubRequest('POST', KEYS_ROUTE, big))).response.status).toBe(400);
    expect(await store.list()).toEqual([]);
    expect((await routes().serve(hubRequest('POST', KEYS_ROUTE, big.slice(0, -1)))).response.status).toBe(201);
  });
});

describe('the login', () => {
  it('answers 401 with the basic login\'s challenge for a request it does not serve', async () => {
    const logins = openSqliteLoginStore({ path: ':memory:' });
    try {
      await logins.setLogin(USER, 'right password');
      const login = openBasicLogin({ store: logins });
      const wrong = `Basic ${Buffer.from(`${USER}:wrong`).toString('base64')}`;
      const answer = await routes(login).serve(hubRequest('POST', KEYS_ROUTE, { name: 'ci', projects: PICKS }, { authorization: wrong }));
      expect(answer.response.status).toBe(401);
      expect(answer.refusal).toBe('unauthenticated');
      expect(answer.response.headers.get('www-authenticate')).toBe(BASIC_CHALLENGE);
      expect(await store.list()).toEqual([]);

      const right = `Basic ${Buffer.from(`${USER}:right password`).toString('base64')}`;
      expect((await routes(login).serve(hubRequest('GET', KEYS_ROUTE, undefined, { authorization: right }))).response.status).toBe(200);
    } finally {
      logins.close();
    }
  });

  it('answers 401 on each route of a key\'s picks with no login, changing nothing', async () => {
    await createdWith('ci', [{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
    const sent: readonly [string, string, unknown][] = [
      ['GET', GRANTABLE_ROUTE, undefined],
      ['POST', '/v1/keys/ci/projects', { project: ALPHA, level: 'full' }],
      ['DELETE', `/v1/keys/ci/projects/${ALPHA}`, {}],
    ];
    for (const [method, path, body] of sent) {
      const request = hubRequest(method, path, body);
      request.headers.delete('authorization');
      const answer = await routes().serve(request);
      expect([path, answer.response.status, answer.refusal]).toEqual([path, 401, 'unauthenticated']);
      expect(answer.response.headers.get('www-authenticate')).toBe(BASIC_CHALLENGE);
    }
    expect(await picksOf('ci')).toEqual([{ project: ALPHA, level: 'read' }, { project: BETA, level: 'read' }]);
  });

  it('answers 503 when the login is unavailable', async () => {
    const down: HubLogin = {
      mode: 'basic',
      check: () => Promise.resolve({ served: false, refusal: { reason: 'unavailable', message: 'Down.', headers: {} } }),
    };
    const answer = await routes(down).serve(hubRequest('GET', KEYS_ROUTE));
    expect(answer.response.status).toBe(503);
    expect(answer.refusal).toBe('unavailable');
  });
});

describe('paths, methods and queries', () => {
  it('answers 404 for a path below /v1/keys no route serves', async () => {
    for (const path of ['/v1/keys/', '/v1/keys/ci/resume', '/v1/keys/ci/pause/now', '/v1/keys/ci/projects/', `/v1/keys/ci/projects/${ALPHA}/now`]) {
      expect((await routes().serve(hubRequest('POST', path, {}))).response.status).toBe(404);
    }
  });

  it('answers 405 with Allow for another method, asking no login', async () => {
    const list = await routes().serve(hubRequest('PUT', KEYS_ROUTE, {}));
    expect(list.response.status).toBe(405);
    expect(list.response.headers.get('allow')).toBe('GET, POST');
    expect((await routes().serve(hubRequest('GET', '/v1/keys/ci'))).response.headers.get('allow')).toBe('DELETE');
    expect((await routes().serve(hubRequest('GET', '/v1/keys/ci/pause'))).response.headers.get('allow')).toBe('POST');
    expect((await routes().serve(hubRequest('GET', '/v1/keys/ci/projects'))).response.headers.get('allow')).toBe('POST');
    expect((await routes().serve(hubRequest('POST', GRANTABLE_ROUTE, {}))).response.headers.get('allow')).toBe('GET, DELETE');
    expect((await routes().serve(hubRequest('POST', `/v1/keys/ci/projects/${ALPHA}`, {}))).response.headers.get('allow')).toBe('DELETE');
    expect(checks).toBe(0);
  });

  it('refuses any query parameter with 400', async () => {
    const answer = await routes().serve(hubRequest('GET', `${KEYS_ROUTE}?deleted=false`));
    expect(answer.response.status).toBe(400);
    expect((await routes().serve(hubRequest('GET', `${GRANTABLE_ROUTE}?user=grace`))).response.status).toBe(400);
    expect(checks).toBe(0);
  });
});

describe('store errors and logs', () => {
  it('rejects on a store error no route expects, for the server to answer 500', async () => {
    store = { ...store, list: () => Promise.reject(new Error('disk gone')) };
    await expect(routes().serve(hubRequest('GET', KEYS_ROUTE))).rejects.toThrow('disk gone');
  });

  it('logs no key and no digest over a create, grant, revoke, pause and delete', async () => {
    const plain = await created('ci');
    await routes().serve(hubRequest('POST', '/v1/keys/ci/projects', { project: BETA, level: 'read' }));
    await routes().serve(hubRequest('DELETE', `/v1/keys/ci/projects/${ALPHA}`, {}));
    await routes().serve(hubRequest('POST', '/v1/keys/ci/pause', {}));
    await routes().serve(hubRequest('DELETE', '/v1/keys/ci', {}));
    expect(logged.map(({ event }) => event)).toEqual(['key.created', 'key.granted', 'key.revoked', 'key.paused', 'key.deleted']);
    const lines = logged.map((entry) => JSON.stringify(entry)).join('\n');
    expect(lines).not.toContain(plain);
    expect(lines).not.toContain(keyDigest(plain));
    expect(lines).not.toContain('rafa_');
  });
});
