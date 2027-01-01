/**
 * Tests for the terminal a dispatched command is drawn on
 * (`src/cli/dispatch.ts`, "The terminal", over
 * `src/cli/render/run-in-terminal.ts`): which invocations open one, what
 * the command runs with while it is open, when it is closed, and that one
 * that fails is a `debug` line and nothing more. The terminal help is drawn
 * on is `draw-help.test.ts`'s. The rest of the dispatcher is
 * `dispatch.test.ts`'s, which hands no opener in.
 *
 * Every case appends to one log: the opener, the command, the close and
 * each write to a stream, so the order they came in is read from one
 * array. The renderer is a stand-in that logs its calls, so no case needs
 * a built `@open-tomato/terminal`.
 *
 * A case that says the terminal was NOT opened runs beside a control in
 * the same registry whose terminal was.
 */
import type { DispatchOptions, DispatchOutcome } from './dispatch.js';
import type { OpenedTerminal, OpenTerminal, OpenTerminalInput } from './render/open-terminal.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { activeOutput, line, outputLanguage, sayTo, terminalHost } from '@open-tomato/rafa/core/output';

import { plantProjectConfig } from '../tests/cli-capture.js';

import { dispatch } from './dispatch.js';
import { openTerminal } from './render/open-terminal.js';
import { createTerminalOutput } from './render/terminal-output.js';

type Renderer = OpenedTerminal['renderer'];

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-dispatch-terminal-')));
const PROJECT = join(tempBase, 'project');
const HOME = join(tempBase, 'home');
const OUTSIDE = join(tempBase, 'outside');

plantProjectConfig(PROJECT);
for (const dir of [HOME, OUTSIDE]) mkdirSync(dir);

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** What the hook's `before` answers. */
const NOTICE = 'rafa: a notice';

/** A colour code, as a terminal reads one. */
const ESCAPE = '\u001b[';

/** Everything the current case did, in order. */
let log: string[] = [];

beforeEach(() => {
  log = [];
});

/** A command that logs its run, then runs `then`. */
function command(action: string, then: RafaCommand['run'] = async () => undefined, over: Partial<RafaCommand> = {}): RafaCommand {
  return {
    name: `loop ${action}`,
    description: `Runs loop ${action}.`,
    subject: 'loop',
    action,
    summary: `loop ${action}`,
    args: [],
    flags: [],
    examples: [{ cmd: `rafa loop ${action}`, note: 'runs it' }],
    outputs: ['text', 'json', 'events'],
    run: async (context) => {
      log.push('run');
      await then(context);
    },
    ...over,
  };
}

const REGISTRY = createCommandRegistry({
  subjects: [{ name: 'loop', summary: 'the loop' }],
  commands: [
    command('start', async ({ output }) => {
      output.info('started');
      sayTo(activeOutput(), { name: 'loop.said', data: {}, summary: 'said', text: () => line('said'), event: true });
    }),
    command('warn', async ({ output }) => output.warn('careful')),
    command('answer', async ({ output }) => output.result({ tasks: 2 })),
    command('refuse', async () => {
      throw new CommandExit(3, 'plan is not ready');
    }),
    command('crash', async () => {
      throw new Error('boom');
    }),
    command('leave', async () => {
      throw new CommandExit(0, 'nothing to do');
    }),
    command('old', undefined, { deprecated: { since: '0.2.0', use: 'loop start' } }),
    command('free', undefined, { needsProject: false }),
    command('scope', async () => {
      const host = terminalHost();
      log.push(`language ${outputLanguage()}`, `host ${host === null
        ? 'none'
        : 'set'}`);
      host?.echo('a child');
      const answer = await host?.lend(async () => {
        log.push('lent');
        return 7;
      });
      log.push(`answer ${answer}`);
    }),
    command('spec', undefined, {
      flags: [
        { name: 'plan', description: 'The plan.', type: 'string', aliases: ['p'] },
        { name: 'path', description: 'The path.', type: 'string', aliases: ['p'] },
      ],
    }),
  ],
});

/** A stream that logs each write under `name`. */
function loggedStream(name: string, isTTY?: boolean): OutputStream & { readonly isTTY?: boolean; readonly text: () => string } {
  const chunks: string[] = [];
  return {
    write: (chunk) => {
      log.push(`${name} ${chunk}`);
      return chunks.push(chunk) > 0;
    },
    text: () => chunks.join(''),
    ...(isTTY === undefined
      ? {}
      : { isTTY }),
  };
}

/** A renderer that logs what it is asked to draw, and closes a while after it is asked to. */
function loggedRenderer(): Renderer {
  const unused = (): never => {
    throw new Error('the dispatcher called a method it does not use');
  };
  return {
    print: ({ parts }) => void log.push(`print ${parts.map(({ text }) => text).join('')}`),
    live: unused,
    settle: unused,
    ask: unused,
    screen: unused,
    echo: (text) => void log.push(`echo ${text}`),
    lend: async (body) => {
      log.push('lend');
      return body();
    },
    close: async () => {
      log.push('close asked');
      await Bun.sleep(5);
      log.push('closed');
    },
  };
}

/** An opener of the stand-in renderer, and what it was handed. */
function recordingOpener(over: Partial<OpenedTerminal> = {}): { readonly open: OpenTerminal; readonly inputs: readonly OpenTerminalInput[] } {
  const inputs: OpenTerminalInput[] = [];
  const open: OpenTerminal = async (input) => {
    inputs.push(input);
    log.push('open');
    const renderer = loggedRenderer();
    return { renderer, output: createTerminalOutput(renderer, input.verbosity), language: 'es', close: async () => renderer.close(), ...over };
  };
  return { open, inputs };
}

/** What one invocation wrote, and how it ended. */
interface Run {
  readonly outcome: DispatchOutcome;
  readonly stdout: string;
  readonly stderr: string;
}

/** Dispatches the words of `typed` in the project, over logged streams, with `extra` over the defaults. */
async function run(typed: string, extra: Partial<DispatchOptions> = {}): Promise<Run> {
  const stdout = loggedStream('stdout');
  const stderr = loggedStream('stderr');
  const outcome = await dispatch(typed.split(' '), {
    registry: REGISTRY,
    env: {},
    stdout,
    stderr,
    now: () => new Date('2026-12-28T12:00:00.000Z'),
    cwd: PROJECT,
    home: HOME,
    ...extra,
  });
  return { outcome, stdout: stdout.text(), stderr: stderr.text() };
}

describe('which invocations open a terminal', () => {
  it('a command in text mode, handing over the project, the environment, the verbosity and the streams', async () => {
    const { open, inputs } = recordingOpener();
    const stdout = loggedStream('stdout');
    const stderr = loggedStream('stderr');
    const env = { TERM: 'xterm' };

    await run('loop start -v -v', { openTerminal: open, stdout, stderr, env });

    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ project: { root: PROJECT }, verbosity: 2, env });
    expect(inputs[0]!.stdout).toBe(stdout);
    expect(inputs[0]!.stderr).toBe(stderr);
  });

  it('a command that needs no project, handing over none', async () => {
    const { open, inputs } = recordingOpener();

    await run('loop free', { openTerminal: open, cwd: OUTSIDE });

    expect(inputs.map(({ project }) => project)).toEqual([null]);
    expect(log).toEqual(['open', 'run', 'close asked', 'closed']);
  });

  it.each(['json', 'events'])('never one in %s mode, which writes what it writes with no opener', async (mode) => {
    const { open, inputs } = recordingOpener();
    const now = /"ts":"[^"]*"/g;

    const drawn = await run(`loop start --output=${mode}`, { openTerminal: open });
    const plain = await run(`loop start --output=${mode}`);

    expect(inputs).toEqual([]);
    expect(log.filter((entry) => entry === 'run')).toHaveLength(2);
    expect(drawn.stdout.replace(now, '')).toBe(plain.stdout.replace(now, ''));
    expect(drawn.stdout).toContain('said');
    // The control: the same opener opens for the same command in text.
    await run('loop start', { openTerminal: open });
    expect(inputs).toHaveLength(1);
  });

  it.each([
    ['help with no renderer of rows', '--help', 0, {}],
    ['the help of a command with none', 'loop start --help', 0, {}],
    ['--version', '--version', 0, {}],
    ['a line that names no command', 'loop nosuch', 1, {}],
    ['a flag the command does not declare', 'loop start --nosuch', 2, {}],
    ['a spec that cannot be read', 'loop spec', 1, {}],
    ['a command outside the project it needs', 'loop start', 1, { cwd: OUTSIDE }],
  ])('never one for %s', async (_which, typed, exitCode, extra) => {
    const { open, inputs } = recordingOpener();

    const { outcome } = await run(typed, { openTerminal: open, ...extra });

    expect(outcome.exitCode).toBe(exitCode);
    expect(inputs).toEqual([]);
    expect(log).not.toContain('run');
    await run('loop start', { openTerminal: open });
    expect(inputs).toHaveLength(1);
  });

  it('opens after the hook\'s line and the deprecation line, and closes ahead of the hook\'s after', async () => {
    await run('loop old', {
      openTerminal: recordingOpener().open,
      commandHook: {
        before: async () => NOTICE,
        after: async () => void log.push('after'),
      },
    });

    expect(log).toEqual([
      `stderr ${NOTICE}\n`,
      expect.stringMatching(/^stderr .*deprecated.*\n$/),
      'open',
      'run',
      'close asked',
      'closed',
      'after',
    ]);
  });
});

describe('a command while its terminal is open', () => {
  it('writes through it, by its context\'s output and by the active one', async () => {
    const { stdout } = await run('loop start', { openTerminal: recordingOpener().open });

    expect(log).toEqual(['open', 'run', 'print started', 'print said', 'close asked', 'closed']);
    expect(stdout).toBe('');
  });

  it('reads the language, and the host over the renderer\'s echo and lend', async () => {
    await run('loop scope', { openTerminal: recordingOpener().open });

    expect(log).toEqual(['open', 'run', 'language es', 'host set', 'echo a child', 'lend', 'lent', 'answer 7', 'close asked', 'closed']);
    expect(terminalHost()).toBeNull();
    expect(outputLanguage()).toBe('en');
  });

  it('keeps its result for after the close', async () => {
    const { outcome } = await run('loop answer', { openTerminal: recordingOpener().open });

    expect(outcome.result).toMatchObject({ ok: true, data: { tasks: 2 } });
    expect(log).toEqual(['open', 'run', 'close asked', 'closed', 'stdout result: {"tasks":2}\n']);
  });
});

describe('a command with no terminal', () => {
  it.each([
    ['no opener is handed in', undefined],
    ['the opener answers null', async () => null],
  ])('writes plain text in the default language with no host, when %s', async (_which, openTerminal) => {
    const extra = openTerminal === undefined
      ? {}
      : { openTerminal };

    const { stdout, stderr } = await run('loop start', extra);
    expect({ stdout, stderr }).toEqual({ stdout: 'started\nsaid\n', stderr: '' });

    log = [];
    await run('loop scope', extra);
    expect(log).toEqual(['run', 'language en', 'host none', 'answer undefined']);
  });
});

describe('a terminal is closed however the command ends', () => {
  it.each([
    ['refuses', 'refuse', 3, 'plan is not ready'],
    ['throws', 'crash', 1, 'rafa: boom'],
  ])('before the failure line of one that %s', async (_which, action, exitCode, failure) => {
    const { outcome } = await run(`loop ${action}`, { openTerminal: recordingOpener().open });

    expect(outcome.exitCode).toBe(exitCode);
    expect(log).toEqual(['open', 'run', 'close asked', 'closed', `stderr ${failure}\n`]);
  });

  it('after the line of one that leaves early', async () => {
    const { outcome } = await run('loop leave', { openTerminal: recordingOpener().open });

    expect(outcome.exitCode).toBe(0);
    expect(log).toEqual(['open', 'run', 'print nothing to do', 'close asked', 'closed']);
  });

  it('after the stack of one that throws, which it draws', async () => {
    await run('loop crash -v -v', { openTerminal: recordingOpener().open });

    expect(log.slice(0, 3)).toEqual(['open', 'run', 'print debug: Error: boom']);
    expect(log.slice(-3)).toEqual(['close asked', 'closed', 'stderr rafa: boom\n']);
  });
});

describe('a terminal that fails', () => {
  /** An opener that rejects. */
  const rejecting: OpenTerminal = async () => {
    throw new Error('no such screen');
  };

  /** An opener whose terminal does not close. */
  const { open: unclosable } = recordingOpener({
    close: async () => {
      throw new Error('stuck');
    },
  });

  it('as it opens still runs the command in plain text, with one debug line', async () => {
    const quiet = await run('loop start', { openTerminal: rejecting });
    const loud = await run('loop start -v -v', { openTerminal: rejecting });

    expect([quiet.outcome.exitCode, loud.outcome.exitCode]).toEqual([0, 0]);
    expect(quiet).toMatchObject({ stdout: 'started\nsaid\n', stderr: '' });
    expect(loud).toMatchObject({ stdout: 'debug: terminal open: no such screen\nstarted\nsaid\n', stderr: '' });
  });

  it('as it closes leaves the ending as it was, with one debug line', async () => {
    const done = await run('loop start -v -v', { openTerminal: unclosable });
    const quiet = await run('loop start', { openTerminal: unclosable });
    const refused = await run('loop refuse', { openTerminal: unclosable });

    expect(done.outcome.exitCode).toBe(0);
    expect(done).toMatchObject({ stdout: 'debug: terminal close: stuck\n', stderr: '' });
    expect(quiet).toMatchObject({ stdout: '', stderr: '' });
    expect(refused.outcome.exitCode).toBe(3);
    expect(refused).toMatchObject({ stdout: '', stderr: 'plan is not ready\n' });
  });
});

describe('output sent to a file at a terminal', () => {
  /** The opener `src/rafa.ts` hands in, over a renderer that puts a colour code in every row. */
  const colouring = (loads: string[]): OpenTerminal => async (input) => openTerminal(input, {
    load: async () => {
      loads.push('load');
      return {
        createRenderer: ({ stdout }) => ({
          ...loggedRenderer(),
          print: ({ parts }) => void stdout.write(`${ESCAPE}33m${parts.map(({ text }) => text).join('')}${ESCAPE}39m\n`),
        }),
      };
    },
  });

  it('holds no colour code and never loads the renderer, while a terminal gets both', async () => {
    const loads: string[] = [];
    const file = loggedStream('stdout');
    const screen = loggedStream('stdout', true);
    const stderr = loggedStream('stderr', true);

    await run('loop warn', { openTerminal: colouring(loads), stdout: file, stderr });
    expect(file.text()).toBe('warn: careful\n');
    expect(stderr.text()).toBe('');
    expect(loads).toEqual([]);

    await run('loop warn', { openTerminal: colouring(loads), stdout: screen, stderr });
    expect(screen.text()).toBe(`${ESCAPE}33mwarn: careful${ESCAPE}39m\n`);
    expect(loads).toEqual(['load']);
  });
});
