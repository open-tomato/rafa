/**
 * `loadModules` (`packages/rafa/src/modules/load.ts`) and `selectSync`
 * (`packages/rafa-effort/src/effort/sync/select.ts`) over the REAL
 * `packages/rafa-sync-service` package, not the `sync-fixture` stand-in
 * `select.test.ts` drives: a `.rafa/config.yaml` naming `effort.sync:
 * service`, a `modules:` `path:` source at the package's directory, and
 * an `allowList:` line naming its `package.json` name are read, loaded
 * and selected exactly as an operator's project would, so the package's
 * `rafa` manifest, its `provides.sync` entry and its default export are
 * proven against core's real loader and selector, no fixture standing in
 * for either.
 *
 * The negative sits beside it: the same `modules:` line with no
 * `allowList:` entry leaves the module `disabled` and `selectSync` still
 * throws {@link SyncModuleMissing}, as `select.test.ts`'s "leave the kind
 * refused without the allowList line" case holds for the fixture module.
 *
 * `ROOT` is a path under a temporary directory of this file's own that is
 * never made: `loadModules` reads only the module's own `package.json`
 * and `selectSync`'s adapter, `createServiceSync`, computes its store
 * path without opening it (`openSqliteStore(repoRoot).path()` never
 * touches disk), so both cases hold `ROOT` absent throughout.
 *
 * ## The installed copy
 *
 * The other cases load the package as a project installed it: packed and
 * unpacked into the `node_modules` of a scratch project
 * (`installed-sync-service.ts`), which names it by an `npm` source. The
 * project holds no copy of `@open-tomato/rafa`, so the module's imports of
 * it are answered by the running rafa or by nothing. rafa is spawned there
 * twice over, as `bun src/rafa.ts` and as a `cli.js` built with
 * `scripts/build/bundle.ts --out` into a scratch folder, since the two
 * answer those imports differently. `effort sync --status` contacts a
 * stand-in hub this process serves, so no spawn blocks it. The hub is
 * seeded with one push of no rows, naming this rafa's migrations: one that
 * holds none is refused as behind, ahead of the hub line.
 *
 * The README case takes the project block and the user block out of the
 * package's `README.md` and writes each, byte for byte, as its scope's
 * `rafa.config.ts`, so what the page tells a person to write is what is
 * loaded. A block is found by the line that introduces it, and a page
 * without either throws.
 *
 * Each rafa child gets a registry address nothing listens on, and an empty
 * install cache under its scratch HOME, so nothing it imports can be
 * fetched.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { StandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { LoadedModules } from '@open-tomato/rafa/modules/load';

import '../config-registry.js';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';

import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { loadModules, moduleSettings } from '@open-tomato/rafa/modules/load';
import { encodeWirePayload, WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { SQLITE_MIGRATIONS } from '@open-tomato/rafa/store/migrations';
import { SyncModuleMissing, selectSync } from '@open-tomato/rafa-effort/effort/sync/select';

import { startStandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';

import { expectExit, plantProjectConfig, plantScratchRepo, spawnedEnv } from './cli-capture.js';
import { installSyncService, SYNC_SERVICE_NAME, SYNC_SERVICE_PACKAGE } from './installed-sync-service.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-sync-service-package-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A root under the temporary directory, never made. */
const ROOT = join(tempBase, 'repo');

/** The home a project scope resolves against; never made either. */
const HOME = join(tempBase, 'home');

/** A project config naming `effort.sync: service`, `hub.url`, and the package's `modules:` line, with or without `allowList:`. */
function configText(enabled: boolean): string {
  const lines = [
    'effort:',
    '  sync: service',
    'hub:',
    '  url: https://hub.example.org',
    'modules:',
    `  - path: ${SYNC_SERVICE_PACKAGE}`,
  ];
  return enabled
    ? [...lines, 'allowList:', `  - "${SYNC_SERVICE_NAME}"`, ''].join('\n')
    : [...lines, ''].join('\n');
}

/** What loading a project config's `text` came to: `loadModules`'s answer and the resolved `config`. */
interface Loaded {
  readonly loaded: LoadedModules;
  readonly config: RafaConfig;
}

/** Loads `text` as a project config and answers what `loadModules` read of it. */
async function load(text: string): Promise<Loaded> {
  const file = parseConfigText(text, join(ROOT, '.rafa', 'config.yaml'));
  const resolved = resolveConfig({ cli: {}, file, user: null });
  const settings = moduleSettings(resolved, { root: ROOT, home: HOME });
  const loaded = await loadModules(settings);
  return { loaded, config: resolved.config };
}

describe('loadModules and selectSync over the real rafa-sync-service package', () => {
  it('loads the package and selects its service strategy when allowList names it', async () => {
    const { loaded, config } = await load(configText(true));

    expect(loaded.warnings).toEqual([]);
    expect(loaded.modules).toHaveLength(1);
    expect(loaded.modules[0]).toMatchObject({
      name: SYNC_SERVICE_NAME,
      enabled: true,
      state: 'loaded',
      adapters: ['sync/service'],
    });

    const sync = selectSync(ROOT, config, loaded.adapters);

    expect(sync.kind).toBe('service');
    expect(existsSync(ROOT)).toBe(false);
  });

  it('leaves the module disabled and still throws SyncModuleMissing without allowList', async () => {
    const { loaded, config } = await load(configText(false));

    expect(loaded.modules).toHaveLength(1);
    expect(loaded.modules[0]).toMatchObject({
      name: SYNC_SERVICE_NAME,
      enabled: false,
      state: 'disabled',
      adapters: [],
    });
    expect(loaded.warnings).toEqual([]);

    expect(() => selectSync(ROOT, config, loaded.adapters)).toThrow(SyncModuleMissing);
    expect(existsSync(ROOT)).toBe(false);
  });
});

/** This repository's root, which the build reads. */
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** The CLI entry of a source checkout. */
const RAFA_ENTRY = fileURLToPath(new URL('../rafa.ts', import.meta.url));

/** How long one spawned rafa may take before it is killed. */
const CHILD_TIMEOUT_MS = 30_000;

/** How long a case that packs and spawns may take: bun's default of 5 s has failed in CI only. */
const INSTALLED_TIMEOUT_MS = 90_000;

/** How long the build of `cli.js` may take. */
const BUILD_TIMEOUT_MS = 120_000;

/** A registry nothing listens on: port 9 is the discard service's. */
const NO_REGISTRY = 'http://127.0.0.1:9/';

/** The secret `hub.tokenSecret` names, and the token it holds: the stand-in hub takes any. */
const SECRET_NAME = 'installed-copy-hub-token';
const TOKEN = 'ghp_installed_copy_token_0000001';

/**
 * The version the package's own `package.json` holds. It is read, never
 * written here: `rafa release settle` moves it, and a version written in
 * this file turned the release commit's own run red.
 */
const SYNC_SERVICE_VERSION = readPackageVersion(join(SYNC_SERVICE_PACKAGE, 'package.json'));

/** Reads the `version` of the `package.json` at `path`, and throws when it holds none. */
function readPackageVersion(path: string): string {
  const manifest: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof manifest !== 'object' || manifest === null || !('version' in manifest)) throw new Error(`${path} holds no version`);
  const { version } = manifest;
  if (typeof version !== 'string' || version === '') throw new Error(`${path} holds no version`);
  return version;
}

/** What `rafa module list` writes for the installed module when it loads. */
const LOADED_LINES = [
  `  ${SYNC_SERVICE_NAME} ${SYNC_SERVICE_VERSION}: loaded, enabled; types sync; from npm ${SYNC_SERVICE_NAME}`,
  '    adapter: sync/service',
].join('\n');

/** The sentence `SyncModuleMissing` words for `effort.sync: service` with no module serving it. */
const MISSING_MODULE = 'effort.sync is "service", and no module registers a sync adapter of that kind';

/**
 * A stand-in hub a peer of this rafa has pushed to: it holds every
 * migration this rafa applies, and no row. The push is its one request.
 */
async function startSeededHub(): Promise<StandInHub> {
  const hub = startStandInHub();
  const body = encodeWirePayload({
    format: WIRE_FORMAT,
    version: WIRE_VERSION,
    migrations: SQLITE_MIGRATIONS.map(({ id }) => id),
    tables: {},
    cursor: {},
  });
  const seeded = await fetch(`${hub.url}/v1/push?device=peer`, { method: 'POST', body });
  if (!seeded.ok) throw new Error(`the stand-in hub refused the seeding push: ${String(seeded.status)} ${await seeded.text()}`);
  return hub;
}

/** A scratch project holding the installed copy, committed once so it has a root commit. */
interface InstalledProject {
  readonly scratch: ScratchRepo;
  /** The repository's root commit, the project a push and pull name. */
  readonly rootCommit: string;
  /** The variables a spawned rafa needs beside the scratch ones. */
  readonly env: Readonly<Record<string, string>>;
  /** Every file of the installed copy. */
  readonly files: readonly string[];
  /** The installed copy's folder. */
  readonly directory: string;
}

/** Runs `git` in the scratch repository, under its scratch HOME. */
function git(scratch: ScratchRepo, ...args: string[]): string {
  return execFileSync('git', args, { cwd: scratch.repo, env: spawnedEnv(scratch, {}), encoding: 'utf8' }).trim();
}

/** Plants a project syncing through `hubUrl` with the installed copy, naming it on `allowList:` when `allowed`. */
function plantInstalledProject(hubUrl: string, allowed: boolean): InstalledProject {
  const scratch = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  plantProjectConfig(scratch.repo, [
    'effort:',
    '  sync: service',
    'hub:',
    `  url: ${hubUrl}`,
    `  tokenSecret: ${SECRET_NAME}`,
    'modules:',
    `  - npm: "${SYNC_SERVICE_NAME}"`,
    ...(allowed
      ? ['allowList:', `  - "${SYNC_SERVICE_NAME}"`]
      : []),
    '',
  ].join('\n'));
  git(scratch, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'seed');
  const { directory, files } = installSyncService(scratch.repo);
  const secretsFile = join(dirname(scratch.repo), 'secrets.json');
  writeFileSync(secretsFile, JSON.stringify({ rafa: { [SECRET_NAME]: TOKEN } }), 'utf8');

  return {
    scratch,
    rootCommit: git(scratch, 'rev-list', '--max-parents=0', 'HEAD'),
    env: { RAFA_TEST_SECRETS_FILE: secretsFile, BUN_CONFIG_REGISTRY: NO_REGISTRY },
    files,
    directory,
  };
}

/** The line of the package's README that introduces each scope's `rafa.config.ts` block. */
const README_LEAD_INS = {
  project: 'The project\'s `rafa.config.ts`:',
  user: 'The person\'s `~/.rafa/rafa.config.ts`:',
} as const;

/** The `ts` block the README puts straight under `leadIn`, throwing when the page holds none. */
function readmeBlock(readme: string, leadIn: string): string {
  const [, after] = readme.split(`\n${leadIn}\n\n\`\`\`ts\n`);
  const end = after?.indexOf('\n```\n') ?? -1;
  if (after === undefined || end < 0) throw new Error(`the README holds no ts block under "${leadIn}"`);
  return after.slice(0, end + 1);
}

/**
 * Plants a project holding the installed copy, its `rafa.config.ts` and
 * the user's `~/.rafa/rafa.config.ts` written from the README's blocks.
 */
function plantReadmeProject(): Pick<InstalledProject, 'scratch' | 'env'> & { readonly files: Record<'project' | 'user', string> } {
  const readme = readFileSync(join(SYNC_SERVICE_PACKAGE, 'README.md'), 'utf8');
  const scratch = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  const files = {
    project: join(scratch.repo, 'rafa.config.ts'),
    user: join(scratch.home, '.rafa', 'rafa.config.ts'),
  };
  mkdirSync(dirname(files.user), { recursive: true });
  writeFileSync(files.project, readmeBlock(readme, README_LEAD_INS.project), 'utf8');
  writeFileSync(files.user, readmeBlock(readme, README_LEAD_INS.user), 'utf8');
  installSyncService(scratch.repo);

  return { scratch, files, env: { BUN_CONFIG_REGISTRY: NO_REGISTRY } };
}

/** Runs `bun <entry> <words>` in the project without blocking the stand-in hub this process serves. */
async function runEntry(entry: string, project: Pick<InstalledProject, 'scratch' | 'env'>, words: readonly string[]): Promise<CapturedRun> {
  const child = Bun.spawn([process.execPath, entry, ...words], {
    cwd: project.scratch.repo,
    env: spawnedEnv(project.scratch, project.env),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: CHILD_TIMEOUT_MS,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

describe('the rafa-sync-service package installed in a project', () => {
  /** The `cli.js` built from this checkout into a scratch folder. */
  const builtCli = join(tempBase, 'built', 'cli.js');
  let hub: StandInHub;

  beforeAll(() => {
    const build = Bun.spawnSync(
      [process.execPath, join(REPO_ROOT, 'scripts', 'build', 'bundle.ts'), '--root', REPO_ROOT, '--out', dirname(builtCli)],
      { cwd: tempBase, stdout: 'pipe', stderr: 'pipe', timeout: BUILD_TIMEOUT_MS },
    );
    if (build.exitCode !== 0) throw new Error(`bundle.ts exited ${String(build.exitCode)}: ${build.stdout.toString()}${build.stderr.toString()}`);
  }, BUILD_TIMEOUT_MS);

  beforeEach(async () => {
    hub = await startSeededHub();
  });

  afterEach(async () => {
    await hub.stop();
  });

  it('unpacks to the manifest and its entry, and no test file', () => {
    const { directory, files } = plantInstalledProject(hub.url, true);
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
      rafa: { provides: { sync: { entry: string } } };
    };
    const isTestFile = (file: string): boolean => /\.test\.[cm]?[jt]sx?$/.test(file) || file.split('/').includes('testdata');

    expect(files).toContain('package.json');
    expect(files).toContain(posix.normalize(manifest.rafa.provides.sync.entry));
    expect(files.filter(isTestFile)).toEqual([]);
    // The package's own folder does hold some, so the filter had something to find.
    expect([...new Bun.Glob('src/**/*').scanSync(SYNC_SERVICE_PACKAGE)].filter(isTestFile)).not.toEqual([]);
  }, INSTALLED_TIMEOUT_MS);

  it.each([
    ['bun src/rafa.ts', RAFA_ENTRY],
    ['a built cli.js', builtCli],
  ])('is listed loaded with sync/service by rafa module list, through %s', async (_label, entry) => {
    const project = plantInstalledProject(hub.url, true);

    const run = await runEntry(entry, project, ['module', 'list']);

    expectExit(run, 0, project.scratch);
    expect(run.stdout).toContain(LOADED_LINES);
    expect(run.stdout).not.toContain('problem:');
    expect(existsSync(join(project.scratch.repo, 'node_modules', '@open-tomato', 'rafa'))).toBe(false);
  }, INSTALLED_TIMEOUT_MS);

  it.each([
    ['bun src/rafa.ts', RAFA_ENTRY],
    ['a built cli.js', builtCli],
  ])('prints the hub line for rafa effort sync --status, through %s', async (_label, entry) => {
    const project = plantInstalledProject(hub.url, true);

    const run = await runEntry(entry, project, ['effort', 'sync', '--status']);

    expectExit(run, 0, project.scratch);
    expect(run.stdout).toContain(`hub: reachable, contract 1, project ${project.rootCommit}; 0 rows waiting to push`);
    expect(`${run.stdout}${run.stderr}`).not.toContain(MISSING_MODULE);
    // The line came from this hub, and --status sent it no push and no pull:
    // the one request it recorded is the seeding push.
    expect(hub.statusReads()).toBe(1);
    expect(hub.requests.map(({ method, device }) => `${method} ${String(device)}`)).toEqual(['POST peer']);
  }, INSTALLED_TIMEOUT_MS);

  it('prints the missing-module line instead for the same install with no allowList', async () => {
    const project = plantInstalledProject(hub.url, false);

    const run = await runEntry(RAFA_ENTRY, project, ['effort', 'sync', '--status']);

    expectExit(run, 1, project.scratch);
    expect(`${run.stdout}${run.stderr}`).toContain(MISSING_MODULE);
    expect(hub.statusReads()).toBe(0);
  }, INSTALLED_TIMEOUT_MS);

  it('loads from the two rafa.config.ts blocks of its README, hub.url from the user scope', async () => {
    const project = plantReadmeProject();

    const list = await runEntry(RAFA_ENTRY, project, ['module', 'list']);
    const show = await runEntry(RAFA_ENTRY, project, ['config', 'show', '--sources']);

    expectExit(list, 0, project.scratch);
    expect(list.stdout).toContain(LOADED_LINES);
    expect(list.stdout).not.toContain('problem:');
    expectExit(show, 0, project.scratch);
    expect(show.stdout).toContain(`effort.sync: "service"  from project ${project.files.project} entry 0\n`);
    expect(show.stdout).toContain(`hub.url: "https://hub.example.org"  from user ${project.files.user} entry 0\n`);
    // A config warning is a `warn:` line, printed on stdout.
    for (const run of [list, show]) expect(`${run.stdout}\n${run.stderr}`).not.toMatch(/^warn:/m);
  }, INSTALLED_TIMEOUT_MS);
});
