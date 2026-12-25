/**
 * Where `rafa plan create` finds and saves its spec, spawned as the real
 * binary from the checkouts of one real repository (#1809): a main
 * checkout, a linked worktree holding no `.rafa/config.yaml`, which
 * defers its state to the main checkout, and one holding its own, an
 * island.
 *
 * The stand-in `gh` answers two boards and the issues on them, and logs
 * the folder it is run in, so a case reads that the board is still asked
 * from the checkout. The stand-in `claude` keeps the prompt it is handed
 * and writes the plan the prompt names, so a case reads which spec text
 * reached the session. Each checkout holds its own copy of the specs a
 * case names, their text saying whose they are.
 *
 * `roadmap.issue` names the default board, whose first line is
 * {@link HOME_LINE}; the place a checkout was switched to is the other
 * board, whose first line is {@link AWAY_LINE}; and a hop, where one is
 * planted, is away on {@link HOP_TARGET}. So the issue `--next` answers
 * tells which position and which hop were read, or that none was.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { HopRecord } from '@open-tomato/rafa/next/hop-record';
import type { Place } from '@open-tomato/rafa/project/position';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { writeHopRecord } from '@open-tomato/rafa/next/hop-record';
import { hop, positionAt, writePositionFile } from '@open-tomato/rafa/project/position';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { completeSpecBody } from '@open-tomato/rafa-board/tests/spec-bodies';

import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';
import { projectConfigText } from '../project/scaffold.js';

import { expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

/** A case planting a repository and spawning a command. */
const RUN_TIMEOUT = { timeout: 120_000 };

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-plan-create-state-root-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The board `roadmap.issue` names, and its first line. */
const HOME_BOARD = 31;
const HOME_LINE = 20;

/** The board a checkout is switched to, and its first line. */
const AWAY_BOARD = 40;
const AWAY_LINE = 42;

/** The issue a planted hop works, on no board here. */
const HOP_TARGET = 90;

/** The checkouts a repository is planted with. */
type Checkout = 'main' | 'beside' | 'island';

/** One planted repository: the folder of each checkout, and what a spawned run is handed. */
interface Planted extends Readonly<Record<Checkout, string>> {
  readonly scratch: ScratchRepo;
  /** The prompt the stand-in `claude` was last handed. */
  readonly prompt: string;
  /** One line per `gh` run: the folder it ran in. */
  readonly ghFolders: string;
}

/** Writes `text` at `name` under `dir`, creating its folder. */
function plantFile(dir: string, name: string, text: string): void {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Writes an executable `name` into the scratch `bin/`. */
function plantProgram(scratch: ScratchRepo, name: string, lines: readonly string[]): void {
  plantFile(scratch.bin, name, ['#!/bin/sh', ...lines, ''].join('\n'));
  chmodSync(join(scratch.bin, name), 0o755);
}

/** Runs git in `cwd` under the scratch repository's isolated environment. */
function git(scratch: ScratchRepo, cwd: string, ...args: readonly string[]): void {
  const env = {
    ...process.env,
    HOME: scratch.home,
    GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...gitIdentityEnv(),
  };
  execFileSync('git', [...args], { cwd, stdio: 'pipe', env });
}

/** A line of issue `number`'s body, which its snapshot and the prompt carry; `src/own.ts` is on the worktrees' branches alone. */
function issueLine(number: number): string {
  return `Issue ${String(number)} as the board holds it, touching \`src/own.ts\`.`;
}

/** An issue as `gh issue view` and `gh issue list` answer one. */
function issueJson(number: number, title: string, body: string, labels: readonly string[]): string {
  return JSON.stringify({
    number,
    title,
    body,
    state: 'OPEN',
    stateReason: '',
    labels: labels.map((name) => ({ name })),
    author: { login: 'octocat' },
  });
}

/** Writes the stand-in `gh` and the issues it answers; see the module note. */
function plantGh(scratch: ScratchRepo, folders: string): void {
  const issues = join(dirname(scratch.repo), 'issues');
  const boards = ([[HOME_BOARD, HOME_LINE], [AWAY_BOARD, AWAY_LINE]] as const).map(([board, line]) => {
    const row = issueJson(board, `Board ${String(board)}`, `## Next, in order\n\n- [ ] #${String(line)} a line\n`, ['type:roadmap']);
    plantFile(issues, `${String(board)}.json`, row);
    return row;
  });
  plantFile(issues, 'list.json', `[${boards.join(',')}]`);
  for (const number of [HOME_LINE, AWAY_LINE, HOP_TARGET]) {
    const body = completeSpecBody(`Issue ${String(number)}`, issueLine(number));
    plantFile(issues, `${String(number)}.json`, issueJson(number, `Issue ${String(number)}`, body, ['type:spec', 'spec:ready']));
  }
  plantProgram(scratch, 'gh', [
    `pwd >> '${folders}'`,
    `if [ "$1 $2" = "issue view" ] && [ -f '${issues}'/"$3".json ]; then cat '${issues}'/"$3".json; exit 0; fi`,
    `if [ "$1 $2" = "issue list" ]; then cat '${issues}/list.json'; exit 0; fi`,
    'if [ "$1 $2" = "pr list" ]; then echo "[]"; exit 0; fi',
    'if [ "$1" = "api" ]; then echo \'{"permission":"admin","role_name":"admin"}\'; exit 0; fi',
    'echo "the stand-in gh was asked $*" >&2',
    'exit 1',
  ]);
}

/** Writes the stand-in `claude`, which keeps its prompt and writes a plan at the path the prompt names. */
function plantClaude(scratch: ScratchRepo, prompt: string): void {
  plantProgram(scratch, 'claude', [
    `cat > '${prompt}'`,
    `target=$(grep -o '[^\`[:space:]]*/PLAN-[^\`[:space:]]*\\.md' '${prompt}' | head -1)`,
    '[ -n "$target" ] || exit 3',
    'mkdir -p "$(dirname "$target")"',
    'printf \'# Plan\\n\\n```rafa:plan\\nstub: probe\\n```\\n\\n- [ ] Do the thing\\n\' > "$target"',
  ]);
}

/** A repository with its deferring worktree and its island; see the module note. */
function plantRepository(): Planted {
  const scratch = plantScratchRepo(tempBase, { project: false });
  const root = dirname(scratch.repo);
  const planted = {
    scratch,
    main: scratch.repo,
    beside: join(root, 'beside'),
    island: join(root, 'island'),
    prompt: join(root, 'prompt.md'),
    ghFolders: join(root, 'gh-folders.log'),
  };
  writeDismissed(scratch.home, NOTICE_IDS);
  plantGh(scratch, planted.ghFolders);
  plantClaude(scratch, planted.prompt);

  plantFile(planted.main, '.gitignore', '.rafa/\n');
  plantFile(planted.main, 'rafa.config.ts', 'export default {};\n');
  git(scratch, planted.main, 'add', '-A');
  git(scratch, planted.main, 'commit', '-q', '--no-verify', '-m', 'seed');
  for (const checkout of ['beside', 'island'] as const) {
    const dir = planted[checkout];
    git(scratch, planted.main, 'worktree', 'add', '-q', '-b', `feat/${checkout}`, dir);
    plantFile(dir, 'src/own.ts', 'export const own = 1;\n');
    plantFile(dir, 'docs/branch.md', specOf(checkout));
    git(scratch, dir, 'add', '-A');
    git(scratch, dir, 'commit', '-q', '--no-verify', '-m', `the branch of ${checkout}`);
  }

  for (const checkout of ['main', 'island'] as const) {
    plantProjectConfig(planted[checkout], `${projectConfigText()}roadmap:\n  issue: ${String(HOME_BOARD)}\n`);
    plantFile(planted[checkout], '.rafa/specs/feature.md', specOf(checkout));
  }
  return planted;
}

/** The text of the spec `checkout` holds. */
function specOf(checkout: Checkout): string {
  return `# Spec: a probe\n\nThe copy of ${checkout}.\n`;
}

/** Spawns `rafa plan create` from `checkout`, with no `progress.txt` read. */
function create(planted: Planted, checkout: Checkout, ...words: readonly string[]): CapturedRun {
  return runRafa(planted.scratch, planted[checkout], ['plan', 'create', ...words, '--no-progress']);
}

/** What check 4 prints of `src/own.ts` in a checkout that does not hold it. */
const OWN_FILE_ABSENT = 'new src/own.ts (line 5)';

/** The names of the files directly under `<checkout>/.rafa/<folder>`, none when it is absent. */
function filesUnder(planted: Planted, checkout: Checkout, folder: 'specs' | 'plans'): readonly string[] {
  const dir = join(planted[checkout], '.rafa', folder);
  return existsSync(dir)
    ? readdirSync(dir).sort()
    : [];
}

/** Expects the deferring worktree to have been left with no `.rafa/`. */
function expectNoState(planted: Planted): void {
  expect(existsSync(join(planted.beside, '.rafa'))).toBe(false);
}

/** Switches `checkout` to the other board. */
function switchAway(planted: Planted, checkout: Checkout): void {
  writePositionFile(planted[checkout], positionAt({ board: AWAY_BOARD, epic: null }));
}

/** Puts `checkout` away on a hop to {@link HOP_TARGET}, its home the default board. */
function hopAway(planted: Planted, checkout: Checkout): void {
  const home: Place = { board: HOME_BOARD, epic: null };
  const record: HopRecord = {
    kind: 'blocker',
    home,
    from: home,
    blocked: HOME_LINE,
    target: HOP_TARGET,
    targetEpic: 95,
    targetBoard: AWAY_BOARD,
    state: 'away',
    pullRequest: null,
    startedAt: '2026-12-25T10:00:00.000Z',
  };
  writePositionFile(planted[checkout], hop(positionAt(home), { board: AWAY_BOARD, epic: null }));
  writeHopRecord(planted[checkout], record);
}

/** The snapshot of issue `number`, by its file name. */
function snapshotOf(number: number): string {
  return `rafa-${String(number)}-issue-${String(number)}.md`;
}

describe('rafa plan create --spec and the state root', () => {
  it.each(['feature.md', '.rafa/specs/feature.md'])('reads %s of the main checkout from a deferring worktree', (typed) => {
    const planted = plantRepository();

    const run = create(planted, 'beside', `--spec=${typed}`);

    expectExit(run, 0, planted.scratch);
    expect(readFileSync(planted.prompt, 'utf8')).toContain('The copy of main.');
    expect(filesUnder(planted, 'main', 'plans')).toEqual(['PLAN-feature.md']);
    expectNoState(planted);
  }, RUN_TIMEOUT);

  it.each(['feature.md', '.rafa/specs/feature.md'])('reads %s of the island itself from an island', (typed) => {
    const planted = plantRepository();

    const run = create(planted, 'island', `--spec=${typed}`);

    expectExit(run, 0, planted.scratch);
    expect(readFileSync(planted.prompt, 'utf8')).toContain('The copy of island.');
    expect(filesUnder(planted, 'island', 'plans')).toEqual(['PLAN-feature.md']);
    expect(filesUnder(planted, 'main', 'plans')).toEqual([]);
  }, RUN_TIMEOUT);

  it('reads a spec outside .rafa/ from the worktree\'s own branch, named as it was typed', () => {
    const planted = plantRepository();

    const dry = create(planted, 'beside', '--spec=docs/branch.md', '--dry-run');
    const run = create(planted, 'beside', '--spec=docs/branch.md');

    expectExit(dry, 0, planted.scratch);
    expect(dry.stdout).toContain('would plan from docs/branch.md. ');
    expectExit(run, 0, planted.scratch);
    expect(readFileSync(planted.prompt, 'utf8')).toContain('The copy of beside.');
  }, RUN_TIMEOUT);

  it('names the main checkout\'s file from a deferring worktree, and the relative path from a main checkout and an island', () => {
    const planted = plantRepository();
    const line = (checkout: Checkout): string => {
      const run = create(planted, checkout, '--spec=feature.md', '--dry-run');
      expectExit(run, 0, planted.scratch);
      return run.stdout.trim();
    };

    expect(line('beside')).toBe(`🔎 --dry-run: would plan from ${planted.main}/.rafa/specs/feature.md. Nothing was written.`);
    expect(line('main')).toBe('🔎 --dry-run: would plan from .rafa/specs/feature.md. Nothing was written.');
    expect(line('island')).toBe(line('main'));
    expectNoState(planted);
  }, RUN_TIMEOUT);

  it('refuses a spec nobody holds from a deferring worktree, naming the main checkout\'s folder', () => {
    const planted = plantRepository();

    const run = create(planted, 'beside', '--spec=gone.md');

    expectExit(run, 1, planted.scratch);
    expect(run.stderr).toContain(`❌ Spec file not found: ${planted.beside}/gone.md, or ${planted.main}/.rafa/specs/gone.md`);
    expectNoState(planted);
  }, RUN_TIMEOUT);
});

describe('rafa plan create --issue and the state root', () => {
  it('saves and plans from the main checkout\'s copy in a deferring worktree, asking the board and checking references there', () => {
    const planted = plantRepository();

    const run = create(planted, 'beside', `--issue=${String(HOME_LINE)}`);

    expectExit(run, 0, planted.scratch);
    expect(run.stdout).not.toContain(OWN_FILE_ABSENT);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md', snapshotOf(HOME_LINE)]);
    expect(readFileSync(planted.prompt, 'utf8')).toContain(issueLine(HOME_LINE));
    expect(filesUnder(planted, 'main', 'plans')).toEqual([`PLAN-${snapshotOf(HOME_LINE)}`]);
    expect([...new Set(readFileSync(planted.ghFolders, 'utf8').trim()
      .split('\n'))]).toEqual([planted.beside]);
    expectNoState(planted);
  }, RUN_TIMEOUT);

  it('saves the same issue in the main checkout from there, whose checkout holds no src/own.ts, the control of the case above', () => {
    const planted = plantRepository();

    const run = create(planted, 'main', `--issue=${String(HOME_LINE)}`);

    expectExit(run, 0, planted.scratch);
    expect(run.stdout).toContain(OWN_FILE_ABSENT);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md', snapshotOf(HOME_LINE)]);
  }, RUN_TIMEOUT);

  it('saves and plans from the island\'s own copy in an island', () => {
    const planted = plantRepository();

    const run = create(planted, 'island', `--issue=${String(HOME_LINE)}`);

    expectExit(run, 0, planted.scratch);
    expect(filesUnder(planted, 'island', 'specs')).toEqual(['feature.md', snapshotOf(HOME_LINE)]);
    expect(filesUnder(planted, 'island', 'plans')).toEqual([`PLAN-${snapshotOf(HOME_LINE)}`]);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md']);
    expect(filesUnder(planted, 'main', 'plans')).toEqual([]);
  }, RUN_TIMEOUT);
});

describe('rafa plan create --next and the state root', () => {
  it('starts from the place the main checkout was switched to in a deferring worktree', () => {
    const planted = plantRepository();
    switchAway(planted, 'main');

    const run = create(planted, 'beside', '--next');

    expectExit(run, 0, planted.scratch);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md', snapshotOf(AWAY_LINE)]);
    expect(readFileSync(planted.prompt, 'utf8')).toContain(issueLine(AWAY_LINE));
    expectNoState(planted);
  }, RUN_TIMEOUT);

  it('follows the main checkout\'s hop under --roadmap in a deferring worktree', () => {
    const planted = plantRepository();
    hopAway(planted, 'main');

    const run = create(planted, 'beside', '--next', '--roadmap');

    expectExit(run, 0, planted.scratch);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md', snapshotOf(HOP_TARGET)]);
    expectNoState(planted);
  }, RUN_TIMEOUT);

  it('reads the island\'s own place and hop in an island, whatever the main checkout\'s are', () => {
    const planted = plantRepository();
    hopAway(planted, 'main');

    const unplaced = create(planted, 'island', '--next', '--roadmap');
    switchAway(planted, 'island');
    const placed = create(planted, 'island', '--next', '--roadmap');

    expectExit(unplaced, 0, planted.scratch);
    expectExit(placed, 0, planted.scratch);
    expect(filesUnder(planted, 'island', 'specs')).toEqual(['feature.md', snapshotOf(HOME_LINE), snapshotOf(AWAY_LINE)]);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md']);
  }, RUN_TIMEOUT);
});

describe('rafa plan needs and the state root', () => {
  it('reads the spec plan create would in a deferring worktree and in an island', () => {
    const planted = plantRepository();
    const heading = (checkout: Checkout, word: string): string | undefined => {
      const run = runRafa(planted.scratch, planted[checkout], ['plan', 'needs', word]);
      expectExit(run, 0, planted.scratch);
      return run.stdout.split('\n').find((line) => line.startsWith('Needs of spec'));
    };

    expect(heading('beside', '--spec=.rafa/specs/feature.md')).toStartWith('Needs of spec .rafa/specs/feature.md ');
    expect(heading('beside', `--issue=${String(AWAY_LINE)}`)).toStartWith(`Needs of spec .rafa/specs/${snapshotOf(AWAY_LINE)} `);
    expect(filesUnder(planted, 'main', 'specs')).toEqual(['feature.md', snapshotOf(AWAY_LINE)]);
    expect(heading('island', `--issue=${String(HOME_LINE)}`)).toStartWith(`Needs of spec .rafa/specs/${snapshotOf(HOME_LINE)} `);
    expect(filesUnder(planted, 'island', 'specs')).toEqual(['feature.md', snapshotOf(HOME_LINE)]);
    expectNoState(planted);
  }, RUN_TIMEOUT);
});
