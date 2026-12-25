/**
 * The two roots of `rafa effort collect`, `rafa effort report` and
 * `rafa effort dashboard`: the store, the held lessons and the session logs are the state root's, and
 * the module config (`rafa.config.ts`), the modules it names, a `plan.dir`
 * outside `.rafa/` and the project's skills are the checkout's.
 *
 * Each case plants a real repository: a main checkout, a linked worktree
 * holding no `.rafa/config.yaml`, which defers its state to the main
 * checkout, and one holding its own, an island. The two worktrees' branches
 * set the same keys in their `rafa.config.ts`, none of which the main
 * checkout sets, and each key shows in what a run leaves or prints:
 *
 *   - `store: ndjson`, where the main checkout selects the default SQLite
 *     store. Both backends of a store are seeded with one session each,
 *     named for the folder and the backend, so the session a report lists
 *     tells whose store was opened and whose key selected it.
 *   - `plan.dir: docs/plans`, a tracked folder holding one plan.
 *   - `effort.sync: service` with a module at one same relative path in
 *     every checkout. Its pull appends one commit row to the SQLite store
 *     of the root it is made for, the sha naming the checkout it was loaded
 *     from, so swapping the two roots answers another row in another store.
 *   - `learning.adapter: notebook`, which the bug-fix pass names in a
 *     warning, pushing through `local` alone.
 *
 * The readers taking a home are called in-process, each beside a control
 * handing no checkout. The command entries read `homedir()`, which a
 * running process cannot move, so they are spawned under a scratch HOME.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { SessionEffortRow } from '@open-tomato/rafa/store/types';
import type { CollectOptions, CollectResult } from '@open-tomato/rafa-effort/effort/collect';
import type { Dashboard } from '@open-tomato/rafa-effort/effort/dashboard';
import type { EffortReport } from '@open-tomato/rafa-effort/effort/report';
import type { SkillsReport } from '@open-tomato/rafa-effort/effort/report-skills';
import type { TrendReport } from '@open-tomato/rafa-effort/effort/report-trend';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { projectLogDirName, sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { openNdjsonStore, openSqliteStore } from '@open-tomato/rafa/store';
import { writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { writeTaskReport } from '@open-tomato/rafa/store/reports';
import { writeSkillInvocations } from '@open-tomato/rafa/store/skill-invocations';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { collectEffort, collectSessionRow } from '@open-tomato/rafa-effort/effort/collect';
import { buildReport } from '@open-tomato/rafa-effort/effort/report';
import { readTrendInputs } from '@open-tomato/rafa-effort/effort/report-trend-read';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';
import { plantSession, sessionRecord } from './loop-session-fixtures.js';

/** A case planting a repository and spawning commands, each of which starts a `bun`. */
const RUN_TIMEOUT = { timeout: 120_000 };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-effort-checkout-roots-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The checkouts a repository is planted with. */
type Checkout = 'main' | 'beside' | 'island';

/** One planted repository: the folder of each checkout, and what a spawned run is handed. */
interface Planted extends Readonly<Record<Checkout, string>> {
  readonly scratch: ScratchRepo;
}

/** The YAML layer of the main checkout and of the island: no provider, so nothing reads a remote. */
const LOCAL_CONFIG = 'version: 1\npr:\n  provider: none\n';

/** The sync module's folder in every checkout: a relative path, so the root it resolves against picks the copy. */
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

/** The keys each worktree's branch sets, and the main checkout does not; see the module note. */
const BRANCH_KEYS = {
  store: 'ndjson',
  plan: { dir: 'docs/plans' },
  effort: { sync: 'service' },
  hub: { url: 'http://127.0.0.1:9' },
  learning: { adapter: 'notebook' },
  modules: [{ path: MODULE_PATH }],
  allowList: ['contact-probe'],
};

/** The warning the bug-fix pass writes under the branch's `learning.adapter`. */
const ADAPTER_WARNING = 'learning.adapter is `notebook`';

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

/** Runs git in `cwd` under the scratch repository's isolated environment, answering what it printed. */
function git(scratch: ScratchRepo, cwd: string, ...args: readonly string[]): string {
  const env = {
    ...process.env,
    HOME: scratch.home,
    GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...gitIdentityEnv(),
  };
  return execFileSync('git', [...args], { cwd, stdio: 'pipe', encoding: 'utf8', env }).trim();
}

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Writes the branch's own config, module and plan into the worktree `dir`. */
function plantBranch(dir: string, checkout: Checkout, keys: Readonly<Record<string, unknown>>): void {
  plantFile(dir, 'rafa.config.ts', `export default ${JSON.stringify(keys)};\n`);
  plantFile(dir, join(MODULE_PATH, 'package.json'), MANIFEST);
  plantFile(dir, join(MODULE_PATH, 'sync.ts'), moduleEntry(checkout));
  plantFile(dir, join('docs', 'plans', 'PLAN-branch-probe.md'), '# Plan: branch probe\n\n- [ ] The one task\n');
}

/** A repository of its own, no store in it, its worktrees' branches setting `keys`; see the module note. */
function plantRepository(keys: Readonly<Record<string, unknown>> = BRANCH_KEYS): Planted {
  const scratch = plantScratchRepo(tempBase, { trackedConfig: true });
  const root = dirname(scratch.repo);
  const planted = { scratch, main: scratch.repo, beside: join(root, 'beside'), island: join(root, 'island') };
  // The tracked config imports the package, which no in-process load finds from a temp folder.
  plantFile(planted.main, 'rafa.config.ts', 'export default {};\n');
  plantProjectConfig(planted.main, LOCAL_CONFIG);
  for (const checkout of ['beside', 'island'] as const) {
    git(scratch, planted.main, 'worktree', 'add', '-q', '-b', `feat/${checkout}`, planted[checkout]);
    plantBranch(planted[checkout], checkout, keys);
  }
  plantProjectConfig(planted.island, LOCAL_CONFIG);
  return planted;
}

/** Writes a session log of one prompt and one billable turn at `path`. */
function plantLog(path: string): void {
  const lines = [
    { type: 'queue-operation', operation: 'enqueue', content: 'Your scoped task is: probe' },
    {
      type: 'assistant',
      timestamp: '2026-12-01T10:00:00.000Z',
      gitBranch: 'feat/probe',
      entrypoint: 'sdk-cli',
      isSidechain: false,
      message: {
        model: 'claude-opus-5',
        usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    },
  ];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
}

/** The stored row of a session `sessionId` on the branch `sessionId`, read as the collector reads one. */
async function rowOf(planted: Planted, sessionId: string): Promise<SessionEffortRow> {
  const path = join(dirname(planted.main), 'seed-logs', `${sessionId}.jsonl`);
  plantLog(path);
  const row = await collectSessionRow({ path, sessionId, sizeBytes: 1, modifiedAtMs: 0 }, [], planted.scratch.home);
  return { ...row, branch: sessionId };
}

/** Stores one session in each backend of the store under `checkout`, named `<checkout>-sqlite` and `<checkout>-ndjson`. */
async function seedStore(planted: Planted, checkout: Checkout): Promise<void> {
  openSqliteStore(planted[checkout]).append('sessions', [await rowOf(planted, `${checkout}-sqlite`)]);
  openNdjsonStore(planted[checkout]).append('sessions', [await rowOf(planted, `${checkout}-ndjson`)]);
}

/** The shas of the commits each backend under `dir` holds; null for a backend whose file is not there. */
function commitsUnder(dir: string): { readonly sqlite: readonly string[] | null; readonly ndjson: readonly string[] | null } {
  const [sqlite, ndjson] = [openSqliteStore(dir), openNdjsonStore(dir)].map((store) => existsSync(store.path('commits'))
    ? store.read('commits').map(({ sha }) => sha)
    : null);
  return { sqlite: sqlite ?? null, ndjson: ndjson ?? null };
}

/** What {@link commitsUnder} answers for a folder no store was opened in. */
const NO_STORE = { sqlite: null, ndjson: null };

/** Whether `dir` holds an effort folder. */
function hasEffortDir(dir: string): boolean {
  return existsSync(join(dir, '.rafa', 'effort'));
}

/** Runs one in-process collect over `roots`, its sessions read from one planted log. */
async function collectOver(planted: Planted, roots: Pick<CollectOptions, 'repoRoot' | 'checkout'>): Promise<CollectResult> {
  const logDir = join(dirname(planted.main), 'logs');
  plantLog(join(logDir, 'collected.jsonl'));
  return collectEffort({ ...roots, home: planted.scratch.home, logDir, skills: null, log: () => undefined });
}

describe('collectEffort over a checkout beside its repo root', () => {
  it('writes the store of the repo root the branch\'s key selects, attributing by the branch\'s plans', async () => {
    const planted = plantRepository();
    const head = git(planted.scratch, planted.main, 'rev-parse', 'HEAD');

    const result = await collectOver(planted, { repoRoot: planted.main, checkout: planted.beside });

    expect(commitsUnder(planted.main)).toEqual({ sqlite: null, ndjson: [head] });
    expect(result.sessions).toMatchObject({ appended: 1, planStubCount: 1 });
    expect(hasEffortDir(planted.beside)).toBe(false);
  }, RUN_TIMEOUT);

  it('reads the main checkout\'s keys and plans for a run handed no checkout, the control', async () => {
    const planted = plantRepository();
    const head = git(planted.scratch, planted.main, 'rev-parse', 'HEAD');

    const result = await collectOver(planted, { repoRoot: planted.main });

    expect(commitsUnder(planted.main)).toEqual({ sqlite: [head], ndjson: null });
    expect(result.sessions).toMatchObject({ appended: 1, planStubCount: 0 });
  }, RUN_TIMEOUT);

  it('keeps an island\'s store, key and plans its own', async () => {
    const planted = plantRepository();
    const head = git(planted.scratch, planted.island, 'rev-parse', 'HEAD');

    const result = await collectOver(planted, { repoRoot: planted.island, checkout: planted.island });

    expect(commitsUnder(planted.island)).toEqual({ sqlite: null, ndjson: [head] });
    expect(result.sessions).toMatchObject({ appended: 1, planStubCount: 1 });
    expect(hasEffortDir(planted.main)).toBe(false);
  }, RUN_TIMEOUT);

  it('reads a plan.dir under .rafa/ from the repo root, where the checkout holds none', async () => {
    const planted = plantRepository({ store: 'ndjson', plan: { dir: '.rafa/other-plans' } });
    for (const stub of ['one', 'two']) plantFile(planted.main, join('.rafa', 'other-plans', `PLAN-${stub}.md`), '# Plan\n');

    const result = await collectOver(planted, { repoRoot: planted.main, checkout: planted.beside });

    expect(result.sessions?.planStubCount).toBe(2);
  }, RUN_TIMEOUT);

  it('reads a branch\'s relative loop.worktreeDir against the repo root, where the worktrees were added from', async () => {
    const planted = plantRepository({ loop: { worktreeDir: 'trees' } });
    const { home } = planted.scratch;
    const worktreeLogs = (root: string): string => join(home, '.claude', 'projects', `${projectLogDirName(join(root, 'trees'))}-probe`);
    plantLog(join(worktreeLogs(planted.main), 'of-main.jsonl'));
    plantLog(join(worktreeLogs(planted.beside), 'of-beside.jsonl'));

    const result = await collectEffort({
      repoRoot: planted.main,
      checkout: planted.beside,
      home,
      collectCommits: false,
      skills: null,
      log: () => undefined,
    });

    expect(result.sessions?.logDirs).toEqual([sessionLogDir(planted.main, home), worktreeLogs(planted.main)]);
    expect(openSqliteStore(planted.main).read('sessions')
      .map((row) => row.worktree)).toEqual([join(planted.main, 'trees', 'probe')]);
  }, RUN_TIMEOUT);
});

/** The readers of the session rows: the session ids each reads over `repoRoot`, and `checkout` when one is handed. */
const READERS: readonly (readonly [string, (home: string, repoRoot: string, checkout?: string) => Promise<readonly string[]>])[] = [
  ['buildReport', async (home, repoRoot, checkout) => (await buildReport({ repoRoot, checkout, home })).groups.map(({ key }) => key)],
  ['readTrendInputs', async (home, repoRoot, checkout) => (await readTrendInputs(repoRoot, home, checkout)).rows.map(({ sessionId }) => sessionId)],
];

describe.each(READERS)('the store %s reads', (_name, read) => {
  it('is the repo root\'s, selected by the checkout\'s key, and by its own for a caller handing no checkout', async () => {
    const planted = plantRepository();
    await seedStore(planted, 'main');
    const { home } = planted.scratch;

    expect(await read(home, planted.main, planted.beside)).toEqual(['main-ndjson']);
    expect(await read(home, planted.main)).toEqual(['main-sqlite']);
    expect(hasEffortDir(planted.beside)).toBe(false);
  }, RUN_TIMEOUT);

  it('is an island\'s own', async () => {
    const planted = plantRepository();
    await seedStore(planted, 'main');
    await seedStore(planted, 'island');

    expect(await read(planted.scratch.home, planted.island, planted.island)).toEqual(['island-ndjson']);
  }, RUN_TIMEOUT);
});

/**
 * Stores one task session offered a skill under the main checkout and under
 * the island, each naming its own plan, and writes that skill's file into
 * the two worktrees alone.
 */
function seedSkills(planted: Planted): void {
  for (const root of [planted.main, planted.island]) {
    const planStub = root === planted.main
      ? 'of-main'
      : 'of-island';
    const dispatch = { sessionId: 'skills-1', planStub, taskLine: 'A task' };
    writeTaskReport(root, { dispatch, outcome: 'done', report: { status: 'done', skillsUsed: [] } });
    writeDispatch(root, {
      ...dispatch,
      declaration: null,
      flags: [],
      resolver: 'planner',
      skillsOffered: ['branch-skill'],
      lessonsOffered: [],
    });
    writeSkillInvocations(root, [{ sessionId: dispatch.sessionId, uses: [{ name: 'branch-skill', sidechain: false, count: 1 }] }]);
  }
  const skill = ['---', 'name: branch-skill', 'description: a probe', 'failure_strings:', '  - "TS2769"', '---', '', 'Body.', ''].join('\n');
  for (const root of [planted.beside, planted.island]) plantFile(root, join('.claude', 'skills', 'branch-skill', 'SKILL.md'), skill);
}

/** Runs `rafa effort <words>` from `cwd`, failing the case unless it exits 0. */
function effort(planted: Planted, cwd: string, ...words: readonly string[]): CapturedRun {
  const run = runRafa(planted.scratch, cwd, ['effort', ...words]);
  expectExit(run, 0, planted.scratch);
  return run;
}

/** The `data` of the result event of `rafa effort <words>` in json mode from `cwd`. */
function resultData<T>(planted: Planted, cwd: string, ...words: readonly string[]): T {
  const run = effort(planted, cwd, ...words, '--output=json');
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: T } | undefined;
  if (result?.data === undefined) throw new Error(`effort ${words.join(' ')} answered no result: ${run.stdout}`);
  return result.data;
}

/** {@link resultData} of `rafa effort report <words>`. */
function reportData<T>(planted: Planted, cwd: string, ...words: readonly string[]): T {
  return resultData<T>(planted, cwd, 'report', ...words);
}

describe('rafa effort collect', () => {
  it('collects, syncs and pairs bugs over the main checkout\'s store under the keys of a deferring worktree\'s branch', () => {
    const planted = plantRepository();
    const head = git(planted.scratch, planted.main, 'rev-parse', 'HEAD');

    const run = effort(planted, planted.beside, 'collect', '--no-sessions');

    expect(commitsUnder(planted.main)).toEqual({ sqlite: [shaOf('beside')], ndjson: [head] });
    expect(run.stdout).toContain(ADAPTER_WARNING);
    expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
  }, RUN_TIMEOUT);

  it('reads none of those keys from the main checkout, the control', () => {
    const planted = plantRepository();
    const head = git(planted.scratch, planted.main, 'rev-parse', 'HEAD');

    const run = effort(planted, planted.main, 'collect', '--no-sessions');

    expect(commitsUnder(planted.main)).toEqual({ sqlite: [head], ndjson: null });
    expect(run.stdout).not.toContain(ADAPTER_WARNING);
  }, RUN_TIMEOUT);

  it('keeps an island\'s store, module and keys its own', () => {
    const planted = plantRepository();
    const head = git(planted.scratch, planted.island, 'rev-parse', 'HEAD');

    const run = effort(planted, planted.island, 'collect', '--no-sessions');

    expect(commitsUnder(planted.island)).toEqual({ sqlite: [shaOf('island')], ndjson: [head] });
    expect(commitsUnder(planted.main)).toEqual(NO_STORE);
    expect(run.stdout).toContain(ADAPTER_WARNING);
  }, RUN_TIMEOUT);
});

describe('rafa effort report', () => {
  it('pulls into and reads the main checkout\'s store under the keys of a deferring worktree\'s branch', async () => {
    const planted = plantRepository();
    await seedStore(planted, 'main');

    const report = reportData<EffortReport>(planted, planted.beside);
    const trend = reportData<TrendReport>(planted, planted.beside, '--trend', '--loops=5');

    expect(report.groups.map(({ key }) => key)).toEqual(['main-ndjson']);
    expect(JSON.stringify(trend)).toContain('main-ndjson');
    expect(JSON.stringify(trend)).not.toContain('main-sqlite');
    expect(commitsUnder(planted.main).sqlite).toEqual([shaOf('beside')]);
    expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
  }, RUN_TIMEOUT);

  it('reads the main checkout\'s own selection from there, pulling nothing, the control', async () => {
    const planted = plantRepository();
    await seedStore(planted, 'main');

    expect(reportData<EffortReport>(planted, planted.main).groups.map(({ key }) => key)).toEqual(['main-sqlite']);
    expect(commitsUnder(planted.main).sqlite).toEqual([]);
  }, RUN_TIMEOUT);

  it('keeps an island\'s store and module its own', async () => {
    const planted = plantRepository();
    await seedStore(planted, 'main');
    await seedStore(planted, 'island');

    expect(reportData<EffortReport>(planted, planted.island).groups.map(({ key }) => key)).toEqual(['island-ndjson']);
    expect(commitsUnder(planted.island).sqlite).toEqual([shaOf('island')]);
    expect(commitsUnder(planted.main).sqlite).toEqual([]);
  }, RUN_TIMEOUT);

  it('reads --skills off the main checkout\'s dispatches and the branch\'s own skill files', () => {
    const planted = plantRepository();
    seedSkills(planted);
    /** The plan and the signal of each skill offered, as the report from `cwd` reads them. */
    const signals = (cwd: string): unknown => reportData<SkillsReport>(planted, cwd, '--skills')
      .plans.map(({ planStub, resolvers }) => [planStub, resolvers.flatMap((arm) => arm.skills.map(({ signal }) => signal))]);

    const [fromBeside, fromMain, fromIsland] = [planted.beside, planted.main, planted.island].map(signals);

    expect(fromMain).toEqual([['of-main', ['unmeasured']]]);
    expect(fromBeside).toEqual([['of-main', ['earning']]]);
    expect(fromIsland).toEqual([['of-island', ['earning']]]);
  }, RUN_TIMEOUT);
});

describe('rafa effort dashboard', () => {
  /** Seeds the stores, the skills and one running loop each, named for its checkout, in the main checkout and the island. */
  async function plantDashboards(): Promise<Planted> {
    const planted = plantRepository();
    seedSkills(planted);
    for (const checkout of ['main', 'island'] as const) {
      await seedStore(planted, checkout);
      // This process's pid, so the spawned command's probe finds the loop alive.
      plantSession(planted[checkout], sessionRecord({ pid: process.pid, branch: `loop-of-${checkout}` }));
    }
    return planted;
  }

  /** What each widget of the dashboard from `cwd` names, `--loops=5` listing the seeded sessions whatever their age. */
  function widgets(planted: Planted, cwd: string): Readonly<Record<string, unknown>> {
    const data = resultData<Dashboard>(planted, cwd, 'dashboard', '--loops=5');
    return {
      sessions: data.totals.sessions,
      reportsDone: data.totals.taskReports.done,
      loops: data.loops.rows.map(({ key }) => key),
      running: data.status.loops.map(({ branch }) => branch),
      skills: data.skills.report.plans.map(({ planStub, resolvers }) => [
        planStub,
        resolvers.flatMap((arm) => arm.skills.map(({ signal }) => signal)),
      ]),
    };
  }

  it('reads every widget off the main checkout from a deferring worktree, under the branch\'s key and skills', async () => {
    const planted = await plantDashboards();

    expect(widgets(planted, planted.beside)).toEqual({
      sessions: 1,
      reportsDone: 1,
      loops: ['main-ndjson'],
      running: ['loop-of-main'],
      skills: [['of-main', ['earning']]],
    });
    expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
  }, RUN_TIMEOUT);

  it('reads the main checkout\'s own selection and skills from there, the control', async () => {
    const planted = await plantDashboards();

    expect(widgets(planted, planted.main)).toEqual({
      sessions: 1,
      reportsDone: 1,
      loops: ['main-sqlite'],
      running: ['loop-of-main'],
      skills: [['of-main', ['unmeasured']]],
    });
  }, RUN_TIMEOUT);

  it('keeps an island\'s store, loops, key and skills its own', async () => {
    const planted = await plantDashboards();

    expect(widgets(planted, planted.island)).toEqual({
      sessions: 1,
      reportsDone: 1,
      loops: ['island-ndjson'],
      running: ['loop-of-island'],
      skills: [['of-island', ['earning']]],
    });
  }, RUN_TIMEOUT);
});
