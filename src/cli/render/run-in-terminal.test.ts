/**
 * Tests for who asks a command's questions: one case for each row of the
 * table a command's asker is chosen by, over the openers `src/rafa.ts` hands
 * in. The config, the renderer's module, `stdin` and the prompts are
 * stand-ins that write what happens to one log, so the order is read from
 * one array and no case needs a terminal or a built `@open-tomato/terminal`.
 *
 * What the command is drawn with is `src/cli/dispatch-terminal.test.ts`'s.
 */
import type { OpenTerminalSeams } from './open-terminal.js';
import type { RunInTerminalInput } from './run-in-terminal.js';
import type { Renderer, RendererOptions } from '../../../packages/terminal/src/types.js';
import type { CliContext } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { AskOutcome, Questionnaire } from '@open-tomato/rafa/ports';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { beforeEach, describe, expect, test } from 'bun:test';

import { activeAsker } from '@open-tomato/rafa/core/command';
import { createTextOutput, line, plainLine } from '@open-tomato/rafa/core/output';

import { openQuestions, openTerminal } from './open-terminal.js';
import { runInTerminal } from './run-in-terminal.js';

const QUESTIONS: Questionnaire = { questions: [{ id: 'go', kind: 'confirm', text: line('Go? [y/N] ') }] };

/** What the stand-in renderer answers, and what the prompts do. */
const BY_RENDERER: AskOutcome = { outcome: 'answered', answers: { go: true } };
const BY_PROMPTS: AskOutcome = { outcome: 'answered', answers: { go: false } };

const PROJECT: ProjectFound = { found: true, root: '/project', stateRoot: '/project', home: '/home' } as ProjectFound;

/** Everything the current case did, in order. */
let log: string[] = [];

/** The options each renderer was made from. */
let made: RendererOptions[] = [];

beforeEach(() => {
  log = [];
  made = [];
});

/** What a case runs with; each left out is what a command on a real terminal has. */
interface Setup {
  readonly mode?: CliContext['outputMode'];
  readonly verbosity?: CliContext['verbosity'];
  readonly stdoutIsTTY?: boolean;
  readonly stderrIsTTY?: boolean;
  readonly stdinIsTTY?: boolean;
  readonly kind?: 'auto' | 'ink' | 'plain';
  readonly loads?: boolean;
  readonly renderer?: Partial<Renderer>;
  /** What replaces the input the setup makes. */
  readonly over?: Partial<RunInTerminalInput>;
}

/** A stream that collects what is written to it. */
function collecting(isTTY: boolean): OutputStream & { readonly isTTY: boolean; readonly text: () => string } {
  const chunks: string[] = [];
  return { isTTY, write: (chunk) => chunks.push(chunk), text: () => chunks.join('') };
}

/** The input for `runInTerminal`, and the two streams in it. */
function inputFor(setup: Setup): { readonly input: RunInTerminalInput; readonly stdout: ReturnType<typeof collecting>; readonly stderr: ReturnType<typeof collecting> } {
  const { mode = 'text', verbosity = 0, stdoutIsTTY = true, stderrIsTTY = true, stdinIsTTY = true, kind = 'auto', loads = true } = setup;
  const stdout = collecting(stdoutIsTTY);
  const stderr = collecting(stderrIsTTY);
  const unused = (): never => {
    throw new Error('a method was called that asking does not use');
  };
  const renderer: Renderer = {
    print: (row) => void log.push(`print ${plainLine(row)}`),
    live: unused,
    settle: unused,
    ask: async () => {
      log.push('renderer asks');
      return BY_RENDERER;
    },
    screen: unused,
    echo: unused,
    lend: async (body) => body(),
    close: async () => {
      await Promise.resolve();
      log.push('closed');
    },
    ...setup.renderer,
  };
  const seams: OpenTerminalSeams = {
    config: async () => {
      log.push('config');
      return { outputRenderer: kind, outputMotion: 'none', outputLanguage: 'en' };
    },
    load: async () => {
      log.push('load');
      return loads
        ? {
          createRenderer: (options) => {
            made.push(options);
            return renderer;
          },
        }
        : null;
    },
    stdin: { isTTY: stdinIsTTY } as NodeJS.ReadStream,
  };
  const base = { env: { TERM: 'xterm' }, verbosity, outputMode: mode, output: createTextOutput({ verbosity, stream: stdout }) } as unknown as CliContext;
  const input: RunInTerminalInput = {
    open: async (given) => openTerminal(given, seams),
    openQuestions: async (given) => openQuestions(given, seams),
    base,
    project: PROJECT,
    stdout,
    stderr,
    asking: {
      prompts: {
        ask: async () => {
          log.push('prompts ask');
          return BY_PROMPTS;
        },
      },
      isTerminal: () => stdinIsTTY,
    },
    ...setup.over,
  };
  return { input, stdout, stderr };
}

/** Asks {@link QUESTIONS} as a command does. */
async function askOnce(): Promise<AskOutcome> {
  log.push('command');
  return activeAsker().ask(QUESTIONS);
}

describe('which asker a command runs with', () => {
  test('the opened terminal\'s renderer, in text mode with a terminal open', async () => {
    const { input, stdout } = inputFor({});

    expect(await runInTerminal(input, askOnce)).toBe(BY_RENDERER);
    expect(log).toEqual(['config', 'load', 'command', 'renderer asks', 'print Go? [y/N] yes', 'closed']);
    expect(made).toHaveLength(1);
    expect(made[0]!.stdout as unknown).toBe(stdout);
  });

  test('a renderer opened at the question, on stderr alone, with stdout redirected', async () => {
    const { input, stdout, stderr } = inputFor({ stdoutIsTTY: false, kind: 'ink' });

    expect(await runInTerminal(input, askOnce)).toBe(BY_RENDERER);
    expect(log).toEqual(['command', 'config', 'load', 'renderer asks', 'print Go? [y/N] yes', 'closed']);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ kind: 'ink', motion: 'none', env: { TERM: 'xterm' }, stdin: { isTTY: true } });
    expect(made[0]!.stdout as unknown).toBe(stderr);
    expect(made[0]!.stderr as unknown).toBe(stderr);
    expect(stdout.text()).toBe('');
  });

  test.each([
    ['a terminal', true, ['config', 'command', 'prompts ask']],
    ['redirected', false, ['command', 'config', 'prompts ask']],
  ])('the prompts for output.renderer plain, with stdout %s', async (_which, stdoutIsTTY, steps) => {
    const { input, stdout, stderr } = inputFor({ stdoutIsTTY, kind: 'plain', verbosity: 2 });

    expect(await runInTerminal(input, askOnce)).toBe(BY_PROMPTS);
    expect(log).toEqual(steps);
    expect(stdout.text() + stderr.text()).toBe('');
  });

  test.each([
    ['a terminal', true, ['config', 'load', 'command', 'prompts ask'], 'writing plain text'],
    ['redirected', false, ['command', 'config', 'load', 'prompts ask'], 'asking through the prompts'],
  ])('the prompts for a renderer that does not load, with stdout %s and one debug line', async (_which, stdoutIsTTY, steps, instead) => {
    const { input, stdout, stderr } = inputFor({ stdoutIsTTY, loads: false, verbosity: 2 });

    expect(await runInTerminal(input, askOnce)).toBe(BY_PROMPTS);
    expect(log).toEqual(steps);
    expect(stdout.text()).toBe(`debug: the terminal renderer did not load; ${instead}\n`);
    expect(stderr.text()).toBe('');
  });

  test.each(['json', 'events'] as const)('the prompts in %s mode, with both openers handed in', async (mode) => {
    for (const stdoutIsTTY of [true, false]) {
      log = [];
      expect(await runInTerminal(inputFor({ mode, stdoutIsTTY }).input, askOnce)).toBe(BY_PROMPTS);
      expect(log).toEqual(['command', 'prompts ask']);
    }
  });

  test('the prompts when no opener is handed in', async () => {
    for (const openers of [{ open: null, openQuestions: null }, { open: null, openQuestions: undefined }]) {
      log = [];
      expect(await runInTerminal(inputFor({ stdoutIsTTY: false, over: openers }).input, askOnce)).toBe(BY_PROMPTS);
      expect(log).toEqual(['command', 'prompts ask']);
    }
  });

  test.each([
    ['stdin', { stdinIsTTY: false }],
    ['stderr', { stderrIsTTY: false }],
  ])('the prompts with stdout redirected and %s no terminal, and nothing is read or loaded', async (_which, streams) => {
    expect(await runInTerminal(inputFor({ stdoutIsTTY: false, ...streams }).input, askOnce)).toBe(BY_PROMPTS);
    expect(log).toEqual(['command', 'prompts ask']);
  });
});

describe('a renderer that has nobody to ask', () => {
  const declining: Partial<Renderer> = {
    ask: async ({ questions }) => ({ outcome: 'unanswered', question: questions[0]! }),
  };

  test.each([['open on stdout', true], ['for questions alone', false]])('leaves the question to the prompts, for one %s', async (_which, stdoutIsTTY) => {
    const { input } = inputFor({ stdoutIsTTY, renderer: declining });

    expect(await runInTerminal(input, askOnce)).toBe(BY_PROMPTS);
    expect(log.slice(-2)).toEqual(['prompts ask', 'closed']);
  });
});

describe('the renderer for questions alone', () => {
  test('is not opened for a command that asks nothing: no config is read, nothing is loaded or closed', async () => {
    const { input } = inputFor({ stdoutIsTTY: false });

    expect(await runInTerminal(input, async () => 7)).toBe(7);
    expect(log).toEqual([]);
  });

  test('is opened once for every question of a command, those asked at the same time included', async () => {
    const { input } = inputFor({ stdoutIsTTY: false });

    await runInTerminal(input, async () => {
      await Promise.all([askOnce(), askOnce()]);
      await askOnce();
    });

    expect(log.filter((entry) => entry === 'renderer asks')).toHaveLength(3);
    expect(log.filter((entry) => ['config', 'load', 'closed'].includes(entry))).toEqual(['config', 'load', 'closed']);
    expect(log.at(-1)).toBe('closed');
  });

  test('is closed ahead of the error of a command that throws', async () => {
    const { input } = inputFor({ stdoutIsTTY: false });
    const failing = runInTerminal(input, async () => {
      await askOnce();
      throw new Error('boom');
    });

    await failing.catch((error: Error) => log.push(error.message));
    expect(log.slice(-2)).toEqual(['closed', 'boom']);
  });

  test('that throws as it opens leaves the prompts, with one debug line for every question', async () => {
    let opens = 0;
    const rejecting = async (): Promise<never> => {
      opens += 1;
      throw new Error('no such screen');
    };
    const asked = async (verbosity: 0 | 2): Promise<string> => {
      const { input, stdout } = inputFor({ stdoutIsTTY: false, verbosity, over: { openQuestions: rejecting } });
      await runInTerminal(input, async () => {
        expect(await askOnce()).toBe(BY_PROMPTS);
        expect(await askOnce()).toBe(BY_PROMPTS);
      });
      return stdout.text();
    };

    expect(await asked(2)).toBe('debug: questions open: no such screen\n');
    expect(opens).toBe(1);
    expect(await asked(0)).toBe('');
  });

  test('that throws as it closes leaves the ending as it was, with one debug line', async () => {
    const stuck: Partial<Renderer> = {
      close: async () => {
        throw new Error('stuck');
      },
    };
    const { input, stdout } = inputFor({ stdoutIsTTY: false, verbosity: 2, renderer: stuck });

    expect(await runInTerminal(input, askOnce)).toBe(BY_RENDERER);
    expect(stdout.text()).toBe('debug: questions close: stuck\n');
  });
});

describe('a terminal that throws as it opens', () => {
  test('leaves the prompts, with one debug line', async () => {
    const rejecting = async (): Promise<never> => {
      throw new Error('no such screen');
    };
    const { input, stdout } = inputFor({ verbosity: 2, over: { open: rejecting } });

    expect(await runInTerminal(input, askOnce)).toBe(BY_PROMPTS);
    expect(log).toEqual(['command', 'prompts ask']);
    expect(stdout.text()).toBe('debug: terminal open: no such screen\n');
  });
});
