/**
 * Tests for the two roots `build` and `serve` read from a linked
 * worktree: git in the worktree, the project's checkout, and the effort
 * store, the Atlas config and the replica under the state root the
 * dispatcher finds, the main checkout's.
 *
 * Every case runs the real git in a scratch repository under this file's
 * temporary root: a main checkout that COMMITS a `rafa.config.ts` and a
 * `.gitignore` keeping `.rafa/` out, with two worktrees beside it checked
 * out after the commit. The first, `beside`, holds the module config file
 * and no `.rafa/config.yaml` of its own, so its state is the main
 * checkout's, where the fixture store is planted; it also commits a file
 * of its own, on its branch alone. The second, `island`, holds a
 * `.rafa/config.yaml` of its own and no store: the control that shows the
 * reading could have failed, since from it the same build refuses naming
 * the island's own store. Each line runs through the CLI's own `dispatch`
 * as `../placement.test.ts` runs it, with a home of its own holding no
 * config.
 */
import type { DispatchOutcome } from '../../../../../src/cli/dispatch.js';
import type { ModuleCommandEntry } from '../../../../../src/cli/modules.js';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCommandRegistry } from '@open-tomato/rafa-core/cli/registry';
import { setModuleConfigKeys } from '@open-tomato/rafa-core/core/config/load';
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { registerCoreAdapters } from '../../../../../src/adapter-registry.js';
import { dispatch } from '../../../../../src/cli/dispatch.js';
import execCommand from '../../../../../src/commands/module/exec.js';
import { replicaPathOf } from '../build/index.js';
import { atlasConfigPathOf } from '../config.js';
import { effortStorePathOf } from '../ingest/snapshot.js';
import { writeFixtureStore } from '../ingest/testdata/effort-store.fixture.js';
import { gitIn } from '../ingest/testdata/git-repo.fixture.js';

import { MODULE } from './shared.js';

registerCoreAdapters();

const scope = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-state-root-')));
/** The home every project is found under, holding no config. */
const home = join(scope, 'home');
mkdirSync(home);

/** How long a case running the real git may take. */
const GIT_TIMEOUT = 30_000;

/** The config key the module's manifest declares under `provides.config`. */
const ATLAS_CONFIG_KEY = 'atlas';

/** The module's command entry, by its absolute path, with its config key. */
const ATLAS_ENTRY: ModuleCommandEntry = {
  name: MODULE,
  entry: fileURLToPath(new URL('./index.ts', import.meta.url)),
  configKey: ATLAS_CONFIG_KEY,
};

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The file the `beside` worktree commits on its branch alone. */
const BESIDE_FILE = 'beside.md';

/** The main checkout, the worktree deferring its state to it, the island, and the worktree's own commit. */
interface Planted {
  readonly main: string;
  readonly beside: string;
  readonly island: string;
  readonly besideCommit: string;
}

/** The repository every case reads; see the module note. */
function plantRepository(): Planted {
  const main = join(scope, 'main');
  mkdirSync(main);
  gitIn(main, ['init', '-q', '-b', 'main']);
  plantFile(main, 'rafa.config.ts', 'export default {};\n');
  plantFile(main, '.gitignore', '.rafa/\n');
  gitIn(main, ['add', '.']);
  gitIn(main, ['commit', '-q', '-m', 'chore: init'], '2026-11-01T10:00:00Z');
  const beside = join(scope, 'beside');
  gitIn(main, ['worktree', 'add', '-q', '-b', 'feat/beside', beside]);
  const island = join(scope, 'island');
  gitIn(main, ['worktree', 'add', '-q', '-b', 'feat/island', island]);

  plantFile(beside, BESIDE_FILE, 'only on the worktree branch\n');
  gitIn(beside, ['add', '--', BESIDE_FILE]);
  gitIn(beside, ['commit', '-q', '-m', 'feat: the worktree commit'], '2026-11-02T10:00:00Z');
  const besideCommit = gitIn(beside, ['rev-parse', 'HEAD']);

  writeFixtureStore(main);
  plantFile(island, join('.rafa', 'config.yaml'), 'version: 1\n');
  return { main, beside, island, besideCommit };
}

let planted: Planted;
beforeAll(() => {
  planted = plantRepository();
});
afterAll(() => {
  rmSync(scope, { recursive: true, force: true });
});

/** Where one dispatched line runs. */
interface Place {
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The invocation's signal; `serve` runs until it aborts. */
  readonly signal?: AbortSignal;
  /** The output mode; `json` when left out, since `serve` answers text only. */
  readonly outputMode?: 'text' | 'json';
}

/** Runs `rafa module exec @open-tomato/rafa-atlas <action> [...rest] --output=<mode>` at `place`. */
async function dispatchAtlas(
  action: string,
  rest: readonly string[],
  place: Place,
): Promise<{ outcome: DispatchOutcome; stdout: string; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const registry = createCommandRegistry({
    subjects: [{ name: 'module', summary: 'modules' }],
    commands: [execCommand],
  });
  const held = setModuleConfigKeys([ATLAS_CONFIG_KEY]);
  try {
    const outcome = await dispatch(['module', 'exec', MODULE, action, ...rest, `--output=${place.outputMode ?? 'json'}`], {
      registry,
      modules: [ATLAS_ENTRY],
      env: place.env ?? {},
      stdout: { write: (chunk) => stdout.push(chunk) },
      stderr: { write: (chunk) => stderr.push(chunk) },
      cwd: place.cwd,
      home,
      ...(place.signal === undefined
        ? {}
        : { signal: place.signal }),
    });
    return { outcome, stdout: stdout.join(''), stderr: stderr.join('') };
  } finally {
    setModuleConfigKeys(held);
  }
}

/** The shas of the replica's `commit_facts` and its count of `task_facts` rows, read from the replica under `stateRoot`. */
function replicaRows(stateRoot: string): { readonly shas: readonly string[]; readonly tasks: number } {
  const database = new Database(replicaPathOf(stateRoot), { readonly: true });
  try {
    const shas = database.query<{ sha: string }, []>('SELECT sha FROM commit_facts ORDER BY committed_at').all()
      .map((row) => row.sha);
    const tasks = database.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM task_facts').get()?.count ?? 0;
    return { shas, tasks };
  } finally {
    database.close();
  }
}

describe('the build command from a linked worktree with a tracked rafa.config.ts', () => {
  it('writes the replica under the main checkout from its store, over the worktree\'s own git history', async () => {
    const { outcome } = await dispatchAtlas('build', [], { cwd: planted.beside });

    expect(outcome.result.error).toBeUndefined();
    expect(outcome.exitCode).toBe(0);
    expect(outcome.result.data).toMatchObject({ replicaPath: replicaPathOf(planted.main) });
    expect(existsSync(replicaPathOf(planted.beside))).toBe(false);
    const rows = replicaRows(planted.main);
    expect(rows.shas).toContain(planted.besideCommit);
    expect(rows.tasks).toBeGreaterThan(0);
  }, GIT_TIMEOUT);

  it('control: from an island worktree it reads the island\'s own state, and refuses with no store there', async () => {
    const { outcome } = await dispatchAtlas('build', [], { cwd: planted.island });

    expect(outcome.exitCode).toBe(1);
    expect(JSON.stringify(outcome.result.error)).toContain(effortStorePathOf(planted.island, {}));
    expect(existsSync(replicaPathOf(planted.island))).toBe(false);
  }, GIT_TIMEOUT);

  it('keeps ATLAS_PROJECT_ROOT on the checkout it names, reading that checkout\'s own .rafa/', async () => {
    const { outcome } = await dispatchAtlas('build', [], { cwd: planted.beside, env: { ATLAS_PROJECT_ROOT: planted.beside } });

    expect(outcome.exitCode).toBe(1);
    expect(JSON.stringify(outcome.result.error)).toContain(effortStorePathOf(planted.beside, {}));
  }, GIT_TIMEOUT);
});

describe('the serve command from a linked worktree with a tracked rafa.config.ts', () => {
  it('reads the Atlas config under the main checkout, refusing the one it holds', async () => {
    const configFile = atlasConfigPathOf(planted.main);
    plantFile(planted.main, join('.rafa', 'atlas', 'config.json'), '{"wipLimit":"three"}');
    try {
      const { outcome, stderr } = await dispatchAtlas('serve', ['--port=0'], { cwd: planted.beside, outputMode: 'text' });

      expect(outcome.exitCode).toBe(1);
      expect(stderr).toContain(`atlas: ${configFile} holds 1 problem`);
    } finally {
      rmSync(configFile, { force: true });
    }
  }, GIT_TIMEOUT);

  it('serves the replica under the main checkout, then stops on its signal', async () => {
    const controller = new AbortController();
    controller.abort();

    const { outcome, stdout } = await dispatchAtlas('serve', ['--port=0'], {
      cwd: planted.beside,
      outputMode: 'text',
      signal: controller.signal,
    });

    expect(outcome.exitCode).toBe(0);
    expect(stdout).toContain(`/api/atlas over ${replicaPathOf(planted.main)}`);
  }, GIT_TIMEOUT);
});
