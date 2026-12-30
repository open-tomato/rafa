/**
 * Tests for `rafa hub login` (`src/commands/hub/login.ts`), dispatched
 * over a registry holding that command alone, against a hub of the case's
 * own on port 0. The home and the secrets file are scratch, and what a
 * person types is scripted, so no case reaches the real `~/.rafa/`, the
 * system's secret store or a terminal.
 *
 * Every case reads the hub's requests in the order they came, so "before
 * it contacts the hub" is an empty list. {@link login} fails a case whose
 * output or hubs file holds the password or the key.
 */
import type { HubLoginSeams } from './login.js';
import type { Asker } from '@open-tomato/rafa/core/command';
import type { AnswerValue } from '@open-tomato/rafa/ports';

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { hubsFilePath, readHubsFile, writeHubEntry } from '@open-tomato/rafa/project/hubs-file';

import { dispatch } from '../../cli/dispatch.js';
import { NO_TERMINAL_TEXT } from '../../cli/prompt/terminal.js';

import { levelQuestionId, NAME_QUESTION_ID, PROJECTS_QUESTION_ID } from './login-questions.js';
import { createHubLoginCommand, hubAddress, isLoopbackHost, secretNameOf, USER_QUESTION_ID } from './login.js';

const PASSWORD = 'planted-Pä55:word';
const KEY = `rafa_${'Kq7'.repeat(14)}x`;
const OLD_KEY = 'rafa_the-key-from-before';
const HUB_ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const ROOT = 'a'.repeat(40);

/** The basic login's answer to a request with no credential. */
const BASIC = { 'www-authenticate': 'Basic realm="rafa-hub login"' };

/** Every form of a secret nothing written may hold. */
const SECRETS = [PASSWORD, encodeURIComponent(PASSWORD), Buffer.from(`ada:${PASSWORD}`, 'utf8').toString('base64'), KEY, OLD_KEY];

/** What a person answers in the basic path, by question. */
const ANSWERS: Readonly<Record<string, readonly AnswerValue[]>> = {
  [USER_QUESTION_ID]: ['ada'],
  [PROJECTS_QUESTION_ID]: [[ROOT]],
  [levelQuestionId(ROOT)]: ['full'],
  [NAME_QUESTION_ID]: ['laptop'],
};

/** How the hub of a case answers one route; each left out answers as a hub under a basic login does. */
interface HubRoutes {
  readonly unsigned?: () => Response;
  readonly projects?: () => Response;
  readonly create?: (name: string) => Response;
  readonly status?: () => Response;
}

/** What a case changes beside the hub. */
interface LoginSetup {
  readonly address?: string;
  readonly answers?: Readonly<Record<string, readonly AnswerValue[]>>;
  /** What is typed at the no-echo prompt, or null for Escape. */
  readonly typed?: string | null;
  readonly isTerminal?: boolean;
  readonly json?: boolean;
  readonly words?: readonly string[];
}

/** How one login went. */
interface Login {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  /** What was asked with no echo, in order. */
  readonly prompts: readonly string[];
}

let home = '';
let secretsFile = '';
let requests: string[] = [];
let written = { stdout: '', stderr: '' };
const stops: (() => Promise<void>)[] = [];

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-login-')));
  secretsFile = join(home, 'secrets.json');
  requests = [];
});

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  if (existsSync(dirname(hubsFilePath(home)))) chmodSync(dirname(hubsFilePath(home)), 0o700);
  rmSync(home, { recursive: true, force: true });
});

/** The hub's success envelope. */
function served(data: unknown, status = 200): Response {
  return Response.json({ success: true, data }, { status });
}

/** The hub's failure envelope. */
function refused(status: number, error: string, headers: Readonly<Record<string, string>> = {}): Response {
  return Response.json({ success: false, error }, { status, headers });
}

/** Starts a hub and answers its address, with no closing slash. */
function hub(routes: HubRoutes = {}): string {
  const {
    unsigned = () => refused(401, 'Sign in.', BASIC),
    projects = () => served({ projects: [{ project: ROOT, name: 'rafa', level: 'full' }] }),
    create = (name: string) => served({ key: { name }, plain: KEY }, 201),
    status = () => served({ version: '0.0.0', contractVersion: 1, hubId: HUB_ID }),
  } = routes;
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      const [scheme = 'none'] = (request.headers.get('authorization') ?? 'none').split(' ');
      requests.push(`${request.method} ${pathname} ${scheme}`);
      if (pathname === '/v1/status') return status();
      if (scheme === 'none') return unsigned();
      if (request.method === 'GET') return projects();
      return create((await request.json() as { name: string }).name);
    },
  });
  stops.push(() => server.stop(true));
  return `http://127.0.0.1:${String(server.port)}`;
}

/** An asker answering each question with the next of its answers in `scripted`, and declining when there is none left. */
function scriptedAsker(scripted: Readonly<Record<string, readonly AnswerValue[]>>): Asker {
  const used = new Map<string, number>();
  return {
    ask: async ({ questions }) => {
      let answers: Readonly<Record<string, AnswerValue>> = {};
      for (const { id, when } of questions) {
        if (when !== undefined && !when(answers)) continue;
        const turn = used.get(id) ?? 0;
        used.set(id, turn + 1);
        const answer = scripted[id]?.[turn];
        if (answer === undefined) return { outcome: 'declined' };
        answers = { ...answers, [id]: answer };
      }
      return { outcome: 'answered', answers };
    },
  };
}

/** Runs `rafa hub login`, and fails when anything written holds a secret. */
async function login({
  address = hub(),
  answers = ANSWERS,
  typed = PASSWORD,
  isTerminal = true,
  json = false,
  words = [address],
}: LoginSetup = {}): Promise<Login> {
  const prompts: string[] = [];
  const seams: HubLoginSeams = {
    home: () => home,
    hostname: () => 'Laptop',
    isTerminal: () => isTerminal,
    asker: () => scriptedAsker(answers),
    askSecret: async (message) => {
      prompts.push(message);
      return typed;
    },
  };
  written = { stdout: '', stderr: '' };
  const streamOf = (name: 'stdout' | 'stderr'): { write: (chunk: string) => boolean } => ({
    write: (chunk) => {
      written[name] += chunk;
      return true;
    },
  });
  const { exitCode } = await dispatch([...json
    ? ['--output=json']
    : [], 'hub', 'login', ...words], {
    registry: createCommandRegistry({
      subjects: [{ name: 'hub', summary: 'the hub' }],
      commands: [createHubLoginCommand(seams)],
    }),
    env: { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: secretsFile },
    stdout: streamOf('stdout'),
    stderr: streamOf('stderr'),
    now: () => new Date('2026-12-30T12:00:00.000Z'),
    cwd: home,
    home,
  });
  const hubs = existsSync(hubsFilePath(home)) && statSync(hubsFilePath(home)).isFile()
    ? readFileSync(hubsFilePath(home), 'utf8')
    : '';
  const everything = [written.stdout, written.stderr, hubs].join('\n');
  expect(SECRETS.filter((secret) => everything.includes(secret))).toEqual([]);
  return { exitCode, ...written, prompts };
}

/** The last event of a run in json mode. */
function terminalEvent({ stdout }: Login): Readonly<Record<string, unknown>> {
  const events = stdout.trimEnd().split('\n');
  return JSON.parse(events.at(-1) ?? '') as Readonly<Record<string, unknown>>;
}

/** The secrets kept under rafa's service. */
function stored(): Readonly<Record<string, string>> {
  if (!existsSync(secretsFile)) return {};
  return (JSON.parse(readFileSync(secretsFile, 'utf8')) as { rafa?: Readonly<Record<string, string>> }).rafa ?? {};
}

/** Plants `secrets` under rafa's service. */
function plantSecrets(secrets: Readonly<Record<string, string>>): void {
  writeFileSync(secretsFile, JSON.stringify({ rafa: secrets }));
}

/** Expects a login that ended on one line holding each of `parts`, and answers the line. */
function expectOneLine({ exitCode, stderr }: Login, ...parts: readonly string[]): string {
  expect(exitCode).toBe(1);
  const lines = stderr.trimEnd().split('\n');
  expect(lines).toHaveLength(1);
  const [line = ''] = lines;
  for (const part of parts) expect(line).toContain(part);
  return line;
}

describe('what login refuses before it contacts the hub', () => {
  test('nobody to ask, leaving the secret store alone', async () => {
    const run = await login({ isTerminal: false });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(NO_TERMINAL_TEXT);
    expect(requests).toEqual([]);
    expect(existsSync(secretsFile)).toBe(false);
  });

  test('nobody to ask in json mode, as one refusal', async () => {
    const run = await login({ isTerminal: false, json: true });
    expect(run.exitCode).toBe(1);
    expect(terminalEvent(run)).toMatchObject({ ok: false, error: { message: expect.stringContaining(NO_TERMINAL_TEXT) } });
    expect(requests).toEqual([]);
  });

  test('a secret store that fails its trial, giving the reason', async () => {
    writeFileSync(secretsFile, 'no json');
    const run = await login();
    expectOneLine(run, 'secret store', 'is not JSON', 'No key was made');
    expect(requests).toEqual([]);
    expect(run.prompts).toEqual([]);
  });

  test('a hubs file that does not read, since the new hub could not be written into it', async () => {
    mkdirSync(dirname(hubsFilePath(home)));
    writeFileSync(hubsFilePath(home), '[]');
    expectOneLine(await login(), hubsFilePath(home), 'No key was made');
    expect(requests).toEqual([]);
  });

  test.each([
    ['no scheme', 'planted.example.org'],
    ['a host and a port alone', 'planted.example.org:7373'],
    ['another scheme', 'ftp://planted.example.org'],
    ['a user name', 'https://planted@hub.example.org'],
    ['a password', 'https://ada:planted@hub.example.org'],
    ['a password alone', 'https://:planted@hub.example.org'],
    ['a query', 'https://hub.example.org/?token=planted'],
    ['a fragment', 'https://hub.example.org/#planted'],
    ['a space around it', ' https://planted.example.org'],
  ])('an address with %s, which it does not repeat', async (_what, address) => {
    const run = await login({ address });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('not the http or https address of a hub');
    expect(run.stderr).not.toContain('planted');
    expect(existsSync(secretsFile)).toBe(false);
  });

  test.each([
    ['no address', []],
    ['two', ['https://ada:planted@hub.example.org', 'https://hub.example.org']],
  ])('a line with %s, which it does not repeat', async (_what, words) => {
    const run = await login({ words });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Usage: rafa hub login <url>');
    expect(run.stderr).not.toContain('planted');
  });
});

describe('under a basic login', () => {
  test('creates the key, keeps it, asks the status with it and writes the hubs file, in that order', async () => {
    const address = hub({
      status: () => {
        // The key is kept before the status is asked, and the file written after.
        requests.push(`kept ${String(Object.values(stored()).includes(KEY))}, hubs file ${String(existsSync(hubsFilePath(home)))}`);
        return served({ version: '0.0.0', hubId: HUB_ID });
      },
    });
    const run = await login({ address });

    expect(run).toMatchObject({ exitCode: 0, stderr: '', prompts: ['Password for ada:'] });
    expect(requests).toEqual([
      'GET /v1/keys/projects none',
      'GET /v1/keys/projects Basic',
      'POST /v1/keys Basic',
      'GET /v1/status Bearer',
      'kept true, hubs file false',
    ]);
    const tokenSecret = `rafa-hub@${new URL(address).host}`;
    expect(stored()).toEqual({ [tokenSecret]: KEY });
    expect([...readHubsFile(home)]).toEqual([[HUB_ID, { url: address, tokenSecret, keyName: 'laptop' }]]);
    expect(statSync(hubsFilePath(home)).mode & 0o777).toBe(0o600);
  });

  test('closes on the lines an unlocked project needs, which read as config', async () => {
    const address = hub();
    const { stdout } = await login({ address });
    const [said = '', yaml = ''] = stdout.split(/^(?=hub:$)/m);
    expect(said).toContain('hub.url and hub.tokenSecret');
    expect(said).toContain(HUB_ID);
    expect(Bun.YAML.parse(yaml)).toEqual({ hub: { url: address, tokenSecret: `rafa-hub@${new URL(address).host}` } });
  });

  test('answers the hub, the address, the secret\'s name and the key\'s name in json mode', async () => {
    const address = hub();
    const run = await login({ address: `${address}/`, json: true });
    expect(run.exitCode).toBe(0);
    expect(terminalEvent(run)['data']).toEqual({ hubId: HUB_ID, url: address, tokenSecret: `rafa-hub@${new URL(address).host}`, keyName: 'laptop' });
  });

  test('asks for another name while the hub finds one taken', async () => {
    const address = hub({
      create: (name) => (name === 'laptop'
        ? refused(409, 'taken')
        : served({ key: { name }, plain: KEY }, 201)),
    });
    expect((await login({ address, answers: { ...ANSWERS, [NAME_QUESTION_ID]: ['laptop', 'laptop-2'] } })).exitCode).toBe(0);
    expect(readHubsFile(home).get(HUB_ID)?.keyName).toBe('laptop-2');
  });

  test('a second login on the same hub replaces the key and the entry, and keeps every other secret and hub', async () => {
    const other = 'f'.repeat(8) + HUB_ID.slice(8);
    writeHubEntry(home, other, { url: 'https://other.example.org', tokenSecret: 'other', keyName: null });
    const address = hub();
    const tokenSecret = `rafa-hub@${new URL(address).host}`;
    plantSecrets({ other: 'kept', [tokenSecret]: OLD_KEY });
    expect((await login({ address })).exitCode).toBe(0);
    expect(stored()).toEqual({ other: 'kept', [tokenSecret]: KEY });
    expect([...readHubsFile(home).keys()]).toEqual([other, HUB_ID]);
  });

  /** What a login says when the hub's id was known at another address. */
  const MOVED = 'every project whose rafa.lock names that hub';

  test('says once that the hub\'s id moves from the address it was known at, in both output modes', async () => {
    for (const json of [false, true]) {
      writeHubEntry(home, HUB_ID, { url: 'https://before.example.org/?q=planted', tokenSecret: 'before', keyName: null });
      const address = hub();
      const run = await login({ address, json });
      const moved = run.stdout.split('\n').filter((line) => line.includes(MOVED));

      expect(run.exitCode).toBe(0);
      expect(moved).toHaveLength(1);
      for (const part of [HUB_ID, 'https://before.example.org', address, 'rafa hub login https://before.example.org']) {
        expect(moved[0]).toContain(part);
      }
      expect(run.stdout).not.toContain('planted');
      expect(readHubsFile(home).get(HUB_ID)?.url).toBe(address);
    }
  });

  test('says nothing of a move for a first login, nor for a second one at the same address', async () => {
    const address = hub();
    expect((await login({ address })).stdout).not.toContain(MOVED);
    writeHubEntry(home, HUB_ID, { url: `${address}/`, tokenSecret: 'before', keyName: null });
    expect((await login({ address })).stdout).not.toContain(MOVED);
  });

  test.each([
    ['the user name', { answers: {} }],
    ['the password', { typed: null }],
    ['the projects', { answers: { [USER_QUESTION_ID]: ['ada'] } }],
  ] satisfies [string, LoginSetup][])('makes no key when %s is declined', async (_what, setup) => {
    expectOneLine(await login(setup), 'cancelled', 'No key was made');
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual([]);
    expect(stored()).toEqual({});
  });

  test('makes no key without a password, sending none', async () => {
    expectOneLine(await login({ typed: '' }), 'no password', 'No key was made');
    expect(requests).toEqual(['GET /v1/keys/projects none']);
  });

  test('gives the hub\'s own line for a refused password', async () => {
    const address = hub({ projects: () => refused(401, 'The user name or the password is wrong.', BASIC) });
    expectOneLine(await login({ address }), 'HTTP 401: The user name or the password is wrong. No key was made');
  });

  test('says so when there is no project to grant', async () => {
    expectOneLine(await login({ address: hub({ projects: () => served({ projects: [] }) }) }), 'no project', 'No key was made');
  });

  test('says the key may exist when the hub\'s answer to making it was lost', async () => {
    const line = expectOneLine(await login({ address: hub({ create: () => refused(502, 'gone') }) }), 'HTTP 502', '"laptop"', 'delete it');
    expect(line).not.toContain('No key was made');
    expect(stored()).toEqual({});
  });

  test('says no key was made when the hub refused to', async () => {
    expectOneLine(await login({ address: hub({ create: () => refused(400, 'reserved') }) }), 'reserved', 'No key was made');
  });
});

describe('a failure after the key was made', () => {
  /** What the closing line says of the key. */
  const DELETE = 'Delete the key "laptop" on the hub';

  test.each([
    ['the hub does not know the key', () => refused(401, 'No such key.'), 'No such key'],
    ['the hub fails', () => refused(500, 'broken'), 'broken'],
    ['the hub names no id', () => served({ version: '0.0.0' }), 'Upgrade the hub'],
    ['the answer is another server\'s', () => new Response('<h1>hi</h1>'), 'not from a rafa hub'],
  ])('names the key to delete when %s, and keeps nothing', async (_what, status, reason) => {
    expectOneLine(await login({ address: hub({ status }) }), reason, DELETE);
    expect(stored()).toEqual({});
    expect(existsSync(hubsFilePath(home))).toBe(false);
  });

  test('names the key when it cannot be stored', async () => {
    const address = hub({
      create: (name) => {
        writeFileSync(secretsFile, 'broken since the trial');
        return served({ key: { name }, plain: KEY }, 201);
      },
    });
    expectOneLine(await login({ address }), 'could not be stored', DELETE);
    expect(requests.at(-1)).toBe('POST /v1/keys Basic');
  });

  test('names the key when the hubs file cannot be written, and keeps nothing', async () => {
    const address = hub({
      status: () => {
        mkdirSync(hubsFilePath(home), { recursive: true });
        return served({ version: '0.0.0', hubId: HUB_ID });
      },
    });
    expectOneLine(await login({ address }), hubsFilePath(home), DELETE);
    expect(stored()).toEqual({});
  });

  test('puts back the key a login before this one stored', async () => {
    const address = hub({ status: () => refused(500, 'broken') });
    const tokenSecret = `rafa-hub@${new URL(address).host}`;
    plantSecrets({ [tokenSecret]: OLD_KEY });
    expectOneLine(await login({ address }), DELETE);
    expect(stored()).toEqual({ [tokenSecret]: OLD_KEY });
  });

  test('says so when the secret store fails as well', async () => {
    const address = hub({
      status: () => {
        writeFileSync(secretsFile, 'broken since the key was stored');
        return refused(500, 'broken');
      },
    });
    expectOneLine(await login({ address }), 'HTTP 500: broken', DELETE, `"rafa-hub@${new URL(address).host}"`, 'is not JSON');
  });
});

describe('with a pasted key', () => {
  test.each([
    ['OAuth', () => refused(401, 'Sign in at /login.'), '/login'],
    ['no key routes', () => refused(404, 'No route.'), 'gh auth token'],
  ])('says where to get one under %s and keeps it, with no name', async (_what, unsigned, where) => {
    const address = hub({ unsigned });
    const run = await login({ address, answers: {}, typed: ` ${KEY} ` });
    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(run.stdout).toContain(where);
    expect(run.prompts).toEqual([`Key for ${address}:`]);
    expect(requests).toEqual(['GET /v1/keys/projects none', 'GET /v1/status Bearer']);
    const tokenSecret = `rafa-hub@${new URL(address).host}`;
    expect(stored()).toEqual({ [tokenSecret]: KEY });
    expect(readHubsFile(home).get(HUB_ID)).toEqual({ url: address, tokenSecret, keyName: null });
  });

  test.each([
    ['declined', null, 'cancelled'],
    ['empty', '  ', 'no key was given'],
  ])('ends when it is %s, storing nothing', async (_what, typed, reason) => {
    expectOneLine(await login({ address: hub({ unsigned: () => refused(404, 'No route.') }), typed }), reason);
    expect(stored()).toEqual({});
    expect(requests).toHaveLength(1);
  });

  test('keeps nothing when the hub does not take it, and names no key to delete', async () => {
    const address = hub({ unsigned: () => refused(404, 'No route.'), status: () => refused(401, 'No such key.') });
    const line = expectOneLine(await login({ address, typed: KEY }), 'No such key', 'was not kept');
    expect(line).not.toContain('Delete');
    expect(stored()).toEqual({});
  });
});

describe('the warning for a plain http address', () => {
  test('is not printed for a loopback one', async () => {
    expect((await login()).stdout).not.toContain('warn: ');
  });

  test('is printed once, before the hub is asked anything', async () => {
    const warnedAtFirst: boolean[] = [];
    const address = hub({
      unsigned: () => {
        warnedAtFirst.push(written.stdout.includes('unencrypted'));
        return refused(401, 'Sign in.', BASIC);
      },
    });
    // This machine again, by an address that is no loopback one.
    const typed = address.replace('127.0.0.1', '0.0.0.0');
    const { exitCode, stdout } = await login({ address: typed });
    expect(exitCode).toBe(0);
    expect(warnedAtFirst).toEqual([true]);
    expect(stdout.split('\n').filter((line) => line.startsWith('warn: '))).toEqual([expect.stringContaining(`${typed} is plain http`)]);
  });

  test.each([
    ['localhost', true],
    ['hub.localhost', true],
    ['127.0.0.1', true],
    ['127.8.9.10', true],
    ['[::1]', true],
    ['127.0.0.1.example.org', false],
    ['localhost.example.org', false],
    ['notlocalhost', false],
    ['10.0.0.1', false],
    ['0.0.0.0', false],
  ])('reads the host %s as loopback: %p', (host, loopback) => {
    expect(isLoopbackHost(new URL(`http://${host}:7373`).hostname)).toBe(loopback);
  });
});

describe('the address and the secret\'s name', () => {
  test.each([
    ['https://Hub.Example.org/', 'https://hub.example.org', 'rafa-hub@hub.example.org'],
    ['https://hub.example.org:443/team//', 'https://hub.example.org/team', 'rafa-hub@hub.example.org/team'],
    ['http://hub.example.org', 'http://hub.example.org', 'rafa-hub@hub.example.org:80'],
    ['http://[::1]:7373', 'http://[::1]:7373', 'rafa-hub@[::1]:7373'],
  ])('reads %s as %s, its key kept as %s', (typed, address, name) => {
    expect(hubAddress(typed)).toBe(address);
    expect(secretNameOf(address)).toBe(name);
  });
});

describe('ctrl-c at a prompt', () => {
  test('ends with the prompt\'s own exit code, storing nothing', async () => {
    const address = hub();
    const command = createHubLoginCommand({
      home: () => home,
      hostname: () => 'laptop',
      isTerminal: () => true,
      asker: () => scriptedAsker(ANSWERS),
      askSecret: async () => {
        throw new CommandExit(130);
      },
    });
    const { exitCode } = await dispatch(['hub', 'login', address], {
      registry: createCommandRegistry({ subjects: [{ name: 'hub', summary: 'the hub' }], commands: [command] }),
      env: { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: secretsFile },
      stdout: { write: () => true },
      stderr: { write: () => true },
      cwd: home,
      home,
    });
    expect(exitCode).toBe(130);
    expect(stored()).toEqual({});
  });
});
