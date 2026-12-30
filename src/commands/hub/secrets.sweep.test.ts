/**
 * The secret store of the `rafa hub` commands, and how it ships. The
 * module is the CLI's one import of the service sync package, so three
 * things are held: no other file shipped in the CLI imports the package,
 * the root manifest links it for development alone, and the build script
 * bundles the file it imports.
 *
 * `hub login` imports the module, and `src/tests/package-build.test.ts`
 * builds and runs the whole CLI over it. The build cases here run the real
 * `scripts/build/bundle.ts` over a planted workspace instead: a copy of
 * this module and of the real package, with an entry that uses them and
 * stand-ins for the other entries. The built `cli.js` then runs from a
 * folder with no `node_modules` at or above it. The control plants an
 * entry that reaches another file of the package by path, which the build refuses.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import {
  LEARNING_ENTRY,
  LIBRARY_ENTRIES,
  NOTICES_FILE,
  SYNC_SERVICE_PACKAGE,
  TERMINAL_ENTRY,
  TERMINAL_PACKAGE,
} from '../../../scripts/build/bundle.js';
import { expectExit } from '../../tests/cli-capture.js';
import { SOURCE_ROOTS } from '../../tests/source-roots.js';
import { SWEEP_TIMEOUT } from '../../tests/sweep-timeout.js';

import { defaultSecretReader, defaultSecretWriter, SECRET_SERVICE, trySecretStore } from './secrets.js';

// The importers case reads the tree, and each build case makes four `bun build` runs.
setDefaultTimeout(SWEEP_TIMEOUT);

/** The repository root, three folders above this file's. */
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The module under test, relative to the root. */
const SECRETS_MODULE = 'src/commands/hub/secrets.ts';

/** The package's folder, relative to the root. */
const PACKAGE_DIR = 'packages/rafa-sync-service';

/** The manifest fields npm installs a published package's dependencies from. */
const INSTALLED_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies'];

/** An entry that tries the store and prints the answer. */
const TRIAL_ENTRY = 'import { trySecretStore } from \'./commands/hub/secrets\';\n\nconsole.log(JSON.stringify(await trySecretStore()));\n';

/** An entry that reaches a file of the package the CLI does not take. */
const OTHER_FILE_ENTRY = 'import * as state from \'../packages/rafa-sync-service/src/state\';\n\nconsole.log(Object.keys(state));\n';

let tempRoot = '';

beforeAll(() => {
  tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-secrets-')));
});

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/** The non-test files shipped in the CLI that import the package, relative to the root. */
function importersOfPackage(): string[] {
  const importing = new RegExp(`(?:from|import)\\s*\\(?\\s*['"](?:${SYNC_SERVICE_PACKAGE}|[^'"]*/rafa-sync-service)(?:/[^'"]*)?['"]`);
  return SOURCE_ROOTS
    .flatMap((root) => [...new Bun.Glob('**/*.ts').scanSync({ cwd: join(REPO_ROOT, root) })].map((file) => `${root}/${file}`))
    // `src/tests/` holds suites and their helpers, which never ship.
    .filter((file) => !file.endsWith('.test.ts') && !file.startsWith('src/tests/'))
    .filter((file) => importing.test(readFileSync(join(REPO_ROOT, file), 'utf8')))
    .sort();
}

/** Writes `files`, keyed by path relative to `dir`. */
function plant(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** Plants a workspace whose CLI entry is `entry` and runs the build script on it. */
function buildWith(name: string, entry: string): { readonly dir: string; readonly exitCode: number; readonly lines: string[] } {
  const dir = join(tempRoot, name);
  plant(dir, {
    'package.json': JSON.stringify({ name: 'scratch-root', version: '0.0.0', workspaces: ['packages/*'] }),
    'src/rafa.ts': entry,
    ...Object.fromEntries([...LIBRARY_ENTRIES, LEARNING_ENTRY, TERMINAL_ENTRY].map((path) => [path, 'export const entry = true;\n'])),
    'packages/terminal/package.json': JSON.stringify({ name: TERMINAL_PACKAGE, version: '1.0.0' }),
    [`packages/terminal/${NOTICES_FILE}`]: '# Notices\n',
    [SECRETS_MODULE]: readFileSync(join(REPO_ROOT, SECRETS_MODULE), 'utf8'),
  });
  // An install fills the package's own `node_modules` with links relative to the checkout.
  cpSync(join(REPO_ROOT, PACKAGE_DIR), join(dir, PACKAGE_DIR), {
    recursive: true,
    filter: (source) => !['node_modules', '.tsbuild'].includes(basename(source)),
  });
  mkdirSync(join(dir, 'node_modules', '@open-tomato'), { recursive: true });
  symlinkSync(join(dir, PACKAGE_DIR), join(dir, 'node_modules', SYNC_SERVICE_PACKAGE), 'dir');
  const built = Bun.spawnSync(
    [process.execPath, join(REPO_ROOT, 'scripts/build/bundle.ts'), '--root', dir],
    { cwd: REPO_ROOT, stderr: 'pipe', stdout: 'pipe' },
  );
  return {
    dir,
    exitCode: built.exitCode,
    lines: built.stdout.toString().split('\n')
      .filter((line) => line !== ''),
  };
}

describe('the secret store of the hub commands', () => {
  it('stores a secret where the reader finds it, in the file a test process names', async () => {
    const env = { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: join(tempRoot, 'unit.json') };
    const read = defaultSecretReader(env);
    const writer = defaultSecretWriter(env);

    expect(await trySecretStore(read, writer)).toEqual({ ok: true });
    await writer.set({ service: SECRET_SERVICE, name: 'hub-token', value: 'planted' });
    expect(await read({ service: SECRET_SERVICE, name: 'hub-token' })).toBe('planted');
  });
});

describe('the service sync package, as the CLI holds it', () => {
  it('is imported by this module alone', () => {
    expect(importersOfPackage()).toEqual([SECRETS_MODULE]);
  });

  it('is a workspace link for development, in no field an install reads', () => {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as Record<string, unknown>;

    expect(manifest['devDependencies']).toMatchObject({ [SYNC_SERVICE_PACKAGE]: 'workspace:*' });
    expect(INSTALLED_FIELDS.filter((field) => JSON.stringify(manifest[field] ?? {}).includes(SYNC_SERVICE_PACKAGE))).toEqual([]);
  });
});

describe('the build over an entry that uses the module', () => {
  it('bundles the token module into cli.js, which runs with no node_modules in reach', () => {
    const built = buildWith('taken', TRIAL_ENTRY);
    expect(built.lines[0]).toBe(`dist/cli.js built with externals: ${TERMINAL_PACKAGE}`);
    expect(built.exitCode).toBe(0);

    const alone = join(tempRoot, 'alone');
    cpSync(join(built.dir, 'dist'), alone, { recursive: true });
    const secrets = join(tempRoot, 'trial.json');
    const ran = Bun.spawnSync([process.execPath, '--no-install', 'cli.js'], {
      cwd: alone,
      env: { TMPDIR: tmpdir(), ...scratchHomeEnv(alone), RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: secrets },
      stderr: 'pipe',
      stdout: 'pipe',
    });

    expect(readFileSync(join(alone, 'cli.js'), 'utf8')).not.toMatch(/(?:from|import|require)\s*\(?\s*["']@open-tomato\//);
    const run = { exitCode: ran.exitCode, stderr: ran.stderr.toString(), stdout: ran.stdout.toString() };
    expectExit(run, 0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toBe('{"ok":true}\n');
    // The trial wrote and deleted through the file, so the system store was not asked.
    expect(existsSync(secrets)).toBe(true);
  });

  it('refuses another file of the package, the control', () => {
    const built = buildWith('refused', OTHER_FILE_ENTRY);

    expect(built.exitCode).toBe(1);
    expect(built.lines).toContain(
      `dist/cli.js bundles ${PACKAGE_DIR}/src/state.ts of ${SYNC_SERVICE_PACKAGE}, imported by src/rafa.ts`,
    );
  });
});
