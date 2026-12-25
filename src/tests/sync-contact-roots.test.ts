/**
 * The two roots of a hub contact ({@link createHubContact},
 * `packages/rafa-effort/src/effort/sync/contact.ts`): modules resolve
 * against `root`, the checkout, and the store opens under `stateRoot`,
 * `root` when it is left out. The same two are read off the callers that
 * hand a contact the roots they were given: {@link pullBeforeRead},
 * {@link statusBeforeRead} (`rafa status`) and {@link syncContact}
 * (`rafa effort sync`).
 *
 * Each case plants a real repository: a main checkout, a linked worktree
 * holding no `.rafa/config.yaml`, which defers its state to the main
 * checkout, and one holding its own, an island. `resolveScope` answers
 * each worktree's two roots, as the dispatcher reads them. Every checkout
 * holds a sync module at one same relative path, {@link MODULE_PATH}, whose
 * pull appends one commit row to the store under the root it is made for,
 * the row's sha naming the checkout the module was loaded from. So one row
 * tells both facts, where the store opened and whose module opened it, and
 * swapping the two roots answers the other module's row in the other
 * store rather than nothing. The input naming no `stateRoot` is the
 * control: the same worktree then keeps a store of its own.
 */
import type { ConfigRoots } from '@open-tomato/rafa/core/config/load';

import '../config-registry.js';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { resolveScope } from '@open-tomato/rafa/project/scope';
import { openSqliteStore } from '@open-tomato/rafa/store';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { createHubContact, pullBeforeRead } from '@open-tomato/rafa-effort/effort/sync/contact';

import { syncContact } from '../commands/effort/sync.js';
import { statusBeforeRead } from '../commands/status.js';

/** How long a case running the real git may take. */
const GIT_TIMEOUT = { timeout: 30_000 };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-sync-contact-roots-')));

/** The home every config is read under, holding none. */
const HOME = join(tempBase, 'home');
mkdirSync(HOME);

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The module's folder in every checkout, as `modules:` names it: a relative path, so the root it resolves against picks the copy. */
const MODULE_PATH = './tools/contact-probe';

/** The store the planted module appends through, by the file core serves it from. */
const STORE_FILE = fileURLToPath(new URL('../../packages/rafa/src/effort/store/index.ts', import.meta.url));

/** The module's manifest: a `service` strategy, which a contact reaches. */
const MANIFEST = JSON.stringify({
  name: 'contact-probe',
  version: '0.1.0',
  rafa: {
    manifestVersion: 1,
    types: ['sync'],
    provides: { sync: { kind: 'service', entry: './sync.ts' } },
    requires: { rafa: '>=0.1 <1', ports: { sync: 1 } },
  },
});

/** The branch's module config: the strategy and the module, which the main checkout's config names neither of. */
const BRANCH_CONFIG = `export default ${JSON.stringify({
  effort: { sync: 'service' },
  hub: { url: 'http://127.0.0.1:9' },
  modules: [{ path: MODULE_PATH }],
  allowList: ['contact-probe'],
})};\n`;

/** The local YAML layer of the main checkout and of the island. */
const LOCAL_CONFIG = 'version: 1\npr:\n  provider: none\n';

/** The checkouts a repository is planted with, each naming the copy of the module it holds. */
type Checkout = 'main' | 'beside' | 'island';

/** The sha of the row `checkout`'s copy of the module appends. */
function shaOf(checkout: Checkout): string {
  return new Bun.CryptoHasher('sha1')
    .update(checkout)
    .digest('hex');
}

/** The module's `sync` entry in `checkout`: its pull appends one row to the store under the root it is made for. */
function moduleEntry(checkout: Checkout): string {
  return [
    `import { openSqliteStore } from ${JSON.stringify(STORE_FILE)};`,
    `const row = { sha: '${shaOf(checkout)}', timestamp: '2026-12-01T08:00:00.000Z' };`,
    'export default ({ repoRoot }) => ({',
    '  kind: \'service\',',
    '  push: async () => ({ status: \'pushed\', path: null }),',
    '  pull: async () => {',
    '    openSqliteStore(repoRoot).append(\'commits\', [row]);',
    '    return { status: \'nothing-to-sync\' };',
    '  },',
    '});',
    '',
  ].join('\n');
}

/** Runs git in `cwd`, apart from the machine's own config, throwing with what it said when it fails. */
function git(cwd: string, ...args: readonly string[]): void {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
  const env = {
    ...Object.fromEntries(inherited),
    HOME,
    XDG_CONFIG_HOME: HOME,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    ...gitIdentityEnv(),
    LC_ALL: 'C',
  };
  const run = spawnSync('git', [...args], { cwd, encoding: 'utf8', env });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
}

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Writes `checkout`'s own copy of the module under `dir`. */
function plantModule(dir: string, checkout: Checkout): void {
  plantFile(dir, join(MODULE_PATH, 'package.json'), MANIFEST);
  plantFile(dir, join(MODULE_PATH, 'sync.ts'), moduleEntry(checkout));
}

/** The folder of each checkout of one planted repository. */
type Planted = Readonly<Record<Checkout, string>>;

/** A repository of its own, no store in it; see the module note. */
function plantRepository(): Planted {
  const base = mkdtempSync(join(tempBase, 'case-'));
  const planted = { main: join(base, 'main'), beside: join(base, 'beside'), island: join(base, 'island') };
  mkdirSync(planted.main);
  git(planted.main, 'init', '-q', '-b', 'main');
  plantFile(planted.main, 'rafa.config.ts', 'export default {};\n');
  plantFile(planted.main, '.gitignore', '.rafa/\n');
  plantModule(planted.main, 'main');
  git(planted.main, 'add', '.');
  git(planted.main, 'commit', '-q', '-m', 'init');
  for (const checkout of ['beside', 'island'] as const) {
    git(planted.main, 'worktree', 'add', '-q', '-b', `feat/${checkout}`, planted[checkout]);
    plantFile(planted[checkout], 'rafa.config.ts', BRANCH_CONFIG);
    plantModule(planted[checkout], checkout);
  }
  plantFile(planted.main, join('.rafa', 'config.yaml'), LOCAL_CONFIG);
  plantFile(planted.island, join('.rafa', 'config.yaml'), LOCAL_CONFIG);
  return planted;
}

/** The two roots a command run in `dir` is handed, as the dispatcher finds them. */
function rootsAt(dir: string): Required<ConfigRoots> {
  const scope = resolveScope(dir, { home: HOME });
  if (!scope.found) throw new Error(scope.hint);
  return { root: scope.root, stateRoot: scope.stateRoot, home: HOME };
}

/** Whose module wrote each row of the store under `dir`; null when there is no store there. */
function storeUnder(dir: string): readonly string[] | null {
  const store = openSqliteStore(dir);
  return existsSync(store.path('commits'))
    ? store.read('commits').map(({ sha }) => sha)
    : null;
}

/** The store of every checkout of `planted`, as {@link storeUnder} reads each. */
function stores(planted: Planted): Readonly<Record<Checkout, readonly string[] | null>> {
  return { main: storeUnder(planted.main), beside: storeUnder(planted.beside), island: storeUnder(planted.island) };
}

/** Pulls once through a contact made with `roots`, the config read under `configRoots`, answering the lines it wrote. */
async function pullOver(roots: ConfigRoots, configRoots: ConfigRoots = roots): Promise<readonly string[]> {
  const lines: string[] = [];
  const resolved = await loadConfig(configRoots, {}, () => {});
  const contact = createHubContact({ ...roots, resolved, warn: (line) => lines.push(line) });
  expect(await contact.pull()).toMatchObject({ state: 'contacted', strategy: 'service', pull: { outcome: 'done' } });
  return lines;
}

describe('createHubContact over the two roots of a project', () => {
  it('opens the store under the state root with the module of the checkout, from a worktree deferring its state', async () => {
    const planted = plantRepository();
    const roots = rootsAt(planted.beside);
    expect(roots).toMatchObject({ root: planted.beside, stateRoot: planted.main });

    expect(await pullOver(roots)).toEqual([]);

    expect(stores(planted)).toEqual({ main: [shaOf('beside')], beside: null, island: null });
  }, GIT_TIMEOUT);

  it('opens it under the root itself for an input naming no stateRoot, the control', async () => {
    const planted = plantRepository();
    const roots = rootsAt(planted.beside);

    expect(await pullOver({ root: roots.root, home: HOME }, roots)).toEqual([]);

    expect(stores(planted)).toEqual({ main: null, beside: [shaOf('beside')], island: null });
  }, GIT_TIMEOUT);

  it('keeps an island\'s store and module its own', async () => {
    const planted = plantRepository();
    const roots = rootsAt(planted.island);
    expect(roots).toMatchObject({ root: planted.island, stateRoot: planted.island });

    expect(await pullOver(roots)).toEqual([]);

    expect(stores(planted)).toEqual({ main: null, beside: null, island: [shaOf('island')] });
  }, GIT_TIMEOUT);
});

/** What a caller is handed: the roots it was given and where its lines go. */
interface CallerInput {
  readonly roots: ConfigRoots;
  readonly warn: (line: string) => void;
}

/** The callers that hand a contact the roots they were given. */
const CALLERS: readonly (readonly [string, (input: CallerInput) => Promise<unknown>])[] = [
  ['pullBeforeRead', (input) => pullBeforeRead(input)],
  ['statusBeforeRead', (input) => statusBeforeRead(input)],
  ['syncContact', (input) => syncContact({ ...input, stop: null })],
];

describe.each(CALLERS)('the contact %s makes', (_name, call) => {
  it('opens the main checkout\'s store with the branch\'s module, from a worktree deferring its state', async () => {
    const planted = plantRepository();
    const lines: string[] = [];

    const reading = await call({ roots: rootsAt(planted.beside), warn: (line) => lines.push(line) });

    expect(reading).toMatchObject({ state: 'contacted', pull: { outcome: 'done' } });
    expect(lines).toEqual([]);
    expect(stores(planted)).toEqual({ main: [shaOf('beside')], beside: null, island: null });
  }, GIT_TIMEOUT);

  it('opens an island\'s own store with its own module', async () => {
    const planted = plantRepository();
    const lines: string[] = [];

    const reading = await call({ roots: rootsAt(planted.island), warn: (line) => lines.push(line) });

    expect(reading).toMatchObject({ state: 'contacted', pull: { outcome: 'done' } });
    expect(lines).toEqual([]);
    expect(stores(planted)).toEqual({ main: null, beside: null, island: [shaOf('island')] });
  }, GIT_TIMEOUT);
});
