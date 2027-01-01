/**
 * The hub's id as a device meets it: a real hub and the real `service`
 * sync strategy (`rafa-sync-service`'s `sync.ts`).
 *
 * The hub is `runHub` (`bin.ts`) over a config file and an install record
 * the case writes, the record's `dataDir` a directory apart from the
 * config file's. The id is read by the strategy's `hubStatus()`, made
 * anew for each reading since a strategy keeps the status it read; its
 * token reader is a stand-in, so no case touches the system secret store.
 *
 * The sync case runs `bun src/rafa.ts effort collect --no-sessions` as a
 * real process over two clones of one scratch repository, both unlocked
 * (one with no `rafa.lock`, one with a lock holding `rafa` alone), with
 * the hub named by `hub.url` and `hub.tokenSecret` alone.
 */
import type { HubServer } from './server.js';

import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openSqliteStore } from '@open-tomato/rafa/store';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import packageJson from '../../../package.json';
import { createServiceSync } from '../../rafa-sync-service/src/sync.js';

import { HUB_VERSION, runHub } from './bin.js';
import { HUB_CONFIG_ENV } from './config.js';
import { HUB_ID_FILE } from './hub-id.js';
import { INSTALL_RECORD_VERSION, installRecordPath, writeInstallRecord } from './install-record.js';
import { rowsOf } from './testdata/compare-merged-stores.js';
import { plantTestSecret, testSecretsChildEnv, testSecretsFileIn } from './testdata/test-secrets.js';

/** The environment variable naming the hub's one API key. */
const KEY_VARIABLE = 'RAFA_HUB_ID_CASE_KEY';

/** The API key the hub accepts and each device presents as its token. */
const API_KEY = 'hub-id-case-api-key-000000000001';

/** Long enough for a local answer. */
const TIMEOUT_MS = 2_000;

/** How long a spawned `effort collect` may take before it is killed. */
const RUN_TIMEOUT_MS = 30_000;

/** How long the sync case, three spawned runs, may take. */
const CASE_TIMEOUT_MS = 120_000;

/** The real rafa CLI entry, spawned as a process; never imported. */
const RAFA_ENTRY = fileURLToPath(new URL('../../../src/rafa.ts', import.meta.url));

/** The real `rafa-sync-service` package, named by path in each device's `modules:`. */
const SYNC_SERVICE_PACKAGE = fileURLToPath(new URL('../../rafa-sync-service', import.meta.url));

/** The `name` the package's `package.json` carries, and `allowList:` must match. */
const SYNC_SERVICE_NAME = '@open-tomato/rafa-sync-service';

const gitBinary = Bun.which('git');
if (gitBinary === null) throw new Error('git is not on the PATH this suite runs under');
const GIT_DIR = dirname(gitBinary);

/** Runs `git` in `cwd` with no `GIT_*` variable reaching it, answering its trimmed standard output. */
function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const ran = Bun.spawnSync(['git', '-c', 'user.name=rafa-test', '-c', 'user.email=rafa-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')} in ${cwd} failed: ${ran.stderr.toString()}`);
  return ran.stdout.toString().trim();
}

/** One scratch device: its clone, a home of its own and the secrets file holding the hub token. */
interface Device {
  readonly root: string;
  readonly home: string;
  readonly secretsFile: string;
}

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
}

/** The shas of the commit rows of the store file at `path`, sorted. */
function shasAt(path: string): string[] {
  return rowsOf(path, 'commits').map((row) => String(row['sha']))
    .sort();
}

/** Spawns `rafa effort collect --no-sessions` for `device`, never synchronously: the hub serves from this process. */
async function runCollect(device: Device): Promise<{ readonly exitCode: number; readonly output: string }> {
  const child = Bun.spawn([process.execPath, RAFA_ENTRY, 'effort', 'collect', '--no-sessions'], {
    cwd: device.root,
    env: {
      TMPDIR: tmpdir(),
      RAFA_TEST: '1',
      PATH: GIT_DIR,
      ...testSecretsChildEnv(device.home, device.secretsFile),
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
  return { exitCode, output: `${stdout}${stderr}` };
}

describe('the hub id a real hub answers to the real sync module', () => {
  let scope = '';
  let dataDir = '';
  let repository = '';
  let running: HubServer[] = [];

  /** A config file of its own directory, on a free port, its install record naming the case's one `dataDir`. */
  async function writeHubConfig(): Promise<string> {
    const dir = realpathSync(mkdtempSync(join(scope, 'hub-')));
    const path = join(dir, 'hub.yaml');
    writeFileSync(path, [
      'hub:',
      `  port: ${String(await freePort())}`,
      '  projects:',
      `    - id: ${git(repository, 'rev-list', '--max-parents=0', 'HEAD')}`,
      '      name: alpha',
      '      repository: open-tomato/alpha',
      `      storePath: ${join(dataDir, 'alpha.sqlite')}`,
      '  auth:',
      '    adapter: api-key',
      '    apiKeys:',
      `      - ${KEY_VARIABLE}`,
      '',
    ].join('\n'), 'utf8');
    await writeInstallRecord(installRecordPath(path), {
      installVersion: INSTALL_RECORD_VERSION,
      hub: HUB_VERSION,
      bun: Bun.version,
      dataDir,
      sqliteLibrary: null,
      models: [],
    });
    return path;
  }

  async function startHub(configPath: string): Promise<HubServer> {
    const hub = await runHub({ [HUB_CONFIG_ENV]: configPath, [KEY_VARIABLE]: API_KEY }, { log: () => undefined, hostname: '127.0.0.1' });
    if (hub === null) throw new Error('the hub refused its config');
    running = [...running, hub];
    return hub;
  }

  async function stopHub(hub: HubServer): Promise<void> {
    running = running.filter((other) => other !== hub);
    await hub.stop();
  }

  /** The `hubId` a strategy made now reads from the hub at `url`. */
  async function idReadFrom(url: string): Promise<string | null> {
    const sync = createServiceSync({
      repoRoot: repository,
      backend: 'sqlite',
      hub: { url, tokenSecret: 'hub-token', timeoutMs: TIMEOUT_MS },
      readSecret: async () => API_KEY,
    });
    return (await sync.hubStatus()).hubId;
  }

  /** The id `rafa-hub.id.json` holds in the case's `dataDir`. */
  function idOnDisk(): string {
    return (JSON.parse(readFileSync(join(dataDir, HUB_ID_FILE), 'utf8')) as { readonly id: string }).id;
  }

  beforeEach(() => {
    scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-id-case-')));
    dataDir = join(scope, 'data');
    mkdirSync(dataDir);
    repository = realpathSync(mkdtempSync(join(scope, 'alpha-')));
    git(repository, 'init', '-q', '--initial-branch=main');
    writeFileSync(join(repository, '.gitignore'), '.rafa/\n', 'utf8');
    git(repository, 'add', '-A');
    git(repository, 'commit', '-q', '--no-verify', '-m', `seed ${randomUUID()}`);
  });

  afterEach(async () => {
    for (const hub of running) await hub.stop();
    running = [];
    rmSync(scope, { recursive: true, force: true });
  });

  it('is the id in rafa-hub.id.json, and the same after a restart', async () => {
    const configPath = await writeHubConfig();
    const first = await startHub(configPath);

    const before = await idReadFrom(first.url);
    const held = readFileSync(join(dataDir, HUB_ID_FILE), 'utf8');
    expect(before).toBe(idOnDisk());

    await stopHub(first);
    const second = await startHub(configPath);

    expect(await idReadFrom(second.url)).toBe(before);
    expect(readFileSync(join(dataDir, HUB_ID_FILE), 'utf8')).toBe(held);
  });

  it('is one id from two hubs started together over one dataDir holding none', async () => {
    const configs = [await writeHubConfig(), await writeHubConfig()];

    const hubs = await Promise.all(configs.map((configPath) => startHub(configPath)));
    const ids = await Promise.all(hubs.map((hub) => idReadFrom(hub.url)));

    expect(new Set(hubs.map((hub) => hub.url)).size).toBe(2);
    expect(ids).toEqual([idOnDisk(), idOnDisk()]);
  });

  it('leaves a sync from an unlocked project passing, with no lock and with a lock holding rafa alone', async () => {
    const hub = await startHub(await writeHubConfig());
    const secretName = `hub-token-${randomUUID()}`;
    plantTestSecret(scope, secretName, API_KEY);

    /** A clone of the case's repository with one commit of its own and its device config. */
    const plantDevice = (name: string): Device => {
      const root = join(scope, `device-${name}`);
      git(scope, 'clone', '-q', repository, root);
      git(root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', `${name}'s own ${randomUUID()}`);
      mkdirSync(join(root, '.rafa'), { recursive: true });
      writeFileSync(join(root, '.rafa', 'config.yaml'), [
        'pr:',
        '  provider: none',
        'effort:',
        '  sync: service',
        '  syncRefs: all',
        'hub:',
        `  url: ${hub.url}`,
        `  tokenSecret: ${secretName}`,
        'modules:',
        `  - path: ${SYNC_SERVICE_PACKAGE}`,
        'allowList:',
        `  - "${SYNC_SERVICE_NAME}"`,
        '',
      ].join('\n'), 'utf8');
      const home = realpathSync(mkdtempSync(join(scope, `home-${name}-`)));
      return { root, home, secretsFile: testSecretsFileIn(scope) };
    };
    const bare = plantDevice('bare');
    const versioned = plantDevice('versioned');
    writeFileSync(join(versioned.root, 'rafa.lock'), `${JSON.stringify({ lockfileVersion: 1, rafa: packageJson.version })}\n`, 'utf8');

    // The first run of `bare` pushes; `versioned` pushes and pulls; `bare` then pulls what `versioned` pushed.
    for (const device of [bare, versioned, bare]) {
      const run = await runCollect(device);
      expect(run.output).not.toContain('effort sync:');
      expect(run.exitCode).toBe(0);
    }

    const everyCommit = [...new Set([bare, versioned].flatMap(({ root }) => git(root, 'rev-list', 'HEAD').split('\n')))].sort();
    expect(everyCommit).toHaveLength(3);
    expect(shasAt(join(dataDir, 'alpha.sqlite'))).toEqual(everyCommit);
    expect(shasAt(openSqliteStore(bare.root).path('commits'))).toEqual(everyCommit);
  }, CASE_TIMEOUT_MS);
});
