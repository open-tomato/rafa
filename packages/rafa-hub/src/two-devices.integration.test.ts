/**
 * The #325 distributed-acceptance case: two scratch devices, each with
 * `effort.sync: service`, write a row apart and converge through one
 * hub the test starts, exactly as an operator's fleet would.
 *
 * The hub is the real SQLite store behind the real repository-permission
 * identity, served by the real hub server (`server.ts`,
 * `identity/github.ts`, `store/sqlite.ts`), over a stand-in GitHub
 * (`identity/testdata/stand-in-github.ts`) with `Bun.serve` on a free
 * port, exactly as `hub.integration.test.ts` starts it — this file adds
 * two real devices to that same hub.
 *
 * Each device is `bun src/rafa.ts` (`RAFA_ENTRY`) spawned as a real
 * process over a scratch git repository of its own, never dispatched
 * in-process: `effort.sync: service` is read from `.rafa/config.yaml`,
 * `modules:` names the real `packages/rafa-sync-service` package by its
 * filesystem path (never imported here, exactly as
 * `sync-service-package-integration.test.ts` names it for `loadModules`),
 * and `allowList:` trusts it. That package reads the hub token through
 * `token.ts`'s `defaultSecretReader`, which in a test process naming
 * `RAFA_TEST_SECRETS_FILE` reads a JSON file rather than `Bun.secrets`.
 * So each case plants the token in a scratch file under its scope
 * (`testdata/test-secrets.js`'s `plantTestSecret`) and spawns every
 * device under `testSecretsChildEnv`, which names that file: no case
 * touches the system secret store, and the suite runs on every machine.
 *
 * A device "writes a row apart" by committing a file of its own under a
 * fresh git repository, so `rafa effort collect --no-sessions` finds one
 * commit row no other device holds. Each device runs `effort collect`
 * twice, interleaved so the round converges (device A's own row, then
 * device B's own row and A's pulled in, then device A pulls B's in):
 * after that, every merged table — read straight off each SQLite file
 * with no row-count shortcut, through `testdata/compare-merged-stores.js`,
 * which `hub-unreachable.integration.test.ts` reads the same tables
 * through — holds the same rows on both devices and the hub. A third,
 * repeated round then changes nothing: every table's content, read
 * again, is identical to what it held right after convergence.
 *
 * The convergence runs twice over. The second case loads the module as a
 * project installed it: each device names it by an `npm` source and holds
 * a packed and unpacked copy in its own `node_modules`
 * (`src/tests/installed-sync-service.ts`, shared with
 * `sync-service-package-integration.test.ts`), and no copy of
 * `@open-tomato/rafa`. Those devices get a registry address nothing
 * listens on, so nothing they import can be fetched.
 */
import type { StandInGitHub } from './identity/testdata/stand-in-github.js';
import type { HubServer } from './server.js';

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openSqliteStore } from '@open-tomato/rafa/store';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { installSyncService, SYNC_SERVICE_NAME, SYNC_SERVICE_PACKAGE } from '../../../src/tests/installed-sync-service.js';

import { DEFAULT_PROJECT_ID, DEFAULT_STORE_FILE } from './config.js';
import { openGitHubIdentity } from './identity/github.js';
import { startStandInGitHub } from './identity/testdata/stand-in-github.js';
import { startHubServer } from './server.js';
import { openSqliteHubStore } from './store/sqlite.js';
import { expectSameMergedTables, mergedTableNames, sortedContent } from './testdata/compare-merged-stores.js';
import { plantTestSecret, testSecretsChildEnv, testSecretsFileIn } from './testdata/test-secrets.js';

const VERSION = '0.0.0-two-devices';
const REPOSITORY = 'open-tomato/rafa';
const WRITER = 'ghp_two_devices_writer_0000001';

/** How long a spawned `effort collect` may take before it is killed. */
const RUN_TIMEOUT_MS = 30_000;

/** How long the whole convergence, three rounds of two devices, may take. */
const CASE_TIMEOUT_MS = 120_000;

/** The real rafa CLI entry, spawned as a process; never imported. */
const RAFA_ENTRY = fileURLToPath(new URL('../../../src/rafa.ts', import.meta.url));

/** A registry nothing listens on: port 9 is the discard service's. */
const NO_REGISTRY = 'http://127.0.0.1:9/';

/** How a device's `modules:` names the sync module, and what it must hold for that. */
interface SyncSource {
  /** The `modules:` item, without its list marker. */
  readonly line: string;
  /** Puts the module into the device's repository, where the source needs it there. */
  readonly install: (root: string) => void;
  /** The variables a spawned rafa needs beside the device's own. */
  readonly env: Readonly<Record<string, string>>;
}

/** The workspace folder itself, by its filesystem path; never imported. */
const PATH_SOURCE: SyncSource = {
  line: `path: ${SYNC_SERVICE_PACKAGE}`,
  install: () => {},
  env: {},
};

/** A packed copy in the device's own `node_modules`, by package name. */
const NPM_SOURCE: SyncSource = {
  line: `npm: "${SYNC_SERVICE_NAME}"`,
  install: (root) => {
    installSyncService(root);
  },
  env: { BUN_CONFIG_REGISTRY: NO_REGISTRY },
};

/** The environment this process runs `git` fixture steps under: its own, with no `GIT_*` variable reaching it. */
function gitEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env)
    .filter((entry): entry is [string, string] => !entry[0].startsWith('GIT_') && entry[1] !== undefined));
}

/** Runs `git` in `cwd` as a fixture step, throwing what it said on the way out when it failed. */
function git(cwd: string, ...args: string[]): void {
  const ran = Bun.spawnSync(['git', ...args], { cwd, env: gitEnv() });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')} in ${cwd} failed: ${ran.stderr.toString()}`);
}

/** One scratch device: its repository, a home of its own, and its name. */
interface Device {
  readonly name: string;
  readonly root: string;
  readonly home: string;
  /** The secrets file under the case's scope, holding the hub token. */
  readonly secretsFile: string;
  /** The variables its source adds to a spawned rafa's environment. */
  readonly env: Readonly<Record<string, string>>;
}

/** A device's config naming `effort.sync: service` over `hubUrl`, its token under `secretName`, the module by `source`. */
function deviceConfig(hubUrl: string, secretName: string, source: SyncSource): string {
  return [
    'pr:',
    '  provider: none',
    'effort:',
    '  sync: service',
    '  syncRefs: all',
    'hub:',
    `  url: ${hubUrl}`,
    `  tokenSecret: ${secretName}`,
    'modules:',
    `  - ${source.line}`,
    'allowList:',
    `  - "${SYNC_SERVICE_NAME}"`,
    '',
  ].join('\n');
}

/**
 * A fresh git repository under `scope` named `name`, with a git identity
 * of its own and one commit over a file no other device holds — the row
 * `name` writes apart — then `.rafa/config.yaml` naming `hubUrl`,
 * `secretName` and `source`, and whatever `source` installs.
 */
function plantDevice(scope: string, name: string, hubUrl: string, secretName: string, source: SyncSource): Device {
  const root = realpathSync(mkdtempSync(join(scope, `${name}-`)));
  const home = realpathSync(mkdtempSync(join(scope, `${name}-home-`)));

  git(root, 'init', '-q');
  writeFileSync(join(root, '.gitignore'), '.rafa/\n', 'utf8');
  writeFileSync(join(root, `${name}.txt`), `${name}'s own row\n`, 'utf8');
  git(root, 'add', '-A');
  git(root, '-c', `user.name=${name}`, '-c', `user.email=${name}@example.invalid`, 'commit', '-q', '--no-verify', '-m', `${name} seed`);

  mkdirSync(join(root, '.rafa'), { recursive: true });
  writeFileSync(join(root, '.rafa', 'config.yaml'), deviceConfig(hubUrl, secretName, source), 'utf8');
  source.install(root);
  return { name, root, home, secretsFile: testSecretsFileIn(scope), env: source.env };
}

/** What one `effort collect` run answered: its exit code, and standard output and error together. */
interface CollectRun {
  readonly exitCode: number | null;
  readonly output: string;
}

const gitBinary = Bun.which('git');
if (gitBinary === null) throw new Error('git is not on the PATH this suite runs under');
const GIT_DIR = dirname(gitBinary);

/**
 * Spawns the real `rafa effort collect --no-sessions` for `device`,
 * against its own configured hub. `Bun.spawn`, never `Bun.spawnSync`:
 * the hub this file starts is a `Bun.serve` in this very process, so a
 * synchronous spawn would block the event loop its `fetch` callback
 * needs to answer the child's push and pull, each waiting on the other.
 */
async function runCollect(device: Device): Promise<CollectRun> {
  const child = Bun.spawn([process.execPath, RAFA_ENTRY, 'effort', 'collect', '--no-sessions'], {
    cwd: device.root,
    env: {
      TMPDIR: tmpdir(),
      RAFA_TEST: '1',
      PATH: GIT_DIR,
      ...testSecretsChildEnv(device.home, device.secretsFile),
      ...device.env,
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

/** One round: each device in turn collects, syncs cleanly and reports `rows` new commit rows. */
async function collectOnEach(devices: readonly Device[], rows: number): Promise<void> {
  for (const device of devices) {
    const run = await runCollect(device);
    expect(run.exitCode).toBe(0);
    expect(run.output).toContain(`+${String(rows)} rows`);
    expect(run.output).not.toContain('effort sync:');
  }
}

/** The status answer names the wire contract beside the version and the rows. */
async function expectStatusContract(hubUrl: string): Promise<void> {
  const response = await fetch(`${hubUrl}/v1/status`, { headers: { authorization: `Bearer ${WRITER}` } });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { success: boolean; data: Record<string, unknown> };
  expect(body.success).toBe(true);
  expect(body.data.contractVersion).toBe(1);
  expect(Array.isArray(body.data.migrations)).toBe(true);
  expect(body.data.capabilities).toBeObject();
}

/**
 * The convergence both cases hold: `a` and `b` end with the hub's merged
 * tables, and a repeated sync changes none of them.
 */
async function expectConvergence(a: Device, b: Device, hubUrl: string, hubDir: string): Promise<void> {
  // Round 1: each device pushes its own row; neither has pulled the other's yet.
  await collectOnEach([a, b], 1);

  // Round 2, "each runs rafa effort collect twice": device A's second run pulls B's
  // row in, and device B's second run finds nothing left to pull. The two rounds
  // together converge all three stores.
  await collectOnEach([a, b], 0);

  await expectStatusContract(hubUrl);

  const aPath = openSqliteStore(a.root).path('commits');
  const bPath = openSqliteStore(b.root).path('commits');
  const hubPath = join(hubDir, DEFAULT_STORE_FILE);
  expectSameMergedTables([aPath, bPath, hubPath]);

  const beforeRepeat = mergedTableNames(hubPath).map((table) => sortedContent(hubPath, table));

  // A repeated sync: neither device wrote a new row, so pushing and pulling again moves nothing.
  await collectOnEach([a, b], 0);

  expectSameMergedTables([aPath, bPath, hubPath]);
  expect(mergedTableNames(hubPath).map((table) => sortedContent(hubPath, table))).toEqual(beforeRepeat);
}

describe('two devices converge through a hub the test starts', () => {
  let scope = '';
  let hubDir = '';
  let github: StandInGitHub;
  let hub: HubServer;
  let secretName = '';

  beforeEach(() => {
    scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-two-devices-')));
    hubDir = realpathSync(mkdtempSync(join(scope, 'hub-')));
    github = startStandInGitHub({ [WRITER]: { login: 'writer', roles: { [REPOSITORY]: 'write' } } });
    hub = startHubServer({
      port: 0,
      hostname: '127.0.0.1',
      version: VERSION,
      identity: openGitHubIdentity({ projects: [{ id: DEFAULT_PROJECT_ID, repository: REPOSITORY }], cacheForMs: null, apiBase: github.url }),
      openStore: () => openSqliteHubStore({ directory: hubDir, now: () => new Date() }),
    });
    secretName = `hub-token-${randomUUID()}`;
    plantTestSecret(scope, secretName, WRITER);
  });

  afterEach(async () => {
    await hub.stop();
    await github.stop();
    rmSync(scope, { recursive: true, force: true });
  });

  it('holds every merged table identical on both devices and the hub, and a repeated sync changes nothing', async () => {
    const a = plantDevice(scope, 'device-a', hub.url, secretName, PATH_SOURCE);
    const b = plantDevice(scope, 'device-b', hub.url, secretName, PATH_SOURCE);

    await expectConvergence(a, b, hub.url, hubDir);
  }, CASE_TIMEOUT_MS);

  it('converges the same way when both devices load the sync module from an installed copy', async () => {
    const a = plantDevice(scope, 'device-a', hub.url, secretName, NPM_SOURCE);
    const b = plantDevice(scope, 'device-b', hub.url, secretName, NPM_SOURCE);
    for (const { root } of [a, b]) {
      expect(existsSync(join(root, 'node_modules', SYNC_SERVICE_NAME, 'package.json'))).toBe(true);
      expect(existsSync(join(root, 'node_modules', '@open-tomato', 'rafa'))).toBe(false);
    }

    await expectConvergence(a, b, hub.url, hubDir);
  }, CASE_TIMEOUT_MS);
});
