/**
 * The hub contact of `rafa next --dry-run`, `rafa effort report` and
 * `rafa effort collect`, spawned as the real binary from a linked worktree
 * holding no `.rafa/config.yaml`, which defers its state to the main
 * checkout (#1809).
 *
 * The main checkout's untracked `.rafa/config.yaml` holds the project's
 * settings and names no sync strategy, and its tracked `rafa.config.ts`
 * sets nothing. Each worktree's branch commits a `rafa.config.ts` naming
 * `effort.sync: service` and a module, and the module itself, at one same
 * relative path. So only the branch's config names a module, and each
 * checkout's copy of it is told apart: its pull appends one commit row to
 * the store under the root it is made for, the row's sha naming the
 * checkout it was loaded from. One row therefore tells which store was
 * opened and whose module opened it.
 *
 * A second worktree holds a `.rafa/config.yaml` of its own, an island, and
 * runs the same commands over its own store and module. The same commands
 * run from the main checkout contact nothing, the control.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { SessionEffortRow } from '@open-tomato/rafa/store/types';
import type { EffortReport } from '@open-tomato/rafa-effort/effort/report';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { openSqliteStore } from '@open-tomato/rafa/store';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { collectSessionRow } from '@open-tomato/rafa-effort/effort/collect';

import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';
import { BASE, CONFIG_TEXT, NEXT_ISSUE, NEXT_TITLE, writeStandInGh } from './next-chain-fixtures.js';

/** A case planting a repository and spawning a command. */
const RUN_TIMEOUT = { timeout: 120_000 };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-linked-worktree-contact-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The checkouts a repository is planted with. */
type Checkout = 'main' | 'beside' | 'island';

/** One planted repository: the folder of each checkout, and what a spawned run is handed. */
interface Planted extends Readonly<Record<Checkout, string>> {
  readonly scratch: ScratchRepo;
}

/** The sync module's folder in each worktree: a relative path, so the root it resolves against picks the copy. */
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
  effort: { sync: 'service' },
  hub: { url: 'http://127.0.0.1:9' },
  modules: [{ path: MODULE_PATH }],
  allowList: ['contact-probe'],
};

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

/** Commits everything untracked or changed in the checkout `dir`. */
function commitAll(scratch: ScratchRepo, dir: string, message: string): void {
  git(scratch, dir, 'add', '-A');
  git(scratch, dir, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', message);
}

/** The stored row of a session on the branch `sessionId`, read as the collector reads one. */
async function rowOf(planted: Planted, sessionId: string): Promise<SessionEffortRow> {
  const path = join(dirname(planted.main), 'seed-logs', `${sessionId}.jsonl`);
  const turn = {
    type: 'assistant',
    timestamp: '2026-12-01T10:00:00.000Z',
    gitBranch: sessionId,
    entrypoint: 'sdk-cli',
    isSidechain: false,
    message: {
      model: 'claude-opus-5',
      usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
  plantFile(dirname(path), `${sessionId}.jsonl`, `${JSON.stringify(turn)}\n`);
  return collectSessionRow({ path, sessionId, sizeBytes: 1, modifiedAtMs: 0 }, [], planted.scratch.home);
}

/**
 * A repository with its bare `origin`, the stand-in `gh` `rafa next` reads
 * the board through, a deferring worktree and an island, and one session
 * named for its folder in the store of the main checkout and of the
 * island; see the module note.
 */
async function plantRepository(): Promise<Planted> {
  const scratch = plantScratchRepo(tempBase, { project: false });
  const root = dirname(scratch.repo);
  const planted = { scratch, main: scratch.repo, beside: join(root, 'beside'), island: join(root, 'island') };
  writeDismissed(scratch.home, NOTICE_IDS);
  writeStandInGh(scratch.bin, `- [ ] #${String(NEXT_ISSUE)} — ${NEXT_TITLE}\n`);

  git(scratch, planted.main, 'checkout', '-q', '-B', BASE);
  plantFile(planted.main, '.gitignore', '.rafa/\n');
  plantFile(planted.main, 'rafa.config.ts', 'export default {};\n');
  commitAll(scratch, planted.main, 'seed');
  const origin = join(root, 'origin.git');
  git(scratch, root, 'init', '-q', '--bare', origin);
  git(scratch, planted.main, 'remote', 'add', 'origin', origin);
  git(scratch, planted.main, 'push', '-q', '-u', 'origin', BASE);
  plantProjectConfig(planted.main, CONFIG_TEXT);

  for (const checkout of ['beside', 'island'] as const) {
    const dir = planted[checkout];
    git(scratch, planted.main, 'worktree', 'add', '-q', '-b', `feat/${checkout}`, dir);
    plantFile(dir, 'rafa.config.ts', `export default ${JSON.stringify(BRANCH_KEYS)};\n`);
    plantFile(dir, join(MODULE_PATH, 'package.json'), MANIFEST);
    plantFile(dir, join(MODULE_PATH, 'sync.ts'), moduleEntry(checkout));
    commitAll(scratch, dir, `name the sync module on ${checkout}`);
  }
  plantProjectConfig(planted.island, CONFIG_TEXT);

  for (const checkout of ['main', 'island'] as const) {
    openSqliteStore(planted[checkout]).append('sessions', [await rowOf(planted, `of-${checkout}`)]);
  }
  return planted;
}

/** The shas of the commit rows the store under `dir` holds, sorted. */
function commitsUnder(dir: string): readonly string[] {
  return openSqliteStore(dir).read('commits')
    .map(({ sha }) => sha)
    .sort();
}

/** Whether `dir` holds an effort folder. */
function hasEffortDir(dir: string): boolean {
  return existsSync(join(dir, '.rafa', 'effort'));
}

/** The keys of the groups a json `rafa effort report` answered: the branches of the sessions it read. */
function reportedBranches(run: CapturedRun): readonly string[] {
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: EffortReport } | undefined;
  if (result?.data === undefined) throw new Error(`effort report answered no result: ${run.stdout}`);
  return result.data.groups.map(({ key }) => key);
}

/** One command that makes a contact, and what its run shows beside the contact's row. */
interface ContactCommand {
  readonly name: string;
  readonly words: readonly string[];
  /** The commits the command itself stores, beside the module's row. */
  readonly stored: (planted: Planted) => readonly string[];
  /** Expects what the run printed, `checkout` naming whose store it ran over. */
  readonly expectAnswer: (run: CapturedRun, checkout: 'main' | 'island') => void;
}

const COMMANDS: readonly ContactCommand[] = [
  {
    name: 'rafa next --dry-run',
    words: ['next', '--dry-run'],
    stored: () => [],
    expectAnswer: (run) => expect(run.stdout).toContain('--dry-run: nothing ran.'),
  },
  {
    name: 'rafa effort report',
    words: ['effort', 'report', '--output=json'],
    stored: () => [],
    expectAnswer: (run, checkout) => expect(reportedBranches(run)).toEqual([`of-${checkout}`]),
  },
  {
    name: 'rafa effort collect',
    words: ['effort', 'collect', '--no-sessions'],
    // The commit walk runs git in the state root, so it stores that checkout's commits.
    stored: (planted) => git(planted.scratch, planted.main, 'rev-list', BASE).split('\n'),
    // The main checkout's branch holds one commit, and the island's one more.
    expectAnswer: (run, checkout) => expect(run.stdout).toContain(checkout === 'main'
      ? '+1 rows'
      : '+2 rows'),
  },
];

describe.each(COMMANDS)('$name making a hub contact', ({ words, stored, expectAnswer }) => {
  it('from a deferring worktree opens the main checkout\'s store with the module the branch\'s config names', async () => {
    const planted = await plantRepository();

    const run = runRafa(planted.scratch, planted.beside, words);

    expectExit(run, 0, planted.scratch);
    expectAnswer(run, 'main');
    expect(commitsUnder(planted.main)).toEqual([shaOf('beside'), ...stored(planted)].sort());
    expect(hasEffortDir(planted.beside)).toBe(false);
    expect(commitsUnder(planted.island)).toEqual([]);
  }, RUN_TIMEOUT);

  it('from an island beside it opens the island\'s own store with the island\'s own module', async () => {
    const planted = await plantRepository();
    // The island's commit walk runs in the island, whose branch holds one commit more.
    const walked = stored(planted).length === 0
      ? []
      : git(planted.scratch, planted.island, 'rev-list', 'HEAD').split('\n');

    const run = runRafa(planted.scratch, planted.island, words);

    expectExit(run, 0, planted.scratch);
    expectAnswer(run, 'island');
    expect(commitsUnder(planted.island)).toEqual([shaOf('island'), ...walked].sort());
    expect(commitsUnder(planted.main)).toEqual([]);
    expect(hasEffortDir(planted.beside)).toBe(false);
  }, RUN_TIMEOUT);

  it('from the main checkout, whose config names no module, contacts nothing, the control', async () => {
    const planted = await plantRepository();

    const run = runRafa(planted.scratch, planted.main, words);

    expectExit(run, 0, planted.scratch);
    expectAnswer(run, 'main');
    expect(commitsUnder(planted.main)).toEqual([...stored(planted)].sort());
  }, RUN_TIMEOUT);
});
