/**
 * `rafa hub login` and `rafa hub lock` end to end: each spawned as the real
 * CLI against a real hub, `runHub` of `packages/rafa-hub` under its basic
 * login, serving in this process on loopback. The login runs in a
 * pseudo-terminal (`packages/terminal/test/pty.ts`), since it refuses with
 * nobody to ask, and is typed at as a person would.
 *
 * Each case walks one machine, once with text output and once with
 * `--output=json`: a login whose key opens two of the hub's three projects
 * at two levels, a lock written after it, `--check` passing, then a setting
 * the case marks `hubReads` changed and `--check` failing.
 *
 * ## The setting
 *
 * No setting of rafa's carries `hubReads` yet, so each spawned run preloads
 * a file that registers `planted.limit`, a setting of the case's own, ahead
 * of the CLI's sections.
 *
 * ## The search
 *
 * Neither the password nor the key may be in anything a run printed, in
 * anything the hub logged, or in any file under the case's directory but
 * the secrets file, which holds the key. That directory is each child's
 * HOME's parent and TMPDIR, and holds the repository and the hub's files,
 * so it is everywhere a run writes. The control is the same search over
 * the secrets file, which finds the key.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { HubLogEntry, HubServer } from '../../packages/rafa-hub/src/server.js';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { hubsFilePath, readHubsFile } from '@open-tomato/rafa/project/hubs-file';
import { LOCK_FILE, lockPath, readProjectLock } from '@open-tomato/rafa/project/lock';
import { projectKeysDigest } from '@open-tomato/rafa/project/lock-project';

import { runHub } from '../../packages/rafa-hub/src/bin.js';
import { HUB_CONFIG_ENV } from '../../packages/rafa-hub/src/config.js';
import { HUB_ID_FILE } from '../../packages/rafa-hub/src/hub-id.js';
import { LOGIN_PASSWORD_VARIABLE, LOGIN_USER_VARIABLE } from '../../packages/rafa-hub/src/identity/login-store.js';
import { allRowsOf } from '../../packages/terminal/test/live-program.js';
import { runInPty } from '../../packages/terminal/test/pty.js';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, spawnedEnv } from './cli-capture.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-commands-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let running: HubServer[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((hub) => hub.stop()));
});

/** How long one case may take: a hub, one typed login and three spawned locks. */
const CASE_TIMEOUT_MS = 120_000;

/** How long a spawned run, or one prompt of the login, may take. */
const RUN_TIMEOUT_MS = 30_000;

/** The CLI entry each run spawns. */
const RAFA_ENTRY = fileURLToPath(new URL('../rafa.ts', import.meta.url));

/** The module the preload registers its setting with, the one the CLI reads. */
const CONFIG_MODULE = fileURLToPath(new URL('../../packages/rafa/src/core/config/index.ts', import.meta.url));

const LOGIN_USER = 'ada';
const PASSWORD = 'planted Pa55:w0rd&hub=login';
const KEY_NAME = 'spawned-laptop';

/** The variable `hub.auth.apiKeys` names, which an `api-key` hub needs, and its value, which no run is handed. */
const HUB_KEY_VARIABLE = 'RAFA_HUB_COMMANDS_CASE_KEY';
const HUB_KEY = 'hub-commands-case-api-key-0000000001';

/** The two listed projects beside the fixture's own: one the key opens, one it does not. */
const BRAVO = 'b'.repeat(40);
const CHARLIE = 'c'.repeat(40);

/** The values `planted.limit` holds in the project's config, before and after the change. */
const LOCKED_LIMIT = 4;
const CHANGED_LIMIT = 7;

/** One case's machine: its repository and HOME, and what its runs are handed. */
interface Fixture {
  readonly scratch: ScratchRepo;
  /** The directory holding everything of the case. */
  readonly scope: string;
  readonly secretsFile: string;
  /** The file that registers the `hubReads` setting in a spawned run. */
  readonly preload: string;
  readonly env: Readonly<Record<string, string>>;
  readonly rootCommit: string;
}

/** A hub of a case, and what it keeps. */
interface Hub {
  readonly server: HubServer;
  readonly url: string;
  readonly id: string;
  readonly logged: readonly HubLogEntry[];
}

/** Runs `git` in the fixture's repository, under its scratch HOME. */
function git(scratch: ScratchRepo, ...args: readonly string[]): string {
  return execFileSync('git', [...args], { cwd: scratch.repo, env: spawnedEnv(scratch, {}), encoding: 'utf8' }).trim();
}

/** The project's config, `planted.limit` at `limit`. */
function configText(limit: number): string {
  return `effort:\n  sync: local\nplanted:\n  limit: ${String(limit)}\n`;
}

/** The preload of a spawned run: `planted.limit`, a setting a hub reads, 3 unless a config sets it. */
function preloadText(): string {
  return [
    `import { registerConfigSections } from ${JSON.stringify(CONFIG_MODULE)};`,
    '',
    'const read = (raw: unknown) => ({ value: raw, problems: [], extras: [] });',
    'const planted = { key: \'planted.limit\', read, cli: false, hubReads: true };',
    'registerConfigSections([{ package: \'planted\', settings: { planted }, defaults: { planted: 3 } } as never]);',
    '',
  ].join('\n');
}

/** Plants a repository with one commit holding the project's config, beside an empty HOME and secrets file. */
function plantFixture(): Fixture {
  const scratch = plantScratchRepo(tempBase, { project: false });
  const scope = dirname(scratch.repo);
  plantProjectConfig(scratch.repo, configText(LOCKED_LIMIT));
  git(scratch, 'add', '.rafa/config.yaml');
  git(scratch, 'commit', '-q', '--no-verify', '-m', 'config');

  const secretsFile = join(scope, 'secrets.json');
  writeFileSync(secretsFile, '{}', { encoding: 'utf8', mode: 0o600 });
  const preload = join(scope, 'hub-reads-preload.ts');
  writeFileSync(preload, preloadText(), 'utf8');

  return {
    scratch,
    scope,
    secretsFile,
    preload,
    env: spawnedEnv(scratch, { RAFA_TEST_SECRETS_FILE: secretsFile, TMPDIR: scope }),
    rootCommit: git(scratch, 'rev-list', '--max-parents=0', 'HEAD'),
  };
}

/** A port nothing listens on right now; `hub.port` takes no 0. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
}

/** Starts a real hub serving the fixture's project and two others, under the basic login. */
async function startHub({ scope, rootCommit }: Fixture): Promise<Hub> {
  const dir = join(scope, 'hub');
  mkdirSync(dir);
  const config = join(dir, 'hub.yaml');
  const projects = [[rootCommit, 'fixture'], [BRAVO, 'bravo'], [CHARLIE, 'charlie']];
  writeFileSync(config, [
    'hub:',
    `  port: ${String(await freePort())}`,
    '  projects:',
    ...projects.flatMap(([id, name]) => [
      `    - id: ${String(id)}`,
      `      name: ${String(name)}`,
      `      repository: open-tomato/${String(name)}`,
      `      storePath: ${join(dir, `${String(name)}.sqlite`)}`,
    ]),
    '  auth:',
    '    adapter: api-key',
    '    apiKeys:',
    `      - ${HUB_KEY_VARIABLE}`,
    '',
  ].join('\n'), 'utf8');

  const logged: HubLogEntry[] = [];
  const env = {
    [HUB_CONFIG_ENV]: config,
    [HUB_KEY_VARIABLE]: HUB_KEY,
    [LOGIN_USER_VARIABLE]: LOGIN_USER,
    [LOGIN_PASSWORD_VARIABLE]: PASSWORD,
  };
  const server = await runHub(env, { log: (entry) => {
    logged.push(entry);
  }, hostname: '127.0.0.1' });
  if (server === null) throw new Error(`the hub refused its config: ${JSON.stringify(logged)}`);
  running = [...running, server];
  const { id } = JSON.parse(readFileSync(join(dir, HUB_ID_FILE), 'utf8')) as { readonly id: string };
  return { server, url: server.url.replace(/\/+$/, ''), id, logged };
}

/** The command line of a spawned run. */
function rafaLine({ preload }: Fixture, words: readonly string[]): string[] {
  return [process.execPath, '--preload', preload, RAFA_ENTRY, ...words];
}

/** Spawns rafa in the fixture's repository with nobody at a terminal. */
async function rafa(fixture: Fixture, words: readonly string[]): Promise<CapturedRun> {
  const child = Bun.spawn(rafaLine(fixture, words), {
    cwd: fixture.scratch.repo,
    env: { ...fixture.env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: RUN_TIMEOUT_MS,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

/**
 * Runs `rafa hub login` at a terminal, typing each answer once its question
 * shows. Under `--output=json` standard output goes to a file, so the events
 * are read apart from what the terminal showed. The umask is 0, so a file
 * the run makes is private only when rafa says so.
 */
async function login(fixture: Fixture, url: string, json: boolean): Promise<CapturedRun> {
  const out = join(fixture.scope, 'login.stdout');
  const shell = `umask 000 && cd "$1" && shift && exec "$@"${json
    ? ' >"$CASE_STDOUT"'
    : ''}`;
  const words = [...json
    ? ['--output=json']
    : [], 'hub', 'login', url];

  await using run = runInPty(['sh', '-c', shell, 'sh', fixture.scratch.repo, ...rafaLine(fixture, words)], {
    columns: 1000,
    rows: 60,
    env: { ...fixture.env, CASE_STDOUT: out },
  });
  const answer = async (question: string, keys: string): Promise<void> => {
    await run.until(question, RUN_TIMEOUT_MS);
    run.write(keys);
  };
  const down = '\u001b[B';
  await answer('User name on the hub:', `${LOGIN_USER}\r`);
  await answer(`Password for ${LOGIN_USER}:`, `${PASSWORD}\r`);
  // The fixture's project and bravo are checked, charlie is left.
  await answer('Which projects may this machine', ` ${down} \r`);
  await answer('What may the key do on fixture', '\r');
  await answer('What may the key do on bravo', `${down}\r`);
  // The name opens on the hostname, which is taken out first.
  await answer('Name of the key:', `${'\u007f'.repeat(64)}${KEY_NAME}\r`);
  const exitCode = await run.exited;

  const shown = [run.output(), stripVTControlCharacters(run.output()), allRowsOf(run).join('\n')].join('\n');
  return {
    exitCode,
    stdout: json
      ? readFileSync(out, 'utf8')
      : shown,
    stderr: json
      ? shown
      : '',
  };
}

/** The keys the secrets file holds, by name under service `rafa`. */
function storedSecrets({ secretsFile }: Fixture): Readonly<Record<string, string>> {
  const { rafa: names = {} } = JSON.parse(readFileSync(secretsFile, 'utf8')) as { readonly rafa?: Record<string, string> };
  return names;
}

/** A pick as the hub lists it. */
interface Pick {
  readonly project: string;
  readonly level: string;
}

/** `picks` by project id, so that no order of the hub's is held to. */
function byProject(picks: readonly Pick[]): readonly Pick[] {
  return [...picks].sort((left, right) => left.project.localeCompare(right.project));
}

/** Each key on the hub with its picks {@link byProject}, read over the login. */
async function keysOnHub(url: string): Promise<unknown> {
  const authorization = `Basic ${Buffer.from(`${LOGIN_USER}:${PASSWORD}`, 'utf8').toString('base64')}`;
  const response = await fetch(`${url}/v1/keys`, { headers: { authorization } });
  const { data } = await response.json() as { readonly data: { readonly keys: readonly { name: string; projects: Pick[] }[] } };
  return data.keys.map(({ name, projects }) => ({ name, projects: byProject(projects) }));
}

/** The ids of the projects the hub's status shows to `key`. */
async function projectsOpenedBy(url: string, key: string): Promise<readonly string[]> {
  const response = await fetch(`${url}/v1/status`, { headers: { authorization: `Bearer ${key}` } });
  const { data } = await response.json() as { readonly data: { readonly projects: readonly { id: string }[] } };
  return data.projects.map(({ id }) => id);
}

/** Every form the password and the key could be written in, by what it is. */
function secretForms(key: string): readonly (readonly [string, string])[] {
  const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
  return [
    ['the password', PASSWORD],
    ['the password, URL-encoded', encodeURIComponent(PASSWORD)],
    ['the password, as base64', base64(PASSWORD)],
    ['the basic credentials', base64(`${LOGIN_USER}:${PASSWORD}`)],
    ['the key', key],
    ['the key, as base64', base64(key)],
  ];
}

/** Which of `secrets` each of `texts` holds, one line each. */
function holding(
  texts: readonly (readonly [string, string | Buffer])[],
  secrets: readonly (readonly [string, string])[],
): string[] {
  return texts.flatMap(([where, text]) => secrets
    .filter(([, secret]) => text.includes(secret))
    .map(([what]) => `${where} holds ${what}`));
}

/** Every file under the case's directory, with its bytes. */
function filesOf({ scope }: Fixture): readonly (readonly [string, Buffer])[] {
  return readdirSync(scope, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [path, readFileSync(path)] as const);
}

/** The last event of a json run, its terminal result. */
function resultOf({ stdout }: CapturedRun): unknown {
  return eventsOf(stdout).at(-1);
}

describe('rafa hub login and rafa hub lock against a real hub, spawned', () => {
  it.each([
    ['text', false],
    ['json', true],
  ] as const)('keeps the password and the key out of all but the secrets file, with %s output', async (_mode, json) => {
    const fixture = plantFixture();
    const { scratch, rootCommit } = fixture;
    const hub = await startHub(fixture);
    const { port } = new URL(hub.url);
    const secretName = `rafa-hub@127.0.0.1:${port}`;
    const flags = json
      ? ['--output=json']
      : [];

    const loggedIn = await login(fixture, hub.url, json);

    expectExit(loggedIn, 0, scratch);
    if (json) {
      expect(resultOf(loggedIn)).toMatchObject({
        ok: true,
        data: { hubId: hub.id, url: hub.url, tokenSecret: secretName, keyName: KEY_NAME },
      });
    } else {
      expect(loggedIn.stdout).toContain(`Logged in to ${hub.url}, the hub ${hub.id}.`);
    }

    // The key: stored under the one name, the trial's secret gone, and opening the picks alone.
    expect(Object.keys(storedSecrets(fixture))).toEqual([secretName]);
    const key = storedSecrets(fixture)[secretName] ?? '';
    expect(key.length).toBeGreaterThan(20);
    expect(await keysOnHub(hub.url)).toEqual([{
      name: KEY_NAME,
      projects: byProject([{ project: rootCommit, level: 'full' }, { project: BRAVO, level: 'read' }]),
    }]);
    expect(await projectsOpenedBy(hub.url, key)).toEqual([rootCommit, BRAVO]);

    const hubsFile = hubsFilePath(scratch.home);
    expect(statSync(hubsFile).mode & 0o777).toBe(0o600);
    expect([...readHubsFile(scratch.home)]).toEqual([[hub.id, { url: hub.url, tokenSecret: secretName, keyName: KEY_NAME }]]);

    const locked = await rafa(fixture, [...flags, 'hub', 'lock']);

    expectExit(locked, 0, scratch);
    const keys = { 'planted.limit': LOCKED_LIMIT };
    expect(readProjectLock(scratch.repo)).toMatchObject({
      hub: { id: hub.id, project: rootCommit, adoption: 'required' },
      project: { digest: projectKeysDigest(keys), keys },
    });
    if (json) {
      expect(resultOf(locked)).toMatchObject({
        ok: true,
        data: { outcome: 'written', hubId: hub.id, project: rootCommit, keys: ['planted.limit'], loginNeeded: null },
      });
    } else {
      expect(locked.stdout).toContain(`git add ${LOCK_FILE}`);
    }
    git(scratch, 'add', LOCK_FILE);
    git(scratch, 'commit', '-q', '--no-verify', '-m', 'lock');
    const lockBytes = readFileSync(lockPath(scratch.repo), 'utf8');

    // `--check` asks no hub, so it is run with the hub gone.
    await Promise.all(running.splice(0).map((server) => server.stop()));
    const matching = await rafa(fixture, [...flags, 'hub', 'lock', '--check']);
    expectExit(matching, 0, scratch);

    plantProjectConfig(scratch.repo, configText(CHANGED_LIMIT));
    const differing = await rafa(fixture, [...flags, 'hub', 'lock', '--check']);

    expectExit(differing, 1, scratch);
    expect(`${differing.stdout}${differing.stderr}`).toContain(`the project section of ${LOCK_FILE} differs from the config in planted.limit`);
    expect(readFileSync(lockPath(scratch.repo), 'utf8')).toBe(lockBytes);

    // No tracked file names the hub; the hubs file, which is not tracked, does.
    const tracked = git(scratch, 'ls-files').split('\n');
    expect(tracked).toEqual(['.rafa/config.yaml', LOCK_FILE]);
    const address = `127.0.0.1:${port}`;
    expect(tracked.filter((path) => readFileSync(join(scratch.repo, path), 'utf8').includes(address))).toEqual([]);
    expect(readFileSync(hubsFile, 'utf8')).toContain(address);

    const secrets = secretForms(key);
    const printed = [loggedIn, locked, matching, differing].flatMap((run, at) => [
      [`run ${String(at + 1)}'s standard output`, run.stdout],
      [`run ${String(at + 1)}'s standard error`, run.stderr],
    ] as const);
    const files = filesOf(fixture);
    const others = files.filter(([path]) => path !== fixture.secretsFile);
    expect(others.map(([path]) => path)).toEqual(expect.arrayContaining([hubsFile, lockPath(scratch.repo)]));
    expect(holding([...printed, ['the hub\'s log', JSON.stringify(hub.logged)], ...others], secrets)).toEqual([]);
    expect(holding(files.filter(([path]) => path === fixture.secretsFile), secrets))
      .toEqual([`${fixture.secretsFile} holds the key`]);
  }, CASE_TIMEOUT_MS);
});
