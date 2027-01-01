/**
 * Every command that reads, places or refuses state in a linked worktree,
 * spawned as the real binary, first from a worktree holding no
 * `.rafa/config.yaml`, which defers its state to the main checkout, and
 * then from one holding its own, an island (#1809).
 *
 * The commands of one side run in turn over one planted repository and its
 * one worktree. From the deferring worktree none may leave a `.rafa/`
 * folder behind, and each must answer from the main checkout or refuse,
 * naming it: a command that only reads makes no folder wherever it reads
 * from, so the path or the refusal is what tells those apart. From the
 * island each answers from the island's own state, and the main checkout's
 * config and store are left as they were.
 *
 * Each worktree's branch commits a `rafa.config.ts` naming
 * `effort.sync: service` and a module at one same relative path, which the
 * main checkout does not. A contact of that module notes, outside every
 * checkout, which copy was loaded and which root it was handed, and appends
 * a row to the effort store under that root, as a strategy does, so a
 * contact handed the deferring worktree leaves a `.rafa/` in it.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { SessionEffortRow } from '@open-tomato/rafa/store/types';
import type { Dashboard } from '@open-tomato/rafa-effort/effort/dashboard';
import type { EffortReport } from '@open-tomato/rafa-effort/effort/report';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';

import { openSqliteStore } from '@open-tomato/rafa/store';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { collectSessionRow } from '@open-tomato/rafa-effort/effort/collect';

import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, plantStandInClaude, runRafa } from './cli-capture.js';
import { BASE, NEXT_ISSUE, NEXT_TITLE, ROADMAP_ISSUE, writeStandInGh } from './next-chain-fixtures.js';

/** A case spawning a command. */
const RUN_TIMEOUT = { timeout: 120_000 };

/** A hook planting a repository. */
const PLANT_TIMEOUT_MS = 120_000;

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-linked-worktree-sites-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The checkouts a repository is planted with. */
type Checkout = 'main' | 'beside' | 'island';

/** One planted repository: the folder of each checkout, and what a spawned run is handed. */
interface Planted extends Readonly<Record<Checkout, string>> {
  readonly scratch: ScratchRepo;
  /** One line per contact: the checkout the module was loaded from, then the root it was handed. */
  readonly contactLog: string;
}

/** The stretch `pr.base` names, which `stretch end` and `stretch item` read. */
const STRETCH = 122;

/** The YAML layer of the main checkout and of the island. */
const CONFIG_TEXT = `pr:\n  provider: gh\n  base: stretch/${String(STRETCH)}\nroadmap:\n  issue: ${String(ROADMAP_ISSUE)}\n`;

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

/** The row a contact appends, as the module's source spells it. */
const PULLED_ROW = `{ sha: '${'f'.repeat(40)}', timestamp: '2026-12-01T08:00:00.000Z' }`;

/** The module's `sync` entry in `checkout`; see the module note. */
function moduleEntry(checkout: Checkout, contactLog: string): string {
  return [
    'import { appendFileSync } from \'node:fs\';',
    `import { openSqliteStore } from ${JSON.stringify(STORE_FILE)};`,
    'export default ({ repoRoot }) => ({',
    '  kind: \'service\',',
    '  push: async () => ({ status: \'pushed\', path: null }),',
    '  pull: async () => {',
    `    appendFileSync(${JSON.stringify(contactLog)}, '${checkout} ' + repoRoot + '\\n');`,
    `    openSqliteStore(repoRoot).append('commits', [${PULLED_ROW}]);`,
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
  const name = `${sessionId}.jsonl`;
  const path = join(dirname(planted.main), 'seed-logs', name);
  // The prompt is what makes the session a task's, which `effort dashboard` lists loops of.
  const prompt = { type: 'queue-operation', operation: 'enqueue', content: 'Your scoped task is: probe' };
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
  plantFile(dirname(path), name, `${JSON.stringify(prompt)}\n${JSON.stringify(turn)}\n`);
  return collectSessionRow({ path, sessionId, sizeBytes: 1, modifiedAtMs: 0 }, [], planted.scratch.home);
}

/** The state the main checkout and the island each hold, every file naming whose it is. */
async function plantState(planted: Planted, checkout: 'main' | 'island', branch: string): Promise<void> {
  const root = planted[checkout];
  plantProjectConfig(root, CONFIG_TEXT);
  plantFile(root, '.rafa/specs/feature.md', `# Spec: a probe\n\nThe copy of ${checkout}.\n`);
  plantFile(root, `.rafa/stretch/${String(STRETCH)}/report.md`, `# Stretch ${String(STRETCH)} of ${checkout}\n`);
  plantFile(root, `.rafa/plans/PLAN-${branch}.md`, `# Plan: ${branch}\n\n- [ ] The one task\n`);
  openSqliteStore(root).append('sessions', [await rowOf(planted, `of-${checkout}`)]);
}

/**
 * A repository with its bare `origin`, the stand-ins a run reaches for,
 * a deferring worktree on `feat/beside` and an island on `feat/island`;
 * see the module note.
 */
async function plantRepository(): Promise<Planted> {
  const scratch = plantScratchRepo(tempBase, { project: false });
  const root = dirname(scratch.repo);
  const planted = {
    scratch,
    main: scratch.repo,
    beside: join(root, 'beside'),
    island: join(root, 'island'),
    contactLog: join(root, 'contacts.log'),
  };
  writeDismissed(scratch.home, NOTICE_IDS);
  writeStandInGh(scratch.bin, `- [ ] #${String(NEXT_ISSUE)} — ${NEXT_TITLE}\n`);
  plantStandInClaude(scratch);
  // No host tmux session is looked for, and none is started.
  plantFile(scratch.bin, 'tmux', '#!/bin/sh\nexit 1\n');
  chmodSync(join(scratch.bin, 'tmux'), 0o755);

  git(scratch, planted.main, 'checkout', '-q', '-B', BASE);
  plantFile(planted.main, '.gitignore', '.rafa/\n');
  plantFile(planted.main, 'rafa.config.ts', 'export default {};\n');
  commitAll(scratch, planted.main, 'seed');
  const origin = join(root, 'origin.git');
  git(scratch, root, 'init', '-q', '--bare', origin);
  git(scratch, planted.main, 'remote', 'add', 'origin', origin);
  git(scratch, planted.main, 'push', '-q', '-u', 'origin', BASE);
  git(scratch, planted.main, 'remote', 'set-head', 'origin', BASE);

  for (const checkout of ['beside', 'island'] as const) {
    const dir = planted[checkout];
    git(scratch, planted.main, 'worktree', 'add', '-q', '-b', `feat/${checkout}`, dir);
    plantFile(dir, 'rafa.config.ts', `export default ${JSON.stringify(BRANCH_KEYS)};\n`);
    plantFile(dir, join(MODULE_PATH, 'package.json'), MANIFEST);
    plantFile(dir, join(MODULE_PATH, 'sync.ts'), moduleEntry(checkout, planted.contactLog));
    commitAll(scratch, dir, `name the sync module on ${checkout}`);
  }

  await plantState(planted, 'main', 'beside');
  await plantState(planted, 'island', 'island');
  return planted;
}

/** The contacts made since the log was last removed, each once. */
function contactsOf(planted: Planted): readonly string[] {
  if (!existsSync(planted.contactLog)) return [];
  return [...new Set(readFileSync(planted.contactLog, 'utf8').trim()
    .split('\n'))];
}

/** The shas of the commit rows the store under `dir` holds. */
function commitsUnder(dir: string): readonly string[] {
  return openSqliteStore(dir).read('commits')
    .map(({ sha }) => sha);
}

/** The sha `checkout`'s branch is at. */
function headOf(planted: Planted, checkout: Checkout): string {
  return git(planted.scratch, planted[checkout], 'rev-parse', 'HEAD');
}

/** The keys of the groups a json `rafa effort report` answered: the branches of the sessions it read. */
function reportedBranches(run: CapturedRun): readonly string[] {
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: EffortReport } | undefined;
  if (result?.data === undefined) throw new Error(`effort report answered no result: ${run.stdout}`);
  return result.data.groups.map(({ key }) => key);
}

/** The branches of the loops a json `rafa effort dashboard` listed. */
function dashboardBranches(run: CapturedRun): readonly string[] {
  const result = eventsOf(run.stdout).find((event) => event.type === 'result') as { data?: Dashboard } | undefined;
  if (result?.data === undefined) throw new Error(`effort dashboard answered no result: ${run.stdout}`);
  return result.data.loops.rows.map(({ key }) => key);
}

/** The effort database under `root`. */
function databaseOf(root: string): string {
  return join(root, '.rafa', 'effort', 'effort.sqlite');
}

/** The folder of the stretch under `root`. */
function stretchOf(root: string): string {
  return join(root, '.rafa', 'stretch', String(STRETCH));
}

/** What `stretch start` or `stretch end` wrote into the stretch under `root`. */
function stretchWritesUnder(root: string): readonly string[] {
  return ['stretch.json', 'operators', 'pr-body.md'].filter((name) => existsSync(join(stretchOf(root), name)));
}

/** One command of the sweep, and what each side expects of its run. */
interface SweptCommand {
  readonly line: string;
  readonly words: readonly string[];
  /** Whether the command makes a hub contact. */
  readonly contacts: boolean;
  /** From the deferring worktree: the main checkout answered, or a refusal naming it. */
  readonly expectDeferred: (run: CapturedRun, planted: Planted) => void;
  /** From the island: its own state answered, or the refusal an island gets. */
  readonly expectIsland: (run: CapturedRun, planted: Planted) => void;
}

/** Expects exit 0, then what `check` reads of the run. */
function answers(check: (run: CapturedRun, planted: Planted) => void): SweptCommand['expectDeferred'] {
  return (run, planted) => {
    expectExit(run, 0, planted.scratch);
    check(run, planted);
  };
}

const COMMANDS: readonly SweptCommand[] = [
  {
    line: 'rafa next --dry-run',
    words: ['next', '--dry-run'],
    contacts: true,
    expectDeferred: answers((run) => expect(run.stdout).toContain('--dry-run: nothing ran.')),
    expectIsland: answers((run) => expect(run.stdout).toContain('--dry-run: nothing ran.')),
  },
  {
    line: 'rafa effort report',
    words: ['effort', 'report', '--output=json'],
    contacts: true,
    expectDeferred: answers((run) => expect(reportedBranches(run)).toEqual(['of-main'])),
    expectIsland: answers((run) => expect(reportedBranches(run)).toEqual(['of-island'])),
  },
  {
    line: 'rafa effort dashboard',
    // `--loops` lists the planted session whatever its age.
    words: ['effort', 'dashboard', '--loops=5', '--output=json'],
    contacts: false,
    expectDeferred: answers((run) => expect(dashboardBranches(run)).toEqual(['of-main'])),
    expectIsland: answers((run) => expect(dashboardBranches(run)).toEqual(['of-island'])),
  },
  {
    line: 'rafa effort collect',
    // No session log is planted under the scratch HOME, so only the commit walk runs.
    words: ['effort', 'collect', '--no-sessions'],
    contacts: true,
    expectDeferred: answers((_run, planted) => expect(commitsUnder(planted.main)).toContain(headOf(planted, 'main'))),
    expectIsland: answers((_run, planted) => {
      expect(commitsUnder(planted.island)).toContain(headOf(planted, 'island'));
      expect(commitsUnder(planted.main)).not.toContain(headOf(planted, 'island'));
    }),
  },
  {
    line: 'rafa effort schema',
    words: ['effort', 'schema'],
    contacts: false,
    expectDeferred: answers((run, planted) => {
      expect(run.stdout).toContain(databaseOf(planted.main));
      expect(run.stdout).not.toContain('No store yet');
    }),
    expectIsland: answers((run, planted) => {
      expect(run.stdout).toContain(databaseOf(planted.island));
      expect(run.stdout).not.toContain('No store yet');
    }),
  },
  {
    line: 'rafa effort migrate --dry-run',
    words: ['effort', 'migrate', '--dry-run'],
    contacts: false,
    expectDeferred: answers((run, planted) => expect(run.stdout).toContain(`${databaseOf(planted.main)} is current`)),
    expectIsland: answers((run, planted) => expect(run.stdout).toContain(`${databaseOf(planted.island)} is current`)),
  },
  {
    line: 'rafa stretch start --dry-run',
    words: ['stretch', 'start', '--dry-run'],
    contacts: false,
    expectDeferred: (run, planted) => {
      expectExit(run, 1, planted.scratch);
      expect(run.stderr).toContain(`❌ rafa stretch start: ${planted.beside} is a linked worktree`);
      expect(run.stderr).toContain(`cd ${planted.main} && rafa stretch start --dry-run`);
      expect(stretchWritesUnder(planted.main)).toEqual([]);
    },
    expectIsland: answers((run, planted) => {
      const record = join(stretchOf(planted.island), 'stretch.json');
      expect(run.stdout).toContain(`record pr.base stretch/${String(STRETCH)} in ${record}`);
      expect(stretchWritesUnder(planted.island)).toEqual([]);
    }),
  },
  {
    line: 'rafa stretch end --dry-run',
    words: ['stretch', 'end', '--dry-run'],
    contacts: false,
    expectDeferred: (run, planted) => {
      expectExit(run, 1, planted.scratch);
      expect(run.stderr).toContain(`❌ rafa stretch end: ${planted.beside} is a linked worktree`);
      expect(run.stderr).toContain(`cd ${planted.main} && rafa stretch end --dry-run`);
      expect(stretchWritesUnder(planted.main)).toEqual([]);
    },
    expectIsland: answers((run, planted) => {
      expect(run.stdout).toContain(`write ${join(stretchOf(planted.island), 'pr-body.md')}`);
      expect(stretchWritesUnder(planted.island)).toEqual([]);
    }),
  },
  {
    line: 'rafa init --yes',
    words: ['init', '--yes'],
    contacts: false,
    expectDeferred: (run, planted) => {
      expectExit(run, 1, planted.scratch);
      expect(run.stderr).toContain(`rafa init: ${planted.beside} is in a linked worktree`);
      expect(run.stderr).toContain(`cd ${planted.main} && rafa init --yes`);
      expect(readFileSync(join(planted.main, '.rafa', 'config.yaml'), 'utf8')).toBe(CONFIG_TEXT);
    },
    // A rerun in an island sets the island up, as a rerun does anywhere.
    expectIsland: answers((run, planted) => {
      expect(run.stdout).toContain(`${planted.island} (the git toplevel) is already a rafa project`);
      expect(existsSync(join(planted.island, '.rafa', 'instincts'))).toBe(true);
      expect(existsSync(join(planted.main, '.rafa', 'instincts'))).toBe(false);
    }),
  },
  {
    line: 'rafa plan create --spec --dry-run',
    words: ['plan', 'create', '--spec=.rafa/specs/feature.md', '--dry-run', '--no-progress'],
    contacts: false,
    expectDeferred: answers((run, planted) => {
      expect(run.stdout).toContain(`would plan from ${join(planted.main, '.rafa', 'specs', 'feature.md')}. `);
    }),
    expectIsland: answers((run) => expect(run.stdout).toContain('would plan from .rafa/specs/feature.md. ')),
  },
  {
    line: 'rafa status',
    words: ['status'],
    contacts: true,
    // Each plan is named for one worktree's branch and held by one root: the task count says it was read.
    expectDeferred: answers((run) => expect(run.stdout).toContain('plan `beside` (0/1 done')),
    expectIsland: answers((run) => expect(run.stdout).toContain('plan `island` (0/1 done')),
  },
  {
    line: `rafa stretch item ${String(NEXT_ISSUE)} --dry-run`,
    words: ['stretch', 'item', String(NEXT_ISSUE), '--dry-run'],
    contacts: false,
    expectDeferred: (run, planted) => {
      expectExit(run, 1, planted.scratch);
      expect(run.stderr).toContain(`❌ rafa stretch item: ${planted.beside} is a linked worktree`);
      expect(run.stderr).toContain(`cd ${planted.main} && rafa stretch item ${String(NEXT_ISSUE)} --dry-run`);
    },
    // `stretch item` refuses every linked worktree, an island included (#1772).
    expectIsland: (run, planted) => {
      expectExit(run, 1, planted.scratch);
      expect(run.stderr).toContain(`❌ rafa stretch item: ${planted.island} is a linked worktree`);
    },
  },
];

describe('from a deferring worktree, no command leaves a .rafa/ there (#1809)', () => {
  let planted: Planted;

  beforeAll(async () => {
    planted = await plantRepository();
  }, PLANT_TIMEOUT_MS);

  // What one case left behind would turn the worktree into an island for the next.
  beforeEach(() => {
    rmSync(join(planted.beside, '.rafa'), { recursive: true, force: true });
    rmSync(planted.contactLog, { force: true });
  });

  it.each(COMMANDS)('$line', ({ words, contacts, expectDeferred }) => {
    const run = runRafa(planted.scratch, planted.beside, words);

    expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
    expectDeferred(run, planted);
    expect(contactsOf(planted)).toEqual(contacts
      ? [`beside ${planted.main}`]
      : []);
  }, RUN_TIMEOUT);
});

describe('from an island, each command keeps the island\'s own state (#1809)', () => {
  let planted: Planted;

  beforeAll(async () => {
    planted = await plantRepository();
  }, PLANT_TIMEOUT_MS);

  beforeEach(() => {
    rmSync(planted.contactLog, { force: true });
  });

  it.each(COMMANDS)('$line', ({ words, contacts, expectIsland }) => {
    const run = runRafa(planted.scratch, planted.island, words);

    expectIsland(run, planted);
    expect(contactsOf(planted)).toEqual(contacts
      ? [`island ${planted.island}`]
      : []);
    expect(readFileSync(join(planted.main, '.rafa', 'config.yaml'), 'utf8')).toBe(CONFIG_TEXT);
    expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
  }, RUN_TIMEOUT);
});
