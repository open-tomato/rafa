/**
 * Tests for `registerRunningEntries` (`running-entries.ts`).
 *
 * A registration lasts for the whole process and `bun test` shares one
 * process between files, so every case registers in a child process. The
 * child ({@link CHILD}) runs in a scratch project outside the repository
 * and imports the modules planted in that project's `node_modules`, as
 * the loader would. It runs with `--no-install`, so an import that finds
 * nothing fails there and never reaches a registry.
 *
 * Each claim that the project's copy is left alone sits beside a control:
 * the same project in a child that registers nothing reaches that copy.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

/** Room for a case's children on a busy machine: bun's default of 5 s has failed in CI only. */
const CHILD_TIMEOUT = 30_000;

setDefaultTimeout(CHILD_TIMEOUT);

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNING_ENTRIES = join(HERE, 'running-entries.ts');
const STORE = join(HERE, '../effort/store/index.ts');

/** What the project's copy of rafa throws when any of its files is loaded. */
const COPY_ERROR = 'the project copy of rafa was loaded';

/** The entries answered by a built file, with that file. */
const BUILT: readonly (readonly [string, string])[] = [
  ['@open-tomato/rafa', 'index.js'],
  ['@open-tomato/rafa/plan', 'plan/index.js'],
  ['@open-tomato/rafa/learning', 'learning/index.js'],
  ['@open-tomato/rafa/config', 'config/index.js'],
];

/**
 * The child's program. It takes one {@link ChildInput} as JSON: registers
 * once per entry of `registrations`, imports each planted module, and
 * prints a {@link ChildReading}. The running store is imported only after
 * the last planted module, so it is no reason for the store to be loaded.
 */
const CHILD = `
import { createRequire } from 'node:module';
const input = JSON.parse(process.argv[2]);
const { registerRunningEntries } = await import(input.runningEntries);
for (const directory of input.registrations) {
  if (directory === null) registerRunningEntries();
  else registerRunningEntries(directory);
}
const storeLoaded = () => Object.hasOwn(createRequire(import.meta.url).cache, input.store);
const storeAfterRegistration = storeLoaded();
const modules = [];
for (const module of input.modules) {
  try {
    const { entry } = await import(module);
    modules.push({ entry });
  } catch (error) {
    modules.push({ error: String(error?.message ?? error) });
  }
}
const storeAfterImports = storeLoaded();
const { encodeWirePayload } = await import(input.store);
console.log(JSON.stringify({
  storeAfterRegistration,
  storeAfterImports,
  modules: modules.map(({ entry, error }) => error === undefined
    ? { runs: entry.encodeWirePayload === encodeWirePayload, from: entry.from ?? null }
    : { error }),
}));
`;

/** What one child is asked to do. */
interface ChildInput {
  /** One registration each, over the built files of a directory, or of the default one for null. */
  readonly registrations: readonly (string | null)[];
  /** The specifier each planted module imports, in order. */
  readonly specifiers: readonly string[];
}

/** What importing one planted module came to. */
type ModuleReading =
  | {
    /** Whether the entry's `encodeWirePayload` is the function the running store exports. */
    readonly runs: boolean;
    /** The `from` a planted file exports, or null. */
    readonly from: string | null;
  }
  | { readonly error: string };

/** What a child prints. */
interface ChildReading {
  /** Whether the running store's file was loaded once the registrations were made. */
  readonly storeAfterRegistration: boolean;
  /** The same once every planted module was imported. */
  readonly storeAfterImports: boolean;
  readonly modules: readonly ModuleReading[];
}

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-running-entries-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** Writes a file under a folder it creates, answering its path. */
function plant(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** A new scratch project: `<scratch>/project`, with an empty `node_modules`. */
function plantProject(): string {
  const root = join(mkdtempSync(join(tempBase, 'case-')), 'project');
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  return root;
}

/** A new scratch project holding its own copy of rafa, whose every entry throws when loaded. */
function plantProjectWithCopy(): string {
  const root = plantProject();
  const copy = join(root, 'node_modules', '@open-tomato', 'rafa');
  const subpaths = ['.', './cli', './plan', './store', './ports', './learning', './config'];
  plant(join(copy, 'package.json'), JSON.stringify({
    name: '@open-tomato/rafa',
    version: '9.9.9',
    exports: Object.fromEntries(subpaths.map((subpath) => [subpath, './throws.js'])),
  }));
  plant(join(copy, 'throws.js'), `throw new Error('${COPY_ERROR}');\n`);
  return root;
}

/** A directory holding each file of {@link BUILT}, exporting `from: '<mark> <file>'`. */
function plantBuilt(mark: string): string {
  const directory = join(mkdtempSync(join(tempBase, 'built-')), 'dist');
  for (const [, file] of BUILT) plant(join(directory, file), `export const from = '${mark} ${file}';\n`);
  return directory;
}

/** Plants one module per specifier in the project at `root` and reads them in a child process. */
async function readInChild(root: string, input: ChildInput): Promise<ChildReading> {
  const modules = input.specifiers.map((specifier, index) => plant(
    join(root, 'node_modules', `rafa-fixture-${index}`, 'entry.ts'),
    `import * as entry from '${specifier}';\nexport { entry };\n`,
  ));
  const program = plant(join(root, 'child.ts'), CHILD);
  const argument = JSON.stringify({ registrations: input.registrations, modules, runningEntries: RUNNING_ENTRIES, store: STORE });
  const child = Bun.spawn([process.execPath, '--no-install', program, argument], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`the child exited ${exitCode}: ${stderr}${stdout}`);
  return JSON.parse(stdout) as ChildReading;
}

/** The modules' readings of one child. */
async function modulesInChild(root: string, input: ChildInput): Promise<readonly ModuleReading[]> {
  return (await readInChild(root, input)).modules;
}

describe('a module importing the store of rafa', () => {
  const specifiers = ['@open-tomato/rafa/store'];

  it('gets the running one beside a project copy that throws when loaded', async () => {
    const root = plantProjectWithCopy();

    expect(await modulesInChild(root, { registrations: [], specifiers })).toEqual([{ error: COPY_ERROR }]);
    expect(await modulesInChild(root, { registrations: [null], specifiers })).toEqual([{ runs: true, from: null }]);
  });

  it('gets the running one in a project with no copy', async () => {
    const root = plantProject();

    expect(await modulesInChild(root, { registrations: [], specifiers })).toEqual([
      { error: expect.stringContaining('Cannot find') as unknown as string },
    ]);
    expect(await modulesInChild(root, { registrations: [null], specifiers })).toEqual([{ runs: true, from: null }]);
  });

  it('is what loads it: the registration alone does not', async () => {
    const root = plantProject();
    const before = { storeAfterRegistration: false };

    expect(await readInChild(root, { registrations: [null], specifiers: ['@open-tomato/rafa/ports'] }))
      .toMatchObject({ ...before, storeAfterImports: false });
    expect(await readInChild(root, { registrations: [null], specifiers }))
      .toMatchObject({ ...before, storeAfterImports: true });
  });
});

describe('a module importing an entry the running rafa cannot give', () => {
  it('fails naming ./cli, beside a project copy', async () => {
    const root = plantProjectWithCopy();
    const specifiers = ['@open-tomato/rafa/cli'];

    expect(await modulesInChild(root, { registrations: [], specifiers })).toEqual([{ error: COPY_ERROR }]);
    expect(await modulesInChild(root, { registrations: [plantBuilt('first')], specifiers })).toEqual([
      { error: '@open-tomato/rafa/cli cannot be imported by a module: it would start a second rafa command line in this process' },
    ]);
  });

  it('fails naming each entry with no built file, as in a source checkout, beside a project copy', async () => {
    const specifiers = BUILT.map(([specifier]) => specifier);

    expect(await modulesInChild(plantProjectWithCopy(), { registrations: [null], specifiers })).toEqual(BUILT.map(([specifier, file]) => ({
      error: `${specifier} cannot be imported by a module: the running rafa has no built file ${join(HERE, file)} (a source checkout has none)`,
    })));
  });

  it('fails naming an entry whose built file throws', async () => {
    const built = plantBuilt('first');
    const path = plant(join(built, 'plan/index.js'), 'throw new Error(\'broken build\');\n');

    expect(await modulesInChild(plantProject(), { registrations: [built], specifiers: ['@open-tomato/rafa/plan'] })).toEqual([
      { error: `@open-tomato/rafa/plan cannot be imported by a module: the built file ${path} failed to load: broken build` },
    ]);
  });
});

describe('a module importing an entry with a built file', () => {
  const specifiers = BUILT.map(([specifier]) => specifier);

  it('gets that file beside a project copy', async () => {
    const readings = await modulesInChild(plantProjectWithCopy(), { registrations: [plantBuilt('first')], specifiers });

    expect(readings).toEqual(BUILT.map(([, file]) => ({ runs: false, from: `first ${file}` })));
  });

  it('gets the file of the first registration after a second one', async () => {
    const [first, second] = [plantBuilt('first'), plantBuilt('second')];

    expect(await modulesInChild(plantProject(), { registrations: [first, second], specifiers }))
      .toEqual(BUILT.map(([, file]) => ({ runs: false, from: `first ${file}` })));
    // The control: the second directory answers once it is the one registered first.
    expect(await modulesInChild(plantProject(), { registrations: [second, first], specifiers }))
      .toEqual(BUILT.map(([, file]) => ({ runs: false, from: `second ${file}` })));
  });
});
