/**
 * `rafa hub adopt` against a real hub: two stores of one project, each in a
 * clone of its own, joined to it one after the other (#1493).
 *
 * The hub is `runHub` (`bin.ts`) over a config file each case writes: the
 * fixture project alone under `hub.projects`, `hub.auth.adapter: api-key`,
 * and its store and id file in the config's directory. A port is a clone of
 * one bare `origin`, with a HOME, a store and a secrets file of its own
 * (`testdata/test-secrets.ts`). Every command is `bun src/rafa.ts` spawned
 * as a real process. The rows a port holds are written by the store's own
 * writer, so nothing is collected and no command reaches the hub before the
 * adoption does.
 *
 * `effort.syncRefs` is left at `tracked`, so a session on a branch that never
 * reached `origin` is held. Each port plants one, and the hub has to take
 * neither.
 *
 * ## The two stores before they adopt
 *
 * The second port's rows are carried to the first by file exchange (`rafa
 * effort copy` there, `rafa effort import` here), so the first port's
 * adoption sends them to the hub under the second's origin pair, before the
 * second has ever contacted it. The second then records one session more,
 * which only its own adoption can send.
 *
 * ## The cases
 *
 *   - Both ports adopt: the hub holds one row per origin pair and no held
 *     row, and each store holds its record.
 *   - A key at `read` is refused with the grant to run, and sends nothing.
 *     The same key granted `full` adopts, so the level is what refused it.
 *   - The hub is replaced by another at the same address, with an id and a
 *     store of its own. Each port's next adoption sends every shared row
 *     again, though the cursors it keeps by that address are past them all.
 */
import type { HubServer } from './server.js';
import type { CommitEffortRow, SessionEffortRow } from '@open-tomato/rafa/store';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeHubEntry } from '@open-tomato/rafa/project/hubs-file';
import { openSqliteStore, readHubAdoption, readStoreOrigin } from '@open-tomato/rafa/store';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { runHub } from './bin.js';
import { runKeys } from './cli-keys.js';
import { HUB_CONFIG_ENV } from './config.js';
import { LOGIN_PASSWORD_VARIABLE, LOGIN_USER_VARIABLE } from './identity/login-store.js';
import { HUB_ROUTES } from './server.js';
import { mergedTableNames, rowsOf } from './testdata/compare-merged-stores.js';
import { plantTestSecret, testSecretsChildEnv, testSecretsFileIn } from './testdata/test-secrets.js';

/** The environment variable naming the hub's one configured API key. */
const KEY_VARIABLE = 'RAFA_HUB_ADOPT_CASE_KEY';

/** The key that variable holds: `full` on the listed project, and what each port sends unless a case says. */
const API_KEY = 'hub-adopt-case-api-key-0000000001';

/** The hub's login, which `rafa-hub keys` signs in with to make a key at a level. */
const LOGIN = Object.freeze({
  [LOGIN_USER_VARIABLE]: 'ada',
  [LOGIN_PASSWORD_VARIABLE]: 'hub adopt integration password 0001',
});

/** The name each port's config gives its token in the secret store. */
const SECRET_NAME = 'rafa-hub@adopt';

/** The hub's store of the project, under its config's directory. */
const HUB_STORE = 'rafa-hub.sqlite';

/** How long a spawned command may take before it is killed. */
const RUN_TIMEOUT_MS = 30_000;

/** How long one case may take: up to two hubs and six spawned commands. */
const CASE_TIMEOUT_MS = 120_000;

/** The real rafa CLI entry, spawned as a process; never imported. */
const RAFA_ENTRY = fileURLToPath(new URL('../../../src/rafa.ts', import.meta.url));

/** The real `rafa-sync-service` package, named by path in each port's `modules:`; never imported. */
const SYNC_SERVICE_PACKAGE = fileURLToPath(new URL('../../rafa-sync-service', import.meta.url));

/** The `name` the package's `package.json` carries, and `allowList:` must match. */
const SYNC_SERVICE_NAME = '@open-tomato/rafa-sync-service';

const gitBinary = Bun.which('git');
if (gitBinary === null) throw new Error('git is not on the PATH this suite runs under');
const GIT_DIR = dirname(gitBinary);

/** The environment this process runs `git` fixture steps under: its own, with no `GIT_*` variable reaching it. */
function gitEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env)
    .filter((entry): entry is [string, string] => !entry[0].startsWith('GIT_') && entry[1] !== undefined));
}

/** Runs `git` in `cwd` as a fixture step, answering its trimmed standard output and throwing what it said when it failed. */
function git(cwd: string, ...args: string[]): string {
  const identity = ['-c', 'user.name=rafa-test', '-c', 'user.email=rafa-test@example.invalid', '-c', 'commit.gpgsign=false'];
  const ran = Bun.spawnSync(['git', ...identity, ...args], { cwd, env: gitEnv() });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')} in ${cwd} failed: ${ran.stderr.toString()}`);
  return ran.stdout.toString().trim();
}

/** One port of the fixture project: a clone, a HOME of its own and the branch it never pushes. */
interface Port {
  readonly root: string;
  readonly home: string;
  readonly privateBranch: string;
}

/** The fixture project and its two ports. */
interface Project {
  /** The root commit sha, the project's id on the hub. */
  readonly id: string;
  readonly first: Port;
  readonly second: Port;
}

/** A clone of `origin` under `scope` named `name`, with a local branch of its own and an empty HOME. */
function plantPort(scope: string, origin: string, name: string): Port {
  const root = join(realpathSync(mkdtempSync(join(scope, `${name}-`))), 'checkout');
  git(scope, 'clone', '-q', origin, root);
  const privateBranch = `spike/${name}-only`;
  git(root, 'branch', privateBranch);
  const home = realpathSync(mkdtempSync(join(scope, `${name}-home-`)));
  return { root, home, privateBranch };
}

/** A bare `origin` holding one commit on `main`, and two clones of it. */
function plantProject(scope: string): Project {
  const origin = join(scope, 'origin.git');
  const seed = join(scope, 'seed');
  git(scope, 'init', '-q', '--bare', '--initial-branch=main', origin);
  git(scope, 'init', '-q', '--initial-branch=main', seed);
  writeFileSync(join(seed, '.gitignore'), '.rafa/\n', 'utf8');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '--no-verify', '-m', 'seed');
  git(seed, 'push', '-q', '--no-verify', origin, 'main');
  return {
    id: git(seed, 'rev-list', '--max-parents=0', 'HEAD'),
    first: plantPort(scope, origin, 'first'),
    second: plantPort(scope, origin, 'second'),
  };
}

/** Writes `port`'s config naming `effort.sync: service` over `hubUrl`, and `token` into its secrets file. */
function configure(port: Port, hubUrl: string, token: string): void {
  plantTestSecret(port.home, SECRET_NAME, token);
  mkdirSync(join(port.root, '.rafa'), { recursive: true });
  writeFileSync(join(port.root, '.rafa', 'config.yaml'), [
    'pr:',
    '  provider: none',
    'effort:',
    '  sync: service',
    'hub:',
    `  url: ${hubUrl}`,
    `  tokenSecret: ${SECRET_NAME}`,
    'modules:',
    `  - path: ${SYNC_SERVICE_PACKAGE}`,
    'allowList:',
    `  - "${SYNC_SERVICE_NAME}"`,
    '',
  ].join('\n'), 'utf8');
}

/** What one command run answered: its exit code, and its two streams. */
interface CommandRun {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Spawns the real `rafa` for `port` with `words`. `Bun.spawn`, never `Bun.spawnSync`: the hub serves in this process. */
async function runCommand(port: Port, ...words: readonly string[]): Promise<CommandRun> {
  const child = Bun.spawn([process.execPath, RAFA_ENTRY, ...words], {
    cwd: port.root,
    env: {
      TMPDIR: tmpdir(),
      PATH: GIT_DIR,
      ...testSecretsChildEnv(port.home, testSecretsFileIn(port.home)),
    },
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

/** Runs `words` for `port` and fails the case, showing what it printed, unless it ended with exit code 0. */
async function succeed(port: Port, ...words: readonly string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await runCommand(port, ...words);
  expect({ words, exitCode, stderr }).toEqual({ words, exitCode: 0, stderr: '' });
  return stdout;
}

/** Records one session per id on `branch` in `port`'s store, making the store when there is none. */
function recordSessions(port: Port, branch: string, ...ids: readonly string[]): void {
  openSqliteStore(port.root).append('sessions', ids.map((sessionId) => ({
    sessionId,
    gitBranchCounts: { [branch]: 1 },
  }) as unknown as SessionEffortRow));
}

/** The store file of `port`. */
function storeOf(port: Port): string {
  return openSqliteStore(port.root).path('commits');
}

/**
 * Plants the two stores as the module note says: a shared and a held session
 * each, the second's commit reading and rows imported into the first, and one
 * session the second records after that.
 */
async function plantStores({ id, first, second }: Project, scope: string): Promise<void> {
  recordSessions(first, 'main', 'first-main');
  recordSessions(first, first.privateBranch, 'first-private');
  recordSessions(second, 'main', 'second-main');
  recordSessions(second, second.privateBranch, 'second-private');
  openSqliteStore(second.root).append('commits', [{ sha: id, timestamp: '2026-12-30T08:00:00.000Z' } as CommitEffortRow]);

  const exchange = join(scope, 'exchange');
  await succeed(second, 'effort', 'copy', `--to=${exchange}`);
  await succeed(first, 'effort', 'import', join(exchange, 'effort.sqlite'));

  recordSessions(second, 'main', 'second-late');
}

/** `<key> <origin store>:<origin seq>` for each row of `table` at `path`, sorted; none when there is no file. */
function originPairs(path: string, table: 'sessions' | 'commits'): string[] {
  if (!existsSync(path)) return [];
  const key = table === 'sessions'
    ? 'session_id'
    : 'sha';
  return rowsOf(path, table)
    .map((row) => `${String(row[key])} ${String(row['origin_store'])}:${String(row['origin_seq'])}`)
    .sort();
}

/** The pairs of the sessions `ids`, as the store at `path` holds them. */
function sessionPairs(path: string, ...ids: readonly string[]): string[] {
  return originPairs(path, 'sessions').filter((pair) => ids.includes(pair.split(' ')[0] ?? ''));
}

/** Expects no merged table of the store at `path` to hold two rows of one origin pair, or a row with none. */
function expectOneRowPerOriginPair(path: string): void {
  for (const table of mergedTableNames(path)) {
    const pairs = rowsOf(path, table)
      .filter((row) => 'origin_store' in row)
      .map((row) => `${String(row['origin_store'])}:${String(row['origin_seq'])}`);
    expect({ table, pairs: [...new Set(pairs)] }).toEqual({ table, pairs });
    expect({ table, unnamed: pairs.filter((pair) => pair.includes('null')) }).toEqual({ table, unnamed: [] });
  }
}

/** The ids of the sessions the store at `path` lists as held back from a push. */
function heldSessions(path: string): string[] {
  const held = new Set(rowsOf(path, 'push_held')
    .filter((row) => row['table_name'] === 'sessions')
    .map((row) => row['local_seq']));
  return rowsOf(path, 'sessions')
    .filter((row) => held.has(row['seq']))
    .map((row) => String(row['session_id']))
    .sort();
}

/** A port nothing listens on right now; `hub.port` takes no 0. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
}

/** A hub of a case: the running server, its id and the file it keeps the project's rows in. */
interface Hub {
  readonly server: HubServer;
  readonly url: string;
  readonly id: string;
  readonly store: string;
}

describe('rafa hub adopt, two stores of one project over a real hub', () => {
  let scope = '';
  let port = 0;
  let project: Project;
  let running: HubServer | null = null;

  /**
   * Starts a hub listing the project on the case's port, its config, store and
   * id file in the new directory `name` under the scope.
   */
  async function startHub(name: string): Promise<Hub> {
    const directory = join(scope, name);
    mkdirSync(directory);
    const config = join(directory, 'hub.yaml');
    writeFileSync(config, [
      'hub:',
      `  port: ${String(port)}`,
      '  projects:',
      `    - id: ${project.id}`,
      '      name: fixture',
      '      repository: open-tomato/fixture',
      `      storePath: ${HUB_STORE}`,
      '  auth:',
      '    adapter: api-key',
      '    apiKeys:',
      `      - ${KEY_VARIABLE}`,
      '',
    ].join('\n'), 'utf8');

    const server = await runHub(
      { ...LOGIN, [HUB_CONFIG_ENV]: config, [KEY_VARIABLE]: API_KEY },
      { log: () => undefined, hostname: '127.0.0.1' },
    );
    if (server === null) throw new Error('the hub refused its config');
    running = server;

    const status = await fetch(`${server.url}${HUB_ROUTES.status}`, { headers: { authorization: `Bearer ${API_KEY}` } });
    const { data } = (await status.json()) as { data: { hubId: string } };
    return { server, url: server.url, id: data.hubId, store: join(directory, HUB_STORE) };
  }

  /** What `port`'s store holds of its adoption by `hub`. */
  function recordOf(adopted: Port, hub: Hub): unknown {
    return readHubAdoption(storeOf(adopted), hub.id);
  }

  beforeEach(async () => {
    scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adopt-')));
    project = plantProject(scope);
    port = await freePort();
  });

  afterEach(async () => {
    await running?.stop();
    running = null;
    rmSync(scope, { recursive: true, force: true });
  });

  it('leaves the hub one row per origin pair and no held row, and each store its record', async () => {
    const { id, first, second } = project;
    const hub = await startHub('hub');
    configure(first, hub.url, API_KEY);
    configure(second, hub.url, API_KEY);
    await plantStores(project, scope);
    const firstStore = storeOf(first);
    const secondStore = storeOf(second);
    expect(readStoreOrigin(firstStore)).not.toBe(readStoreOrigin(secondStore));
    // The file exchange carried the second port's rows, under its own origin pairs.
    expect(sessionPairs(firstStore, 'second-main')).toEqual(sessionPairs(secondStore, 'second-main'));

    // The first adoption sends its own shared session, and the second port's from the import.
    const firstRun = await succeed(first, 'hub', 'adopt');
    expect(firstRun).toContain('sessions: 2 shared, 2 held');
    expect(firstRun).toContain('commits: 1 shared, 0 held');
    expect(originPairs(hub.store, 'sessions')).toEqual(sessionPairs(firstStore, 'first-main', 'second-main'));
    const commits = originPairs(secondStore, 'commits');
    expect(commits).toHaveLength(1);
    expect(originPairs(hub.store, 'commits')).toEqual(commits);

    // The second pulls the first's row, and of its own sends the one the hub lacks.
    const secondRun = await succeed(second, 'hub', 'adopt');
    expect(secondRun).toContain('pulled 1 rows');
    expect(secondRun).toContain('sessions: 3 shared, 1 held');
    expect(originPairs(hub.store, 'sessions')).toEqual(sessionPairs(secondStore, 'first-main', 'second-main', 'second-late'));
    expect(originPairs(hub.store, 'sessions')).toHaveLength(3);
    expect(sessionPairs(secondStore, 'first-main')).toEqual(sessionPairs(firstStore, 'first-main'));
    expect(originPairs(hub.store, 'commits')).toEqual(commits);
    expectOneRowPerOriginPair(hub.store);
    expectOneRowPerOriginPair(secondStore);
    expect(rowsOf(hub.store, 'merge_conflicts')).toEqual([]);

    // Each port still lists what it holds back, and the hub has none of it.
    expect(heldSessions(firstStore)).toEqual(['first-private', 'second-private']);
    expect(heldSessions(secondStore)).toEqual(['second-private']);
    expect(originPairs(hub.store, 'sessions').join()).not.toContain('-private');

    for (const adopted of [first, second]) {
      expect(recordOf(adopted, hub)).toEqual({ hubId: hub.id, project: id, keyName: null, adoptedAt: expect.any(String) });
    }
  }, CASE_TIMEOUT_MS);

  it('refuses a key at read, sending nothing, and adopts once that key is granted full', async () => {
    const { id, first } = project;
    const hub = await startHub('hub');
    /** Runs `rafa-hub keys` with `args` against the hub, answering what it printed on standard output. */
    const keys = async (...args: string[]): Promise<string> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runKeys(args, { ...LOGIN, RAFA_HUB_URL: hub.url }, {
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
    const key = await keys('create', 'laptop', `--project=${id}:read`);
    configure(first, hub.url, key);
    // What `rafa hub login` leaves: the key's name, which the grant's line repeats.
    writeHubEntry(first.home, hub.id, { url: hub.url, tokenSecret: SECRET_NAME, keyName: 'laptop' });
    recordSessions(first, 'main', 'first-main');

    for (const words of [['hub', 'adopt'], ['hub', 'adopt', '--dry-run']]) {
      const { exitCode, stdout, stderr } = await runCommand(first, ...words);
      expect(exitCode).toBe(1);
      expect(stderr).toStartWith('❌ rafa hub adopt: ');
      expect(stderr).toContain(`may not take effort.pull on project ${id}`);
      expect(stderr).toContain('A sync needs a key at full');
      expect(stderr).toContain(`rafa-hub keys grant laptop --project=${id}:full`);
      expect(`${stdout}${stderr}`).not.toContain(key);
    }
    expect(originPairs(hub.store, 'sessions')).toEqual([]);
    expect(recordOf(first, hub)).toBeNull();

    await keys('grant', 'laptop', `--project=${id}:full`);
    await succeed(first, 'hub', 'adopt');
    expect(originPairs(hub.store, 'sessions')).toEqual(sessionPairs(storeOf(first), 'first-main'));
    expect(recordOf(first, hub)).toMatchObject({ hubId: hub.id, keyName: 'laptop' });
  }, CASE_TIMEOUT_MS);

  it('sends every shared row again to a hub that replaced the adopted one at the same address', async () => {
    const { id, first, second } = project;
    const old = await startHub('hub-old');
    configure(first, old.url, API_KEY);
    configure(second, old.url, API_KEY);
    await plantStores(project, scope);
    await succeed(first, 'hub', 'adopt');
    await succeed(second, 'hub', 'adopt');
    const oldSessions = originPairs(old.store, 'sessions');
    const oldCommits = originPairs(old.store, 'commits');
    expect(oldSessions).toHaveLength(3);
    expect(oldCommits).toHaveLength(1);
    await old.server.stop();

    const replacement = await startHub('hub-new');
    expect(replacement.url).toBe(old.url);
    expect(replacement.id).not.toBe(old.id);
    expect(originPairs(replacement.store, 'sessions')).toEqual([]);

    // The first port holds all but the session the second recorded after the exchange.
    await succeed(first, 'hub', 'adopt');
    expect(originPairs(replacement.store, 'sessions')).toEqual(sessionPairs(storeOf(first), 'first-main', 'second-main'));
    expect(originPairs(replacement.store, 'commits')).toEqual(oldCommits);

    await succeed(second, 'hub', 'adopt');
    expect(originPairs(replacement.store, 'sessions')).toEqual(oldSessions);
    expect(originPairs(replacement.store, 'commits')).toEqual(oldCommits);
    expectOneRowPerOriginPair(replacement.store);

    for (const adopted of [first, second]) {
      expect(recordOf(adopted, replacement)).toMatchObject({ hubId: replacement.id, project: id });
      expect(recordOf(adopted, old)).toMatchObject({ hubId: old.id, project: id });
    }
  }, CASE_TIMEOUT_MS);
});
