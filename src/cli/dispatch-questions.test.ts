/**
 * Tests for the openers the dispatcher hands on for a command's questions
 * (`src/cli/dispatch.ts`, "The terminal"): what each is handed, that json
 * and events open neither, and that the renderer for questions alone is
 * closed ahead of the hook's `after` and of a failure's line. Which asker is
 * chosen is `src/cli/render/run-in-terminal.test.ts`'s.
 *
 * Every case appends to one log, the writes to the two streams included.
 */
import type { DispatchOptions, DispatchOutcome } from './dispatch.js';
import type { OpenTerminalInput } from './render/open-terminal.js';
import type { Renderer } from '../../packages/terminal/src/types.js';
import type { OutputStream } from '@open-tomato/rafa/core/output';

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { activeAsker, askThrough, CommandExit } from '@open-tomato/rafa/core/command';
import { line, plainLine } from '@open-tomato/rafa/core/output';

import { plantProjectConfig } from '../tests/cli-capture.js';

import { dispatch } from './dispatch.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-dispatch-questions-')));
const PROJECT = join(tempBase, 'project');
const HOME = join(tempBase, 'home');

plantProjectConfig(PROJECT);
mkdirSync(HOME);

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** Everything the current case did, in order. */
let log: string[] = [];

beforeEach(() => {
  log = [];
});

/** Asks one question and refuses, whatever the answer. */
const REGISTRY = createCommandRegistry({
  subjects: [{ name: 'loop', summary: 'the loop' }],
  commands: [{
    name: 'loop ask',
    description: 'Asks, then refuses.',
    subject: 'loop',
    action: 'ask',
    summary: 'asks, then refuses',
    args: [],
    flags: [{ name: 'yes', description: 'Answers ahead.', type: 'boolean' }],
    examples: [{ cmd: 'rafa loop ask', note: 'asks' }],
    outputs: ['text', 'json', 'events'],
    run: async ({ flags }) => {
      const { outcome } = await askThrough(
        activeAsker(),
        { questions: [{ id: 'loop.go', kind: 'confirm', text: line('Go? [y/N] '), flag: '--yes' }] },
        flags.yes === true
          ? { ahead: { 'loop.go': true } }
          : {},
      );
      log.push(outcome);
      throw new CommandExit(3, 'refused');
    },
  }],
});

/** A stream that logs each write under `name`. */
function loggedStream(name: string): OutputStream {
  return { write: (chunk) => log.push(`${name} ${chunk}`) };
}

/** A renderer that answers yes, and closes a while after it is asked to. */
function yesRenderer(): Renderer {
  const unused = (): never => {
    throw new Error('the dispatcher called a method it does not use');
  };
  return {
    print: (row) => void log.push(`print ${plainLine(row)}`),
    live: unused,
    settle: unused,
    ask: async () => ({ outcome: 'answered', answers: { 'loop.go': true } }),
    screen: unused,
    echo: unused,
    lend: unused,
    close: async () => {
      log.push('close asked');
      await Bun.sleep(5);
      log.push('closed');
    },
  };
}

/** An opener of {@link yesRenderer} for questions alone, and what it was handed. */
function recordingOpener(): { readonly openQuestions: NonNullable<DispatchOptions['openQuestions']>; readonly inputs: readonly OpenTerminalInput[] } {
  const inputs: OpenTerminalInput[] = [];
  return {
    inputs,
    openQuestions: async (input) => {
      inputs.push(input);
      log.push('open');
      return yesRenderer();
    },
  };
}

const STDOUT = loggedStream('stdout');
const STDERR = loggedStream('stderr');
const ENV = { TERM: 'xterm' };

/** Dispatches the words of `typed` in the project, over the logged streams. */
async function run(typed: string, extra: Partial<DispatchOptions>): Promise<DispatchOutcome> {
  return dispatch(typed.split(' '), { registry: REGISTRY, env: ENV, stdout: STDOUT, stderr: STDERR, cwd: PROJECT, home: HOME, ...extra });
}

describe('the renderer for questions alone', () => {
  it('is opened at the question, and closed ahead of the hook\'s after and the failure\'s line', async () => {
    const { openQuestions, inputs } = recordingOpener();

    const { exitCode } = await run('loop ask -v', {
      openQuestions,
      openTerminal: async () => null,
      commandHook: { before: async () => null, after: async () => void log.push('after') },
    });

    expect(exitCode).toBe(3);
    expect(log).toEqual(['open', 'print Go? [y/N] yes', 'answered', 'close asked', 'closed', 'after', 'stderr refused\n']);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ project: { root: PROJECT }, verbosity: 1, env: ENV });
    expect(inputs[0]!.stdout).toBe(STDOUT);
    expect(inputs[0]!.stderr).toBe(STDERR);
  });

  it('is not opened for a question answered ahead', async () => {
    const { openQuestions } = recordingOpener();

    await run('loop ask --yes', { openQuestions });

    expect(log).toEqual(['answered', 'stderr refused\n']);
  });

  it.each(['json', 'events'])('is never opened in %s mode', async (mode) => {
    const { openQuestions, inputs } = recordingOpener();

    await run(`loop ask --yes --output=${mode}`, { openQuestions });
    expect(inputs).toEqual([]);

    // Nobody is there to answer the prompts, wherever the suite runs.
    const isTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      await run(`loop ask --output=${mode}`, { openQuestions });
    } finally {
      if (isTTY === undefined) Reflect.deleteProperty(process.stdin, 'isTTY');
      else Object.defineProperty(process.stdin, 'isTTY', isTTY);
    }

    expect(inputs).toEqual([]);
    expect(log).toContain('unanswered');
    // The control: the same question in text opens it.
    await run('loop ask', { openQuestions });
    expect(inputs).toHaveLength(1);
  });
});

describe('a terminal opened for a command', () => {
  it('asks its questions, and the renderer for questions alone stays closed', async () => {
    const { openQuestions, inputs } = recordingOpener();
    const renderer = yesRenderer();
    const output = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, emit: () => undefined, result: () => undefined };

    await run('loop ask', { openQuestions, openTerminal: async () => ({ renderer, output, language: 'en', close: async () => renderer.close() }) });

    expect(inputs).toEqual([]);
    expect(log).toEqual(['print Go? [y/N] yes', 'answered', 'close asked', 'closed', 'stderr refused\n']);
  });
});
