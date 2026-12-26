/**
 * `rafa module list` with an `npm` source, spawned as `bun src/rafa.ts`
 * in scratch projects outside the repository.
 *
 * The refusals run in a project with no `node_modules` folder in it or
 * above it, where bun answers an `import` of a package name by installing
 * it. `BUN_CONFIG_REGISTRY` points each child at a server this file runs,
 * which counts every request. A child that does import the name is the
 * control: the server counts it.
 *
 * The server answers from this process, so every child is waited on
 * without blocking it.
 */
import type { CapturedRun, ScratchRepo } from '../../cli-capture.js';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { expectExit, plantProjectConfig, plantScratchRepo, spawnedEnv, startRafa } from '../../cli-capture.js';

/** Room for a case's children on a busy machine: bun's default of 5 s has failed in CI only. */
const CHILD_TIMEOUT = 60_000;

setDefaultTimeout(CHILD_TIMEOUT);

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const CONFIG_REGISTRY = join(SRC, 'config-registry.ts');
const LOAD = join(SRC, '../packages/rafa/src/modules/load.ts');

const MISSING = 'rafa-fixture-missing';
const PLANTED = 'rafa-fixture-planted';

/** What the project's copy of rafa throws when any of its files is loaded. */
const COPY_ERROR = 'the project copy of rafa was loaded';

/** The calls the blocked child replaces with one that throws. */
const BLOCKED = [
  'fetch',
  'Bun.spawn',
  'Bun.spawnSync',
  'spawn',
  'spawnSync',
  'exec',
  'execSync',
  'execFile',
  'execFileSync',
  'fork',
];

/**
 * The blocked child's program. It takes the paths and the place as JSON,
 * makes each of {@link BLOCKED} throw, tries each one through the import a
 * module would write, and only then imports the loader and runs it.
 */
const BLOCKED_CHILD = `
import { createRequire } from 'node:module';
const input = JSON.parse(process.argv[2]);
const thrower = (name) => () => { throw new Error('blocked ' + name); };
globalThis.fetch = thrower('fetch');
Bun.spawn = thrower('Bun.spawn');
Bun.spawnSync = thrower('Bun.spawnSync');
const childProcess = createRequire(import.meta.url)('node:child_process');
const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
for (const name of names) childProcess[name] = thrower(name);

const imported = await import('node:child_process');
const calls = [
  () => fetch('http://127.0.0.1:1'),
  () => Bun.spawn(['true']),
  () => Bun.spawnSync(['true']),
  ...names.map((name) => () => imported[name]('true')),
];
const blocked = calls.map((call) => {
  try {
    call();
    return 'ran';
  } catch (error) {
    return error.message;
  }
});

const { registerCoreConfigSections } = await import(input.configRegistry);
registerCoreConfigSections();
const { loadInvocationModules } = await import(input.load);
const { modules, warnings } = await loadInvocationModules(input.place);
console.log(JSON.stringify({
  blocked,
  modules: modules.map(({ name, state, problems }) => ({ name, state, problems })),
  warnings,
}));
`;

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-npm-source-')));

let requests: string[] = [];
let registry: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  registry = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      requests = [...requests, new URL(request.url).pathname];
      return new Response('not found', { status: 404 });
    },
  });
});

beforeEach(() => {
  requests = [];
});

afterAll(async () => {
  await registry.stop(true);
  rmSync(tempBase, { recursive: true, force: true });
});

/** The variables pointing a child's bun at the counting server. */
function registryEnv(): Record<string, string> {
  return { BUN_CONFIG_REGISTRY: registry.url.href };
}

/** A new scratch project whose config names the `npm` module `name` and allows it. */
function plantProjectNaming(name: string): ScratchRepo {
  const scratch = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  plantProjectConfig(scratch.repo, `modules:\n  - npm: ${name}\nallowList:\n  - ${name}\n`);
  return scratch;
}

/** The folders from `folder` up that hold a `node_modules`. */
function installFoldersAbove(folder: string): string[] {
  const parent = dirname(folder);
  const here = existsSync(join(folder, 'node_modules'))
    ? [folder]
    : [];
  return parent === folder
    ? here
    : [...here, ...installFoldersAbove(parent)];
}

/** The one sentence refusing {@link MISSING} in the project at `root`. */
function missingProblem(root: string): string {
  return `npm source "${MISSING}" is refused: it is not installed in the project ${root}, and rafa installs no module itself`;
}

/** Runs `program` under bun in the scratch project, without blocking the counting server. */
async function runProgram(scratch: ScratchRepo, program: string, args: readonly string[]): Promise<CapturedRun> {
  const child = Bun.spawn([process.execPath, program, ...args], {
    cwd: scratch.repo,
    env: spawnedEnv(scratch, registryEnv()),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: CHILD_TIMEOUT,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

/** `bun src/rafa.ts module list` in the scratch project. */
async function listModules(scratch: ScratchRepo): Promise<CapturedRun> {
  const run = await startRafa(scratch, scratch.repo, ['module', 'list'], registryEnv()).result;
  expectExit(run, 0, scratch);
  return run;
}

/** Writes a file under a folder it creates, answering its path. */
function plant(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

describe('an npm source naming a package the project did not install', () => {
  it('has a registry that counts an import of the name, in a project with no node_modules', async () => {
    const scratch = plantProjectNaming(MISSING);
    const program = plant(join(scratch.repo, 'imports.ts'), `await import('${MISSING}');\n`);

    const run = await runProgram(scratch, program, []);

    expect(installFoldersAbove(scratch.repo)).toEqual([]);
    expect(run.exitCode).not.toBe(0);
    expect(requests).toContain(`/${MISSING}`);
  });

  it('is refused by name by rafa module list, with no request to the registry', async () => {
    const scratch = plantProjectNaming(MISSING);

    const run = await listModules(scratch);

    expect(run.stdout).toContain(`${MISSING} (no version): refused, enabled`);
    expect(run.stdout).toContain(`problem: ${missingProblem(scratch.repo)}`);
    expect(run.stdout).toContain(`warn: module "${MISSING}": ${missingProblem(scratch.repo)}`);
    expect(requests).toEqual([]);
    expect(installFoldersAbove(scratch.repo)).toEqual([]);
  });

  it('gets the same refusal where fetch and every way to start a process throws', async () => {
    const scratch = plantProjectNaming(MISSING);
    const program = plant(join(dirname(scratch.repo), 'blocked.ts'), BLOCKED_CHILD);
    const input = JSON.stringify({
      configRegistry: CONFIG_REGISTRY,
      load: LOAD,
      place: { cwd: scratch.repo, home: scratch.home },
    });

    const run = await runProgram(scratch, program, [input]);

    expectExit(run, 0, scratch);
    expect(JSON.parse(run.stdout)).toEqual({
      blocked: BLOCKED.map((name) => `blocked ${name}`),
      modules: [{ name: MISSING, state: 'refused', problems: [missingProblem(scratch.repo)] }],
      warnings: [`module "${MISSING}": ${missingProblem(scratch.repo)}`],
    });
    expect(requests).toEqual([]);
  });
});

describe('an npm source naming a module the project installed', () => {
  /** A project holding the module, which imports the store and ports of rafa, beside a copy of rafa that throws. */
  function plantInstalled(): ScratchRepo {
    const scratch = plantProjectNaming(PLANTED);
    const installed = join(scratch.repo, 'node_modules');

    const copy = join(installed, '@open-tomato', 'rafa');
    const subpaths = ['.', './cli', './plan', './store', './ports', './learning', './config'];
    plant(join(copy, 'package.json'), JSON.stringify({
      name: '@open-tomato/rafa',
      version: '9.9.9',
      exports: Object.fromEntries(subpaths.map((subpath) => [subpath, './throws.js'])),
    }));
    // The export lets the module's named import link, so the copy is the thing that fails.
    plant(join(copy, 'throws.js'), `export const encodeWirePayload = null;\nthrow new Error('${COPY_ERROR}');\n`);

    const module = join(installed, PLANTED);
    plant(join(module, 'package.json'), JSON.stringify({
      name: PLANTED,
      version: '0.3.0',
      rafa: {
        manifestVersion: 1,
        types: ['tracker'],
        provides: { tracker: { kind: 'planted', entry: './tracker.ts' } },
        requires: { rafa: '>=0.1 <1', ports: { tracker: 1 } },
      },
    }));
    plant(join(module, 'tracker.ts'), [
      'import { encodeWirePayload } from \'@open-tomato/rafa/store\';',
      'import * as ports from \'@open-tomato/rafa/ports\';',
      'export default () => ({ encodeWirePayload, ports });',
      '',
    ].join('\n'));
    return scratch;
  }

  it('shows it loaded beside a copy of rafa that throws', async () => {
    const scratch = plantInstalled();

    const run = await listModules(scratch);

    expect(run.stdout).toContain(`${PLANTED} 0.3.0: loaded, enabled; types tracker; from npm ${PLANTED}`);
    expect(run.stdout).toContain('adapter: tracker/planted');
    expect(run.stdout).not.toContain('problem:');
    expect(`${run.stdout}${run.stderr}`).not.toContain(COPY_ERROR);
    expect(requests).toEqual([]);
  });

  it('reaches that copy when the same folder is a path source, which registers nothing', async () => {
    const scratch = plantInstalled();
    plantProjectConfig(scratch.repo, `modules:\n  - path: ./node_modules/${PLANTED}\nallowList:\n  - ${PLANTED}\n`);

    const run = await listModules(scratch);

    expect(run.stdout).toContain(`${PLANTED} 0.3.0: refused, enabled`);
    expect(run.stdout).toContain(`failed to import: ${COPY_ERROR}`);
  });
});
