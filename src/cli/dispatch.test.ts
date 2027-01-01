/**
 * Tests for the dispatcher (`src/cli/dispatch.ts`): one invocation from
 * its words to its exit code, the events it writes, what a command runs
 * with, and what reaches stderr.
 *
 * Every invocation writes to streams the case hands in, with an empty
 * environment and a fixed clock, so `RAFA_OUTPUT` in the environment
 * running the suite reaches no case, and each start and result event is
 * held to its bytes. The json cases put `--output=json` ahead of the
 * subject, so each also holds that a flag typed there reaches the
 * context.
 *
 * The one-start-one-result case runs every way an invocation can end
 * over NDJSON and parses every line it wrote, and the text cases read
 * the same lines back with no event among them: the control that the
 * events are written in json mode only, and not that nothing is. The
 * deprecation cases read stderr whole, so a line written twice fails,
 * beside the canonical spelling and the help request writing none.
 *
 * The module-level active output is module state, and bun runs every
 * test file in one process, so each case puts the default back after it.
 * The dispatcher itself sets none: it runs a command in an async scope
 * (`dispatch.ts`, "The scope a command runs in"), and the cases of
 * invocations that overlap are `dispatch-scope.test.ts`'s.
 *
 * No case sets `process.exitCode` in this process. Measured on bun 1.3.14
 * on 2026-09-14: `process.exitCode = 1` followed by `= undefined` leaves
 * it at 1, where Node resets it, and a test file doing that makes
 * `bun test` exit 1 with no failing case. The first draft of the
 * exit-code case restored it that way, and the suites under `src/cli/`
 * read 326 pass, 0 fail, exit 1. That case runs its command in a child
 * process instead, and reads the outcome the child prints and its exit
 * code.
 *
 * Thirteen mutations of `dispatch.ts` were driven on 2026-09-14, one run
 * each over the eight suites under `src/cli/`, with 326 pass and 0 fail
 * before and after and the module restored byte-identical (sha256), and
 * each reddened at least one case. No start event reddened 27, the result
 * event written in text mode 11, no failure line on stderr 5, no
 * deprecation line 4, and the context read without the command spec 3.
 * Two each for a command allowed to emit a result, `CommandExit` 0 read
 * as a failure, the module warnings never written, and the fallback
 * result never written. One each for a second result accepted, the
 * default output put back in place of the previous one, and `argv`
 * handed the whole line. One more for a process exit code a command set
 * read as a failure, run against the child-process case with the suites
 * at exit 0 before and after.
 *
 * The output mode case came after that grid. Two more mutations were
 * driven on 2026-09-15, each restored sha256-identical: the context's
 * output set with no mode, and the invocation's mode put back in place of
 * the previous one. Each reddened that case, and it alone in this file.
 *
 * The deprecated flag cases came with `effort report --json`, over a
 * registry of their own whose command declares the flag deprecated or
 * not. Four mutations of `dispatch.ts` were driven on 2026-09-15, one run
 * each over this file and ten other suites, with 387 pass before and
 * after and the module restored sha256-identical. The context assembled
 * from the line as typed reddened four cases here, the flag's line never
 * written five, a flag typed twice written twice the case typing it
 * twice, and the words after a `--` read as flags the case typing one.
 *
 * The project cases came with the dispatcher resolving a command's
 * project. Every invocation here runs with the working directory and the
 * home of a project planted in this file's temporary directory, and a
 * case outside a project hands a sibling directory or a relative path the
 * walk refuses, so no case walks up from the suite's own working
 * directory. Nine mutations of `dispatch.ts` were driven on 2026-09-15,
 * one run each over eleven suites with 281 pass before, each restored
 * sha256-identical, and each reddened at least one case among them. The
 * fail counts over the eleven: no project resolved
 * for any command 35, one resolved for every command 4, `no_project` told
 * as `command_error` 3, a `ScopeError` rethrown 1, the hint replaced 3,
 * the `cwd` option ignored 4, the `home` option ignored 1, the context's
 * project dropped 32, and the deprecation line written before the project
 * is resolved 12.
 *
 * The running command cases came with the dispatcher recording the
 * command it runs (`packages/rafa/src/core/command/running.ts`). Each sets a record of
 * its own ahead of the invocation, so a record put back is told apart from one cleared,
 * and `afterEach` clears it. Five mutations of `dispatch.ts` were driven
 * on 2026-09-23, one run each over this file with 89 pass before, each
 * restored sha256-identical: no record set reddened two cases, none put
 * back two, null put back in place of the previous record two, the
 * record set without its flags one, and a record set ahead of the help
 * renderer the help case alone.
 *
 * Since #927 the dispatcher puts nothing back, having set nothing at
 * module level: the command reads its record and its output from its
 * invocation's scope. The cases above still set an output, a mode or a
 * record of their own ahead of the invocation, and now read it as left
 * in place afterwards, hidden only while the command runs. The mutations
 * of the scoped code are counted in `dispatch-scope.test.ts`.
 *
 * The dangerous phrase cases came with `RafaCommand.dangerous`: each
 * command loads a planted config setting `dangerous.acceptStaleRefs`
 * and reads the pass line its sink is handed, a command declaring no
 * phrase being the control whose line stays bare. One mutation of
 * `dispatch.ts`, the command's phrases replaced by none, was driven on
 * 2026-10-15 and reddened two of the three cases.
 *
 * The undeclared flag cases came with the `unknown_flag` refusal
 * (#1267), and the stand-ins whose cases are about something else
 * declare the flags they type: `loop start` its `--plan`, `plan create`
 * its `--spec` and the mounted `issue next` its `--since`. Four
 * mutations of `dispatch.ts` were driven on 2026-11-04, one run each over
 * this file with 111 pass before, each restored sha256-identical. No
 * refusal reddened five cases, exit code 1 in place of 2 four, the line
 * read as typed and not after its deprecated flags one, and the hint
 * spelled canonically in place of the route's label one. The help cases
 * redden under none of them: they hold that routing answers a help
 * request before any refusal is read.
 */
import type { DispatchOptions, DispatchOutcome } from './dispatch.js';
import type { ModuleImporter } from './modules.js';
import type { CommandRegistry } from '@open-tomato/rafa/cli/registry';
import type { RafaCommand, RafaContext, RunningCommand } from '@open-tomato/rafa/core/command';
import type { DangerousPhrases } from '@open-tomato/rafa/core/config';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { CliEvent, Output } from '@open-tomato/rafa/ports';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import {
  CommandExit,
  restoreRunningCommand,
  runningCommand,
  setRunningCommand,
  versionLine,
} from '@open-tomato/rafa/core/command';
import { dangerousKeys, dangerousPhrases, restoreDangerousPhrases, setDangerousPhrases } from '@open-tomato/rafa/core/config';
import { loadConfig, setModuleConfigKeys } from '@open-tomato/rafa/core/config/load';
import { activeOutput, activeOutputMode, setActiveOutput } from '@open-tomato/rafa/core/output';
import { RafaError } from '@open-tomato/rafa/errors/rafa-error';
import { initHint } from '@open-tomato/rafa/project/scope';

import { version } from '../../package.json';
import { createJsonOutput } from '../adapters/output/json.js';
import { CONFIG_DEFAULTS } from '../config-registry.js';
import { projectConfigText } from '../project/scaffold.js';
import { plantProjectConfig } from '../tests/cli-capture.js';

import { deprecationLine, dispatch, renderUsage } from './dispatch.js';
import { routeLine } from './route.js';

/** The directory the dispatcher sits in, which the child probe imports from. */
const CLI_DIR = fileURLToPath(new URL('./', import.meta.url));

/** A temporary directory of this file's own, outside the repository. */
const tempBase = mkdtempSync(join(tmpdir(), 'rafa-dispatch-'));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A project of this file's own, its root holding `.rafa/config.yaml` and a subdirectory `sub/`. */
const PROJECT = join(tempBase, 'project');

/** The home every invocation passes over, beside the project. */
const HOME = join(tempBase, 'home');

/** A directory no project holds, beside the project. */
const OUTSIDE = join(tempBase, 'outside');

plantProjectConfig(PROJECT);
for (const dir of [join(PROJECT, 'sub'), HOME, OUTSIDE]) mkdirSync(dir, { recursive: true });

/** The clock every event is stamped from. */
const NOW = new Date('2026-09-14T12:00:00.000Z');

/** What the last command run saw. */
let seen: { context: RafaContext; active: Output } | null = null;

/** A command with every field filled, under a subject and action. */
function command(subject: string, action: string, overrides: Partial<RafaCommand> = {}): RafaCommand {
  return {
    name: `${subject} ${action}`,
    description: `Runs ${subject} ${action}.`,
    subject,
    action,
    summary: `${subject} ${action}`,
    args: [],
    flags: [],
    examples: [{ cmd: `rafa ${subject} ${action}`, note: 'runs it' }],
    outputs: ['text', 'json'],
    run: async (context) => {
      seen = { context, active: activeOutput() };
    },
    ...overrides,
  };
}

const REGISTRY = createCommandRegistry({
  subjects: [
    { name: 'loop', summary: 'the loop' },
    { name: 'plan', summary: 'plans' },
    { name: 'module', summary: 'modules' },
  ],
  commands: [
    command('loop', 'start', {
      aliases: ['start'],
      flags: [{ name: 'plan', description: 'The plan.', type: 'string' }],
      run: async (context) => {
        seen = { context, active: activeOutput() };
        context.output.info('starting');
        context.output.emit({ type: 'step', name: 'load', ts: NOW.toISOString() });
      },
    }),
    command('loop', 'status', {
      run: async (context) => {
        context.output.result({ tasks: 2 });
      },
    }),
    command('loop', 'refuse', {
      run: async () => {
        throw new CommandExit(3, 'plan is not ready');
      },
    }),
    command('loop', 'quiet', {
      run: async () => {
        throw new CommandExit(2);
      },
    }),
    command('loop', 'early', {
      run: async (context) => {
        context.output.result('stopped');
        throw new CommandExit(0, 'nothing to do');
      },
    }),
    command('loop', 'crash', {
      run: async () => {
        throw new Error('boom');
      },
    }),
    command('loop', 'emit-start', {
      run: async (context) => {
        context.output.emit({ type: 'start', command: 'loop emit-start', ts: NOW.toISOString() });
      },
    }),
    command('loop', 'emit-result', {
      run: async (context) => {
        context.output.emit({ type: 'result', ok: true, ts: NOW.toISOString() });
      },
    }),
    command('loop', 'twice', {
      run: async (context) => {
        context.output.result(1);
        context.output.result(2);
      },
    }),
    command('loop', 'bigint', {
      run: async (context) => {
        context.output.result(10n);
      },
    }),
    command('loop', 'old', { deprecated: { since: '0.2.0', use: 'loop start' } }),
    command('loop', 'spec', {
      flags: [
        { name: 'plan', description: 'The plan.', type: 'string', aliases: ['p'] },
        { name: 'path', description: 'The path.', type: 'string', aliases: ['p'] },
      ],
    }),
    command('plan', 'create', { aliases: ['plan'], flags: [{ name: 'spec', description: 'The spec.', type: 'string' }] }),
    command('module', 'exec', {
      exec: true,
      run: async (context) => {
        context.output.info('exec itself');
      },
    }),
    command('usage', 'usage', {
      args: [{ name: 'stub', description: 'The stub.', type: 'string' }],
      flags: [{ name: 'plan', description: 'The plan.', type: 'string', aliases: ['p'], default: 'PLAN.md' }],
    }),
  ],
});

/** The mounted command a module entry exports. */
const ISSUE_NEXT = command('issue', 'next', {
  flags: [{ name: 'since', description: 'Since when.', type: 'string' }],
  run: async (context) => {
    seen = { context, active: activeOutput() };
    context.output.info('next issue');
  },
});

/** Two module entries: one that loads, one whose import fails. */
const MODULES = [
  { name: 'linear', entry: '/modules/linear/commands.ts' },
  { name: 'broken', entry: '/modules/broken/commands.ts' },
];

/** Answers the first entry's commands, and fails every other import. */
const importModule: ModuleImporter = async (entry) => {
  if (entry === MODULES[0]?.entry) return { default: [ISSUE_NEXT] };
  throw new Error('Unexpected token at 3:1');
};

/** A stream of its own, and the text written to it. */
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

/** One invocation, and what it wrote. */
interface Run {
  outcome: DispatchOutcome;
  stdout: string;
  stderr: string;
}

/** Dispatches a line over the fixture registry with its own streams, an empty environment and the fixed clock. */
async function run(argv: readonly string[], extra: Partial<DispatchOptions> = {}): Promise<Run> {
  const stdout = memoryStream();
  const stderr = memoryStream();
  const outcome = await dispatch(argv, {
    registry: REGISTRY,
    env: {},
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => NOW,
    cwd: PROJECT,
    home: HOME,
    ...extra,
  });
  return { outcome, stdout: stdout.text(), stderr: stderr.text() };
}

/** Matches a string opening with `prefix`, read as text and not as a pattern. */
function startsWith(prefix: string): unknown {
  return expect.stringMatching(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
}

/** The events a json invocation wrote, one per line, each parsed. */
function eventsOf(stdout: string): CliEvent[] {
  return stdout
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as CliEvent);
}

beforeEach(() => {
  seen = null;
});

afterEach(() => {
  setActiveOutput(null);
  restoreRunningCommand(null);
});

describe('the events of one invocation', () => {
  it.each([
    ['a command that returns', ['loop', 'start']],
    ['a command giving a result', ['loop', 'status']],
    ['a command refusing with a message', ['loop', 'refuse']],
    ['a command refusing without one', ['loop', 'quiet']],
    ['a command stopping early', ['loop', 'early']],
    ['a command that throws', ['loop', 'crash']],
    ['a command emitting a start', ['loop', 'emit-start']],
    ['a command emitting a result', ['loop', 'emit-result']],
    ['a command giving two results', ['loop', 'twice']],
    ['a result that cannot be written', ['loop', 'bigint']],
    ['a deprecated command', ['loop', 'old']],
    ['an alias', ['start']],
    ['a spec parseArgs refuses', ['loop', 'spec']],
    ['an unknown subject', ['bogus']],
    ['a subject with no action', ['loop']],
    ['the root help', []],
    ['an action help', ['loop', 'start', '--help']],
    ['an exec action run itself', ['module', 'exec']],
    ['a mounted action', ['module', 'exec', 'linear', 'next']],
    ['a module word naming no mount', ['module', 'exec', 'broken', 'next']],
  ])('writes one start first and one result last, every line parsing, for %s', async (_title, argv) => {
    const { outcome, stdout } = await run(['--output=json', ...argv], { modules: MODULES, importModule });

    const events = eventsOf(stdout);

    expect(events.filter((event) => event.type === 'start')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'result')).toHaveLength(1);
    expect(events[0]?.type).toBe('start');
    expect(events.at(-1)).toEqual(outcome.result);
  });

  it.each([
    ['loop start', ['loop', 'start'], 0, { type: 'result', ok: true, ts: NOW.toISOString() }],
    ['loop status', ['loop', 'status'], 0, { type: 'result', ok: true, data: { tasks: 2 }, ts: NOW.toISOString() }],
    [
      'loop refuse',
      ['loop', 'refuse'],
      3,
      {
        type: 'result',
        ok: false,
        error: { code: 'command_exit', message: 'plan is not ready', cause: 'cli:command-exit', module: 'loop', action: 'refuse' },
        ts: NOW.toISOString(),
      },
    ],
    [
      'loop quiet',
      ['loop', 'quiet'],
      2,
      {
        type: 'result',
        ok: false,
        error: { code: 'command_exit', message: 'exit code 2', cause: 'cli:command-exit', module: 'loop', action: 'quiet' },
        ts: NOW.toISOString(),
      },
    ],
    ['loop early', ['loop', 'early'], 0, { type: 'result', ok: true, data: 'stopped', ts: NOW.toISOString() }],
    [
      'loop crash',
      ['loop', 'crash'],
      1,
      {
        type: 'result',
        ok: false,
        error: { code: 'command_error', message: 'boom', cause: 'unknown:new-context', module: 'loop', action: 'crash' },
        ts: NOW.toISOString(),
      },
    ],
    [
      'loop emit-start',
      ['loop', 'emit-start'],
      1,
      {
        type: 'result',
        ok: false,
        error: {
          code: 'command_error',
          message: 'dispatcher: a command emits no start event; the dispatcher writes the one each invocation has',
          cause: 'unknown:new-context',
          module: 'loop',
          action: 'emit-start',
        },
        ts: NOW.toISOString(),
      },
    ],
    [
      'loop emit-result',
      ['loop', 'emit-result'],
      1,
      {
        type: 'result',
        ok: false,
        error: {
          code: 'command_error',
          message: 'dispatcher: a command emits no result event; the dispatcher writes the one each invocation has',
          cause: 'unknown:new-context',
          module: 'loop',
          action: 'emit-result',
        },
        ts: NOW.toISOString(),
      },
    ],
    [
      'loop twice',
      ['loop', 'twice'],
      1,
      {
        type: 'result',
        ok: false,
        error: {
          code: 'command_error',
          message: 'dispatcher: refused a second result; a command gives exactly one',
          cause: 'unknown:new-context',
          module: 'loop',
          action: 'twice',
        },
        ts: NOW.toISOString(),
      },
    ],
    [
      'bogus',
      ['bogus'],
      1,
      {
        type: 'result',
        ok: false,
        error: { code: 'unknown_subject', message: 'unknown subject or command "bogus"', cause: 'cli:unknown-subject' },
        ts: NOW.toISOString(),
      },
    ],
    [
      'loop',
      ['loop'],
      1,
      {
        type: 'result',
        ok: false,
        error: {
          code: 'missing_action',
          message: startsWith('"loop" needs an action; one of: start, status,'),
          cause: 'cli:missing-action',
        },
        ts: NOW.toISOString(),
      },
    ],
    ['the root help', [], 0, { type: 'result', ok: true, ts: NOW.toISOString() }],
  ])('ends %s with its exit code and terminal event', async (_title, argv, exitCode, result) => {
    const { outcome, stdout } = await run(['--output=json', ...argv]);

    expect(outcome.exitCode).toBe(exitCode);
    expect(outcome.result).toEqual(result as never);
    expect(eventsOf(stdout).at(-1)).toEqual(result as never);
  });

  it('ends a result JSON cannot hold as result_unwritable, with exit code 1', async () => {
    const { outcome, stdout } = await run(['--output=json', 'loop', 'bigint']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.result).toMatchObject({
      ok: false,
      error: { code: 'result_unwritable', message: startsWith('the result could not be written: '), cause: 'cli:result-unwritable' },
    });
    expect(eventsOf(stdout)).toHaveLength(2);
  });

  it('ends a command whose spec parseArgs refuses as invalid_spec, without running it', async () => {
    const { outcome } = await run(['--output=json', 'loop', 'spec']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.result.error).toEqual({
      code: 'invalid_spec',
      message: 'command "loop spec" declares arguments or flags that cannot be read:'
        + ' parseArgs: the spelling "p" names both flag "plan" and flag "path"',
      cause: 'cli:invalid-spec',
    });
    expect(seen).toBeNull();
  });

  it('names the invocation in its start event as routed, and stamps it from the clock', async () => {
    const starts = await Promise.all([
      ['start', '--plan=x'],
      ['bogus', 'thing'],
      ['module', 'exec', 'linear', 'next'],
      [],
    ].map(async (argv) => eventsOf((await run(['--output=json', ...argv], { modules: MODULES, importModule })).stdout)[0]));

    expect(starts).toEqual([
      { type: 'start', command: 'loop start', ts: NOW.toISOString() },
      { type: 'start', command: 'bogus', ts: NOW.toISOString() },
      { type: 'start', command: 'module exec linear next', ts: NOW.toISOString() },
      { type: 'start', command: 'help', ts: NOW.toISOString() },
    ]);
  });

  it('writes a stopping message as an info line, and the lines a command writes between the two events', async () => {
    const early = eventsOf((await run(['--output=json', 'loop', 'early'])).stdout);
    const start = eventsOf((await run(['--output=json', 'loop', 'start'])).stdout);

    expect(early.map((event) => event.type)).toEqual(['start', 'log', 'result']);
    expect(early[1]).toMatchObject({ type: 'log', level: 'info', message: 'nothing to do' });
    expect(start.map((event) => event.type)).toEqual(['start', 'log', 'step', 'result']);
    expect(start[2]).toEqual({ type: 'step', name: 'load', ts: NOW.toISOString() });
  });

  it('selects json mode from RAFA_OUTPUT when the line names no output', async () => {
    const { stdout } = await run(['loop', 'start'], { env: { RAFA_OUTPUT: 'json' } });

    expect(eventsOf(stdout).map((event) => event.type)).toEqual(['start', 'log', 'step', 'result']);
  });
});

/** A module's error class, as `ScopeError` is the project's: the module is a static. */
class LoopError extends RafaError {
  static readonly module = 'loop';
}

describe('a coded failure', () => {
  const HINT = 'set user.name and user.email where the commit runs';

  /** The coded error the two coded fixtures throw or wrap. */
  const coded = (): LoopError => new LoopError({ code: 'git:no-identity', message: 'x' });

  /** The fixture commands: one throwing the coded error, one refusing with it as the cause, and a plain crash. */
  const CODED_REGISTRY = createCommandRegistry({
    subjects: [{ name: 'loop', summary: 'the loop' }],
    commands: [
      command('loop', 'coded', {
        outputs: ['text', 'json', 'events'],
        run: async () => { throw coded(); },
      }),
      command('loop', 'coded-exit', {
        outputs: ['text', 'json', 'events'],
        run: async () => { throw new CommandExit(3, 'refused', { cause: coded() }); },
      }),
      command('loop', 'crash', {
        outputs: ['text', 'json', 'events'],
        run: async () => { throw new Error('boom'); },
      }),
    ],
  });

  it('writes the code in brackets and the hint line to stderr, exit 1', async () => {
    const { outcome, stdout, stderr } = await run(['loop', 'coded'], { registry: CODED_REGISTRY });

    expect(outcome.exitCode).toBe(1);
    expect(stderr).toBe(`rafa: x [git:no-identity]\n  hint: ${HINT}\n`);
    expect(stdout).toBe('');
  });

  it('carries cause, hint and module in the json error of a thrown coded error', async () => {
    const { outcome } = await run(['--output=json', 'loop', 'coded'], { registry: CODED_REGISTRY });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.result).toEqual({
      type: 'result',
      ok: false,
      error: { code: 'command_error', message: 'x', cause: 'git:no-identity', hint: HINT, module: 'loop', action: 'coded' },
      ts: NOW.toISOString(),
    });
  });

  it('exits 3 as command_exit with the cause of the error it wraps', async () => {
    const { outcome } = await run(['--output=json', 'loop', 'coded-exit'], { registry: CODED_REGISTRY });

    expect(outcome.exitCode).toBe(3);
    expect(outcome.result).toEqual({
      type: 'result',
      ok: false,
      error: { code: 'command_exit', message: 'refused', cause: 'git:no-identity', hint: HINT, module: 'loop', action: 'coded-exit' },
      ts: NOW.toISOString(),
    });
  });

  it('writes an uncoded crash as its message alone, with the unknown cause and the boundary module', async () => {
    const { outcome, stderr } = await run(['loop', 'crash'], { registry: CODED_REGISTRY });
    const json = await run(['--output=json', 'loop', 'crash'], { registry: CODED_REGISTRY });

    expect(stderr).toBe('rafa: boom\n');
    expect(json.outcome.result).toMatchObject({
      error: { code: 'command_error', cause: 'unknown:new-context', module: 'loop' },
    });
    expect(json.outcome.result).not.toHaveProperty('error.hint');
    expect(outcome.exitCode).toBe(1);
  });

  it('writes the events-mode line with the bracket and no hint line', async () => {
    const { stdout, stderr } = await run(['loop', 'coded'], { env: { RAFA_OUTPUT: 'events' }, registry: CODED_REGISTRY });

    expect(stdout).toBe('rafa· error            rafa: x [git:no-identity]\n');
    expect(stdout).not.toContain('hint');
    expect(stderr).toBe('');
  });

  it('keeps the stack of a coded error at debug verbosity 2', async () => {
    const { stdout, stderr } = await run(['--verbose=2', 'loop', 'coded'], { registry: CODED_REGISTRY });

    expect(stdout).toMatch(/^debug: /);
    expect(stdout).toContain('LoopError');
    expect(stderr).toBe(`rafa: x [git:no-identity]\n  hint: ${HINT}\n`);
  });
});

describe('a failure carrying an answer', () => {
  /** What the refusals here had finished before they refused. */
  const RESULT = { steps: ['branch'] };

  /** The fixture commands: a refusal with an answer, one with none after a result, an answer JSON cannot hold, and an early stop. */
  const ANSWERED_REGISTRY = createCommandRegistry({
    subjects: [{ name: 'loop', summary: 'the loop' }],
    commands: [
      command('loop', 'answered', {
        outputs: ['text', 'json', 'events'],
        run: async () => { throw new CommandExit(3, 'clean-up failed', { answered: { answer: { result: RESULT }, draw: false } }); },
      }),
      command('loop', 'dropped', {
        outputs: ['text', 'json', 'events'],
        run: async (context) => {
          context.output.result(RESULT);
          throw new CommandExit(3, 'clean-up failed');
        },
      }),
      command('loop', 'bigint', {
        run: async () => { throw new CommandExit(3, 'clean-up failed', { answered: { answer: { result: 10n }, draw: false } }); },
      }),
      command('loop', 'early', {
        run: async () => { throw new CommandExit(0, '', { answered: { answer: { result: RESULT }, draw: false } }); },
      }),
    ],
  });

  /** The terminal event of `clean-up failed` from the action `action`, with no data. */
  const failed = (action: string): CliEvent => ({
    type: 'result',
    ok: false,
    error: { code: 'command_exit', message: 'clean-up failed', cause: 'cli:command-exit', module: 'loop', action },
    ts: NOW.toISOString(),
  });

  it('holds the answer as data beside the error in json mode, with the exit code thrown', async () => {
    const { outcome, stdout, stderr } = await run(['--output=json', 'loop', 'answered'], { registry: ANSWERED_REGISTRY });

    expect(outcome.exitCode).toBe(3);
    expect(eventsOf(stdout)).toEqual([
      { type: 'start', command: 'loop answered', ts: NOW.toISOString() },
      { ...failed('answered'), data: RESULT } as CliEvent,
    ]);
    expect(outcome.result).toEqual({ ...failed('answered'), data: RESULT } as never);
    expect(stderr).toBe('');
  });

  it('writes the failure line alone on stderr in text mode, and nothing on stdout', async () => {
    const { outcome, stdout, stderr } = await run(['loop', 'answered'], { registry: ANSWERED_REGISTRY });

    expect(outcome.exitCode).toBe(3);
    expect(stderr).toBe('clean-up failed\n');
    expect(stdout).toBe('');
  });

  it('writes its one error line in events mode', async () => {
    const { outcome, stdout, stderr } = await run(['loop', 'answered'], { env: { RAFA_OUTPUT: 'events' }, registry: ANSWERED_REGISTRY });

    expect(outcome.exitCode).toBe(3);
    expect(stdout).toBe('rafa· error            clean-up failed\n');
    expect(stderr).toBe('');
  });

  it.each([
    ['one that gave nothing', 'refuse', REGISTRY, 'plan is not ready'],
    ['one that handed over a result before it threw', 'dropped', ANSWERED_REGISTRY, 'clean-up failed'],
  ])('gives a failure with no answer its record with no data key, for %s', async (_title, action, registry, message) => {
    const { outcome, stdout } = await run(['--output=json', 'loop', action], { registry });

    expect(outcome.exitCode).toBe(3);
    const last = stdout.trimEnd().split('\n')
      .at(-1);
    expect(last).toBe(
      `{"type":"result","ok":false,"error":{"code":"command_exit","message":"${message}","cause":"cli:command-exit",`
      + `"module":"loop","action":"${action}"},"ts":"${NOW.toISOString()}"}`,
    );
    expect(outcome.result).not.toHaveProperty('data');
  });

  it('ends an answer JSON cannot hold as result_unwritable, with exit code 1', async () => {
    const { outcome, stdout } = await run(['--output=json', 'loop', 'bigint'], { registry: ANSWERED_REGISTRY });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.result).toMatchObject({ ok: false, error: { code: 'result_unwritable' } });
    expect(eventsOf(stdout)).toHaveLength(2);
  });

  it('reads no answer from an exit with code 0', async () => {
    const { outcome } = await run(['--output=json', 'loop', 'early'], { registry: ANSWERED_REGISTRY });

    expect(outcome).toEqual({ exitCode: 0, result: { type: 'result', ok: true, ts: NOW.toISOString() } });
  });
});

describe('events mode', () => {
  /** A registry whose one command declares the events output, writing a line and a named event. */
  const EVENTS_REGISTRY = createCommandRegistry({
    subjects: [{ name: 'loop', summary: 'the loop' }],
    commands: [
      command('loop', 'start', {
        outputs: ['text', 'json', 'events'],
        run: async (context) => {
          seen = { context, active: activeOutput() };
          context.output.info('starting');
          context.output.emit({ type: 'event', name: 'halt', summary: 'halt            checkout moved', data: {}, ts: NOW.toISOString() });
        },
      }),
    ],
  });

  it('prints only the rafa· lines of a command that declares events', async () => {
    const { stdout, outcome } = await run(['loop', 'start'], { env: { RAFA_OUTPUT: 'events' }, registry: EVENTS_REGISTRY });

    expect(stdout).toBe('rafa· halt            checkout moved\n');
    expect(outcome.exitCode).toBe(0);
    expect(seen?.context.outputMode).toBe('events');
    expect(activeOutputMode()).toBe('text');
  });

  it.each([
    ['a refusal with a message', new CommandExit(1, '\n❌ Plan file not found: x.md\n   Nothing was dispatched.'), 'rafa· error            ❌ Plan file not found: x.md Nothing was dispatched.\n'],
    ['a refusal with no message', new CommandExit(2), 'rafa· error            exit code 2\n'],
    ['a thrown error', new Error('boom'), 'rafa· error            rafa: boom\n'],
  ])('ends %s as one rafa· error line on stdout, and nothing on stderr', async (_label, thrown, line) => {
    const registry = createCommandRegistry({
      subjects: [{ name: 'loop', summary: 'the loop' }],
      commands: [command('loop', 'start', { outputs: ['text', 'json', 'events'], run: async () => { throw thrown; } })],
    });

    const { stdout, stderr, outcome } = await run(['loop', 'start'], { env: { RAFA_OUTPUT: 'events' }, registry });

    expect(stdout).toBe(line);
    expect(stderr).toBe('');
    expect(outcome.exitCode).not.toBe(0);
  });

  it('runs a command that does not declare events as text', async () => {
    const { stdout } = await run(['loop', 'start'], { env: { RAFA_OUTPUT: 'events' } });

    expect(stdout).toBe('starting\nstep: load\n');
    expect(seen?.context.outputMode).toBe('text');
  });
});

describe('text mode', () => {
  it('writes what the command writes and no event', async () => {
    const { outcome, stdout, stderr } = await run(['loop', 'start']);

    expect(stdout).toBe('starting\nstep: load\n');
    expect(stderr).toBe('');
    expect(outcome.exitCode).toBe(0);
    expect(outcome.result).toEqual({ type: 'result', ok: true, ts: NOW.toISOString() });
  });

  it('writes a result the command gave as the text adapter writes one', async () => {
    const { stdout } = await run(['loop', 'status']);

    expect(stdout).toBe('result: {"tasks":2}\n');
  });

  it.each([
    ['a refusal with a message, as the command gave it', ['loop', 'refuse'], 3, 'plan is not ready\n'],
    ['a refusal without one, as nothing', ['loop', 'quiet'], 2, ''],
    ['a thrown error, named by rafa', ['loop', 'crash'], 1, 'rafa: boom\n'],
    ['an unknown subject, named by rafa', ['bogus'], 1, 'rafa: unknown subject or command "bogus"\n'],
    [
      'a spec parseArgs refuses, named by rafa',
      ['loop', 'spec'],
      1,
      'rafa: command "loop spec" declares arguments or flags that cannot be read:'
        + ' parseArgs: the spelling "p" names both flag "plan" and flag "path"\n',
    ],
  ])('writes %s to stderr and nothing to stdout', async (_title, argv, exitCode, stderrText) => {
    const { outcome, stdout, stderr } = await run(argv);

    expect(outcome.exitCode).toBe(exitCode);
    expect(stderr).toBe(stderrText);
    expect(stdout).toBe('');
  });

  it('writes the stack of a thrown error as a debug line at verbosity 2', async () => {
    const { stdout, stderr } = await run(['--verbose=2', 'loop', 'crash']);

    expect(stdout.startsWith('debug: Error: boom\n')).toBe(true);
    expect(stderr).toBe('rafa: boom\n');
  });

  it('writes the default usage line for a help request, and the text a renderer answers when one is handed in', async () => {
    const requests: string[] = [];
    const plain = await run([]);
    const rendered = await run(['help', 'loop'], {
      renderHelp: (request, registry) => {
        requests.push(request.level);
        return `${registry.actionsOf('loop').length} actions\n`;
      },
    });

    expect(plain.stdout).toBe(renderUsage({ level: 'root' }));
    expect(plain.stdout).toBe('usage: rafa <subject> <action> [args] [flags]\n');
    expect(rendered.stdout).toBe(`${REGISTRY.actionsOf('loop').length} actions\n`);
    expect(requests).toEqual(['subject']);
  });

  it('writes no help text in json mode, only the two events', async () => {
    const { stdout } = await run(['--output=json', 'loop', '--help']);

    expect(eventsOf(stdout).map((event) => event.type)).toEqual(['start', 'result']);
  });

  it('writes the one version line for --version and exits 0, and no line in json mode', async () => {
    const text = await run(['--version']);
    const json = await run(['--output=json', '--version']);

    expect(text.stdout).toBe(`${versionLine()}\n`);
    expect(text.stdout).toBe(`rafa ${version}\n`);
    expect(text.stderr).toBe('');
    expect(text.outcome.exitCode).toBe(0);
    expect(text.outcome.result).toEqual({ type: 'result', ok: true, ts: NOW.toISOString() });
    expect(eventsOf(json.stdout).map((event) => event.type)).toEqual(['start', 'result']);
    expect(json.stdout).not.toContain(versionLine());
  });

  it('refuses --version beside a routing word, writing no version line', async () => {
    const { outcome, stdout, stderr } = await run(['loop', '--version']);

    expect(outcome.exitCode).toBe(1);
    expect(stderr).toBe('rafa: "--version" is typed alone and takes no other word; got "loop"\n');
    expect(stdout).toBe('');
  });

  it('writes a usage line for each help level by default', () => {
    const route = routeLine(REGISTRY, ['help', 'loop', 'start']);
    const request = route.kind === 'help'
      ? route.request
      : null;

    expect(request === null
      ? null
      : renderUsage(request)).toBe('usage: rafa loop start [args] [flags]\n');
    expect(renderUsage({ level: 'subject', subject: { name: 'loop', summary: 'the loop' } }))
      .toBe('usage: rafa loop <action> [args] [flags]\n');
  });
});

describe('deprecation lines', () => {
  it.each([
    ['an alias', ['start'], 'rafa: "rafa start" is deprecated; use "rafa loop start"\n'],
    ['an alias spelled as a subject', ['plan', '--spec=x.md'], 'rafa: "rafa plan" is deprecated; use "rafa plan create"\n'],
    ['a deprecated command', ['loop', 'old'], 'rafa: "rafa loop old" is deprecated since 0.2.0; use "rafa loop start"\n'],
    ['the canonical spelling', ['loop', 'start'], ''],
    ['a help request naming an alias', ['start', '--help'], ''],
  ])('writes one line to stderr, or none, for %s in text mode', async (_title, argv, stderrText) => {
    const { stderr } = await run(argv);

    expect(stderr).toBe(stderrText);
  });

  it('writes the line once to stderr in json mode, keeping stdout to its events', async () => {
    const { stdout, stderr } = await run(['--output=json', 'start']);

    expect(stderr).toBe('rafa: "rafa start" is deprecated; use "rafa loop start"\n');
    expect(eventsOf(stdout).map((event) => event.type)).toEqual(['start', 'log', 'step', 'result']);
  });

  it('answers no line for a command reached by its own spelling', () => {
    const route = routeLine(REGISTRY, ['loop', 'start']);

    expect(route.kind === 'command'
      ? deprecationLine(route)
      : 'not a command').toBeNull();
  });

  it('names a deprecated command reached through an alias once, with the version and the declared use', () => {
    const registry = createCommandRegistry({
      subjects: [{ name: 'loop', summary: 'the loop' }],
      commands: [command('loop', 'begin', { aliases: ['begin'], deprecated: { since: '0.2.0', use: 'loop start' } })],
    });
    const route = routeLine(registry, ['begin']);

    expect(route.kind === 'command'
      ? deprecationLine(route)
      : null).toBe('rafa: "rafa begin" is deprecated since 0.2.0; use "rafa loop start"');
  });
});

describe('deprecated flags', () => {
  /** The flag `effort report` keeps, declared here twice: deprecated, and not. */
  const jsonFlag = (deprecated: boolean): RafaCommand['flags'][number] => ({
    name: 'json',
    description: 'The old spelling.',
    type: 'boolean',
    aliases: ['j'],
    ...(deprecated
      ? { deprecated: { use: '--output=json' } }
      : {}),
  });

  /** A registry whose `effort report` declares the flag, answering the mode it ran in as its result. */
  const registryWith = (deprecated: boolean): DispatchOptions['registry'] => createCommandRegistry({
    subjects: [{ name: 'effort', summary: 'effort' }],
    commands: [
      command('effort', 'report', {
        aliases: ['rep'],
        flags: [jsonFlag(deprecated), { name: 'kind', description: 'The kind.', type: 'string' }],
        run: async (context) => {
          seen = { context, active: activeOutput() };
          context.output.result({ mode: context.outputMode });
        },
      }),
    ],
  });

  /** The line a typed spelling of the flag writes. */
  const lineFor = (typed: string): string => `rafa: "rafa effort report ${typed}" is deprecated; use "rafa effort report --output=json"\n`;

  it('reads the flag as its use, writing one line to stderr and handing argv as typed', async () => {
    const { outcome, stdout, stderr } = await run(['effort', 'report', '--json', '--kind=task'], { registry: registryWith(true) });

    expect(stderr).toBe(lineFor('--json'));
    expect(eventsOf(stdout).map((event) => event.type)).toEqual(['start', 'result']);
    expect(outcome.result).toMatchObject({ ok: true, data: { mode: 'json' } });
    expect(seen?.context.argv).toEqual(['--json', '--kind=task']);
    expect(seen?.context.flags).toEqual({ output: 'json', kind: 'task' });
  });

  it.each([
    ['typed twice', ['--json', '--json'], '--json'],
    ['typed with one dash', ['-json'], '-json'],
    ['typed as its alias', ['-j'], '-j'],
  ])('writes one line naming the first spelling, and runs in json mode, when %s', async (_title, words, typed) => {
    const { outcome, stderr } = await run(['effort', 'report', ...words], { registry: registryWith(true) });

    expect(stderr).toBe(lineFor(typed));
    expect(outcome.result).toMatchObject({ ok: true, data: { mode: 'json' } });
  });

  it('writes the line after the deprecation line of the alias it is typed under', async () => {
    const { stderr } = await run(['rep', '--json'], { registry: registryWith(true) });

    expect(stderr).toBe(`rafa: "rafa rep" is deprecated; use "rafa effort report"\n${lineFor('--json')}`);
  });

  it.each([
    ['after a --', ['--', '--json'], true],
    ['with a value', ['--json=true'], true],
    ['negated', ['--no-json'], true],
    ['declared with no deprecation', ['--json'], false],
  ])('reads no deprecated flag %s, writing no line and running in text mode', async (_title, words, deprecated) => {
    const { stdout, stderr } = await run(['effort', 'report', ...words], { registry: registryWith(deprecated) });

    expect(stderr).toBe('');
    expect(stdout).toBe('result: {"mode":"text"}\n');
  });

  it('writes no line for a help request typing the flag', async () => {
    const { stderr, outcome } = await run(['effort', 'report', '--json', '--help'], { registry: registryWith(true) });

    expect(stderr).toBe('');
    expect(outcome.exitCode).toBe(0);
  });
});

describe('what a command runs with', () => {
  it('hands the words after its action as argv, and the rest of the line to args and flags', async () => {
    await run(['-v', 'loop', 'start', '--plan=x', 'extra']);

    expect(seen?.context.argv).toEqual(['--plan=x', 'extra']);
    expect(seen?.context.args).toEqual(['extra']);
    expect(seen?.context.flags).toEqual({ v: true, plan: 'x' });
    expect(seen?.context.verbosity).toBe(1);
    expect(seen?.context.outputMode).toBe('text');
    expect(Object.isFrozen(seen?.context)).toBe(true);
    expect(Object.isFrozen(seen?.context.argv)).toBe(true);
  });

  it('reads the line against the command spec, its aliases and defaults', async () => {
    await run(['usage']);
    const defaults = seen?.context;
    await run(['usage', 'stub-a', '-p', 'OTHER.md']);
    const given = seen?.context;

    expect(defaults?.flags).toEqual({ plan: 'PLAN.md' });
    expect(given?.flags).toEqual({ plan: 'OTHER.md' });
    expect(given?.args).toEqual(['stub-a']);
    expect(given?.argv).toEqual(['stub-a', '-p', 'OTHER.md']);
  });

  it('hands the registry the line was routed through: the caller one with no module, and one holding the mount otherwise', async () => {
    await run(['loop', 'start']);
    const bare = seen?.context.registry;
    await run(['loop', 'start'], { modules: MODULES, importModule });
    const mounted = seen?.context.registry;

    expect(bare).toBe(REGISTRY);
    expect(REGISTRY.mounts()).toEqual([]);
    expect(mounted).not.toBe(REGISTRY);
    expect(mounted?.mounts().map((mount) => [mount.name, mount.commands])).toEqual([['linear', [ISSUE_NEXT]]]);
  });

  it('hands a mounted action the words after its module action', async () => {
    const { stdout, stderr } = await run(['module', 'exec', 'linear', 'next', '--since=today'], { modules: MODULES, importModule });

    expect(seen?.context.argv).toEqual(['--since=today']);
    expect(stdout).toBe(
      'warn: module "broken": skipped "/modules/broken/commands.ts": import failed: Unexpected token at 3:1\nnext issue\n',
    );
    expect(stderr).toBe('');
  });

  it('runs an exec action itself when the line names no module', async () => {
    const { stdout } = await run(['module', 'exec']);

    expect(stdout).toBe('exec itself\n');
  });

  it('hands the signal it was given', async () => {
    const controller = new AbortController();

    await run(['loop', 'start'], { signal: controller.signal });

    expect(seen?.context.signal).toBe(controller.signal);
  });

  it('writes each module warning at warn level after the start event', async () => {
    const { stdout } = await run(['--output=json', 'loop', 'start'], { modules: MODULES, importModule });

    const events = eventsOf(stdout);

    expect(events.map((event) => event.type)).toEqual(['start', 'log', 'log', 'step', 'result']);
    expect(events[1]).toMatchObject({
      type: 'log',
      level: 'warn',
      message: 'module "broken": skipped "/modules/broken/commands.ts": import failed: Unexpected token at 3:1',
    });
  });

  it('writes each warning it is handed after the start event and ahead of the module warnings', async () => {
    const warnings = ['module "demo": refused for this case'];
    const json = await run(['--output=json', 'loop', 'start'], { modules: MODULES, importModule, warnings });
    const text = await run(['loop', 'start'], { warnings });

    const opening = eventsOf(json.stdout).slice(0, 3);
    const told = opening.map((event) => [event.type, 'message' in event
      ? event.message
      : null]);

    expect(told).toEqual([
      ['start', null],
      ['log', 'module "demo": refused for this case'],
      ['log', 'module "broken": skipped "/modules/broken/commands.ts": import failed: Unexpected token at 3:1'],
    ]);
    expect(text.stdout.split('\n')[0]).toBe('warn: module "demo": refused for this case');
  });
});

describe('the active output and the exit code', () => {
  it('runs the command with its context output as the active output, and leaves the one set before in place', async () => {
    const sentinel = createJsonOutput({ stream: memoryStream().stream });
    setActiveOutput(sentinel);

    await run(['loop', 'start']);

    expect(seen?.active).toBe(seen?.context.output);
    expect(seen?.active).not.toBe(sentinel);
    expect(activeOutput()).toBe(sentinel);
  });

  it('leaves the output set before in place when the command throws', async () => {
    const before = activeOutput();

    await run(['loop', 'crash']);

    expect(activeOutput()).toBe(before);
  });

  it('runs the command in the invocation output mode beside its output, and leaves the mode set before in place', async () => {
    const during: string[] = [];
    const after: string[] = [];
    const registry = createCommandRegistry({
      subjects: [{ name: 'loop', summary: 'the loop' }],
      commands: [command('loop', 'mode', {
        run: async () => {
          during.push(activeOutputMode());
        },
      })],
    });

    setActiveOutput(createJsonOutput({ stream: memoryStream().stream }), 'json');
    await run(['loop', 'mode'], { registry });
    after.push(activeOutputMode());

    setActiveOutput(null);
    await run(['--output=json', 'loop', 'mode'], { registry });
    after.push(activeOutputMode());

    expect(during).toEqual(['text', 'json']);
    expect(after).toEqual(['json', 'text']);
  });

  it('reads no process exit code a command sets, ending that command as a success, in a process of its own', () => {
    const cwd = mkdtempSync(join(tempBase, 'exit-code-'));
    plantProjectConfig(cwd);
    writeFileSync(join(cwd, 'probe.ts'), [
      `(await import(${JSON.stringify(join(CLI_DIR, '..', 'adapter-registry.ts'))})).registerCoreAdapters();`,
      `const { dispatch } = await import(${JSON.stringify(join(CLI_DIR, 'dispatch.ts'))});`,
      `const { createCommandRegistry } = await import(${JSON.stringify(fileURLToPath(import.meta.resolve('@open-tomato/rafa/cli/registry')))});`,
      'const registry = createCommandRegistry({',
      '  subjects: [{ name: "loop", summary: "the loop" }],',
      '  commands: [{',
      '    name: "loop exit-code", description: "Sets the exit code.", subject: "loop", action: "exit-code",',
      '    summary: "sets it", args: [], flags: [], examples: [], outputs: ["text"],',
      '    run: async () => { process.exitCode = 1; },',
      '  }],',
      '});',
      'const sink = { write: () => true };',
      `const outcome = await dispatch(["loop", "exit-code"], { registry, env: {}, stdout: sink, stderr: sink, cwd: ${JSON.stringify(cwd)}, home: ${JSON.stringify(HOME)} });`,
      'console.log(JSON.stringify({ exitCode: outcome.exitCode, ok: outcome.result.ok, processExitCode: process.exitCode ?? null }));',
      '',
    ].join('\n'));

    const child = Bun.spawnSync([process.execPath, 'probe.ts'], { cwd, env: {} });
    const lines = child.stdout
      .toString()
      .trimEnd()
      .split('\n');

    expect(cwd.startsWith(tempBase)).toBe(true);
    expect(child.stderr.toString()).toBe('');
    expect(JSON.parse(lines.at(-1) ?? 'null')).toEqual({ exitCode: 0, ok: true, processExitCode: 1 });
    expect(child.exitCode).toBe(1);
  });

  it('sets no process exit code, whatever the invocation ends with', async () => {
    const before = process.exitCode;

    const { outcome } = await run(['loop', 'refuse']);

    expect(outcome.exitCode).toBe(3);
    expect(process.exitCode).toBe(before);
  });
});

describe('the running command', () => {
  /** A record set ahead of the invocation, so leaving it in place is told apart from clearing it. */
  const OUTER = command('outer', 'probe');

  /** A registry whose commands read the running record while they run. */
  function probeRegistry(during: (RunningCommand | null)[]): CommandRegistry {
    return createCommandRegistry({
      subjects: [{ name: 'loop', summary: 'the loop' }],
      commands: [
        command('loop', 'returns', {
          flags: [{ name: 'resolve', description: 'Resolves.', type: 'boolean' }],
          run: async () => {
            during.push(runningCommand());
          },
        }),
        command('loop', 'throws', {
          run: async () => {
            during.push(runningCommand());
            throw new Error('boom');
          },
        }),
      ],
    });
  }

  it('records a command that returns with its parsed flags while it runs, and leaves the record set before in place', async () => {
    const during: (RunningCommand | null)[] = [];
    const registry = probeRegistry(during);
    setRunningCommand(OUTER, {});

    const { outcome } = await run(['loop', 'returns', '--resolve'], { registry });

    expect(outcome.exitCode).toBe(0);
    expect(during).toHaveLength(1);
    expect(during[0]?.command).toBe(registry.find('loop', 'returns'));
    expect(during[0]?.flags.resolve).toBe(true);
    expect(runningCommand()?.command).toBe(OUTER);
  });

  it('records a command that throws while it runs, and leaves the record set before in place once it ends as command_error', async () => {
    const during: (RunningCommand | null)[] = [];
    const registry = probeRegistry(during);
    setRunningCommand(OUTER, {});

    const { outcome, stderr } = await run(['loop', 'throws'], { registry });

    expect(outcome.exitCode).toBe(1);
    expect(stderr).toBe('rafa: boom\n');
    expect(during[0]?.command.name).toBe('loop throws');
    expect(runningCommand()?.command).toBe(OUTER);
  });

  it('records nothing for a help request, reading no record while the help is rendered', async () => {
    const rendering: (RunningCommand | null)[] = [];

    const { outcome } = await run(['loop', 'start', '--help'], {
      renderHelp: () => {
        rendering.push(runningCommand());
        return 'help\n';
      },
    });

    expect(outcome.exitCode).toBe(0);
    expect(rendering).toEqual([null]);
    expect(runningCommand()).toBeNull();
  });
});

describe('the dangerous phrases', () => {
  /** The phrase the probe command declares for `dangerous.acceptStaleRefs`. */
  const PHRASE = 'check 4 re-stamps every reference as reviewed';

  /** Phrases set ahead of the invocation, so leaving them in place is told apart from clearing them. */
  const OUTER: DangerousPhrases = { 'dangerous.acceptVersionCollision': 'the outer phrase' };

  /** A project of its own, its config setting `dangerous.acceptStaleRefs` off its default. */
  const DANGEROUS_PROJECT = join(tempBase, 'dangerous-project');
  const dangerousFile = plantProjectConfig(DANGEROUS_PROJECT, 'dangerous:\n  acceptStaleRefs: true\n');

  /** A registry of a command declaring the phrase and one declaring none, each loading the config while it runs. */
  function probeRegistry(during: DangerousPhrases[], lines: string[]): CommandRegistry {
    const probe = async (): Promise<void> => {
      during.push(dangerousPhrases());
      await loadConfig({ root: DANGEROUS_PROJECT, home: HOME }, {}, (line) => {
        lines.push(line);
      });
    };
    return createCommandRegistry({
      subjects: [{ name: 'plan', summary: 'plans' }],
      commands: [
        command('plan', 'declares', { dangerous: { 'dangerous.acceptStaleRefs': PHRASE }, run: probe }),
        command('plan', 'plain', { run: probe }),
        command('plan', 'throws', {
          dangerous: { 'dangerous.acceptStaleRefs': PHRASE },
          run: async () => {
            during.push(dangerousPhrases());
            throw new Error('boom');
          },
        }),
      ],
    });
  }

  it('ends the pass line of a key the command declares with its phrase, and leaves the phrases set before in place', async () => {
    const during: DangerousPhrases[] = [];
    const lines: string[] = [];
    const previous = setDangerousPhrases(OUTER);
    try {
      const { outcome } = await run(['plan', 'declares'], { cwd: DANGEROUS_PROJECT, registry: probeRegistry(during, lines) });

      expect(outcome.exitCode).toBe(0);
      expect(during).toEqual([{ 'dangerous.acceptStaleRefs': PHRASE }]);
      expect(lines).toEqual([`dangerous.acceptStaleRefs: true (${dangerousFile}, entry 0); ${PHRASE}`]);
      expect(dangerousPhrases()).toEqual(OUTER);
    } finally {
      restoreDangerousPhrases(previous);
    }
  });

  it('writes the bare pass line for a command declaring no phrase, hiding the phrases set before while it runs', async () => {
    const during: DangerousPhrases[] = [];
    const lines: string[] = [];
    const previous = setDangerousPhrases(OUTER);
    try {
      const { outcome } = await run(['plan', 'plain'], { cwd: DANGEROUS_PROJECT, registry: probeRegistry(during, lines) });

      expect(CONFIG_DEFAULTS.dangerousAcceptStaleRefs).toBe(false);
      expect(dangerousKeys()).toContain('dangerous.acceptStaleRefs');
      expect(outcome.exitCode).toBe(0);
      expect(during).toEqual([{}]);
      expect(lines).toEqual([`dangerous.acceptStaleRefs: true (${dangerousFile}, entry 0)`]);
      expect(dangerousPhrases()).toEqual(OUTER);
    } finally {
      restoreDangerousPhrases(previous);
    }
  });

  it('reads the phrases of a command that throws while it runs, and none once it ends as command_error', async () => {
    const during: DangerousPhrases[] = [];

    const { outcome } = await run(['plan', 'throws'], { cwd: DANGEROUS_PROJECT, registry: probeRegistry(during, []) });

    expect(outcome.exitCode).toBe(1);
    expect(during).toEqual([{ 'dangerous.acceptStaleRefs': PHRASE }]);
    expect(dangerousPhrases()).toEqual({});
  });
});

/** The hint rafa's list gives `input:invalid-value`, which a relative working directory is refused with. */
const INVALID_VALUE_HINT = 'pass one of the values the message lists';

describe('the project a command runs in', () => {
  it('hands the project resolved from a subdirectory of its root, the root a real path', async () => {
    const { outcome } = await run(['loop', 'start'], { cwd: join(PROJECT, 'sub') });

    expect(outcome.exitCode).toBe(0);
    expect(seen?.context.project).toMatchObject({ found: true, root: realpathSync(PROJECT), home: HOME });
    expect(seen?.context.project?.project.configFile).toBe(join(realpathSync(PROJECT), '.rafa', 'config.yaml'));
  });

  it('refuses a command outside a project with the init hint and exit code 1, never running it or printing its deprecation line', async () => {
    const { outcome, stdout, stderr } = await run(['start'], { cwd: OUTSIDE });

    expect(seen).toBeNull();
    expect(outcome.exitCode).toBe(1);
    expect(outcome.result).toMatchObject({ ok: false, error: { code: 'no_project', message: initHint(OUTSIDE), cause: 'cli:no-project' } });
    expect(stdout).toBe('');
    expect(stderr).toBe(`rafa: ${initHint(OUTSIDE)}\n`);
  });

  it('carries the init hint in the one result event in json mode, writing nothing to stderr', async () => {
    const { outcome, stdout, stderr } = await run(['--output=json', 'loop', 'status'], { cwd: OUTSIDE });

    expect(outcome.exitCode).toBe(1);
    expect(stderr).toBe('');
    expect(eventsOf(stdout)).toEqual([
      { type: 'start', command: 'loop status', ts: NOW.toISOString() },
      {
        type: 'result',
        ok: false,
        error: { code: 'no_project', message: initHint(OUTSIDE), cause: 'cli:no-project' },
        ts: NOW.toISOString(),
      },
    ]);
  });

  it('runs a command declaring needsProject false with no project, reading neither the working directory nor the home', async () => {
    const registry = createCommandRegistry({
      subjects: [{ name: 'loop', summary: 'the loop' }],
      commands: [command('loop', 'anywhere', { needsProject: false }), command('loop', 'start')],
    });
    const unreadable = { registry, cwd: 'not/absolute', home: 'not/absolute/either' };

    const anywhere = await run(['loop', 'anywhere'], unreadable);
    const project = seen?.context.project;
    const start = await run(['loop', 'start'], unreadable);

    expect([anywhere.outcome.exitCode, project]).toEqual([0, null]);
    expect(start.outcome.exitCode).toBe(1);
    expect(start.outcome.result).toMatchObject({
      ok: false,
      error: { code: 'no_project', message: expect.stringContaining('not/absolute'), cause: 'input:invalid-value' },
    });
  });

  it('ends a relative working directory as no_project with the cause and hint of the ScopeError the walk threw', async () => {
    const { outcome, stderr } = await run(['loop', 'start'], { cwd: 'not/absolute' });
    const json = await run(['--output=json', 'loop', 'start'], { cwd: 'not/absolute' });

    expect(seen).toBeNull();
    expect(outcome.exitCode).toBe(1);
    expect(json.outcome.result).toMatchObject({
      ok: false,
      error: {
        code: 'no_project',
        message: 'rafa scope: start directory is "not/absolute", expected an absolute path',
        cause: 'input:invalid-value',
        hint: INVALID_VALUE_HINT,
        module: 'project',
      },
    });
    expect(stderr).toContain(`[input:invalid-value]\n  hint: ${INVALID_VALUE_HINT}\n`);
  });

  it('answers a help request, a routing refusal and an unreadable spec without reading the working directory', async () => {
    const unreadable = { cwd: 'not/absolute', home: 'not/absolute/either' };

    const help = await run(['loop', '--help'], unreadable);
    const refusal = await run(['nonesuch'], unreadable);
    const spec = await run(['loop', 'spec'], unreadable);

    expect(help.outcome.exitCode).toBe(0);
    expect([refusal.outcome.result, spec.outcome.result]).toMatchObject([
      { ok: false, error: { code: 'unknown_subject', cause: 'cli:unknown-subject' } },
      { ok: false, error: { code: 'invalid_spec', cause: 'cli:invalid-spec' } },
    ]);
  });
});

describe('a flag the command does not declare', () => {
  /** The stderr text the refusal of `--dry-run` and `--bogus` on `loop start` writes in text mode. */
  const REFUSED = 'rafa: unknown flags "--dry-run", "--bogus" for "rafa loop start"; its flags are --plan [cli:unknown-flag]\n'
    + '  hint: run rafa loop start --help for its flags\n';

  it('refuses it with exit code 2 before the command runs, naming each undeclared flag and the declared ones', async () => {
    const refused = await run(['loop', 'start', '--dry-run', '--plan=x', '--bogus', '--dry-run']);
    const refusedSeen = seen;
    const control = await run(['-v', 'loop', 'start', '--plan=x', '--', '--dry-run']);

    expect(refused.outcome.exitCode).toBe(2);
    expect(refused.stderr).toBe(REFUSED);
    expect(refused.stdout).toBe('');
    expect(refusedSeen).toBeNull();
    expect(control.outcome.exitCode).toBe(0);
    expect(control.stdout).toStartWith('starting\n');
    expect(seen?.context.args).toEqual(['--dry-run']);
  });

  it('carries the code, the cause, the hint and the command in the one result event in json mode, writing nothing to stderr', async () => {
    const { outcome, stdout, stderr } = await run(['--output=json', 'loop', 'start', '--dry-run']);
    const events = eventsOf(stdout);

    expect(outcome.exitCode).toBe(2);
    expect(stderr).toBe('');
    expect(events.map((event) => event.type)).toEqual(['start', 'result']);
    expect(events[1]).toEqual({
      type: 'result',
      ok: false,
      error: {
        code: 'unknown_flag',
        message: 'unknown flag "--dry-run" for "rafa loop start"; its flags are --plan',
        cause: 'cli:unknown-flag',
        hint: 'run rafa loop start --help for its flags',
        module: 'loop',
        action: 'start',
      },
      ts: NOW.toISOString(),
    });
    expect(seen).toBeNull();
  });

  it('refuses one on a mounted module command, naming it as its line was routed', async () => {
    const { outcome, stdout } = await run(
      ['--output=json', 'module', 'exec', 'linear', 'next', '--since=today', '--until=never'],
      { modules: MODULES, importModule },
    );

    expect(outcome.exitCode).toBe(2);
    expect(outcome.result.error).toMatchObject({
      code: 'unknown_flag',
      message: 'unknown flag "--until=never" for "rafa module exec linear next"; its flags are --since',
      hint: 'run rafa module exec linear next --help for its flags',
    });
    expect(eventsOf(stdout).filter((event) => event.type === 'log')).toHaveLength(1);
    expect(seen).toBeNull();
  });

  it.each([['--help'], ['-h']])('prints the help and exits 0 for %s beside an undeclared flag', async (help) => {
    const { outcome, stdout, stderr } = await run(['loop', 'start', '--bogus', help]);

    expect(outcome.exitCode).toBe(0);
    expect(stdout).toBe('usage: rafa loop start [args] [flags]\n');
    expect(stderr).toBe('');
    expect(seen).toBeNull();
  });

  it('reads the line after its deprecated flags, and tells an unreadable spec first', async () => {
    const deprecated = await run(['effort', 'report', '--json'], {
      registry: createCommandRegistry({
        subjects: [{ name: 'effort', summary: 'effort' }],
        commands: [command('effort', 'report', {
          flags: [{ name: 'json', description: 'The old spelling.', type: 'boolean', deprecated: { use: '--output=json --bogus' } }],
        })],
      }),
    });
    const spec = await run(['loop', 'spec', '--bogus']);

    expect(deprecated.outcome.result.error).toMatchObject({ code: 'unknown_flag', message: startsWith('unknown flag "--bogus" ') });
    expect(spec.outcome.result.error).toMatchObject({ code: 'invalid_spec' });
  });

  it('refuses it without reading the working directory or the home', async () => {
    const { outcome } = await run(['loop', 'start', '--bogus'], { cwd: 'not/absolute', home: 'not/absolute/either' });

    expect(outcome.exitCode).toBe(2);
    expect(outcome.result.error).toMatchObject({ code: 'unknown_flag', cause: 'cli:unknown-flag' });
  });
});

describe('dispatch handing a command its module\'s config key', () => {
  /** The value the project's config sets under the key, a mapping handed over whole. */
  const layers = { layers: [{ name: 'core', modules: ['@open-tomato/rafa'] }], wip: 3 };

  /** A project setting `atlas` beside the scaffold's settings. */
  const keyed = join(tempBase, 'module-key-set');
  plantProjectConfig(keyed, `${projectConfigText()}\natlas:\n  layers:\n    - name: core\n      modules: ['@open-tomato/rafa']\n  wip: 3\n`);

  /** Three entries over one file: one declaring `atlas`, one declaring `other`, one declaring none. */
  const entries = [
    { name: 'atlas', entry: '/modules/atlas/commands.ts', configKey: 'atlas' },
    { name: 'unset', entry: '/modules/unset/commands.ts', configKey: 'other' },
    { name: 'bare', entry: '/modules/bare/commands.ts' },
  ];
  const importAny: ModuleImporter = async () => ({ default: [ISSUE_NEXT] });

  /** The keys in place before the describe, put back after each case. */
  let held: readonly string[] = [];
  beforeEach(() => {
    held = setModuleConfigKeys(['atlas', 'other']);
  });
  afterEach(() => {
    setModuleConfigKeys(held);
  });

  /** What the last command run saw, read past the narrowing a reset to null leaves. */
  const lastSeen = (): typeof seen => seen;

  /** The `moduleConfig` the command a line routes to ran with, in `cwd`. */
  async function moduleConfigFor(argv: readonly string[], cwd: string): Promise<unknown> {
    seen = null;
    const { outcome } = await run(argv, { modules: entries, importModule: importAny, cwd });
    const ran = lastSeen();
    expect(outcome.exitCode).toBe(0);
    expect(ran).not.toBeNull();
    return ran?.context.moduleConfig;
  }

  it('hands a module declaring a key the config sets that key\'s value, whole', async () => {
    expect(await moduleConfigFor(['module', 'exec', 'atlas', 'next'], keyed)).toEqual(layers);
  });

  it('hands undefined to a module whose declared key the config sets nowhere, and to one declaring none', async () => {
    expect(await moduleConfigFor(['module', 'exec', 'unset', 'next'], keyed)).toBeUndefined();
    expect(await moduleConfigFor(['module', 'exec', 'bare', 'next'], keyed)).toBeUndefined();
  });

  it('hands undefined to a core command, in the same project with the same modules mounted', async () => {
    expect(await moduleConfigFor(['loop', 'start'], keyed)).toBeUndefined();
    // Control: the module command beside it, in the same invocation shape, reads the value.
    expect(await moduleConfigFor(['module', 'exec', 'atlas', 'next'], keyed)).toEqual(layers);
  });
});
