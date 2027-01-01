/**
 * A Claude session beside a drawn terminal, seen as a person sees it: the
 * bundles are built into a scratch folder by `scripts/build/bundle.ts`, and
 * each program runs from there in a pseudo-terminal, with a stand-in
 * `claude` on its PATH. The stand-in prints ten lines over a second, the
 * odd ones on stdout and the even ones on stderr, and then stays until a
 * release file is there or it is interrupted.
 *
 *   - **A live line.** A small program, built beside the bundles so that it
 *     draws with their `terminal/`, opens the terminal, says a `live`
 *     message, runs a captured session and settles the line. The line is the
 *     program's own, so the case holds the session beside a live line and
 *     none of the loop's words.
 *   - **Ctrl+C.** The real `rafa loop start` over a one-task project, from
 *     the built `cli.js` with `--runtime` naming a copy of the same build
 *     under the scratch HOME, so a second rafa process runs the task and
 *     the first lends it the terminal. A shell that traps the interrupt
 *     reads the terminal's settings once rafa has ended.
 *
 * The stand-in writes down whether its stderr was a terminal. It is a pipe
 * only when rafa echoes the session above what it draws, so each case also
 * reads that the renderer did open: without it every line would still reach
 * the screen.
 */
import type { PtyRun } from '../../packages/terminal/test/pty.js';

import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { RUNTIME_SUBDIR } from '@open-tomato/rafa/core/runtime';
import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { allRowsOf } from '../../packages/terminal/test/live-program.js';
import { runInPty } from '../../packages/terminal/test/pty.js';
import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { expectExit, plantProjectConfig } from './cli-capture.js';
import { hostToolDirs } from './stand-in-gh.js';

// The build and a whole loop run, both far above bun's 5 s.
setDefaultTimeout(90_000);

/** How long the loop gets to reach its task session, its preflight and baseline included. */
const SESSION_WAIT_MS = 60_000;

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Wide enough that no line of a run wraps. */
const COLUMNS = 1000;

/** The version the runtime copy is planted as. */
const VERSION = '9.9.9';

/** What the live line says while the session runs, and what stays once it ended. */
const LIVE_WORDS = 'Running the session';
const SETTLED_WORDS = 'Session ended, exit 0';

/** What the stand-in prints, in the order it prints it: stdout and stderr in turn. */
const SESSION_LINES: readonly string[] = Array.from({ length: 10 }, (_none, index) => {
  const stream = index % 2 === 0
    ? 'stdout'
    : 'stderr';
  return `session line ${index + 1}, ${stream}`;
});

const LAST_LINE = SESSION_LINES.at(-1) ?? '';

/** The row a shell writes ahead of the terminal's settings. */
const SETTINGS_MARK = '--- terminal settings ---';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-loop-terminal-')));
/** Where the bundles are built. */
const built = join(scratch, 'built', 'dist');

/** The stand-in `claude` of one case, and the files it shares with it. */
interface StandIn {
  /** The directory holding `claude`, for the front of a PATH. */
  readonly bin: string;
  /** The stand-in ends once this file is there. */
  readonly release: string;
  /** `terminal` or `pipe`: what its stderr was. */
  readonly stderr: string;
  /** The command line of the process that spawned it. */
  readonly parent: string;
  /** One line per interrupt it was sent. */
  readonly signals: string;
}

/** The lines of the stand-in that print {@link SESSION_LINES}, a tenth of a second apart. */
function printingLines(): string[] {
  return SESSION_LINES.flatMap((text, index) => [
    index % 2 === 0
      ? `echo '${text}'`
      : `echo '${text}' >&2`,
    'sleep 0.1',
  ]);
}

/** Writes a stand-in `claude` under `dir`. It gives up after a minute, so a run that fails leaves none behind. */
function plantStandIn(dir: string): StandIn {
  const standIn: StandIn = {
    bin: join(dir, 'bin'),
    release: join(dir, 'release'),
    stderr: join(dir, 'stderr'),
    parent: join(dir, 'parent'),
    signals: join(dir, 'signals'),
  };
  mkdirSync(standIn.bin, { recursive: true });
  const claude = join(standIn.bin, 'claude');
  writeFileSync(claude, [
    '#!/bin/sh',
    `trap "echo INT >> '${standIn.signals}'; exit 130" INT`,
    'while read -r _line; do :; done',
    `if [ -t 2 ]; then echo terminal; else echo pipe; fi > '${standIn.stderr}'`,
    `ps -ww -o args= -p "$PPID" > '${standIn.parent}'`,
    ...printingLines(),
    'tries=0',
    `while [ ! -e '${standIn.release}' ] && [ "$tries" -lt 1200 ]; do sleep 0.05; tries=$((tries + 1)); done`,
    'exit 0',
    '',
  ].join('\n'), 'utf8');
  chmodSync(claude, 0o755);
  return standIn;
}

/** What a run's environment holds: the scratch HOME, and a PATH with the stand-in first and then this bun. */
function scratchEnv(home: string, standIn: StandIn): Readonly<Record<string, string>> {
  const path = [standIn.bin, ...hostToolDirs(), dirname(process.execPath)].join(delimiter);
  if (Bun.which('claude', { PATH: path }) !== join(standIn.bin, 'claude')) {
    throw new Error('claude does not resolve to the stand-in');
  }
  return { TMPDIR: scratch, ...scratchHomeEnv(home), GIT_CONFIG_NOSYSTEM: '1', PATH: path };
}

/** Runs `command` to its end with both streams piped, throwing unless it exits 0. */
function piped(command: readonly string[], cwd: string, env: Readonly<Record<string, string | undefined>>): void {
  const run = Bun.spawnSync([...command], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  expectExit({ exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() }, 0);
}

/** The program of the live-line case, importing the checkout's source by its path. */
function liveProgram(): string {
  const from = (path: string): string => JSON.stringify(join(ROOT, path));
  return `
import { openTerminal } from ${from('src/cli/render/open-terminal.ts')};
import { runInTerminal } from ${from('src/cli/render/run-in-terminal.ts')};
import { spawnClaudeCaptured } from ${from('packages/rafa/src/core/loop/claude.ts')};
import { createTextOutput, sayTo } from ${from('packages/rafa/src/core/output/index.ts')};

const message = (summary, rest) => ({ name: 'test.session', data: {}, summary, live: 'session', ...rest });
const base = { outputMode: 'text', env: process.env, verbosity: 1, output: createTextOutput({ verbosity: 1, stream: process.stdout }) };
const input = { open: openTerminal, base, project: null, stdout: process.stdout, stderr: process.stderr };

await runInTerminal(input, async ({ output }) => {
  sayTo(output, message(${JSON.stringify(LIVE_WORDS)}));
  const { exitCode } = await spawnClaudeCaptured([], 'Print ten lines.');
  sayTo(output, message('Session ended, exit ' + exitCode, { settled: true }));
});
`;
}

/** Builds {@link liveProgram} beside the bundles, so the renderer it loads is theirs. */
function buildLiveProgram(): string {
  const entry = join(scratch, 'program', 'live.ts');
  const program = join(built, 'live.js');
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, liveProgram(), 'utf8');
  piped([process.execPath, 'build', entry, '--target=bun', `--outfile=${program}`], ROOT, process.env);
  return program;
}

/** A project on a branch of its own with one open task, and a HOME with both notices dismissed and the build as a runtime. */
function plantLoopWorld(dir: string): { readonly repo: string; readonly home: string; readonly runtime: string } {
  const repo = join(dir, 'repo');
  const home = join(dir, 'home');
  const runtime = join(home, RUNTIME_SUBDIR, VERSION);
  for (const made of [repo, home]) mkdirSync(made, { recursive: true });
  writeDismissed(home, NOTICE_IDS);
  cpSync(built, runtime, { recursive: true });

  const env = { ...process.env, TMPDIR: scratch, ...scratchHomeEnv(home), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...words: string[]): void => piped(['git', ...words], repo, env);
  git('init', '--quiet');
  git('config', 'user.name', 'Rafa Loop');
  git('config', 'user.email', 'loop@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, '.gitignore'), '.plans/\n.rafa/\nprogress.txt\n', 'utf8');
  git('add', '-A');
  git('commit', '--quiet', '--no-verify', '-m', 'seed');
  git('checkout', '--quiet', '-b', 'feat/terminal');
  plantProjectConfig(repo, 'pr:\n  provider: none\n');
  mkdirSync(join(repo, '.plans'));
  writeFileSync(join(repo, '.plans', 'PLAN-terminal.md'), '# Plan: terminal\n\n- [ ] A task the stand-in never ends\n', 'utf8');
  return { repo, home, runtime };
}

/** Waits for the stand-in's last line, and then for the live line to be drawn again, so both are on the screen. */
async function lastLineAboveLiveLine(run: PtyRun): Promise<void> {
  await run.until(LAST_LINE, SESSION_WAIT_MS);
  await run.untilWritten(LIVE_WORDS, run.output().lastIndexOf(LAST_LINE));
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

describe('a captured session under a live line', () => {
  it('leaves its ten lines above the one live line, and one settled line in its place', async () => {
    const dir = join(scratch, 'live');
    const home = join(dir, 'home');
    mkdirSync(home, { recursive: true });
    const standIn = plantStandIn(dir);
    const program = buildLiveProgram();

    await using run = runInPty([process.execPath, '--no-install', program], {
      columns: COLUMNS,
      env: scratchEnv(home, standIn),
    });
    await lastLineAboveLiveLine(run);
    const running = allRowsOf(run);

    // `allRowsOf` shows the spinner's frame as `*`. The two streams are two
    // pipes, so each keeps its own order and neither is held to the other's.
    expect(running.slice(-1)).toEqual([`* ${LIVE_WORDS}`]);
    expect([...running.slice(0, -1)].sort()).toEqual([...SESSION_LINES].sort());
    for (const stream of ['stdout', 'stderr']) {
      const ofStream = (rows: readonly string[]): string[] => rows.filter((row) => row.endsWith(stream));
      expect(ofStream(running)).toEqual(ofStream(SESSION_LINES));
    }
    expect(readFileSync(standIn.stderr, 'utf8')).toBe('pipe\n');

    writeFileSync(standIn.release, '', 'utf8');
    expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);

    expect(allRowsOf(run)).toEqual([...running.slice(0, -1), SETTLED_WORDS]);
    expect(run.screen().cursorShown).toBe(true);
  });
});

describe('Ctrl+C typed while a rafa loop start task runs', () => {
  it('marks the task blocked, reaches the session and leaves the terminal echoing', async () => {
    const dir = join(scratch, 'loop');
    const standIn = plantStandIn(dir);
    const { repo, home, runtime } = plantLoopWorld(dir);
    // `trap :` and not `trap ''`: an ignored signal would be ignored by rafa too.
    const shell = `trap : INT; cd "$1" && shift || exit 9; "$@"; echo "rafa exit $?"; echo '${SETTINGS_MARK}'; stty -a`;
    const loopStart = [
      process.execPath, '--no-install', join(built, 'cli.js'), 'loop', 'start', `--runtime=${VERSION}`,
      '--plan=.plans/PLAN-terminal.md', '--no-ci-wait', '--no-hint', '--inject=full',
    ];

    await using run = runInPty(['sh', '-c', shell, 'sh', repo, ...loopStart], {
      columns: COLUMNS,
      env: scratchEnv(home, standIn),
    });
    await run.until(LAST_LINE, SESSION_WAIT_MS);
    expect(existsSync(standIn.signals)).toBe(false);

    run.write('\u0003');
    expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);
    const rows = allRowsOf(run);

    // A second rafa process ran the session, and drew: it piped the stderr.
    expect(readFileSync(standIn.parent, 'utf8')).toContain(join(runtime, 'cli.js'));
    expect(readFileSync(standIn.stderr, 'utf8')).toBe('pipe\n');
    expect(rows).toEqual(expect.arrayContaining([...SESSION_LINES]));
    // The loop's words are not held to. The session may end before the loop's
    // own SIGINT handler has run, which then reads it as a failed session
    // (`src/start.ts`). Either way the task is blocked and rafa exits 0.
    expect(rows).toContain('rafa exit 0');

    // The terminal and the loop each send the signal, so it may arrive twice.
    const signals = readFileSync(standIn.signals, 'utf8')
      .trim()
      .split('\n');
    expect(new Set(signals)).toEqual(new Set(['INT']));

    const tracker = readFileSync(join(repo, '.plans', 'PLAN_TRACKER-terminal.md'), 'utf8');
    expect(tracker.split('\n').filter((line) => line.startsWith('- ['))).toEqual(['- [BLOCKED] A task the stand-in never ends']);

    expect(rows).toContain(SETTINGS_MARK);
    const settings = rows.slice(rows.indexOf(SETTINGS_MARK) + 1).flatMap((row) => row.split(/[ ;]+/));
    expect(settings).toEqual(expect.arrayContaining(['echo', 'icanon', 'isig']));
    expect(settings).not.toContain('-echo');
  });
});
