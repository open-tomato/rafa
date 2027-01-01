/**
 * What the loop preflight does for the effort store's sync
 * (`./preflight-sync.ts`), first the sync-strategy check, then the refs
 * seen public.
 *
 * The check is read in-process over configs parsed from text as a
 * project's `.rafa/config.yaml` would hold them. How `runStartPreflight` orders it
 * ahead of every probe is `preflight.test.ts`'s.
 *
 * Each refusal sits beside the reading that lets the run through: `git`
 * with no module refuses, and the same `git` with the `sync-fixture`
 * module under `packages/rafa/src/modules/testdata/` on `modules:` and `allowList:`
 * passes, so the refusal is the missing module and not the kind. The
 * same `modules:` line without `allowList:` refuses again, so the module
 * is loaded through the config and not found some other way.
 *
 * A project locked to a hub is read over a planted `rafa.lock`, and its
 * refusal must not open on the missing-adapter line: the same lock with no
 * module does, and the same lock with the hub in the hubs file passes.
 *
 * Every other root of the check is a path under this file's temporary directory
 * that is never made, and the cases that read one hold it absent after, so
 * the check is read as touching no disk.
 *
 * The refs are read through `runStartPreflight` whole, over repositories
 * with a bare `origin` and stores planted under that directory. The
 * provider is a double, so no case spawns `gh`, and each reading of
 * nothing recorded or nobody asked sits beside the run that does it.
 */
import type { ResolvedConfig } from '@open-tomato/rafa/core/config';
import type { PullRequestHead } from '@open-tomato/rafa/pr/types';
import type { PublicRefsSeams } from '@open-tomato/rafa-run/start/preflight-sync';

import '../../../config-registry.js';

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { PORT_VERSIONS } from '@open-tomato/rafa/core/adapters';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { createGitRunner } from '@open-tomato/rafa/core/git';
import { setActiveOutput } from '@open-tomato/rafa/core/output';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { MODULE_SYNC_STRATEGIES } from '@open-tomato/rafa-effort/effort/sync/select';
import { runStartPreflight } from '@open-tomato/rafa-run/start/preflight';
import { refuseUnservedSync } from '@open-tomato/rafa-run/start/preflight-sync';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-start-preflight-sync-')));
afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A project root under the temporary directory, never made. */
const ROOT = join(tempBase, 'project');

/** A home under the temporary directory, never made. */
const HOME = join(tempBase, 'home');

/** The module whose `git` sync adapter the passing control loads. */
const FIXTURE_MODULE = fileURLToPath(new URL('../../../../packages/rafa/src/modules/testdata/sync-fixture', import.meta.url));

/** The manifest seams the fixture module is held to, as `select.test.ts` holds it. */
const SEAMS = { syncModules: { manifest: { rafaVersion: '0.1.0', portVersions: PORT_VERSIONS } } };

/** The config a project's `.rafa/config.yaml` holding `lines` resolves to. */
function resolvedOf(lines: readonly string[]): ResolvedConfig {
  const file = parseConfigText(['version: 1', ...lines, ''].join('\n'), join(ROOT, '.rafa', 'config.yaml'));
  return resolveConfig({ cli: {}, file, user: null });
}

/**
 * Config lines naming `kind` as `effort.sync`, with the `hub.url` the
 * config refuses a `service` sync without, so the module check is reached.
 */
function syncLines(kind: string): string[] {
  const hub = kind === 'service'
    ? ['hub:', '  url: https://hub.example.org']
    : [];
  return ['effort:', `  sync: ${kind}`, ...hub];
}

/** Config lines loading the fixture module, with or without its `allowList:` line. */
function fixtureLines(allowed: boolean): string[] {
  const modules = ['modules:', `  - path: ${FIXTURE_MODULE}`];
  return allowed
    ? [...modules, 'allowList:', '  - sync-fixture']
    : modules;
}

/** The check over a config holding `lines`: what it answered, or what it threw. */
async function checkOf(lines: readonly string[]): Promise<{
  readonly passed: Awaited<ReturnType<typeof refuseUnservedSync>> | null;
  readonly refusal: CommandExit | null;
}> {
  try {
    const passed = await refuseUnservedSync(ROOT, { resolved: resolvedOf(lines), home: HOME, seams: SEAMS });
    return { passed, refusal: null };
  } catch (error) {
    if (!(error instanceof CommandExit)) throw error;
    return { passed: null, refusal: error };
  }
}

describe('a strategy core serves', () => {
  it('lets a project naming no effort.sync through as local, touching no disk', async () => {
    const { passed, refusal } = await checkOf([]);

    expect(refusal).toBeNull();
    expect(passed?.strategy).toBe('local');
    expect(passed?.source).toBe('core');
    expect(existsSync(ROOT)).toBe(false);
  });

  it('lets a project naming file through', async () => {
    const { passed, refusal } = await checkOf(syncLines('file'));

    expect(refusal).toBeNull();
    expect(passed?.strategy).toBe('file');
    expect(existsSync(ROOT)).toBe(false);
  });
});

describe('a strategy a module brings', () => {
  it.each(MODULE_SYNC_STRATEGIES.map((kind) => [kind]))(
    'refuses %s with no module, exit 1, naming the kind and the modules: and allowList: lines',
    async (kind) => {
      const { passed, refusal } = await checkOf(syncLines(kind));

      expect(passed).toBeNull();
      expect(refusal?.exitCode).toBe(1);
      expect(refusal?.message).toStartWith('❌ Refusing to start: effort.sync names a strategy no adapter serves.\n');
      expect(refusal?.message).toContain(`   effort.sync is "${kind}", and no module registers a sync adapter`);
      expect(refusal?.message).toContain('\n   modules:\n     - path: <module directory>\n');
      expect(refusal?.message).toContain('\n   allowList:\n     - <module name>\n');
      expect(refusal?.message).toEndWith('\n   Nothing was checked and nothing was dispatched.');
      expect(existsSync(ROOT)).toBe(false);
    },
  );

  it('words the git refusal as the module note shows it', async () => {
    const { refusal } = await checkOf(syncLines('git'));

    expect(refusal?.message).toBe([
      '❌ Refusing to start: effort.sync names a strategy no adapter serves.',
      '   effort.sync is "git", and no module registers a sync adapter of that kind (registered: local, file).'
        + ' Core ships no git strategy; load a module that provides one with these lines in .rafa/config.yaml'
        + ', or the same keys in rafa.config.ts or rafa.config.mjs:',
      '   modules:',
      '     - path: <module directory>',
      '     # for a module the project installed, this line in place of the path one (quote a name that opens with @):',
      '     # - npm: <module name>',
      '   allowList:',
      '     - <module name>',
      '   Nothing was checked and nothing was dispatched.',
    ].join('\n'));
  });

  it('lets git through as a module\'s once a module providing it is on modules: and allowList:', async () => {
    const { passed, refusal } = await checkOf([...syncLines('git'), ...fixtureLines(true)]);

    expect(refusal).toBeNull();
    expect(passed?.strategy).toBe('git');
    expect(passed?.source).toBe('module');
  });

  it('refuses git again when the module is on modules: but not on allowList:', async () => {
    const { passed, refusal } = await checkOf([...syncLines('git'), ...fixtureLines(false)]);

    expect(passed).toBeNull();
    expect(refusal?.exitCode).toBe(1);
    expect(refusal?.message).toContain('effort.sync is "git", and no module registers a sync adapter');
  });
});

/** A GitHub remote, which `resolvePrProvider` reads as `gh`. */
const GITHUB = 'git@github.com:open-tomato/scratch.git';

/** The one head the provider answers: a branch `origin` no longer holds. */
const HEADS: readonly PullRequestHead[] = [{ number: 7, headRefName: 'feat/gone', headRefOid: 'a'.repeat(40) }];

/** A probe every shell exits 0 for, and one it exits 1 for. */
const PASSES = 'exit 0';
const FAILS = 'exit 1';

/** Runs git in `cwd`, or throws with what it said. */
function git(cwd: string, ...args: readonly string[]): void {
  const result = createGitRunner(cwd)(args);
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

/** A module directory whose `sync` adapter serves `service` and moves no row. */
function plantServiceModule(): string {
  const dir = mkdtempSync(join(tempBase, 'service-module-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'service-fixture',
    version: '0.1.0',
    rafa: {
      manifestVersion: 1,
      types: ['sync'],
      provides: { sync: { kind: 'service', entry: './sync.ts' } },
      requires: { rafa: '>=0.1 <1', ports: { sync: 1 } },
    },
  }));
  writeFileSync(join(dir, 'sync.ts'), [
    'export default () => ({',
    '  kind: \'service\',',
    '  push: async () => ({ status: \'pushed\', path: null }),',
    '  pull: async () => ({ status: \'nothing-to-sync\' }),',
    '});',
    '',
  ].join('\n'));
  return dir;
}

/** The config of a project under `effort.sync: service`, its module loaded. */
function serviceConfig(): ResolvedConfig {
  return resolvedOf([...syncLines('service'), 'modules:', `  - path: ${plantServiceModule()}`, 'allowList:', '  - service-fixture']);
}

/** A checkout with a bare `origin` holding `main`, and a store with one session on `feat/gone`. */
function plantProject(): string {
  const dir = mkdtempSync(join(tempBase, 'project-'));
  const root = join(dir, 'checkout');
  const bare = join(dir, 'origin.git');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  git(root, '-c', 'user.name=rafa test', '-c', 'user.email=rafa@example.test', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'root');
  git(root, 'init', '--quiet', '--bare', bare);
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '--quiet', 'origin', 'main');
  withSqliteStore(sqliteStorePath(root), 'write', true, (db) => {
    db.query('INSERT INTO sessions (session_id, row_json) VALUES (?, ?)')
      .run('s-gone', JSON.stringify({ gitBranchCounts: { 'feat/gone': 1 } }));
  });
  return root;
}

/** Each ref `public_refs` holds under `root`, with its source. */
function publicRefs(root: string): readonly string[] {
  return withSqliteStore(sqliteStorePath(root), 'read', false, (db) => db
    .query<{ ref: string; source: string }, []>('SELECT ref, source FROM public_refs ORDER BY ref')
    .all()
    .map(({ ref, source }) => `${ref} ${source}`));
}

/** The hub the planted lock names. */
const HUB_ID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';

/** A lock whose `hub` section names {@link HUB_ID}. */
const HUB_LOCK = JSON.stringify({
  lockfileVersion: 2,
  rafa: '0.62.0',
  hub: { id: HUB_ID, project: 'a'.repeat(40), adoption: 'required' },
});

/** The refusal of a checkout holding `lock` as its `rafa.lock`, under a home holding `hubs`; null when let through. */
async function lockedRefusal(resolved: ResolvedConfig, lock: string, hubs: string | null = null): Promise<CommandExit | null> {
  const dir = mkdtempSync(join(tempBase, 'locked-'));
  writeFileSync(join(dir, 'rafa.lock'), lock);
  mkdirSync(join(dir, 'home', '.rafa'), { recursive: true });
  if (hubs !== null) writeFileSync(join(dir, 'home', '.rafa', 'hubs.json'), hubs);
  try {
    await refuseUnservedSync(dir, { resolved, home: join(dir, 'home'), seams: SEAMS });
    return null;
  } catch (error) {
    if (!(error instanceof CommandExit)) throw error;
    return error;
  }
}

describe('a project locked to a hub', () => {
  it('refuses a machine that never logged in, opening on no claim about an adapter', async () => {
    const refusal = await lockedRefusal(serviceConfig(), HUB_LOCK);

    expect(refusal?.exitCode).toBe(1);
    expect(refusal?.message).toBe([
      '❌ Refusing to start: the strategy effort.sync names cannot be set up.',
      `   rafa.lock requires the hub ${HUB_ID}, and this machine has not logged in to it.`
        + ' Next step: rafa hub login <url>',
      '   Nothing was checked and nothing was dispatched.',
    ].join('\n'));
  });

  it('opens a lock that cannot be read the same way', async () => {
    const refusal = await lockedRefusal(serviceConfig(), '{');

    expect(refusal?.message).toStartWith('❌ Refusing to start: the strategy effort.sync names cannot be set up.\n');
    expect(refusal?.message).toContain('rafa.lock');
  });

  it('keeps the missing-adapter opening for the same lock with no module', async () => {
    const refusal = await lockedRefusal(resolvedOf(syncLines('service')), HUB_LOCK);

    expect(refusal?.message).toStartWith('❌ Refusing to start: effort.sync names a strategy no adapter serves.\n');
  });

  it('lets the same lock through once the hubs file holds the hub', async () => {
    const hubs = JSON.stringify({ [HUB_ID]: { url: 'https://hub.example.org', tokenSecret: 'hub-token', keyName: null } });

    expect(await lockedRefusal(serviceConfig(), HUB_LOCK, hubs)).toBeNull();
  });
});

/** What a run differs in from one that passes with a provider answering {@link HEADS}. */
interface RunSetup {
  readonly stateRoot?: string;
  readonly resolved?: ResolvedConfig;
  readonly probe?: string;
  readonly remote?: string | null;
  readonly listHeads?: () => Promise<readonly PullRequestHead[]>;
}

/** Drives one whole preflight in `repoRoot` over a provider double, in a `sink` output. */
async function startIn(repoRoot: string, setup: RunSetup = {}): Promise<{
  readonly passed: boolean;
  readonly warnings: readonly string[];
  readonly opened: readonly string[];
  readonly asked: number;
}> {
  const { stateRoot, resolved = serviceConfig(), probe = PASSES, remote = GITHUB, listHeads = async () => HEADS } = setup;
  const double = createPullRequestsDouble({ listHeads });
  const warnings: string[] = [];
  const opened: string[] = [];
  const refs: PublicRefsSeams = {
    readRemote: () => remote,
    pullRequests: (dir) => {
      opened.push(dir);
      return double.pulls;
    },
  };
  const unreached = (): never => {
    throw new Error('the plan names no issue');
  };
  let passed = true;
  setActiveOutput(sinkOutput({ warn: (message) => warnings.push(message) }));
  try {
    await runStartPreflight({
      repoRoot,
      stateRoot,
      planPath: join(repoRoot, 'PLAN-demo.md'),
      settings: { prerequisitesRequired: [{ kind: 'tool', name: 'probed', probe }], prerequisitesOptional: [] },
      agents: { home: HOME },
      readRemote: () => null,
      sync: { resolved, home: HOME, seams: SEAMS, refs },
      claim: { git: unreached, board: null, readStoreId: unreached, staleAfter: '3d' },
    });
  } catch (error) {
    if (!(error instanceof CommandExit)) throw error;
    passed = false;
  } finally {
    setActiveOutput(null);
  }
  return { passed, warnings, opened, asked: double.calls().length };
}

describe('the refs seen public', () => {
  it('records nothing for a refused run, where the same project let through records origin and the heads', async () => {
    const root = plantProject();

    const unserved = await startIn(root, { resolved: resolvedOf(syncLines('git')) });
    const halted = await startIn(root, { probe: FAILS });

    expect([unserved.passed, halted.passed]).toEqual([false, false]);
    expect([unserved.asked, halted.asked]).toEqual([0, 0]);
    expect(publicRefs(root)).toEqual([]);

    const run = await startIn(root);

    expect(run).toEqual({ passed: true, warnings: [], opened: [root], asked: 1 });
    expect(publicRefs(root)).toEqual(['feat/gone provider', 'main origin']);
  });

  it('lets the run through with one warning when the provider fails, origin\'s branches recorded alone', async () => {
    const root = plantProject();

    const run = await startIn(root, { listHeads: () => Promise.reject(new Error('gh exited 1')) });

    expect(run.passed).toBe(true);
    expect(run.asked).toBe(1);
    expect(run.warnings).toHaveLength(1);
    expect(run.warnings[0]).toContain('the pull requests\' heads could not be read (gh exited 1)');
    expect(publicRefs(root)).toEqual(['main origin']);
  });

  it('writes to the state root\'s store from a linked worktree, asking the provider in the worktree', async () => {
    const main = plantProject();
    const worktree = `${main}-linked`;
    git(main, 'worktree', 'add', '--quiet', '--detach', worktree);

    const run = await startIn(worktree, { stateRoot: main });

    expect(run).toEqual({ passed: true, warnings: [], opened: [worktree], asked: 1 });
    expect(publicRefs(main)).toEqual(['feat/gone provider', 'main origin']);
    expect(existsSync(sqliteStorePath(worktree))).toBe(false);
  });

  it.each([
    ['the provider is none', { remote: null }],
    ['effort.sync is local', { resolved: resolvedOf([]) }],
  ])('opens no provider and warns about nothing when %s', async (_name, setup) => {
    const root = plantProject();

    const run = await startIn(root, setup);

    expect(run).toEqual({ passed: true, warnings: [], opened: [], asked: 0 });
    expect(publicRefs(root)).toEqual(['main origin']);
  });
});
