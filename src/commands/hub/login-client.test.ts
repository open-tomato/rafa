/**
 * Tests for the login's hub client (`src/commands/hub/login-client.ts`),
 * each over a server of its own on port 0. The server records every
 * request it is sent, so a case about what is sent reads it there.
 */
import type { HubKeyPick, HubLoginClient, HubSignIn } from './login-client.js';

import { afterEach, describe, expect, test } from 'bun:test';

import { createHubLoginClient, HUB_LOGIN_ROUTES, MAX_QUOTED } from './login-client.js';

const TIMEOUT_MS = 5000;

/** The timeout of a case that waits for it. */
const SHORT_TIMEOUT_MS = 50;

const SIGN_IN: HubSignIn = { user: 'ada', password: 'Pä55:word/planted' };
const PAIR = Buffer.from(`${SIGN_IN.user}:${SIGN_IN.password}`, 'utf8').toString('base64');
const KEY = `rafa_${'Kq7'.repeat(14)}x`;
const HUB_ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const ROOT = 'a'.repeat(40);
const PICKS: readonly HubKeyPick[] = [{ project: ROOT, level: 'full' }, { project: 'default', level: 'read' }];

/** Every form of a credential no message may hold. */
const SECRET_FORMS = [SIGN_IN.password, encodeURIComponent(SIGN_IN.password), PAIR, encodeURIComponent(PAIR), KEY]
  .map((form) => form.toLowerCase());

/** A request as the server got it. */
interface Sent {
  readonly method: string;
  readonly path: string;
  readonly headers: Headers;
  readonly body: string;
}

const stops: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

/** A server answering every request with `answer`, and what it was sent. */
function serve(answer: (sent: Sent) => Response | Promise<Response>): { readonly url: string; readonly sent: readonly Sent[] } {
  const sent: Sent[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const got: Sent = { method: request.method, path: new URL(request.url).pathname, headers: request.headers, body: await request.text() };
      sent.push(got);
      return await answer(got);
    },
  });
  stops.push(() => server.stop(true));
  return { url: server.url.href, sent };
}

/** The hub's success envelope. */
function served(data: unknown, status = 200): Response {
  return Response.json({ success: true, data }, { status });
}

/** The hub's failure envelope. */
function refused(status: number, error = 'No.', headers: Readonly<Record<string, string>> = {}): Response {
  return Response.json({ success: false, error }, { status, headers });
}

/** A client of `url`. */
function clientOf(url: string, timeoutMs = TIMEOUT_MS): HubLoginClient {
  return createHubLoginClient({ url, timeoutMs });
}

/** A call run on a client, with the forms of the credential it sends. */
interface CallCase {
  readonly name: string;
  readonly sends: readonly string[];
  readonly run: (client: HubLoginClient) => Promise<{ readonly outcome: string; readonly message?: string }>;
}

/** The calls that send a credential. */
const SIGNED_CALLS: readonly CallCase[] = [
  { name: 'projects', sends: [SIGN_IN.password, PAIR], run: (client) => client.projects(SIGN_IN) },
  { name: 'createKey', sends: [SIGN_IN.password, PAIR], run: (client) => client.createKey(SIGN_IN, 'laptop', PICKS) },
  { name: 'status', sends: [KEY], run: (client) => client.status(KEY) },
  { name: 'pullAccess', sends: [KEY], run: (client) => client.pullAccess(KEY, ROOT) },
];

/** The five calls. */
const CALLS: readonly CallCase[] = [{ name: 'kind', sends: [], run: (client) => client.kind() }, ...SIGNED_CALLS];

/** Fails when `result` holds a form of a credential anywhere. */
function expectNoSecret(result: unknown): void {
  const held = JSON.stringify(result).toLowerCase();
  expect(SECRET_FORMS.filter((form) => held.includes(form))).toEqual([]);
}

describe('kind', () => {
  test.each([
    ['basic', () => refused(401, 'Sign in.', { 'www-authenticate': 'Basic realm="rafa-hub login"' })],
    ['basic', () => refused(401, 'Sign in.', { 'www-authenticate': 'bAsIc realm="x"' })],
    ['oauth', () => refused(401, 'Sign in at /login through the hub\'s OAuth provider.')],
    ['oauth', () => refused(401, 'Sign in.', { 'www-authenticate': 'Bearer realm="basic"' })],
    ['no-key-routes', () => refused(404, 'No route serves /v1/keys/projects.')],
  ] as const)('reads a hub as %s', async (kind, answer) => {
    const { url, sent } = serve(answer);
    expect(await clientOf(url).kind()).toEqual({ outcome: 'answered', kind });
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([`GET ${HUB_LOGIN_ROUTES.projects}`]);
    expect(sent[0]?.headers.has('authorization')).toBe(false);
  });

  test.each([
    ['a proxy asking for its own password', () => new Response('denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="proxy"' } })],
    ['another server\'s 404', () => new Response('<h1>Not Found</h1>', { status: 404 })],
    ['a list served to nobody', () => served({ projects: [] })],
  ])('reads %s as malformed', async (_what, answer) => {
    expect((await clientOf(serve(answer).url).kind()).outcome).toBe('malformed');
  });

  test('reads the refusal of a hub from before the picks, whose route takes no GET', async () => {
    const { url } = serve(() => refused(405, 'It answers DELETE only.'));
    expect(await clientOf(url).kind()).toMatchObject({ outcome: 'refused', status: 405 });
  });
});

describe('projects', () => {
  test('signs in with the UTF-8 pair and answers the list in the hub\'s order, its three fields alone', async () => {
    const listed = [{ project: ROOT, name: 'rafa', level: 'full' }, { project: 'default', name: 'default', level: 'read' }];
    const { url, sent } = serve(() => served({ projects: listed.map((entry) => ({ ...entry, extra: 1 })) }));
    const result = await clientOf(url).projects(SIGN_IN);
    expect<unknown>(result).toEqual({ outcome: 'answered', projects: listed });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'GET', path: HUB_LOGIN_ROUTES.projects });
    const [scheme, pair = ''] = (sent[0]?.headers.get('authorization') ?? '').split(' ');
    expect(scheme).toBe('Basic');
    expect(Buffer.from(pair, 'base64').toString('utf8')).toBe(`${SIGN_IN.user}:${SIGN_IN.password}`);
  });

  test.each([
    ['no object', []],
    ['no list', { projects: {} }],
    ['an entry with no id', { projects: [{ name: 'a', level: 'full' }] }],
    ['an entry with an empty id', { projects: [{ project: '', name: 'a', level: 'full' }] }],
    ['an entry with no name', { projects: [{ project: ROOT, level: 'full' }] }],
    ['an entry of a level it does not know', { projects: [{ project: ROOT, name: 'a', level: 'admin' }] }],
    ['one bad entry after a good one', { projects: [{ project: ROOT, name: 'a', level: 'full' }, null] }],
  ])('reads %s as malformed', async (_what, data) => {
    expect((await clientOf(serve(() => served(data)).url).projects(SIGN_IN)).outcome).toBe('malformed');
  });
});

describe('createKey', () => {
  test('posts the name and the picks as JSON and answers the plain key', async () => {
    const { url, sent } = serve(() => served({ key: { name: 'laptop', projects: PICKS }, plain: KEY }, 201));
    expect(await clientOf(url).createKey(SIGN_IN, 'laptop', PICKS)).toEqual({ outcome: 'created', name: 'laptop', plain: KEY });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: HUB_LOGIN_ROUTES.keys });
    expect(sent[0]?.headers.get('content-type')).toBe('application/json');
    expect(sent[0]?.headers.get('authorization')).toBe(`Basic ${PAIR}`);
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual({ name: 'laptop', projects: PICKS });
  });

  test('gives a taken name its own result, with the hub\'s line', async () => {
    const { url } = serve(() => refused(409, 'Key laptop exists; pick another name.'));
    expect(await clientOf(url).createKey(SIGN_IN, 'laptop', PICKS)).toEqual({
      outcome: 'name-taken',
      message: 'the hub refused the new key with HTTP 409: Key laptop exists; pick another name.',
    });
  });

  test.each([
    ['no key', { plain: KEY }],
    ['a key of another name', { key: { name: 'other' }, plain: KEY }],
    ['no plain key', { key: { name: 'laptop' } }],
    ['an empty plain key', { key: { name: 'laptop' }, plain: '' }],
    ['a plain key no header can carry', { key: { name: 'laptop' }, plain: `${KEY}\n` }],
  ])('reads %s as malformed, holding nothing of the answer', async (_what, data) => {
    const result = await clientOf(serve(() => served(data, 201)).url).createKey(SIGN_IN, 'laptop', PICKS);
    expect(result.outcome).toBe('malformed');
    expectNoSecret(result);
  });
});

describe('status', () => {
  test('asks the status with the key and answers the hub\'s id', async () => {
    const { url, sent } = serve(() => served({ version: '1.0.0', hubId: HUB_ID }));
    expect(await clientOf(url).status(KEY)).toEqual({ outcome: 'answered', hubId: HUB_ID, projects: null });
    expect(sent[0]).toMatchObject({ method: 'GET', path: HUB_LOGIN_ROUTES.status });
    expect(sent[0]?.headers.get('authorization')).toBe(`Bearer ${KEY}`);
  });

  test.each([{ version: '1.0.0' }, { version: '1.0.0', hubId: null }])('answers null for an older hub, answering %p', async (data) => {
    expect(await clientOf(serve(() => served(data)).url).status(KEY)).toEqual({ outcome: 'answered', hubId: null, projects: null });
  });

  test('answers the ids of the projects the hub lists, in its order, and an empty list as one', async () => {
    const listing = (projects: unknown): Promise<unknown> => clientOf(serve(() => served({ version: '1.0.0', hubId: HUB_ID, projects })).url).status(KEY);
    expect(await listing([{ id: ROOT, name: 'rafa' }, { id: 'b'.repeat(40), name: 'atlas' }])).toMatchObject({ projects: [ROOT, 'b'.repeat(40)] });
    expect(await listing([])).toMatchObject({ outcome: 'answered', projects: [] });
  });

  test.each([
    ['no version', { hubId: HUB_ID }],
    ['an id in upper case', { version: '1.0.0', hubId: HUB_ID.toUpperCase() }],
    ['an id that is no text', { version: '1.0.0', hubId: 7 }],
    ['projects that are no list', { version: '1.0.0', hubId: HUB_ID, projects: {} }],
    ['a project with no id', { version: '1.0.0', hubId: HUB_ID, projects: [{ name: 'rafa' }] }],
  ])('reads %s as malformed', async (_what, data) => {
    expect((await clientOf(serve(() => served(data)).url).status(KEY)).outcome).toBe('malformed');
  });

  test.each(['', `${KEY}\n`, `${KEY} x`, `${KEY}é`, `${KEY}\u2026`])('sends no key a header cannot carry: %j', async (key) => {
    const { url, sent } = serve(() => served({ version: '1.0.0', hubId: HUB_ID }));
    const result = await clientOf(url).status(key);
    expect(result.outcome).toBe('unauthenticated');
    expectNoSecret(result);
    expect(sent).toEqual([]);
  });
});

describe('pullAccess', () => {
  /** A hub answering with `answer`, and the address of each request it was sent. */
  function serveAddresses(answer: () => Response): { readonly url: string; readonly asked: readonly string[] } {
    const asked: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (request) => {
        const { pathname, search } = new URL(request.url);
        asked.push(`${request.method} ${pathname}${search} ${request.headers.get('authorization') ?? 'none'}`);
        return answer();
      },
    });
    stops.push(() => server.stop(true));
    return { url: server.url.href, asked };
  }

  test('asks for a pull naming the project and no device, and no project when there is none to name', async () => {
    const { url, asked } = serveAddresses(() => refused(400, 'The query names no device.'));
    await clientOf(url).pullAccess(KEY, ROOT);
    await clientOf(url).pullAccess(KEY, null);
    expect(asked).toEqual([
      `GET ${HUB_LOGIN_ROUTES.pull}?project=${ROOT} Bearer ${KEY}`,
      `GET ${HUB_LOGIN_ROUTES.pull} Bearer ${KEY}`,
    ]);
  });

  test('reads the refusal of the missing device, and a pull that was served, as a key that may pull', async () => {
    for (const answer of [() => refused(400, 'The query names no device.'), () => served({ tables: {} })]) {
      expect(await clientOf(serve(answer).url).pullAccess(KEY, ROOT)).toEqual({ outcome: 'allowed' });
    }
  });

  test('reads a 403 as a key that may not, with the hub\'s line, and any other refusal as one', async () => {
    const forbidden = await clientOf(serve(() => refused(403, 'laptop may not take effort.pull.')).url).pullAccess(KEY, ROOT);
    expect(forbidden).toEqual({ outcome: 'forbidden', message: 'the hub refused a pull with HTTP 403: laptop may not take effort.pull.' });
    expect(await clientOf(serve(() => refused(404)).url).pullAccess(KEY, ROOT)).toMatchObject({ outcome: 'refused', status: 404 });
  });

  test('sends no key a header cannot carry', async () => {
    const { url, sent } = serve(() => served({}));
    expect((await clientOf(url).pullAccess(`${KEY}\n`, ROOT)).outcome).toBe('unauthenticated');
    expect(sent).toEqual([]);
  });
});

describe('every call', () => {
  test.each(CALLS)('$name reads a hub that is not there as unreachable', async ({ run }) => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
    const url = server.url.href;
    await server.stop(true);
    const result = await run(clientOf(url));
    expect(result.outcome).toBe('unreachable');
    expect(result.message).toStartWith('could not reach the hub for ');
    expectNoSecret(result);
  });

  test.each(CALLS)('$name reads a hub that never answers as unreachable', async ({ run }) => {
    const { url } = serve(() => new Promise<Response>(() => undefined));
    const result = await run(clientOf(url, SHORT_TIMEOUT_MS));
    expect(result.outcome).toBe('unreachable');
    expect(result.message).toEndWith(`within ${String(SHORT_TIMEOUT_MS)} ms`);
  });

  test.each(CALLS)('$name reads a body that stalls as unreachable', async ({ run }) => {
    const { url } = serve(() => new Response(new ReadableStream({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('{"success":'));
      },
    })));
    expect((await run(clientOf(url, SHORT_TIMEOUT_MS))).outcome).toBe('unreachable');
  });

  test.each(CALLS)('$name reads a 503 as unreachable, with the hub\'s line', async ({ run }) => {
    const result = await run(clientOf(serve(() => refused(503, 'The store did not answer.')).url));
    expect(result.outcome).toBe('unreachable');
    expect(result.message).toEndWith(' with HTTP 503: The store did not answer.');
  });

  test.each(SIGNED_CALLS)('$name gives a 401 its own result', async ({ run }) => {
    const result = await run(clientOf(serve(() => refused(401, 'Sign in.')).url));
    expect(result.outcome).toBe('unauthenticated');
    expect(result.message).toEndWith(' with HTTP 401: Sign in.');
  });

  test.each(CALLS.filter(({ name }) => name !== 'pullAccess'))('$name reads a 403 as refused, with its status', async ({ run }) => {
    expect(await run(clientOf(serve(() => refused(403)).url))).toMatchObject({ outcome: 'refused', status: 403 });
  });

  test.each(CALLS)('$name reads answers that are not the hub\'s envelope as malformed', async ({ run }) => {
    const answers = [
      () => new Response('<html>'),
      () => Response.json(null),
      () => Response.json({ success: true }),
      () => Response.json({ success: 'yes', data: {} }),
      () => new Response(null, { status: 204 }),
      () => new Response('no', { status: 409 }),
      () => Response.json({ error: 'no' }, { status: 401 }),
    ];
    for (const answer of answers) expect((await run(clientOf(serve(answer).url))).outcome).toBe('malformed');
  });

  test.each(CALLS)('$name follows no redirect, to another origin or its own', async ({ run }) => {
    const other = serve(() => served({}));
    for (const status of [301, 302, 303, 307, 308]) {
      const away = serve(() => new Response(null, { status, headers: { location: `${other.url}elsewhere?a=b` } }));
      const result = await run(clientOf(away.url));
      expect(result).toMatchObject({ outcome: 'refused', status });
      expect(result.message).toContain(` to ${new URL(other.url).origin}, `);
      expect(result.message).not.toContain('elsewhere');
      expect(away.sent).toHaveLength(1);
    }
    expect(other.sent).toEqual([]);

    const home = serve(() => new Response(null, { status: 307, headers: { location: '/moved' } }));
    expect(await run(clientOf(home.url))).toMatchObject({ outcome: 'refused', status: 307 });
    expect(home.sent).toHaveLength(1);
  });

  test('a redirect naming no address is refused without one', async () => {
    for (const headers of [{}, { location: 'http://[' }]) {
      const result = await clientOf(serve(() => new Response(null, { status: 302, headers })).url).kind();
      expect(result).toMatchObject({ outcome: 'refused', status: 302 });
      expect(JSON.stringify(result)).toContain('a redirect (HTTP 302), which');
    }
  });

  test.each(SIGNED_CALLS)('$name quotes no line that repeats its credential', async ({ run, sends }) => {
    for (const status of [400, 401, 409, 500]) {
      for (const secret of sends.flatMap((form) => [form, encodeURIComponent(form), form.toUpperCase()])) {
        const result = await run(clientOf(serve(() => refused(status, `Refused: ${secret}`)).url));
        // A pull naming no device is refused 400 when the key may make it, and that answer quotes nothing.
        if (result.outcome !== 'allowed') expect(result.message).toEndWith(`HTTP ${String(status)}`);
      }
    }
  });

  test('a redirect whose host repeats the key names no address', async () => {
    const key = 'planted-key';
    const { url } = serve(() => new Response(null, { status: 302, headers: { location: `https://${key}.example.org` } }));
    const asked = await clientOf(url).status(key);
    expect(asked).toMatchObject({ outcome: 'refused', status: 302 });
    expect(JSON.stringify(asked)).not.toContain(key);
    // The control: the same host is named when it repeats nothing the call sent.
    expect(JSON.stringify(await clientOf(url).kind())).toContain(` to https://${key}.example.org, `);
  });
});

describe('messages', () => {
  test('quote the hub on one line, with no terminal escape, cut at its length', async () => {
    const { url } = serve(() => refused(400, `one\r\ntwo\u001b[31m three\u009b ${'x'.repeat(MAX_QUOTED)}`));
    const result = await clientOf(url).kind();
    if (result.outcome !== 'refused') throw new Error(`expected refused, not ${result.outcome}`);
    const quoted = result.message.split('HTTP 400: ')[1] ?? '';
    expect(quoted).toStartWith('one two [31m three x');
    expect(quoted).toHaveLength(MAX_QUOTED);
  });
});

describe('createHubLoginClient', () => {
  test('keeps the address\'s path and drops its closing slashes, its query and a credential', async () => {
    const { url, sent } = serve(() => refused(404));
    const planted = new URL(url);
    planted.username = 'ada';
    planted.password = 'planted';
    for (const address of [`${url}rafa`, `${url}rafa//`, `${url}rafa?a=b#c`, `${planted.href}rafa`]) await clientOf(address).kind();
    expect(sent.map(({ path }) => path)).toEqual(Array<string>(4).fill(`/rafa${HUB_LOGIN_ROUTES.projects}`));
    expect(sent.some(({ headers }) => headers.has('authorization'))).toBe(false);
  });

  test.each(['ftp://ada:planted@hub.example.org', 'planted', ''])('refuses an address that is no http URL, without repeating it: %j', (url) => {
    let thrown: unknown;
    try {
      clientOf(url);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    expect(String(thrown)).not.toContain('planted');
  });
});
