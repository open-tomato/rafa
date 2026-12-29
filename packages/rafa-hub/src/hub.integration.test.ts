/**
 * The hub wired whole: the real SQLite store (`store/sqlite.ts`) behind
 * the real repository-permission identity (`identity/github.ts`), served
 * by the real hub server (`server.ts`), over a stand-in GitHub
 * (`identity/testdata/stand-in-github.ts`) with `Bun.serve` on a free
 * port. `server.test.ts` covers the routes over stand-in adapters, and
 * `identity/github.test.ts` and `store/sqlite.test.ts` cover each
 * adapter alone; this file is the seam between the three, reached only
 * through HTTP requests to a running hub, never by calling an adapter
 * directly. No case reaches api.github.com.
 */
import type { StandInGitHub } from './identity/testdata/stand-in-github.js';
import type { HubServer } from './server.js';
import type { WirePayload } from '@open-tomato/rafa/store';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodeWirePayload, WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { DEFAULT_PROJECT_ID } from './config.js';
import { openGitHubIdentity } from './identity/github.js';
import { startStandInGitHub } from './identity/testdata/stand-in-github.js';
import { HUB_ROUTES, startHubServer } from './server.js';
import { HUB_UPGRADE, openSqliteHubStore } from './store/sqlite.js';

const VERSION = '0.0.0-integration';
const REPOSITORY = 'open-tomato/rafa';
const OTHER_REPOSITORY = 'open-tomato/elsewhere';

/** `hub.auth.cacheFor` at its default, `10m`. */
const TEN_MINUTES = 600_000;

const WRITER = 'ghp_hub_integration_writer_0001';
const READER = 'ghp_hub_integration_reader_0002';
const STRANGER = 'ghp_hub_integration_stranger_03';

/** What the identity asks GitHub about one token, the readable set found on the first page. */
const LOOKUP_PATHS = ['/user', '/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=1'];

/** The pushing device's origin, an effort store's `origin_store`. */
const DEVICE = 'aaaaaaaa-0000-4000-8000-00000000000a';

/** A migration id no rafa build has, as a newer store's push would name. */
const FUTURE_MIGRATION = '9999-from-a-newer-rafa';

/** Sends `method` to `path` on `server`, with `token` as a bearer and `headers` beside it. */
function send(server: HubServer, method: string, path: string, token?: string, body?: string, headers: Readonly<Record<string, string>> = {}): Promise<Response> {
  const combined: Record<string, string> = { ...headers };
  if (token !== undefined) combined['authorization'] = `Bearer ${token}`;
  return fetch(`${server.url}${path}`, { method, headers: combined, body });
}

/** The envelope a response holds. */
interface Envelope {
  readonly success: boolean;
  readonly data?: Record<string, unknown>;
  readonly error?: string;
}

async function envelope(response: Response): Promise<Envelope> {
  return await response.json() as Envelope;
}

describe('the hub wired whole: SQLite behind GitHub, over a stand-in GitHub', () => {
  let directory = '';
  let github: StandInGitHub;
  let clock = 1_000_000;
  let running: HubServer[] = [];

  /** A server over the real SQLite store and the real GitHub identity, `cacheForMs` and the case's clock applied. */
  const startHub = (cacheForMs: number | null = TEN_MINUTES): HubServer => {
    const server = startHubServer({
      port: 0,
      hostname: '127.0.0.1',
      version: VERSION,
      identity: openGitHubIdentity({ projects: [{ id: DEFAULT_PROJECT_ID, repository: REPOSITORY }], cacheForMs, apiBase: github.url, now: () => clock }),
      openStore: () => openSqliteHubStore({ directory, now: () => new Date() }),
    });
    running = [...running, server];
    return server;
  };

  beforeEach(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-integration-')));
    clock = 1_000_000;
    github = startStandInGitHub({
      [WRITER]: { login: 'writer', roles: { [REPOSITORY]: 'write' } },
      [READER]: { login: 'reader', roles: { [REPOSITORY]: 'read' } },
      [STRANGER]: { login: 'stranger', roles: { [OTHER_REPOSITORY]: 'admin' } },
    });
  });

  afterEach(async () => {
    await Promise.all(running.map((server) => server.stop()));
    running = [];
    await github.stop();
    rmSync(directory, { recursive: true, force: true });
  });

  it('refuses a read token a push and a pull as forbidden, and serves it the status', async () => {
    const server = startHub();

    const push = await send(server, 'POST', `${HUB_ROUTES.push}?device=${DEVICE}`, READER, '{}');
    const pull = await send(server, 'GET', `${HUB_ROUTES.pull}?device=${DEVICE}`, READER);
    const status = await send(server, 'GET', HUB_ROUTES.status, READER);

    expect([push.status, pull.status, status.status]).toEqual([403, 403, 200]);
    expect((await envelope(push)).error).toBe('reader may not take effort.push for a request naming no project.');
  });

  it('serves a write token a pull, asking GitHub for the login and one page of its repositories', async () => {
    const server = startHub();

    const served = await send(server, 'GET', `${HUB_ROUTES.pull}?device=${DEVICE}&since=%7B%7D`, WRITER);

    expect(served.status).toBe(200);
    expect((await envelope(served)).success).toBe(true);
    expect(github.asked().map((asked) => asked.path)).toEqual(LOOKUP_PATHS);
  });

  it('does not ask GitHub again about a served token within hub.auth.cacheFor', async () => {
    const server = startHub(TEN_MINUTES);
    await send(server, 'GET', HUB_ROUTES.status, WRITER);
    const askedOnce = github.asked().length;
    clock += TEN_MINUTES - 1;

    const again = await send(server, 'GET', HUB_ROUTES.status, WRITER);

    expect(again.status).toBe(200);
    expect(github.asked().length).toBe(askedOnce);
  });

  it('asks GitHub again about a token it refused', async () => {
    const server = startHub(TEN_MINUTES);
    const first = await send(server, 'GET', HUB_ROUTES.status, STRANGER);
    const askedOnce = github.asked().length;

    const second = await send(server, 'GET', HUB_ROUTES.status, STRANGER);

    expect([first.status, second.status]).toEqual([403, 403]);
    expect(github.asked().length).toBeGreaterThan(askedOnce);
  });

  it('refuses a token holding another repository alone, naming hub.repository to nobody', async () => {
    const server = startHub();

    const response = await send(server, 'GET', HUB_ROUTES.status, STRANGER, undefined, { 'x-rafa-repository': OTHER_REPOSITORY });

    expect(response.status).toBe(403);
    expect((await envelope(response)).error).not.toContain(REPOSITORY);
    expect(github.asked().map((asked) => asked.path)).toEqual(LOOKUP_PATHS);
  });

  it('refuses a push from a newer store, naming the upgrade', async () => {
    const server = startHub();
    const payload: WirePayload = { format: WIRE_FORMAT, version: WIRE_VERSION, migrations: [FUTURE_MIGRATION], tables: {}, cursor: {} };

    const response = await send(server, 'POST', `${HUB_ROUTES.push}?device=${DEVICE}`, WRITER, encodeWirePayload(payload));

    expect(response.status).toBe(409);
    const { success, error } = await envelope(response);
    expect(success).toBe(false);
    expect(error).toContain(FUTURE_MIGRATION);
    expect(error).toContain(HUB_UPGRADE);
  });
});
