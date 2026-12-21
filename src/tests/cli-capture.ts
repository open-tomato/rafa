/**
 * A command line run, and what it wrote, for the tests of a command:
 * dispatched in-process over a registry a case builds, or spawned as
 * `bun src/rafa.ts` in a scratch git repository.
 *
 * In-process, the invocation gets streams, an environment and a clock of
 * its own, so a case reads exactly what that invocation wrote and no
 * `RAFA_OUTPUT` the suite runs under reaches it. It runs inside a project
 * of its own: a temporary directory holding the `.rafa/config.yaml`
 * `rafa init` writes, beside an empty home, both removed once it answers.
 * So a command needing a project finds one, and no walk reaches the
 * suite's working directory or the real home. A case reading what a
 * command left in its project plants one with {@link plantProject} under
 * a directory the case owns, and dispatches from its root with
 * {@link dispatchInProject}, which removes nothing.
 *
 * Spawned, the child runs under a scratch repository whose HOME, `bin/`
 * directory and call log sit beside it in a temporary directory, never
 * the real home. Its environment holds a PATH of that `bin/` directory
 * then git's own and the system tools' (`/usr/bin`, `/bin`), the
 * scratch HOME with the bun cache variables that keep bun from writing
 * under it (`./scratch-home-env.ts`), `RAFA_TEST=1` and the suite's
 * `TMPDIR` for the effort store's test guard, and nothing else but what the case names. What the case names outranks all of it
 * but the PATH, so a case naming its own `TMPDIR` is the one whose
 * `TMPDIR` the child reads. So `claude` resolves to the stand-in
 * {@link plantStandInClaude} writes there, or to nothing: {@link runRafa}
 * refuses to spawn when it resolves anywhere else.
 *
 * {@link plantScratchRepo} makes the scratch repository a project with
 * {@link plantProjectConfig}, as every spawn of a command needing a
 * project must: outside one the dispatcher refuses it with the
 * `rafa init` hint (`src/cli/dispatch.ts`). A case running `init`, the
 * command that makes a project, asks for none.
 */
import type { SubjectSpec } from '@open-tomato/rafa/cli/registry';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { CliEvent, CliEventNamed } from '@open-tomato/rafa/ports';

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { configFilePath } from '@open-tomato/rafa/core/config';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';
import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { dispatch } from '../cli/dispatch.js';
import { projectConfigText } from '../project/scaffold.js';

import { builtPath, hostToolDirs, plantGitOnlyDir } from './stand-in-gh.js';

/** The CLI entry a spawned run executes. */
const RAFA_ENTRY = fileURLToPath(new URL('../rafa.ts', import.meta.url));

/** How long a spawned run may take before it is killed. */
const KILL_AFTER_MS = 30_000;

/** What one run wrote, and how it ended. */
export interface CapturedRun {
  /** Null when a spawned run was killed. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** A stream collecting what is written to it. */
function memoryStream(): { stream: OutputStream; text: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write: (chunk) => {
        chunks.push(chunk);
        return true;
      },
    },
    text: () => chunks.join(''),
  };
}

/**
 * Makes `root` a rafa project: writes `.rafa/config.yaml` under it, the
 * file `rafa init` writes unless `text` says otherwise. Answers the file.
 */
export function plantProjectConfig(root: string, text: string = projectConfigText()): string {
  const file = configFilePath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
  return file;
}

/** A project a case planted: its root, holding `.rafa/config.yaml`, beside an empty home. */
export interface PlantedProject {
  /** The project root, holding `.rafa/config.yaml`. */
  readonly root: string;
  /** The home the dispatcher's walk passes over, empty. */
  readonly home: string;
}

/**
 * Plants a project under `scope`, a directory that exists: `project/`
 * holding {@link plantProjectConfig}'s file, written with `text` unless
 * it is left out, and an empty `home/` beside it. Answers both paths.
 */
export function plantProject(scope: string, text: string = projectConfigText()): PlantedProject {
  const root = join(scope, 'project');
  const home = join(scope, 'home');
  plantProjectConfig(root, text);
  mkdirSync(home);
  return { root, home };
}

/**
 * Dispatches `words` in-process over a registry of `subjects` and
 * `commands` from the root of `project`, with streams, a clock and the
 * environment `env` of its own. Nothing is removed afterwards; see the
 * module note.
 */
export async function dispatchInProject(
  words: readonly string[],
  subjects: readonly SubjectSpec[],
  commands: readonly RafaCommand[],
  project: PlantedProject,
  env: Readonly<Record<string, string>> = {},
): Promise<CapturedRun> {
  const stdout = memoryStream();
  const stderr = memoryStream();
  const { exitCode } = await dispatch(words, {
    registry: createCommandRegistry({ subjects, commands }),
    env,
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => new Date('2026-09-15T12:00:00.000Z'),
    cwd: project.root,
    home: project.home,
  });
  return { exitCode, stdout: stdout.text(), stderr: stderr.text() };
}

/**
 * Dispatches `words` in-process over a registry of `subjects` and
 * `commands`, with streams, a clock and the environment `env` of its own,
 * inside a temporary project of its own, removed once it answers; see the
 * module note.
 */
export async function dispatchCaptured(
  words: readonly string[],
  subjects: readonly SubjectSpec[],
  commands: readonly RafaCommand[],
  env: Readonly<Record<string, string>> = {},
): Promise<CapturedRun> {
  const scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-dispatch-captured-')));
  try {
    return await dispatchInProject(words, subjects, commands, plantProject(scope), env);
  } finally {
    rmSync(scope, { recursive: true, force: true });
  }
}

/** Every line of a json-mode stdout, parsed. Throws on a line that is no JSON. */
export function eventsOf(stdout: string): CliEvent[] {
  return stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as CliEvent);
}

/** A scratch repository, and the directories beside it a spawned run reads. */
export interface ScratchRepo {
  /** The git repository, its path resolved through every link, as git answers its root. */
  readonly repo: string;
  /** The HOME a spawned run gets. */
  readonly home: string;
  /** The directory first on the PATH a spawned run gets. */
  readonly bin: string;
  /** The file a stand-in `claude` appends one line to per call. */
  readonly callLog: string;
  /** The PATH a spawned run gets: `bin`, then git's own directory and the system tool directories, or a directory holding only a link to git under `gitOnlyPath`. */
  readonly path: string;
}

/** What {@link plantScratchRepo} plants beyond the repository. */
export interface ScratchOptions {
  /** Whether the repository is a project, holding {@link plantProjectConfig}'s file. Defaults to true. */
  readonly project?: boolean;
  /**
   * Whether the PATH takes a directory holding only a link to git, so no
   * host `gh` can resolve on it. Defaults to false: git's own directory
   * then `/usr/bin` and `/bin` ({@link hostToolDirs}), which a stand-in
   * script leans on for `cat` and the like.
   */
  readonly gitOnlyPath?: boolean;
  /**
   * Whether the repository tracks a `rafa.config.ts`, committed in one
   * commit, so a linked worktree of it checks the module config out.
   * Defaults to false: the repository then holds no commit.
   */
  readonly trackedConfig?: boolean;
}

/** The module config {@link ScratchOptions.trackedConfig} commits. */
const TRACKED_CONFIG_TEXT = 'import { defineConfig } from \'@open-tomato/rafa/config\';\nexport default defineConfig([{}]);\n';

/**
 * Plants a git repository with no commit under a fresh directory in
 * `base`, with its HOME and `bin/` beside it, and makes it a project
 * unless `options` says otherwise; see the module note.
 */
export function plantScratchRepo(base: string, options: ScratchOptions = {}): ScratchRepo {
  const root = realpathSync(mkdtempSync(join(base, 'scratch-')));
  const repo = join(root, 'repo');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  for (const dir of [repo, home, bin]) mkdirSync(dir, { recursive: true });

  execFileSync('git', ['init', '-q', '.'], {
    cwd: repo,
    stdio: 'pipe',
    env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
  });
  if (options.project !== false) plantProjectConfig(repo);
  if (options.trackedConfig === true) commitTrackedConfig(repo, home);

  return {
    repo,
    home,
    bin,
    callLog: join(root, 'calls.log'),
    path: options.gitOnlyPath === true
      ? builtPath(bin, plantGitOnlyDir(root))
      : builtPath(bin, ...hostToolDirs()),
  };
}

/** Commits a `rafa.config.ts` at the root of `repo`, under `home`'s isolated git environment. */
function commitTrackedConfig(repo: string, home: string): void {
  writeFileSync(join(repo, 'rafa.config.ts'), TRACKED_CONFIG_TEXT, 'utf8');
  const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() };
  execFileSync('git', ['add', 'rafa.config.ts'], { cwd: repo, stdio: 'pipe', env });
  execFileSync('git', ['commit', '-q', '-m', 'track rafa.config.ts'], { cwd: repo, stdio: 'pipe', env });
}

/** Writes a stand-in `claude` into the scratch `bin/`, which reads its stdin, logs the call and exits 0. */
export function plantStandInClaude(scratch: ScratchRepo): string {
  const claude = join(scratch.bin, 'claude');
  writeFileSync(claude, [
    '#!/bin/sh',
    'while read -r _line; do :; done',
    `echo called >> '${scratch.callLog}'`,
    'exit 0',
    '',
  ].join('\n'), 'utf8');
  chmodSync(claude, 0o755);
  return claude;
}

/** Refuses a scratch whose PATH resolves `claude` anywhere but to its stand-in or to nothing. */
function refuseForeignClaude(scratch: ScratchRepo): void {
  const resolved = Bun.which('claude', { PATH: scratch.path });
  if (resolved !== null && resolved !== join(scratch.bin, 'claude')) {
    throw new Error(`claude resolves to ${resolved}, not to the stand-in or to nothing`);
  }
}

/**
 * The environment a spawned run gets, in this order: `RAFA_TEST=1` and
 * the suite's `TMPDIR` first, then {@link scratchHomeEnv} for the scratch
 * HOME, then the variables `env` names, then the scratch PATH last. So a
 * case naming no `TMPDIR` hands its child this process's `tmpdir()`, a
 * case naming one (or `RAFA_TEST`, or a variable `scratchHomeEnv` sets)
 * wins, and no case moves the PATH {@link refuseForeignClaude} checked.
 * Exported for the case that spawns a child under it; see {@link runRafa}.
 */
export function spawnedEnv(scratch: ScratchRepo, env: Readonly<Record<string, string>>): Record<string, string> {
  return { RAFA_TEST: '1', TMPDIR: tmpdir(), ...scratchHomeEnv(scratch.home), ...env, PATH: scratch.path };
}

/**
 * Spawns `bun src/rafa.ts` with `words` in `cwd`, under the scratch PATH
 * and HOME and the variables `env` names; see the module note.
 *
 * The child also gets `RAFA_TEST=1`, which makes it a test process to
 * the effort store's test guard (`packages/rafa/src/effort/store/location.ts`), and
 * this suite's temporary directory as `TMPDIR`, so the guard judges its
 * opens by the directory the scratch project was built under. A case
 * naming either in `env` overrides it, as it overrides the scratch HOME
 * variables; the scratch PATH comes last, and no case overrides it
 * ({@link spawnedEnv}).
 */
export function runRafa(
  scratch: ScratchRepo,
  cwd: string,
  words: readonly string[],
  env: Readonly<Record<string, string>> = {},
): CapturedRun {
  refuseForeignClaude(scratch);
  const run = Bun.spawnSync([process.execPath, RAFA_ENTRY, ...words], {
    cwd,
    env: spawnedEnv(scratch, env),
    timeout: KILL_AFTER_MS,
  });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** A spawned run still going: its pid to signal, and what it answers once it ends. */
export interface RunningRafa {
  /** The child's pid, for a case that signals it. */
  readonly pid: number;
  /** Resolves once the child has ended; exit code null when a signal ended it. */
  readonly result: Promise<CapturedRun>;
}

/**
 * Spawns what {@link runRafa} spawns, under the same PATH, HOME and
 * environment, without waiting: a case that signals the child while it
 * runs reads {@link RunningRafa.result} afterwards. No timeout is
 * applied here; a case bounds its own waits and kills the child it gave
 * up on.
 */
export function startRafa(
  scratch: ScratchRepo,
  cwd: string,
  words: readonly string[],
  env: Readonly<Record<string, string>> = {},
): RunningRafa {
  refuseForeignClaude(scratch);
  const child = Bun.spawn([process.execPath, RAFA_ENTRY, ...words], {
    cwd,
    env: spawnedEnv(scratch, env),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const result = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    .then(([stdout, stderr, exitCode]) => ({ exitCode: child.signalCode === null
      ? exitCode
      : null, stdout, stderr }));
  return { pid: child.pid, result };
}

/** How many lines of each stream {@link describeRun} keeps: the last ones, where a failure is told. */
export const RUN_TAIL_LINES = 80;

/**
 * The scratch paths a failure names beside the run: a {@link ScratchRepo},
 * or any paths a case names itself.
 */
export type ScratchPaths = ScratchRepo | Readonly<Record<string, string>>;

/**
 * The last {@link RUN_TAIL_LINES} lines of one stream under a heading
 * naming it, with a line saying how many earlier lines were cut when any
 * were. A trailing newline ends the last line and opens none.
 */
function streamTail(name: string, text: string): string[] {
  if (text === '') return [`${name}: (empty)`];
  const lines = text.replace(/\n$/, '').split('\n');
  const cut = Math.max(0, lines.length - RUN_TAIL_LINES);
  return [
    `${name}:`,
    ...(cut > 0
      ? [`[${cut} earlier lines cut]`]
      : []),
    ...lines.slice(cut),
  ];
}

/**
 * What a spawned or in-process run did, as text a failing case attaches
 * to its message: the exit code, the last {@link RUN_TAIL_LINES} lines of
 * stderr and of stdout, each cut on its own, then each path `scratch`
 * names. {@link expectExit} and {@link expectEvent} fail with it; a case
 * asserting something else passes it as its own message.
 */
export function describeRun(run: CapturedRun, scratch?: ScratchPaths): string {
  const exit = run.exitCode === null
    ? 'killed (no exit code)'
    : String(run.exitCode);
  const paths = scratch === undefined
    ? []
    : ['scratch:', ...Object.entries(scratch).map(([key, value]) => `  ${key}: ${String(value)}`)];
  return [`exit code: ${exit}`, ...streamTail('stderr', run.stderr), ...streamTail('stdout', run.stdout), ...paths].join('\n');
}

/**
 * Passes silently when `run` exited with `code`; otherwise throws an
 * `Error` naming both codes, with {@link describeRun}'s text below.
 */
export function expectExit(run: CapturedRun, code: number, scratch?: ScratchPaths): void {
  if (run.exitCode === code) return;
  throw new Error(`expected exit code ${code}, got ${String(run.exitCode)}\n${describeRun(run, scratch)}`);
}

/**
 * Answers the first named event (`type: 'event'`) called `name` on the
 * run's json stdout, read with {@link eventsOf}. Throws an `Error` with
 * {@link describeRun}'s text below when no such event is there, or when
 * a stdout line is no JSON; passes silently otherwise.
 */
export function expectEvent(run: CapturedRun, name: string, scratch?: ScratchPaths): CliEventNamed {
  let events: CliEvent[];
  try {
    events = eventsOf(run.stdout);
  } catch (error) {
    throw new Error(`expected event ${name}, but stdout is not json events (${String(error)})\n${describeRun(run, scratch)}`);
  }
  const found = events.find((event): event is CliEventNamed => event.type === 'event' && event.name === name);
  if (found !== undefined) return found;
  throw new Error(`expected event ${name}, found none\n${describeRun(run, scratch)}`);
}
