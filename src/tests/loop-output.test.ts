/**
 * `rafa loop start` writing through the active output, and refusing by
 * throwing `CommandExit` for the dispatcher to end the invocation with.
 *
 * ## The source cases
 *
 * `src/start.ts`, `packages/rafa-run/src/start/run-config.ts`, `packages/rafa-run/src/start/run-setup.ts`,
 * `packages/rafa-run/src/start/session.ts`, `packages/rafa-run/src/start/pause.ts`,
 * `packages/rafa-run/src/start/preflight.ts`, `packages/rafa/src/preflight/run.ts`, `packages/rafa-run/src/start/commit.ts`,
 * `packages/rafa-run/src/start/wrap-up.ts`, `packages/rafa-run/src/start/wrap-up-run.ts`, `packages/rafa-run/src/start/dispatch.ts`,
 * `packages/rafa-run/src/start/triage.ts`, `packages/rafa-run/src/start/release-stage.ts`,
 * `packages/rafa-run/src/start/retry-budget.ts`, `packages/rafa-run/src/start/continue-run.ts`,
 * `packages/rafa-run/src/start/forced-draft.ts`,
 * `packages/rafa-board/src/adapters/tracker/resolve.ts`,
 * `packages/rafa-board/src/adapters/tracker/local.ts`,
 * `packages/rafa-run/src/start/pr-lifecycle.ts`, `packages/rafa/src/core/loop/claude.ts` and
 * `src/utils/schedule.ts` hold no `console` member and no `process.exit`
 * in their code, and each calls `activeOutput()`, or `activeLogger()`,
 * whose console logger writes through the active output. Each is parsed with
 * TypeScript and walked by `source-uses.ts`, so a comment or a string
 * naming either is no reading. The control walks a planted source holding
 * each in code, in a comment and in a string.
 *
 * ## The release lines
 *
 * A run that reaches its wrap-up now runs the release around that
 * session (`packages/rafa-run/src/start/wrap-up-run.ts`), and no scratch repository here carries a
 * `package.json` or a `CHANGELOG.md`, so every such run writes the
 * three lines of {@link NO_RELEASE_PREPARED}, {@link
 * NO_RELEASE_REPORTED} and {@link NO_RELEASE_BODY}: step 1 saying it
 * prepared nothing, step 3 repeating that sentence, and the reason it
 * reached no pull request body. They are asserted in the positions they
 * are written in — the first BEFORE the session's own bytes and the
 * other two after — so a release run on the wrong side of that session
 * fails these cases.
 *
 * ## The command cases
 *
 * `start()` takes its root from the project the dispatcher resolves and
 * spawns `claude` off PATH, so it is run as `bun src/rafa.ts loop start`
 * in a scratch repository holding `.rafa/config.yaml`, with a
 * HOME of its own, under a PATH holding a stand-in `claude` and git's own
 * directory, in an environment holding nothing else but `RAFA_OUTPUT` for
 * json mode. Each run first asserts that `claude` resolves to the
 * stand-in. The stand-in drains its prompt with the shell's own `read`,
 * notes the call outside the repository, writes the stdout its planting
 * names with `/bin/cat`, and exits with the code its planting names.
 *
 *   - **The three refusals**: an unusable config, a plan file that does
 *     not exist and the `main` branch. The `main` case is spawned with no
 *     terminal on standard input and no `--create-branch`, so the branch
 *     offer ahead of the guard stands aside (`start/branch.ts`) and the
 *     guard refuses as it always did, its text now naming the flag that
 *     would have made the branch. A fourth case passes that flag and
 *     reads the OFFER's own refusal instead, which is how the wiring
 *     ahead of the guard is measured from outside: no scratch repository
 *     here has an `origin`, so the fetch the create route opens with
 *     fails, and the two lines that refusal opens with are matched while
 *     what git said about the missing remote is not. In text mode each
 *     of the three writes its
 *     refusal to stderr as one message and nothing to stdout, the bytes
 *     the loop printed through `console.error` line by line before it
 *     threw instead. In json mode stdout holds the start event and one
 *     terminal result carrying the refusal. None reaches the stand-in,
 *     which the run with no open task shows being reached.
 *   - **A run with no open task**, on a plan branch with no type prefix
 *     and over a plan holding a block never closed: every line the loop,
 *     `run-config.ts` and `wrap-up.ts` write, in order, as `log` events
 *     of their levels in json mode, each line NDJSON. In text mode the
 *     `info` lines are written as `console.log` wrote them, and each
 *     warning as the `text` adapter writes one: on stdout, after
 *     `warn: `, where `console.warn` wrote it bare on stderr.
 *   - **A failed session**, whose stand-in writes a blank line and a last
 *     line with no newline: every line NDJSON, from the task's one `step`
 *     event to the result. The step comes ahead of the line announcing the
 *     task, each line of the session's stdout is an `info` event, the
 *     failure is the run's one error event, and the missing report is
 *     warned about after it. The run ends by its return, as a success
 *     with exit code 0.
 *   - **A run whose task and wrap-up sessions both write that stdout**: in
 *     json mode the same step, and the session lines twice, once through
 *     the task session's tee and once through the wrap-up's, which spawns
 *     through `runClaudeCaptured`. In text mode there is no step line and no
 *     event, and the bytes of both sessions come out as they were written,
 *     the last line running into the loop's next one. Its stand-in also
 *     writes a tracked file per call ({@link Planting.claudeWork}), so the
 *     task commits and is ticked: a session that leaves NEITHER a report
 *     NOR a commit is held instead, and the run would stop there
 *     (`start/commit.ts`). The commit is what the report absence is
 *     paired with here, so the missing-report warning still reads.
 *
 * Both session cases run under `--inject=full`, so no injection fallback
 * warning sits among the lines they read.
 *
 * ## The preserved line
 *
 * A wrap-up session that exits 0 under the `gh` provider ends with a
 * line read from a lookup of the branch's open pull request made after
 * it (`start/wrap-up.ts`). No scratch repository has an `origin`, so
 * every spawned run above resolves to `pr.provider: none` and reads the
 * line that names that provider, with no lookup made. Both `gh` readings
 * are pinned by calling `preserveProgress` in-process over a scratch
 * checkout under `gh`, with its lookup and spawner answered through its
 * seams: the no-pull-request case first, then a lookup answering a
 * number only after the session ended, so a line built from the lookup
 * made BEFORE it would fail. A failed session is the control: it prints
 * neither line and makes no second lookup.
 *
 * ## Readings
 *
 * A probe over the same plantings, spawning `loop start` in both modes,
 * ran on 2026-09-14 before this change at `c3a5a6d` and after it. The
 * text-mode stdout and stderr of all three refusals came out
 * byte-identical. In json mode each refusal went from the start event
 * alone, with the refusal on stderr, to the start event and the terminal
 * result, with stderr empty. The info lines of a run with no open task
 * came out as before, and its warnings moved from stderr to stdout after
 * `warn: `.
 *
 * Twelve mutations of the four modules were driven the same day, each
 * against the suites reading the line it changed, each file restored
 * sha256-identical and the six suites green before and after, and every
 * one reddened at least one case: a refused commit or a failed task
 * written at `warn`; a branch warning or the plan issues header written
 * at `info`; the done line, the tracker line or the wrap-up line back on
 * `console.log`; the config warnings left to `console.warn`; the config
 * refusal thrown with no message; the plan-not-found message changed; the
 * branch refusal thrown with exit code 2; and an interrupted task exiting
 * 1, which reddened the interrupt case of `task-report.test.ts` alone.
 *
 * The session cases came with `start/dispatch.ts`, `start/pr-lifecycle.ts`,
 * `core/loop/claude.ts` and `utils/schedule.ts` joining the scan. Twenty
 * mutations of those modules, the dispatcher and `active.ts` were driven
 * on 2026-09-15, one run each over ten suites, with 228 pass before and
 * after and every file restored sha256-identical. These cases reddened
 * under each leg reaching `loop start`'s stream:
 *   - the step never emitted, or named otherwise: both json cases;
 *   - the step emitted in text mode too: the text case alone;
 *   - the tee's mode inverted: all three session cases;
 *   - a last line left unflushed, blank lines dropped, or bytes written in
 *     json mode as well: both json cases;
 *   - `spawnClaude` never piping in json mode: the json run with a
 *     wrap-up alone;
 *   - the dispatcher setting no mode, or a stored report's warning written
 *     at `info`: both json cases;
 *   - the line announcing a task back on `console.log`: both json cases
 *     and the source case of `start/dispatch.ts`.
 */
import type { Planting, Scratch } from './loop-scratch.js';
import type { CliEvent } from '@open-tomato/rafa/ports';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { setActiveOutput } from '@open-tomato/rafa/core/output';
import { defaultDeviceName } from '@open-tomato/rafa/device/name';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { SHARED_CHECKOUT_NOTE } from '@open-tomato/rafa-run/start/run-setup';
import { preserveProgress } from '@open-tomato/rafa-run/start/wrap-up';

import { CONFIG_DEFAULTS } from '../config-registry.js';
import { parsePlan } from '../plan/index.js';

import { expectExit } from './cli-capture.js';
import { maskTimes, PLAN_DONE, PLAN_FLAG, PLAN_OPEN, RUN_TIMEOUT, runLoopStart, scratchPlanter, SESSION_FLAGS, STUB, TASK } from './loop-scratch.js';
import { consoleAndExitUses } from './source-uses.js';

/** The `src/` directory. */
const SRC_DIR = fileURLToPath(new URL('../', import.meta.url));

/** The modules held to the active output, from `src/` (core's, board's and run's through their packages). */
const ROUTED_MODULES: string[] = [
  'start.ts',
  '../packages/rafa-run/src/start/run-config.ts',
  '../packages/rafa-run/src/start/run-setup.ts',
  '../packages/rafa-run/src/start/session.ts',
  '../packages/rafa-run/src/start/pause.ts',
  '../packages/rafa-run/src/start/preflight.ts',
  '../packages/rafa/src/preflight/run.ts',
  '../packages/rafa-run/src/start/commit.ts',
  '../packages/rafa-run/src/start/wrap-up.ts',
  '../packages/rafa-run/src/start/wrap-up-run.ts',
  '../packages/rafa-run/src/start/promoted-check.ts',
  '../packages/rafa-run/src/start/dispatch.ts',
  '../packages/rafa-run/src/start/triage.ts',
  '../packages/rafa-run/src/start/release-stage.ts',
  '../packages/rafa-run/src/start/retry-budget.ts',
  '../packages/rafa-run/src/start/continue-run.ts',
  '../packages/rafa-run/src/start/forced-draft.ts',
  '../packages/rafa-board/src/adapters/tracker/resolve.ts',
  '../packages/rafa-board/src/adapters/tracker/local.ts',
  '../packages/rafa-run/src/start/pr-lifecycle.ts',
  '../packages/rafa/src/core/loop/claude.ts',
  'utils/schedule.ts',
];

describe('the modules loop start writes through', () => {
  it.each(ROUTED_MODULES)('holds no console member and no process.exit in the code of %s', (path) => {
    const source = readFileSync(join(SRC_DIR, path), 'utf8');

    expect(consoleAndExitUses(source)).toEqual([]);
    expect(source).toMatch(/active(?:Output|Logger)\(\)/);
  });

  it('reads a console member and a process.exit in code, and neither in a comment or a string', () => {
    const planted = [
      '// console.log(\'a comment\'); process.exit(1);',
      'const note = \'console.error and process.exit(2)\';',
      'console.warn(note);',
      'if (note === \'\') process.exit(1);',
      'console[\'log\'](note);',
      'process.exitCode = 1;',
    ].join('\n');

    expect(consoleAndExitUses(planted)).toEqual(['3: console.warn', '4: process.exit', '5: console.log']);
  });
});

/** This file's scratch repositories, removed after its last case. */
const { plant } = (() => {
  const planter = scratchPlanter('rafa-loop-output-');
  afterAll(planter.remove);
  return planter;
})();

/** What a session stand-in writes to stdout: a blank line, and a last line with no newline. */
const SESSION_STDOUT = 'session line one\n\nsession line two';

/** {@link SESSION_STDOUT} as json mode carries it, one `info` event per line, each as {@link labelOf} spells it. */
const SESSION_LINES: readonly string[] = ['info:session line one', 'info:', 'info:session line two'];

/** The notice of the device record a run under a scratch HOME mints, naming the machine the suite runs on. */
const DEVICE_NOTICE = `device name: ${defaultDeviceName(hostname()) ?? 'none'} (used for effort synchronization; change it by setting device.name in your user config)`;

/** The line announcing the wrap-up session. */
const WRAP_UP_STARTING = '🧹 Wrap-up session starting: promote the listed lessons, sync with main, then commit, push and open the PR.';

/** The line after it, saying the wrap-up is one quiet session. */
const WRAP_UP_QUIET = '   This is one full Claude session with no intermediate output — expect several quiet minutes. Interrupting it skips the push and PR; if that happens, run again to retry just this stage.';

/**
 * The line a wrap-up session that exited 0 ends with under
 * `pr.provider: none`: every scratch repository here has no `origin`,
 * so the spawned runs below all resolve to that provider and read this
 * one.
 */
const PROGRESS_PRESERVED_NO_PROVIDER = '\n✅ Progress preserved; pr.provider is none, so no pull request is looked up or opened, and no wrap-up retry follows.';

/**
 * The line it ends with under `gh` when the lookup made after it finds
 * no open pull request.
 */
const PROGRESS_PRESERVED_NO_PR = '\n✅ Progress preserved; no pull request is open on this branch yet — the loop retries the wrap-up or opens one itself.';

/** The line it ends with when that lookup answers pull request `number`. */
function progressPreservedOpen(number: number): string {
  return `\n✅ Progress preserved; pull request #${number} is open on this branch.`;
}

/**
 * The three lines the release stage adds around that session in a
 * scratch repository (`start/release-stage.ts`).
 *
 * No repository here carries a `package.json` or a `CHANGELOG.md`, and
 * `release.enabled` defaults to `auto`, so step 1 writes neither file
 * and answers the skip sentence below; step 3 then reports that same
 * sentence and says where it did not go. No scratch repository here has
 * an `origin`, so the provider the stage resolves is `none`
 * (`packages/rafa/src/pr/provider.ts`) and no `gh` is spawned at all — which is what
 * makes the third line deterministic: it names the reading and the
 * sentence, not a temporary directory and whatever a spawn refused
 * with, so all three are read byte for byte.
 */
const NO_RELEASE_SENTENCE = 'no release fragment: release.enabled is auto and package.json and CHANGELOG.md are not there';

/** Step 1 saying it prepared nothing, before the session is spawned. */
const NO_RELEASE_PREPARED = `\n📦 No release prepared for this pull request: ${NO_RELEASE_SENTENCE}`;

/** Step 3 reporting the same sentence, after that session returned. */
const NO_RELEASE_REPORTED = `\n📦 ${NO_RELEASE_SENTENCE}`;

/**
 * The line saying that sentence reached no pull request body, and why:
 * an `info` line, because a repository with no GitHub origin writing no
 * body is the provider reading working and not a fault.
 */
const NO_RELEASE_BODY = `   No pull request body carries ${JSON.stringify(NO_RELEASE_SENTENCE)}:`
  + ' this repository resolves to pr.provider: none, because origin is not set,'
  + ' so there is no pull request to write it to.';

/** The warning a session that wrote no report is stored with, as {@link labelOf} spells it. */
const NO_REPORT_WARNING = /^warn: {3}No task report: .+; recorded as telemetry$/;

/** The line naming the commit a task's work made, its sha abbreviated. */
const COMMITTED_LINE = /^info: {3}Committed [0-9a-f]{7} .+$/;

/**
 * What the first dispatch says of the baseline, and the step run before
 * the wrap-up. The scratch project's config names no `checks.*` entry,
 * so no baseline is taken and the pre-wrap-up step runs nothing.
 */
const BASELINE_LINE = '📏 No check-point entry names a check; no suite baseline is taken.';
const PRE_WRAP_UP_LINE = '🧪 pre-wrap-up step: no check configured (checks.loop is empty); nothing ran.';

/** Every line of a json-mode stdout, parsed. Throws on a line that is no JSON. */
function eventsOf(stdout: string): CliEvent[] {
  return stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as CliEvent);
}

/** An event as one string: `<level>:<message>` for a log, `step:<name>` for a step, and its type for the rest. */
function labelOf(event: CliEvent): string {
  switch (event.type) {
    case 'log':
      return `${event.level}:${event.message}`;
    case 'step':
      return `step:${event.name}`;
    case 'event':
      return `event:${event.name}`;
    case 'start':
    case 'result':
      return event.type;
  }
}

/** The labels from `first` to the next `last` after it, both kept. Throws when either is missing. */
function span(labels: readonly string[], first: string, last: string): string[] {
  const from = labels.indexOf(first);
  const to = from === -1
    ? -1
    : labels.indexOf(last, from);
  if (to === -1) {
    throw new Error(`no span from ${JSON.stringify(first)} to ${JSON.stringify(last)} in ${JSON.stringify(labels)}`);
  }
  return labels.slice(from, to + 1);
}

/** How one refusal is planted and run, and the refusal it answers. */
interface RefusalCase {
  readonly planting: Planting;
  readonly flags: readonly string[];
  readonly refusal: (scratch: Scratch) => string;
  /** The refusal as json holds it: no mark, and no indentation. */
  readonly plain: (scratch: Scratch) => string;
}

const REFUSALS: readonly (readonly [string, RefusalCase])[] = [
  ['an unusable config', {
    planting: { branch: `feat/${STUB}`, plan: PLAN_OPEN, config: 'plan:\n  inject: stages\n' },
    flags: [PLAN_FLAG, '--no-ci-wait'],
    refusal: (scratch) => [
      '❌ Refusing to start on this configuration:',
      `   ${join(scratch.repo, '.rafa', 'config.yaml')}: plan.inject is "stages", expected one of: full, stage, task`,
    ].join('\n'),
    plain: (scratch) => [
      'Refusing to start on this configuration:',
      `${join(scratch.repo, '.rafa', 'config.yaml')}: plan.inject is "stages", expected one of: full, stage, task`,
    ].join('\n'),
  }],
  ['a plan file that does not exist', {
    planting: { branch: `feat/${STUB}`, plan: null },
    flags: ['--plan=.plans/PLAN-missing.md', '--no-ci-wait'],
    refusal: (scratch) => `❌ Plan file not found: ${join(scratch.repo, '.plans', 'PLAN-missing.md')}`,
    plain: (scratch) => `Plan file not found: ${join(scratch.repo, '.plans', 'PLAN-missing.md')}`,
  }],
  ['the main branch', {
    planting: { branch: 'main', plan: PLAN_OPEN },
    flags: [PLAN_FLAG, '--no-ci-wait'],
    refusal: () => [
      '\n❌ Refusing to run a plan on `main`.',
      '   A plan run needs its own branch: that is what gives it a PR to',
      '   review, and what lets the wrap-up\'s CI stage have something to',
      '   wait on. Run on main and both are silently skipped.',
      `\n   Pass --create-branch to create feat/${STUB} from the latest`,
      '   origin/main and run there.',
      '   On a terminal the run asks that as a question instead of refusing.',
      '\n   Pass --any-branch to run here anyway.',
    ].join('\n'),
    plain: () => [
      '\nRefusing to run a plan on `main`.',
      'A plan run needs its own branch: that is what gives it a PR to',
      'review, and what lets the wrap-up\'s CI stage have something to',
      'wait on. Run on main and both are silently skipped.',
      `\nPass --create-branch to create feat/${STUB} from the latest`,
      'origin/main and run there.',
      'On a terminal the run asks that as a question instead of refusing.',
      '\nPass --any-branch to run here anyway.',
    ].join('\n'),
  }],
];

describe('loop start refusing', () => {
  it.each(REFUSALS)('refuses %s: on stderr in text mode, in the terminal result in json mode', (_label, refusalCase) => {
    const { planting, flags, refusal, plain } = refusalCase;
    const textScratch = plant(planting);
    const jsonScratch = plant(planting);

    const text = runLoopStart(textScratch, 'text', flags);
    const json = runLoopStart(jsonScratch, 'json', flags);

    expect(text).toEqual({ exitCode: 1, stdout: '', stderr: `${refusal(textScratch)}\n` });

    expectExit(json, 1, { ...jsonScratch });
    expect(json.stderr).toBe('');
    expect(eventsOf(json.stdout)).toEqual([
      { type: 'start', command: 'loop start', ts: expect.any(String) },
      {
        type: 'result',
        ok: false,
        error: { code: 'command_exit', message: plain(jsonScratch), cause: 'cli:command-exit', module: 'loop', action: 'start' },
        ts: expect.any(String),
      },
    ]);

    expect([existsSync(textScratch.callLog), existsSync(jsonScratch.callLog)]).toEqual([false, false]);
  }, RUN_TIMEOUT);

  it('reaches the branch offer ahead of the guard under --create-branch', () => {
    // The wiring in `src/start.ts`: with the flag a run on `main` no
    // longer refuses for being there, it tries to leave. No scratch
    // repository here has an `origin`, so the fetch fails and the
    // OFFER's own refusal comes out — which is the proof the offer ran.
    // What git said about the missing remote follows and is not matched.
    const scratch = plant({ branch: 'main', plan: PLAN_OPEN });

    const run = runLoopStart(scratch, 'text', [PLAN_FLAG, '--no-ci-wait', '--create-branch']);

    expectExit(run, 1, { ...scratch });
    // The offer's opening line, written before its first step runs.
    expect(run.stdout).toBe(`\n🌿 Creating feat/${STUB} from the latest origin/main.\n`);
    expect(run.stderr.split('\n').slice(0, 2)).toEqual([
      '',
      `❌ Refusing to create feat/${STUB} from a stale origin/main: fetch origin main failed.`,
    ]);
    expect(existsSync(scratch.callLog)).toBe(false);
  }, RUN_TIMEOUT);
});

describe('loop start refusing under a naming.branch template', () => {
  const config = 'naming:\n  branch: work/{stub}\n';

  it.each([
    ['a detached HEAD', true],
    ['the main branch', false],
  ] as const)('names work/<stub> and never feat/ when refusing %s', (_label, detached) => {
    const scratch = plant({ branch: 'main', plan: PLAN_OPEN, config });
    if (detached) execFileSync('git', ['checkout', '-q', '--detach'], { cwd: scratch.repo, stdio: 'pipe' });

    const run = runLoopStart(scratch, 'text', [PLAN_FLAG, '--no-ci-wait']);

    expectExit(run, 1, { ...scratch });
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(`work/${STUB}`);
    expect(run.stderr).not.toContain('feat/');
    expect(existsSync(scratch.callLog)).toBe(false);
  }, RUN_TIMEOUT);
});

describe('loop start with no --plan', () => {
  it('runs PLAN.md in plan.dir, reaching the branch refusal rather than a missing plan', () => {
    const scratch = plant({ branch: 'main', plan: null });
    mkdirSync(join(scratch.repo, '.rafa', 'plans'), { recursive: true });
    writeFileSync(join(scratch.repo, '.rafa', 'plans', 'PLAN.md'), PLAN_OPEN, 'utf8');

    const run = runLoopStart(scratch, 'text', ['--no-ci-wait']);

    expectExit(run, 1, { ...scratch });
    expect(run.stdout).toBe('');
    expect(run.stderr.startsWith('\n❌ Refusing to run a plan on `main`.\n')).toBe(true);
    expect(existsSync(scratch.callLog)).toBe(false);
  }, RUN_TIMEOUT);

  it('reads no .plans/PLAN.md under the default plan.dir, refusing the PLAN.md at the root as missing', () => {
    // Deliberate custom-directory fixture: plants `.plans/PLAN.md` to verify it is ignored when `plan.dir` is default.
    const scratch = plant({ branch: 'main', plan: null });
    mkdirSync(join(scratch.repo, '.plans'));
    writeFileSync(join(scratch.repo, '.plans', 'PLAN.md'), PLAN_OPEN, 'utf8');

    const run = runLoopStart(scratch, 'text', ['--no-ci-wait']);

    expect(run).toEqual({ exitCode: 1, stdout: '', stderr: `❌ Plan file not found: ${join(scratch.repo, 'PLAN.md')}\n` });
    expect(existsSync(scratch.callLog)).toBe(false);
  }, RUN_TIMEOUT);
});

/** What opens the first line the run prints, which holds the date in text mode. */
const FIRST_LINE_OPENING = '🧭 Task sessions are handed the plan';

/**
 * Each line a run with no open task writes, as its level and its
 * message, in order. A message written as a pattern is one carrying
 * something of the run's own; every release line is a string, for the
 * reason the module note gives.
 */
function noTaskLines(): readonly (readonly ['info' | 'warn' | 'error', string | RegExp])[] {
  const { issues } = parsePlan(PLAN_DONE);
  if (issues.length === 0) throw new Error('the planted plan holds no issue to announce');
  return [
    ['warn', `\n⚠️  Branch \`${STUB}\` carries no \`<type>/\` prefix.`],
    ['warn', '   The run proceeds; the convention is `feat/<plan-stub>`.'],
    // No `--as-worktree`, so the run says it commits in this checkout,
    // past the guard (`start/run-setup.ts`).
    ['info', SHARED_CHECKOUT_NOTE],
    // The risk total, ahead of the notices (`start/risk-total.ts`): the
    // spawned run's env is PATH and HOME alone and the scratch has no
    // `origin`, so the four notes are the account readings, measured.
    ['info', `🛡  Risk: 0 high, 4 notes — rafa plan risk .plans/PLAN-${STUB}.md`],
    ['info', `🧭 Task sessions are handed the plan as \`${CONFIG_DEFAULTS.inject}\` (the default); the wrap-up is handed all of it.`],
    ['warn', `\n⚠️  The plan holds ${issues.length} part(s) the loop does not read as written:`],
    ...issues.map((issue) => ['warn', `   line ${issue.line}: ${issue.text}`] as const),
    ['info', DEVICE_NOTICE],
    ['info', `📋 Creating new plan tracker at PLAN_TRACKER-${STUB}.md...`],
    ['info', BASELINE_LINE],
    ['info', PRE_WRAP_UP_LINE],
    ['info', '\n✅ All tasks completed!'],
    ['info', WRAP_UP_STARTING],
    ['info', WRAP_UP_QUIET],
    ['info', NO_RELEASE_PREPARED],
    ['info', PROGRESS_PRESERVED_NO_PROVIDER],
    ['info', NO_RELEASE_REPORTED],
    ['info', NO_RELEASE_BODY],
  ];
}

/**
 * A record without its `fields`, which a line said as a typed message
 * carries beside what it always held. The records that carry them are read
 * in the describe "the fields of the loop's own messages".
 */
function withoutFields(event: CliEvent): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'fields'));
}

/**
 * One entry of {@link noTaskLines} as the lines text mode writes for
 * it: an `info` message as it was, a warning or an error after its
 * `warn: ` or `error: ` prefix, split on the newlines the message
 * itself carries. A message written as a pattern stays one line.
 */
function textLines(level: 'info' | 'warn' | 'error', message: string | RegExp): readonly string[] {
  if (typeof message !== 'string') return [expect.stringMatching(message)];
  const prefix = level === 'info'
    ? ''
    : `${level}: `;
  // The run's first line has the date in text mode alone.
  const date = message.startsWith(FIRST_LINE_OPENING)
    ? '[date] '
    : '';
  return `${prefix}${date}${message}`.split('\n');
}

describe('a loop start run with no open task', () => {
  it('writes every line as a log event of its level in json mode, each line NDJSON', () => {
    const scratch = plant({ branch: STUB, plan: PLAN_DONE });

    const run = runLoopStart(scratch, 'json', [PLAN_FLAG, '--no-ci-wait']);

    expectExit(run, 0, { ...scratch });
    expect(run.stderr).toBe('');
    // The loop's named events (`start/loop-events.ts`) ride beside the log
    // lines; they are read on their own below.
    const events = eventsOf(run.stdout);
    expect(events.filter((event) => event.type === 'event').map((event) => labelOf(event))).toEqual([
      'event:wrap-up',
      'event:wrap-up',
      'event:wrap-up',
      'event:wrap-up',
      'event:no-pr',
    ]);
    expect(events.filter((event) => event.type !== 'event').map(withoutFields)).toEqual([
      { type: 'start', command: 'loop start', ts: expect.any(String) },
      ...noTaskLines().map(([level, message]) => ({
        type: 'log' as const,
        level,
        message: typeof message === 'string'
          ? message
          : expect.stringMatching(message),
        ts: expect.any(String),
      })),
      { type: 'result', ok: true, ts: expect.any(String) },
    ]);

    // The wrap-up reached the stand-in, so a refusal leaving no call is a reading.
    expect(existsSync(scratch.callLog)).toBe(true);
  }, RUN_TIMEOUT);

  it('writes the info lines as console.log did in text mode, and each warning after warn: on stdout', () => {
    const scratch = plant({ branch: STUB, plan: PLAN_DONE });

    const run = runLoopStart(scratch, 'text', [PLAN_FLAG, '--no-ci-wait']);
    // Read line by line rather than as one string: the last line
    // carries the run's own temporary path, so it is the one entry
    // matched as a pattern.
    const expected: string[] = noTaskLines().flatMap(([level, message]) => textLines(level, message));

    expectExit(run, 0, { ...scratch });
    expect(run.stderr).toBe('');
    expect(maskTimes(run.stdout).split('\n')).toEqual([...expected, '']);
  }, RUN_TIMEOUT);

  it('warns of the alpha and the skip-permissions notices first when the HOME has dismissed neither, and runs on', () => {
    const scratch = plant({ branch: STUB, plan: PLAN_DONE, notices: 'pending' });

    const run = runLoopStart(scratch, 'text', [PLAN_FLAG, '--no-ci-wait']);
    const lines = maskTimes(run.stdout).split('\n');
    // The guard's branch warning comes before the notices, so the line
    // read for "the run went on" is the first one after the guard.
    const firstRunLine = lines.find((line) => line.startsWith(`[date] ${FIRST_LINE_OPENING}`)) ?? '';

    expectExit(run, 0, { ...scratch });
    expect(run.stdout).toContain('is alpha software');
    expect(run.stdout).toContain('--dangerously-skip-permissions');
    // No terminal, so nothing was asked and the run went on: its own
    // first line is there, after the notices.
    expect(firstRunLine).not.toBe('');
    expect(lines.indexOf(firstRunLine)).toBeGreaterThan(lines.findIndex((line) => line.includes('--dangerously-skip-permissions')));
    // The risk total prints ahead of `requireNoticesAnswered()`
    // (`start/risk-total.ts`), so it reads before the danger notice even
    // when the notices are still pending.
    const riskLine = lines.findIndex((line) => line.startsWith('🛡  Risk:'));
    expect(riskLine).toBeGreaterThanOrEqual(0);
    expect(riskLine).toBeLessThan(lines.findIndex((line) => line.includes('--dangerously-skip-permissions')));
  }, RUN_TIMEOUT);

  it('holds the danger notice to project,local and names user left out, planted at the default', () => {
    const scratch = plant({ branch: STUB, plan: PLAN_DONE, notices: 'pending', config: 'loop:\n  settingSources: project, local\n' });

    const run = runLoopStart(scratch, 'text', [PLAN_FLAG, '--no-ci-wait']);

    expectExit(run, 0, { ...scratch });
    expect(run.stdout).toContain('loop.settingSources resolved to project,local: each session loads its settings from there.');
    expect(run.stdout).toContain('Left out: user. Permission rules and hooks in a scope left out do not reach the session.');
  }, RUN_TIMEOUT);

  it('holds the danger notice to user,project,local and names no scope left out, planted with user added', () => {
    const scratch = plant({ branch: STUB, plan: PLAN_DONE, notices: 'pending', config: 'loop:\n  settingSources: user, project, local\n' });

    const run = runLoopStart(scratch, 'text', [PLAN_FLAG, '--no-ci-wait']);

    expectExit(run, 0, { ...scratch });
    expect(run.stdout).toContain('loop.settingSources resolved to user,project,local: each session loads its settings from there.');
    expect(run.stdout).toContain('No scope is left out, so none is named here as not reaching the session.');
    expect(run.stdout).not.toContain('Left out:');
  }, RUN_TIMEOUT);
});

describe('a loop start run whose session fails', () => {
  it('writes its one step, the session lines as info events and the failure as its one error event, every line NDJSON, and exits 0', () => {
    const scratch = plant({ branch: `feat/${STUB}`, plan: PLAN_OPEN, claudeExit: 3, claudeStdout: SESSION_STDOUT });

    const run = runLoopStart(scratch, 'json', SESSION_FLAGS);
    const events = eventsOf(run.stdout);
    const named = events.filter((event) => event.type === 'event').map(labelOf);
    const labels = events.filter((event) => event.type !== 'event').map(labelOf);
    const failure = 'error:\n❌ Task failed (exit 3). Marked as blocked. Run again to retry.';

    expectExit(run, 0, { ...scratch });
    expect(run.stderr).toBe('');
    expect(existsSync(scratch.callLog)).toBe(true);
    expect(named).toEqual(['event:task-start', 'event:task-blocked']);
    expect(labels[0]).toBe('start');
    expect(events.at(-1)).toMatchObject({ type: 'result', ok: true });
    expect(labels.filter((label) => label === 'result')).toEqual(['result']);
    expect(events.filter((event) => event.type === 'step')).toEqual([{ type: 'step', name: TASK, ts: expect.any(String) }]);
    expect(labels.filter((label) => label.startsWith('error:'))).toEqual([failure]);
    expect(span(labels, `step:${TASK}`, 'result')).toEqual([
      `step:${TASK}`,
      `info:\n🔄 Executing task: ${TASK}`,
      ...SESSION_LINES,
      // The failure line asks for another run, so it is written once the
      // attempt is stored and no retry or decision goes on.
      expect.stringMatching(NO_REPORT_WARNING),
      failure,
      'result',
    ]);
    expect(readFileSync(join(scratch.repo, '.plans', `PLAN_TRACKER-${STUB}.md`), 'utf8'))
      .toContain(`- [BLOCKED] ${TASK}`);
  }, RUN_TIMEOUT);
});

describe('a loop start run whose task and wrap-up sessions write to stdout', () => {
  const planting: Planting = {
    branch: `feat/${STUB}`,
    plan: PLAN_OPEN,
    claudeStdout: SESSION_STDOUT,
    claudeWork: 'work.txt',
  };

  it('writes one step and each session line as an info event in json mode, every line NDJSON', () => {
    const scratch = plant(planting);

    const run = runLoopStart(scratch, 'json', SESSION_FLAGS);
    const events = eventsOf(run.stdout);
    const named = events.filter((event) => event.type === 'event').map(labelOf);
    const labels = events.filter((event) => event.type !== 'event').map(labelOf);
    const steps = events.filter((event) => event.type === 'step');

    expectExit(run, 0, { ...scratch });
    expect(run.stderr).toBe('');
    expect(named).toEqual([
      'event:task-start',
      'event:task-done',
      'event:wrap-up',
      'event:wrap-up',
      'event:wrap-up',
      'event:wrap-up',
      'event:no-pr',
    ]);
    expect(labels[0]).toBe('start');
    expect(events.at(-1)).toMatchObject({ type: 'result', ok: true });
    expect(labels.filter((label) => label === 'result')).toEqual(['result']);
    expect(steps).toEqual([{ type: 'step', name: TASK, ts: expect.any(String) }]);
    expect(new Date(steps[0]?.ts ?? '').toISOString()).toBe(steps[0]?.ts ?? 'no step');
    expect(span(labels, `step:${TASK}`, 'result')).toEqual([
      `step:${TASK}`,
      `info:\n🔄 Executing task: ${TASK}`,
      ...SESSION_LINES,
      `info:✅ Task done: ${TASK}`,
      expect.stringMatching(COMMITTED_LINE),
      expect.stringMatching(NO_REPORT_WARNING),
      'info:🧪 task step: no check configured (checks.task is empty); nothing ran.',
      expect.stringMatching(/^info:🧹 lint step after .+: no eslint\.config file at the checkout root; nothing to lint\.$/),
      expect.stringMatching(/^info:🔎 type step after .+: no tsconfig\.json at the checkout root; nothing to type-check\.$/),
      `info:${PRE_WRAP_UP_LINE}`,
      'info:\n✅ All tasks completed!',
      `info:${WRAP_UP_STARTING}`,
      `info:${WRAP_UP_QUIET}`,
      `info:${NO_RELEASE_PREPARED}`,
      ...SESSION_LINES,
      `info:${PROGRESS_PRESERVED_NO_PROVIDER}`,
      `info:${NO_RELEASE_REPORTED}`,
      `info:${NO_RELEASE_BODY}`,
      'result',
    ]);
    expect(readFileSync(scratch.callLog, 'utf8')).toBe('called\ncalled\n');
  }, RUN_TIMEOUT);

  it('echoes the bytes of both sessions in text mode, with no step line and no event', () => {
    const scratch = plant(planting);

    const run = runLoopStart(scratch, 'text', SESSION_FLAGS);

    expectExit(run, 0, { ...scratch });
    expect(run.stderr).toBe('');
    expect(maskTimes(run.stdout)).toContain(`\n[time] 🔄 Executing task: ${TASK}\n${SESSION_STDOUT}`);
    // The session ended in the middle of a row, so the time is in one too.
    expect(run.stdout).toMatch(new RegExp(`session line two\\d{2}:\\d{2}:\\d{2} ✅ Task done: ${TASK}\\n`, 'u'));
    expect(run.stdout).toContain(`${WRAP_UP_QUIET}\n${NO_RELEASE_PREPARED}\n${SESSION_STDOUT}${PROGRESS_PRESERVED_NO_PROVIDER}\n`);
    expect(run.stdout.split(SESSION_STDOUT)).toHaveLength(3);
    // Read per line: the runner's `🧪 pre-wrap-up step: ...` line carries the words mid-line.
    expect(run.stdout.split('\n').filter((line) => line.startsWith('step: '))).toEqual([]);
    expect(run.stdout.split('\n').filter((line) => line.startsWith('{'))).toEqual([]);
    expect(readFileSync(scratch.callLog, 'utf8')).toBe('called\ncalled\n');
  }, RUN_TIMEOUT);
});

describe('the line preserveProgress prints once its session exits 0', () => {
  const infos: string[] = [];
  const lookups: string[] = [];

  afterEach(() => {
    setActiveOutput(null);
  });

  /**
   * One `preserveProgress` under `gh` over a scratch checkout, its spawner exiting
   * `exitCode` and its lookup answering `before` ahead of the session
   * and `after` once it has ended.
   */
  async function preserveWith(exitCode: number, before: number | null, after: number | null): Promise<void> {
    infos.length = 0;
    lookups.length = 0;
    setActiveOutput(sinkOutput({ info: (line) => infos.push(line) }));
    const scratch = plant({ branch: `feat/${STUB}`, plan: PLAN_DONE });
    let ended = false;
    await preserveProgress(PLAN_DONE, ['project'], null, null, null, 'main', scratch.repo, 'gh', {
      lookup: (_checkout, branch) => {
        lookups.push(`${ended
          ? 'after'
          : 'before'}:${branch}`);
        return Promise.resolve(ended
          ? after
          : before);
      },
      spawn: () => {
        ended = true;
        return Promise.resolve({ exitCode, stdout: '' });
      },
    });
  }

  it('says no pull request is open yet when the lookup after the session finds none', async () => {
    await preserveWith(0, null, null);

    expect(infos).toEqual([PROGRESS_PRESERVED_NO_PR]);
    expect(lookups).toEqual([`before:feat/${STUB}`, `after:feat/${STUB}`]);
  });

  it('names the pull request the lookup after the session finds, not the one before it', async () => {
    await preserveWith(0, null, 612);

    expect(infos).toEqual([progressPreservedOpen(612)]);
    expect(lookups).toEqual([`before:feat/${STUB}`, `after:feat/${STUB}`]);
  });

  it('prints neither line and makes no second lookup when the session fails', async () => {
    await preserveWith(1, null, 612);

    expect(infos).toEqual([]);
    expect(lookups).toEqual([`before:feat/${STUB}`]);
  });
});

describe('the fields of the loop\'s own messages', () => {
  it('sit in json mode beside each line of a task that is done, and hold its name and its values', () => {
    const scratch = plant({ branch: `feat/${STUB}`, plan: PLAN_OPEN, claudeWork: 'work.txt' });

    const run = runLoopStart(scratch, 'json', SESSION_FLAGS);

    expectExit(run, 0, { ...scratch });
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: scratch.repo }).toString()
      .trim();
    const subject = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: scratch.repo }).toString()
      .trim();
    const records = eventsOf(run.stdout).filter((event) => event.type === 'log');
    const fieldsOf = (words: string): unknown => records.find(({ message }) => message.includes(words))?.fields;

    expect(fieldsOf('Task sessions are handed the plan')).toEqual({ name: 'loop.plan-injected', data: { mode: 'full', source: '--inject' } });
    expect(fieldsOf('Creating new plan tracker')).toEqual({ name: 'loop.tracker-created', data: { tracker: `PLAN_TRACKER-${STUB}.md` } });
    expect(fieldsOf('Executing task')).toEqual({ name: 'loop.task-started', data: { task: TASK } });
    expect(fieldsOf('Task done')).toEqual({ name: 'loop.task-done', data: { task: TASK } });
    expect(fieldsOf('   Committed ')).toEqual({ name: 'loop.task-committed', data: { sha, subject } });
  }, RUN_TIMEOUT);
});
