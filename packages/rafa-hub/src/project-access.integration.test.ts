/**
 * The acceptance case of the per-project check (#1649): one hub the test
 * starts serves two projects, and each request is held to the level its
 * caller holds on the project it acts on, over real HTTP.
 *
 * The hub is `runHub` (`bin.ts`) over a scratch config, run for each pair
 * of identity adapter and store:
 *
 *   - `api-key`, its keys made by `rafa-hub keys create` (`runKeys`)
 *     through the running hub's key routes, and changed by `rafa-hub keys
 *     grant` and `revoke`;
 *   - `github`, over `identity/testdata/stand-in-github.ts`, a grant and a
 *     revoke being a role given and taken on the stand-in, with
 *     `hub.auth.cacheFor: false`;
 *   - `sqlite`, each project's store in a file of its own, and
 *     `postgres`, each in a schema under a prefix no other case or run
 *     holds, gated on `POSTGRES_URL` (`store/testdata/postgres-gate.ts`).
 *
 * The caller under test holds the second listed project alone, so the
 * first is "the other one", and a request naming no project acts on it.
 * What the other project holds is read over HTTP by a caller of its own,
 * its status and a whole pull, so the same reading serves both stores.
 *
 * One more case per store starts an `api-key` hub over a keys file written
 * with the table statement and rows of before the picks.
 *
 * Every file a case makes is under its own temporary directory, and every
 * schema under its own prefix; both are removed once the hub has stopped.
 */
import type { HubServer } from './server.js';
import type { WirePayload } from '@open-tomato/rafa/store';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodeWirePayload, exportWirePayload, openSqliteStore, WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { connectPostgresHub } from '@open-tomato/rafa-hub-postgres';
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { runHub } from './bin.js';
import { runKeys } from './cli-keys.js';
import { HUB_CONFIG_ENV } from './config.js';
import { keyDigest, keysFileName, mintKey } from './identity/key-store.js';
import { LOGIN_PASSWORD_VARIABLE, LOGIN_USER_VARIABLE } from './identity/login-store.js';
import { startStandInGitHub } from './identity/testdata/stand-in-github.js';
import { HUB_ROUTES } from './server.js';
import { dropSchemas, POSTGRES_GATE, postgresGate } from './store/testdata/postgres-gate.js';

/** The project the caller under test does not hold, listed first. */
const OTHER = { id: 'a'.repeat(40), name: 'alpha', repository: 'open-tomato/alpha' } as const;

/** The project the caller under test holds, listed second. */
const OWN = { id: 'b'.repeat(40), name: 'beta', repository: 'open-tomato/beta' } as const;

/** One device per push, so no two pushed rows share an origin pair, and two that only pull. */
const SEEDING_DEVICE = '11111111-0000-4000-8000-000000000001';
const REFUSED_DEVICE = '22222222-0000-4000-8000-000000000002';
const OWN_DEVICE = '33333333-0000-4000-8000-000000000003';
const GRANTED_DEVICE = '44444444-0000-4000-8000-000000000004';
const SECOND_DEVICE = '55555555-0000-4000-8000-000000000005';
const OBSERVING_DEVICE = '66666666-0000-4000-8000-000000000006';

/** The commits the pushes carry, one letter each. */
const SEEDED_SHAS = ['1'.repeat(40), '2'.repeat(40)] as const;
const REFUSED_SHA = '3'.repeat(40);
const OWN_SHA = '4'.repeat(40);
const GRANTED_SHA = '5'.repeat(40);

const CONTRACT_VERSION = 1;

/** The variable `hub.auth.apiKeys` names; no case sends its key. */
const ENV_KEY_VARIABLE = 'RAFA_HUB_PROJECT_ACCESS_KEY';
const ENV_KEY_VALUE = 'project-access-env-key-0000000000001';

const LOGIN_USER = 'ada';
const LOGIN_PASSWORD = 'project access integration password 0001';

/** The `hub_keys` statement of a keys file written before the picks, as `identity/key-store.ts` then had it. */
const KEYS_TABLE_BEFORE_PICKS = `CREATE TABLE IF NOT EXISTS hub_keys (
  name TEXT PRIMARY KEY NOT NULL,
  digest TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))
) STRICT`;

const gate = postgresGate(process.env);
const POSTGRES_URL = gate.open
  ? gate.url
  : '';

/** One store the cases run over: whether they are skipped, and how long a hook and a case may take. */
interface Engine {
  readonly name: 'sqlite' | 'postgres';
  readonly skipped: boolean;
  readonly hookTimeoutMs: number;
  readonly caseTimeoutMs: number;
}

const ENGINES: readonly Engine[] = [
  { name: 'sqlite', skipped: false, hookTimeoutMs: 30_000, caseTimeoutMs: 60_000 },
  { name: 'postgres', skipped: !gate.open, hookTimeoutMs: 60_000, caseTimeoutMs: 120_000 },
];

/** A port the system just handed out, free again; `hub.port` refuses `0`. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
}

/** One case's scratch hub: its directory, the hub once started, and what it takes to remove both. */
interface Bench {
  /** The config's directory, which is the keys file's `dataDir` too. */
  readonly root: string;
  /** Writes the config with `auth` as its `hub.auth` lines and starts the hub over it. */
  readonly start: (auth: readonly string[], env: Readonly<Record<string, string>>, githubApi?: string) => Promise<HubServer>;
  /** Runs `close` once the hub has stopped. */
  readonly onClose: (close: () => Promise<void>) => void;
  /** Stops the hub, then removes every schema and file the case made. */
  readonly close: () => Promise<void>;
}

function openBench(engine: Engine): Bench {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-project-access-')));
  // 17 bytes, which leaves room for `_` and a 40-character project id in 63.
  const schemaPrefix = `test_pac_${crypto.randomUUID().replaceAll('-', '')
    .slice(0, 8)}`;
  const closers: (() => Promise<void>)[] = [];
  let hub: HubServer | null = null;

  const writeConfig = async (auth: readonly string[]): Promise<string> => {
    const path = join(root, 'hub.yaml');
    for (const { name } of [OTHER, OWN]) mkdirSync(join(root, name), { recursive: true });
    writeFileSync(path, [
      'hub:',
      `  port: ${String(await freePort())}`,
      '  projects:',
      ...[OTHER, OWN].flatMap(({ id, name, repository }) => [
        `    - id: ${id}`,
        `      name: ${name}`,
        `      repository: ${repository}`,
        `      storePath: ${name}/rafa-hub.sqlite`,
      ]),
      '  store:',
      `    engine: ${engine.name}`,
      '  index:',
      '    rebuildAfterPush: false',
      '  auth:',
      ...auth.map((line) => `    ${line}`),
      '',
    ].join('\n'), 'utf8');
    return path;
  };

  const start: Bench['start'] = async (auth, env, githubApi = 'http://127.0.0.1:9') => {
    const logged: string[] = [];
    const started = await runHub(
      { ...env, [HUB_CONFIG_ENV]: await writeConfig(auth), [POSTGRES_GATE]: POSTGRES_URL },
      {
        githubApi,
        hostname: '127.0.0.1',
        log: (entry) => {
          logged.push(JSON.stringify(entry));
        },
        connectPostgres: (context, options) => connectPostgresHub(context, { ...options, schemaPrefix }),
      },
    );
    if (started === null) throw new Error(`the hub did not start: ${logged.join('\n')}`);
    hub = started;
    return started;
  };

  const close = async (): Promise<void> => {
    try {
      await hub?.stop();
      for (const closer of closers) await closer();
      if (engine.name === 'postgres') await dropSchemas(POSTGRES_URL, schemaPrefix);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  return { root, start, onClose: (closer) => {
    closers.push(closer);
  }, close };
}

/** A caller of the hub: the name its refusals say and the bearer it sends. */
interface Caller {
  readonly name: string;
  readonly bearer: string;
}

/** A running hub with the three callers a case needs. */
interface Scene {
  readonly hub: HubServer;
  /** `full` on {@link OWN} alone: the caller under test. */
  readonly holder: Caller;
  /** `read` on {@link OWN} alone. */
  readonly reader: Caller;
  /** `full` on {@link OTHER} alone, which seeds it and reads what it holds. */
  readonly keeper: Caller;
  /** Gives {@link Scene.holder} `full` on {@link OTHER}, on the running hub. */
  readonly grant: () => Promise<void>;
  /** Takes it back. */
  readonly revoke: () => Promise<void>;
}

/** An `api-key` hub, each caller a key `rafa-hub keys create` made on it. */
async function apiKeyScene(bench: Bench): Promise<Scene> {
  const login = { [LOGIN_USER_VARIABLE]: LOGIN_USER, [LOGIN_PASSWORD_VARIABLE]: LOGIN_PASSWORD };
  const hub = await bench.start(
    ['adapter: api-key', 'apiKeys:', `  - ${ENV_KEY_VARIABLE}`],
    { ...login, [ENV_KEY_VARIABLE]: ENV_KEY_VALUE },
  );

  /** Runs `rafa-hub keys` with `args` against the hub, answering what it printed on standard output. */
  const keys = async (...args: string[]): Promise<string> => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runKeys(args, { ...login, RAFA_HUB_URL: hub.url }, {
      out: (line) => {
        out.push(line);
      },
      err: (line) => {
        err.push(line);
      },
    });
    if (code !== 0) throw new Error(`rafa-hub keys ${args.join(' ')} exited ${String(code)}: ${err.join('\n')}`);
    return out.join('\n');
  };
  const create = async (name: string, pick: string): Promise<Caller> => ({ name, bearer: await keys('create', name, `--project=${pick}`) });

  const holder = await create('laptop', `${OWN.id}:full`);
  const reader = await create('dashboard', `${OWN.id}:read`);
  const keeper = await create('other-machine', `${OTHER.id}:full`);
  return {
    hub,
    holder,
    reader,
    keeper,
    grant: async () => {
      await keys('grant', holder.name, `--project=${OTHER.id}:full`);
    },
    revoke: async () => {
      await keys('revoke', holder.name, `--project=${OTHER.id}`);
    },
  };
}

/** A `github` hub over a stand-in, each caller a token with a role on one repository. */
async function githubScene(bench: Bench): Promise<Scene> {
  const holder = { name: 'holder', bearer: 'ghp_project_access_holder' };
  const reader = { name: 'reader', bearer: 'ghp_project_access_reader' };
  const keeper = { name: 'keeper', bearer: 'ghp_project_access_keeper' };
  const held = { login: holder.name, roles: { [OWN.repository]: 'write' } } as const;
  const github = startStandInGitHub({
    [holder.bearer]: held,
    [reader.bearer]: { login: reader.name, roles: { [OWN.repository]: 'read' } },
    [keeper.bearer]: { login: keeper.name, roles: { [OTHER.repository]: 'admin' } },
  });
  bench.onClose(() => github.stop());
  const hub = await bench.start(['adapter: github', 'cacheFor: false'], {}, github.url);

  return {
    hub,
    holder,
    reader,
    keeper,
    grant: () => {
      github.setAccount(holder.bearer, { ...held, roles: { ...held.roles, [OTHER.repository]: 'write' } });
      return Promise.resolve();
    },
    revoke: () => {
      github.setAccount(holder.bearer, held);
      return Promise.resolve();
    },
  };
}

/** The body of a push of one commit per sha in `shas`, each row of `device`'s origin. */
function payloadOf(root: string, device: string, shas: readonly string[]): string {
  const directory = mkdtempSync(join(root, 'device-'));
  const store = openSqliteStore(directory);
  store.append('commits', shas.map((sha) => ({ sha, timestamp: '2026-12-29T10:00:00.000Z', subject: `commit ${sha.slice(0, 4)}` } as never)));
  const exported = exportWirePayload({ path: store.path('commits') });
  const rows = (exported.tables['commits'] ?? []).map((row, at) => ({ ...row, origin_store: device, origin_seq: at + 1 }));
  const payload: WirePayload = { format: WIRE_FORMAT, version: WIRE_VERSION, migrations: exported.migrations, tables: { commits: rows }, cursor: {} };
  return encodeWirePayload(payload);
}

/** What an answer's envelope holds, of the fields these cases read. */
interface Envelope {
  readonly success: boolean;
  readonly error?: string;
  readonly data: {
    readonly added: number;
    readonly tables: Readonly<Record<string, readonly { readonly sha: string }[]>>;
    readonly projects: readonly { readonly id: string; readonly name: string }[];
    readonly rows: Readonly<Record<string, number>>;
    readonly devices: readonly { readonly device: string }[];
  };
}

/** One answer: its status and its envelope. */
interface Answered {
  readonly status: number;
  readonly body: Envelope;
}

async function send(hub: HubServer, caller: Caller, path: string, body?: string): Promise<Answered> {
  const response = await fetch(`${hub.url}${path}`, {
    method: body === undefined
      ? 'GET'
      : 'POST',
    headers: { authorization: `Bearer ${caller.bearer}` },
    ...body === undefined
      ? {}
      : { body },
  });
  return { status: response.status, body: await response.json() as Envelope };
}

/** The query of an effort route by `device`, naming `project`, or none for null. */
function queryOf(device: string, project: string | null): string {
  const named = project === null
    ? ''
    : `&project=${project}`;
  return `device=${device}&contractVersion=${String(CONTRACT_VERSION)}${named}`;
}

/** Pushes `shas` as `device` to `project`, or naming none for null. */
function push(bench: Bench, hub: HubServer, caller: Caller, project: string | null, device: string, shas: readonly string[]): Promise<Answered> {
  return send(hub, caller, `${HUB_ROUTES.push}?${queryOf(device, project)}`, payloadOf(bench.root, device, shas));
}

/** Pulls `project`, or naming none for null, as `device` from the start. */
function pull(hub: HubServer, caller: Caller, project: string | null, device: string): Promise<Answered> {
  return send(hub, caller, `${HUB_ROUTES.pull}?${queryOf(device, project)}`);
}

/** The shas of the commits a pull answered, sorted. */
function shasOf({ body }: Answered): string[] {
  return (body.data.tables['commits'] ?? []).map(({ sha }) => sha).sort();
}

/** What `/v1/status` answers `caller`: the projects named, the commit rows counted and the devices that pushed. */
async function statusOf(hub: HubServer, caller: Caller): Promise<{ readonly status: number; readonly projects: Envelope['data']['projects']; readonly commits: number; readonly devices: readonly string[] }> {
  const { status, body } = await send(hub, caller, HUB_ROUTES.status);
  return {
    status,
    projects: body.data.projects,
    commits: body.data.rows['commits'] ?? 0,
    devices: body.data.devices.map(({ device }) => device),
  };
}

/** Everything {@link OTHER} holds, as its own caller reads it: its status and a whole pull. */
async function otherHolds({ hub, keeper }: Scene): Promise<unknown> {
  const status = await send(hub, keeper, HUB_ROUTES.status);
  const pulled = await pull(hub, keeper, OTHER.id, OBSERVING_DEVICE);
  expect([status.status, pulled.status]).toEqual([200, 200]);
  return { status: status.body.data, pulled: pulled.body.data };
}

/** Pushes the two seeded commits to {@link OTHER}, so there are rows a refused caller could change or read. */
async function seedOther(bench: Bench, { hub, keeper }: Scene): Promise<void> {
  const seeded = await push(bench, hub, keeper, OTHER.id, SEEDING_DEVICE, SEEDED_SHAS);
  expect(seeded.status).toBe(200);
  expect(seeded.body.data.added).toBe(SEEDED_SHAS.length);
}

/** The whole answer of a refusal of `action` to `caller`, naming `project`, or none for null. */
function refusal(caller: Caller, action: 'effort.push' | 'effort.pull', project: string | null): Answered {
  const where = project === null
    ? 'for a request naming no project'
    : `on project ${project}`;
  return { status: 403, body: { success: false, error: `${caller.name} may not take ${action} ${where}.` } as Envelope };
}

/**
 * Holds `caller`'s push and pull of `project` refused `403`, naming it
 * and naming none. A request naming none acts on {@link OTHER}, the first
 * listed one, so for {@link OWN} only the named requests are sent.
 */
async function expectRefused(bench: Bench, hub: HubServer, caller: Caller, project: string): Promise<void> {
  const named = project === OTHER.id
    ? [project, null]
    : [project];
  for (const asked of named) {
    expect(await push(bench, hub, caller, asked, REFUSED_DEVICE, [REFUSED_SHA])).toEqual(refusal(caller, 'effort.push', asked));
    expect(await pull(hub, caller, asked, REFUSED_DEVICE)).toEqual(refusal(caller, 'effort.pull', asked));
  }
}

const OWN_ALONE = [{ id: OWN.id, name: OWN.name }];
const BOTH = [{ id: OTHER.id, name: OTHER.name }, { id: OWN.id, name: OWN.name }];

const ADAPTERS: readonly { readonly name: string; readonly open: (bench: Bench) => Promise<Scene> }[] = [
  { name: 'api-key', open: apiKeyScene },
  { name: 'github', open: githubScene },
];

for (const engine of ENGINES) {
  for (const adapter of ADAPTERS) {
    describe.skipIf(engine.skipped)(`a hub serving two projects under ${adapter.name} over ${engine.name}`, () => {
      let bench: Bench;
      let scene: Scene;

      beforeEach(async () => {
        bench = openBench(engine);
        scene = await adapter.open(bench);
      }, engine.hookTimeoutMs);

      afterEach(async () => {
        await bench.close();
      }, engine.hookTimeoutMs);

      it('refuses push and pull of the project the caller does not hold, whose rows stay unchanged', async () => {
        await seedOther(bench, scene);
        const before = await otherHolds(scene);

        await expectRefused(bench, scene.hub, scene.holder, OTHER.id);

        expect(await otherHolds(scene)).toEqual(before);
      }, engine.caseTimeoutMs);

      it('refuses a `read` caller push and pull on the project it holds', async () => {
        const { hub, holder, reader } = scene;

        await expectRefused(bench, hub, reader, OWN.id);

        expect(await statusOf(hub, reader)).toEqual({ status: 200, projects: OWN_ALONE, commits: 0, devices: [] });
        expect(await statusOf(hub, holder)).toEqual({ status: 200, projects: OWN_ALONE, commits: 0, devices: [] });
      }, engine.caseTimeoutMs);

      it('takes a push to the caller\'s own project, answers its pull and names it alone on /v1/status', async () => {
        const { hub, holder } = scene;
        await seedOther(bench, scene);

        const pushed = await push(bench, hub, holder, OWN.id, OWN_DEVICE, [OWN_SHA]);
        expect(pushed.status).toBe(200);
        expect(pushed.body.data.added).toBe(1);
        const pulled = await pull(hub, holder, OWN.id, SECOND_DEVICE);
        expect(pulled.status).toBe(200);
        expect(shasOf(pulled)).toEqual([OWN_SHA]);

        expect(await statusOf(hub, holder)).toEqual({ status: 200, projects: OWN_ALONE, commits: 1, devices: [OWN_DEVICE] });
      }, engine.caseTimeoutMs);

      it('opens the second project on a grant and closes it on a revoke, with no restart', async () => {
        const { hub, holder, grant, revoke } = scene;
        await seedOther(bench, scene);
        await expectRefused(bench, hub, holder, OTHER.id);

        await grant();

        const pushed = await push(bench, hub, holder, OTHER.id, GRANTED_DEVICE, [GRANTED_SHA]);
        expect(pushed.status).toBe(200);
        expect(pushed.body.data.added).toBe(1);
        const pulled = await pull(hub, holder, OTHER.id, SECOND_DEVICE);
        expect(pulled.status).toBe(200);
        expect(shasOf(pulled)).toEqual([...SEEDED_SHAS, GRANTED_SHA]);
        expect(await statusOf(hub, holder)).toEqual({ status: 200, projects: BOTH, commits: 3, devices: [SEEDING_DEVICE, GRANTED_DEVICE] });

        await revoke();

        const before = await otherHolds(scene);
        await expectRefused(bench, hub, holder, OTHER.id);
        expect(await otherHolds(scene)).toEqual(before);
        expect((await statusOf(hub, holder)).projects).toEqual(OWN_ALONE);
        expect((await pull(hub, holder, OWN.id, SECOND_DEVICE)).status).toBe(200);
      }, engine.caseTimeoutMs);
    });
  }

  describe.skipIf(engine.skipped)(`a hub over a keys file older than the picks, over ${engine.name}`, () => {
    let bench: Bench;

    beforeEach(() => {
      bench = openBench(engine);
    });

    afterEach(async () => {
      await bench.close();
    }, engine.hookTimeoutMs);

    it('still serves every key of the file on both projects', async () => {
      const callers: readonly Caller[] = ['laptop', 'desktop'].map((name) => ({ name, bearer: mintKey() }));
      const file = new Database(keysFileName(bench.root), { create: true, strict: true });
      file.run(KEYS_TABLE_BEFORE_PICKS);
      for (const { name, bearer } of callers) {
        file.query('INSERT INTO hub_keys (name, digest, created_by, created_at) VALUES ($name, $digest, $createdBy, $createdAt)')
          .run({ name, digest: keyDigest(bearer), createdBy: LOGIN_USER, createdAt: '2026-11-09T10:00:00.000Z' });
      }
      file.close();

      const hub = await bench.start(['adapter: api-key', 'apiKeys:', `  - ${ENV_KEY_VARIABLE}`], { [ENV_KEY_VARIABLE]: ENV_KEY_VALUE });

      const [laptop, desktop] = callers as [Caller, Caller];
      for (const [caller, device, sha, project] of [[laptop, OWN_DEVICE, OWN_SHA, OWN.id], [desktop, GRANTED_DEVICE, GRANTED_SHA, OTHER.id]] as const) {
        const pushed = await push(bench, hub, caller, project, device, [sha]);
        expect(pushed.status).toBe(200);
        expect(pushed.body.data.added).toBe(1);
      }
      for (const caller of callers) {
        expect(shasOf(await pull(hub, caller, OWN.id, SECOND_DEVICE))).toEqual([OWN_SHA]);
        expect(shasOf(await pull(hub, caller, OTHER.id, SECOND_DEVICE))).toEqual([GRANTED_SHA]);
        expect(await statusOf(hub, caller)).toEqual({ status: 200, projects: BOTH, commits: 1, devices: [GRANTED_DEVICE] });
      }
    }, engine.caseTimeoutMs);
  });
}
