/**
 * The loop's live lines, seen as a person sees them: the bundles are built
 * once into a scratch folder by `scripts/build/bundle.ts`, and the built
 * `rafa loop start` runs from there over a one-task project, with a
 * stand-in `claude` on its PATH. The stand-in prints ten lines over a
 * second, the odd ones on stdout and the even ones on stderr, and then
 * stays until a release file is there or it is interrupted. What it does
 * once released is the case's {@link Ending}.
 *
 *   - **A pseudo-terminal.** While the task runs there is one live row, its
 *     words those of `loop.task`, below the session's lines. However the
 *     task ends, done, held by its own report, a failed session or Ctrl+C,
 *     one settled row is left and no live one.
 *   - **A pipe.** The same run prints no line that only a terminal shows:
 *     no row a task's live line is settled with, and none that opens a
 *     check's.
 *
 * A row is read for the task's words and not for the spinner alone: closing
 * the terminal takes the spinner off a line that nothing settled and leaves
 * its words, so such a line still reads as the task's opening one.
 *
 * The project names one check, `checks.task`, so a run has a live
 * `loop.check` too: the suite baseline, and the task step of a done task. A
 * pipe shows their verdicts and not the rows that open them.
 *
 * Which of two rows Ctrl+C leaves is not held to: the session may end
 * before the loop's own SIGINT handler has run, which then reads it as a
 * failed session (#1864).
 */
import type { PtyRun } from '../../packages/terminal/test/pty.js';

import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { allRowsOf } from '../../packages/terminal/test/live-program.js';
import { runInPty } from '../../packages/terminal/test/pty.js';
import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { expectExit, plantProjectConfig } from './cli-capture.js';
import { maskTimes } from './loop-scratch.js';
import { hostToolDirs } from './stand-in-gh.js';

// The build and a whole loop run, both far above bun's 5 s.
setDefaultTimeout(90_000);

/** How long the loop gets to reach its task session, its preflight and baseline included. */
const SESSION_WAIT_MS = 60_000;

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Wide enough that no line of a run wraps. */
const COLUMNS = 1000;

/** The one task of the plan. A row about the task ends with these words, after a colon. */
const TASK = 'Count the Tomatoes';

/** The words of the task's live line while its session runs. */
const RUNNING_WORDS = `🔄 Executing task: ${TASK}`;

/** The row of that line, without its spinner. Every row here has its time as {@link rowsOf} shows it. */
const RUNNING = `[time] ${RUNNING_WORDS}`;

/** The row a done task's live line is settled with, which a pipe prints too. */
const DONE = `[time] ✅ Task done: ${TASK}`;

/** The rows that only a terminal settles a task's live line with. */
const HELD = `[time] ⛔ Task held by its own report: ${TASK}`;
const FAILED = `[time] ❌ Task session failed: ${TASK}`;
const INTERRUPTED = `[time] ⚠️  Task interrupted: ${TASK}`;

/** The loop's `error` line of a held task, on a terminal and into a pipe. */
const BLOCKED_BY_REPORT = `[time] ⛔ Task blocked by its own report: ${TASK}`;

/** What opens the live line of a check, on a terminal alone. */
const CHECK_OPENS = 'Running the ';

/** What the stand-in prints, in the order it prints it: stdout and stderr in turn. */
const SESSION_LINES: readonly string[] = Array.from({ length: 10 }, (_none, index) => {
  const stream = index % 2 === 0
    ? 'stdout'
    : 'stderr';
  return `session line ${index + 1}, ${stream}`;
});

const LAST_LINE = SESSION_LINES.at(-1) ?? '';

/** How the task's session ends once released. An `interrupted` one is never released. */
type Ending = 'done' | 'held' | 'failed' | 'interrupted';

/** The shell lines printing the report a session ends with, naming `status`. */
function reportLines(status: 'done' | 'blocked'): readonly string[] {
  const fence = '```';
  return [`${fence}rafa:report`, `status: ${status}`, 'feedback: "the stand-in answered"', 'findings: []', 'skills_used: []', 'blockers: []', 'out_of_scope_bugs: []', fence]
    .map((text) => `echo '${text}'`);
}

/** What the stand-in does after its ten lines, per ending. */
const ENDINGS: Readonly<Record<Ending, readonly string[]>> = {
  done: ['echo work >> work.txt', ...reportLines('done'), 'exit 0'],
  held: [...reportLines('blocked'), 'exit 0'],
  failed: ['exit 3'],
  // Reached only when the stand-in gives up on an interrupt that never came.
  interrupted: ['exit 0'],
};

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-loop-live-lines-')));
/** Where the bundles are built. */
const built = join(scratch, 'built', 'dist');

/** One project, its HOME and its stand-in `claude`. */
interface World {
  readonly repo: string;
  /** The task's session ends once this file is there. */
  readonly release: string;
  /** The environment a run over this project gets. */
  readonly env: Readonly<Record<string, string>>;
}

/** Runs `command` to its end with both streams piped, throwing unless it exits 0. */
function piped(command: readonly string[], cwd: string, env: Readonly<Record<string, string | undefined>>): void {
  const run = Bun.spawnSync([...command], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  expectExit({ exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() }, 0);
}

/**
 * Writes a stand-in `claude` in `bin`. Its first call is the task's session,
 * and every later one, the wrap-up's, ends at once. It gives up after a
 * minute, so a run that fails leaves none behind.
 */
function plantStandIn(dir: string, bin: string, release: string, ending: Ending): void {
  const called = join(dir, 'called');
  const printing = SESSION_LINES.flatMap((text, index) => [
    index % 2 === 0
      ? `echo '${text}'`
      : `echo '${text}' >&2`,
    'sleep 0.1',
  ]);
  const claude = join(bin, 'claude');
  writeFileSync(claude, [
    '#!/bin/sh',
    'trap "exit 130" INT',
    'while read -r _line; do :; done',
    `if [ -e '${called}' ]; then exit 0; fi`,
    `: > '${called}'`,
    ...printing,
    'tries=0',
    `while [ ! -e '${release}' ] && [ "$tries" -lt 1200 ]; do sleep 0.05; tries=$((tries + 1)); done`,
    ...ENDINGS[ending],
    '',
  ].join('\n'), 'utf8');
  chmodSync(claude, 0o755);
}

/** A project on a branch of its own with one open task and a passing test, and a HOME with both notices dismissed. */
function plantWorld(ending: Ending): World {
  const dir = mkdtempSync(join(scratch, `${ending}-`));
  const repo = join(dir, 'repo');
  const home = join(dir, 'home');
  const bin = join(dir, 'bin');
  const release = join(dir, 'release');
  for (const made of [repo, home, bin]) mkdirSync(made, { recursive: true });
  writeDismissed(home, NOTICE_IDS);
  plantStandIn(dir, bin, release, ending);

  const path = [bin, ...hostToolDirs(), dirname(process.execPath)].join(delimiter);
  if (Bun.which('claude', { PATH: path }) !== join(bin, 'claude')) {
    throw new Error('claude does not resolve to the stand-in');
  }
  const env = { TMPDIR: scratch, ...scratchHomeEnv(home), GIT_CONFIG_NOSYSTEM: '1', PATH: path };

  const git = (...words: string[]): void => piped(['git', ...words], repo, env);
  git('init', '--quiet');
  git('config', 'user.name', 'Rafa Loop');
  git('config', 'user.email', 'loop@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, '.gitignore'), '.plans/\n.rafa/\nprogress.txt\n', 'utf8');
  writeFileSync(join(repo, 'holds.test.ts'), 'import { expect, test } from \'bun:test\';\n\ntest(\'holds\', () => expect(1).toBe(1));\n', 'utf8');
  git('add', '-A');
  git('commit', '--quiet', '--no-verify', '-m', 'seed');
  git('checkout', '--quiet', '-b', 'feat/live-lines');
  plantProjectConfig(repo, 'pr:\n  provider: none\nchecks:\n  task: [affected]\n');
  mkdirSync(join(repo, '.plans'));
  writeFileSync(join(repo, '.plans', 'PLAN-live.md'), `# Plan: live\n\n- [ ] ${TASK}\n`, 'utf8');
  return { repo, release, env };
}

/** The built `rafa loop start` over the plan of a world. */
function loopStart(): readonly string[] {
  return [
    process.execPath, '--no-install', join(built, 'cli.js'), 'loop', 'start',
    '--plan=.plans/PLAN-live.md', '--no-ci-wait', '--no-hint', '--inject=full',
  ];
}

/** Starts the loop in `world`, in a terminal of its own, under a shell that writes down its exit code. */
function startInTerminal({ repo, env }: World): PtyRun {
  // `trap :` and not `trap ''`: an ignored signal would be ignored by rafa too.
  const shell = 'trap : INT; cd "$1" && shift || exit 9; "$@"; echo "rafa exit $?"';
  return runInPty(['sh', '-c', shell, 'sh', repo, ...loopStart()], { columns: COLUMNS, env });
}

/** Waits for the stand-in's last line, and then for the live line to be drawn again, so both are on the screen. */
async function sessionUnderLiveLine(run: PtyRun): Promise<void> {
  await run.until(LAST_LINE, SESSION_WAIT_MS);
  await run.untilWritten(RUNNING_WORDS, run.output().lastIndexOf(LAST_LINE));
}

/** Every row `run` left, with the time a row opens with, behind its spinner or not, as `[time]`. */
function rowsOf(run: PtyRun): readonly string[] {
  return allRowsOf(run).map((row) => row.replace(/^(\* )?\d{2}:\d{2}:\d{2} /u, '$1[time] '));
}

/** The rows with a spinner in front, which `allRowsOf` shows as `*`. */
function liveRows(rows: readonly string[]): readonly string[] {
  return rows.filter((row) => row.startsWith('* '));
}

/** The rows that name the task, in their order: its live or settled row, and the loop's own line about it. */
function taskRows(rows: readonly string[]): readonly string[] {
  return rows.filter((row) => row.endsWith(`: ${TASK}`));
}

/** Waits for the run to end, expects it ended well with no live row left, and answers every row it left. */
async function rowsLeft(run: PtyRun): Promise<readonly string[]> {
  expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);
  const rows = rowsOf(run);
  expect(rows).toContain('rafa exit 0');
  expect(liveRows(rows)).toEqual([]);
  // A check's opening words that nothing settled would stay as a row of their own.
  expect(rows.filter((row) => row.includes(CHECK_OPENS))).toEqual([]);
  expect(run.screen().cursorShown).toBe(true);
  return rows;
}

/** The task's line as the plan's tracker holds it once the run has ended. */
function trackerLines({ repo }: World): readonly string[] {
  return readFileSync(join(repo, '.plans', 'PLAN_TRACKER-live.md'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('- ['));
}

beforeAll(() => {
  piped([process.execPath, 'scripts/build/bundle.ts', '--out', built], ROOT, process.env);
  // What `bun run build` copies beside the bundles and a loop's task reads.
  cpSync(join(ROOT, 'src', 'PROMPT.md'), join(built, 'PROMPT.md'));
  cpSync(join(ROOT, 'src', 'bundled'), join(built, 'bundled'), { recursive: true });
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('the live line of a task on a terminal', () => {
  it('is one row below the session\'s lines while the task runs, and one settled line after', async () => {
    const world = plantWorld('done');
    await using run = startInTerminal(world);
    await sessionUnderLiveLine(run);
    const running = rowsOf(run);

    expect(liveRows(running)).toEqual([`* ${RUNNING}`]);
    expect(running.at(-1)).toBe(`* ${RUNNING}`);
    expect(taskRows(running)).toEqual([`* ${RUNNING}`]);
    // The two streams are two pipes, so each keeps its own order and neither is held to the other's.
    const above = running.slice(-1 - SESSION_LINES.length, -1);
    expect([...above].sort()).toEqual([...SESSION_LINES].sort());
    for (const stream of ['stdout', 'stderr']) {
      const ofStream = (rows: readonly string[]): string[] => rows.filter((row) => row.endsWith(stream));
      expect(ofStream(above)).toEqual(ofStream(SESSION_LINES));
    }

    writeFileSync(world.release, '', 'utf8');
    const rows = await rowsLeft(run);

    expect(taskRows(rows)).toEqual([DONE]);
    for (const line of SESSION_LINES) expect(rows.indexOf(line)).toBeLessThan(rows.indexOf(DONE));
    // Settled where the loop said it: a line left up until the close would stand below the commit's.
    expect(rows[rows.indexOf(DONE) + 1]).toStartWith('   Committed ');
    // The task step's check had a live line of its own, so finding none of its opening rows left says something.
    expect(run.output()).toContain(`${CHECK_OPENS}task step`);
    expect(trackerLines(world)).toEqual([`- [x] ${TASK}`]);
  });

  it.each([
    ['held by its own report', 'held', [HELD, BLOCKED_BY_REPORT]],
    ['whose session failed', 'failed', [FAILED]],
  ] as const)('leaves no live row for a task %s', async (_name, ending, left) => {
    const world = plantWorld(ending);
    await using run = startInTerminal(world);
    await sessionUnderLiveLine(run);
    expect(liveRows(rowsOf(run))).toEqual([`* ${RUNNING}`]);

    writeFileSync(world.release, '', 'utf8');
    const rows = await rowsLeft(run);

    expect(taskRows(rows)).toEqual([...left]);
    expect(rows).toEqual(expect.arrayContaining([...SESSION_LINES]));
    expect(trackerLines(world)).toEqual([`- [BLOCKED] ${TASK}`]);
  });

  it('leaves no live row for a task stopped with Ctrl+C', async () => {
    const world = plantWorld('interrupted');
    await using run = startInTerminal(world);
    await sessionUnderLiveLine(run);
    expect(liveRows(rowsOf(run))).toEqual([`* ${RUNNING}`]);

    run.write('\u0003');
    const rows = await rowsLeft(run);

    // Either of the two, once: see the module note.
    expect([[INTERRUPTED], [FAILED]]).toContainEqual([...taskRows(rows)]);
    expect(trackerLines(world)).toEqual([`- [BLOCKED] ${TASK}`]);
  });
});

describe('the same run into a pipe', () => {
  it.each([
    ['done', 'done', [RUNNING, DONE]],
    ['held by its own report', 'held', [RUNNING, BLOCKED_BY_REPORT]],
    ['whose session failed', 'failed', [RUNNING]],
  ] as const)('prints no terminal-only line for a task %s', (_name, ending, printed) => {
    const world = plantWorld(ending);
    writeFileSync(world.release, '', 'utf8');

    const run = Bun.spawnSync([...loopStart()], { cwd: world.repo, env: world.env, stdout: 'pipe', stderr: 'pipe' });
    const stdout = run.stdout.toString();
    const stderr = run.stderr.toString();
    expectExit({ exitCode: run.exitCode, stdout, stderr }, 0);
    // The warnings and errors are on stderr, so the order held to is each stream's own.
    const rows = maskTimes(`${stdout}\n${stderr}`).split('\n');

    expect(taskRows(rows)).toEqual([...printed]);
    expect(rows.filter((row) => row.includes(CHECK_OPENS))).toEqual([]);
    expect(rows).toEqual(expect.arrayContaining([...SESSION_LINES]));
    // Nothing drew: no cursor was moved and no colour set.
    expect(`${stdout}${stderr}`).not.toContain('\u001b');
  });
});
