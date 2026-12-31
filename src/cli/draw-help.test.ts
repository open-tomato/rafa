/**
 * Tests for the help branch of the dispatcher (`src/cli/draw-help.ts`):
 * when help is plain text, when it is drawn, and what the terminal it is
 * drawn on is opened with.
 *
 * Every case that says help stayed plain compares `stdout` whole with what
 * `renderHelp` answers, and runs beside a control, {@link expectDrawn}, in
 * which the same request is drawn. So no such case passes because nothing
 * is ever drawn.
 *
 * The renderer is a stand-in that logs its calls, so no case needs a built
 * `@open-tomato/terminal`. A case about the config runs the opener
 * `src/rafa.ts` hands in, `openTerminal`, over that stand-in.
 */
import type { DispatchOptions, DispatchOutcome } from './dispatch.js';
import type { HelpLinesRenderer } from './draw-help.js';
import type { OpenedTerminal, OpenTerminal, OpenTerminalInput } from './render/open-terminal.js';
import type { HelpRequest } from './route.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { OutputStream } from '@open-tomato/rafa/core/output';

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { createTranslator, line, outputLanguage, plainLine } from '@open-tomato/rafa/core/output';
import { resolveScope } from '@open-tomato/rafa/project/scope';

import { plantProjectConfig } from '../tests/cli-capture.js';

import { assembleContext } from './core/assembleContext.js';
import { dispatch } from './dispatch.js';
import { drawHelp } from './draw-help.js';
import { renderHelp, renderHelpLines } from './help.js';
import { openTerminal } from './render/open-terminal.js';
import { createTerminalOutput } from './render/terminal-output.js';

type Renderer = OpenedTerminal['renderer'];

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-draw-help-')));
const HOME = join(tempBase, 'home');
const OUTSIDE = join(tempBase, 'outside');

for (const dir of [HOME, OUTSIDE]) mkdirSync(dir);

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The root of a project named `name` whose `.rafa/config.yaml` holds `text`. */
function project(name: string, text?: string): string {
  const root = join(tempBase, name);
  plantProjectConfig(root, text);
  return root;
}

const PROJECT = project('project');

/** A config no reader takes: the list is never closed. */
const BROKEN = project('broken', 'output: [');

/** Everything the current case did, in order. */
let log: string[] = [];

beforeEach(() => {
  log = [];
});

const START: RafaCommand = {
  name: 'loop start',
  description: 'Runs the loop.',
  subject: 'loop',
  action: 'start',
  summary: 'start the loop',
  args: [],
  flags: [],
  examples: [{ cmd: 'rafa loop start', note: 'runs it' }],
  outputs: ['text', 'json'],
  run: async () => undefined,
};

const LOOP = { name: 'loop', summary: 'the loop' };

const REGISTRY = createCommandRegistry({ subjects: [LOOP], commands: [START] });

/** Each level of help: the line typed, and the request it is read into. */
const LEVELS: readonly (readonly [typed: string, request: HelpRequest])[] = [
  ['--help', { level: 'root' }],
  ['loop --help', { level: 'subject', subject: LOOP }],
  ['loop start --help', { level: 'action', command: START, spelling: 'loop start', module: null }],
];

/** A stream that keeps what is written to it, and says it is a terminal when `isTTY` is true. */
function streamOf(isTTY: boolean): OutputStream & { readonly isTTY: boolean; readonly text: () => string } {
  const chunks: string[] = [];
  return { isTTY, write: (chunk) => chunks.push(chunk) > 0, text: () => chunks.join('') };
}

/** A renderer that logs each row it prints, and closes a while after it is asked to. */
function loggedRenderer(): Renderer {
  const unused = (): never => {
    throw new Error('drawing help called a method it does not use');
  };
  return {
    print: (row) => void log.push(`print ${plainLine(row)}`),
    live: unused,
    settle: unused,
    ask: unused,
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

/** An opener of the stand-in renderer that speaks `es`, and what it was handed. */
function recordingOpener(): { readonly open: OpenTerminal; readonly inputs: readonly OpenTerminalInput[] } {
  const inputs: OpenTerminalInput[] = [];
  const open: OpenTerminal = async (input) => {
    inputs.push(input);
    log.push('open');
    const renderer = loggedRenderer();
    return { renderer, output: createTerminalOutput(renderer, input.verbosity), language: 'es', close: async () => renderer.close() };
  };
  return { open, inputs };
}

/** The opener `src/rafa.ts` hands in, which reads the project's config, over the stand-in renderer. */
const configuredOpener: OpenTerminal = async (input) => openTerminal(input, {
  load: async () => ({ createRenderer: loggedRenderer }),
});

/** What one invocation wrote, and how it ended. */
interface Run {
  readonly outcome: DispatchOutcome;
  readonly stdout: string;
  readonly stderr: string;
}

/** Dispatches the words of `typed` in the project, at a terminal and with both renderers of help, with `extra` over them. */
async function run(typed: string, extra: Partial<DispatchOptions> = {}): Promise<Run> {
  const stdout = streamOf(true);
  const stderr = streamOf(true);
  const outcome = await dispatch(typed.split(' '), {
    registry: REGISTRY,
    env: {},
    stdout,
    stderr,
    now: () => new Date('2026-12-31T12:00:00.000Z'),
    cwd: PROJECT,
    home: HOME,
    renderHelp,
    renderHelpLines,
    ...extra,
  });
  return { outcome, stdout: stdout.text(), stderr: stderr.text() };
}

/** The log of `request` drawn: its rows as `renderHelp` spells them, between the open and the close. */
function drawnLog(request: HelpRequest): readonly string[] {
  const rows = renderHelp(request, REGISTRY).replace(/\n$/, '')
    .split('\n');
  return [...rows.map((row) => `print ${row}`), 'close asked', 'closed'];
}

/** The control: `typed` is drawn, whole, when nothing stands in the way. */
async function expectDrawn(typed: string, request: HelpRequest): Promise<void> {
  log = [];
  const { stdout } = await run(typed, { openTerminal: recordingOpener().open });
  expect(stdout).toBe('');
  expect(log).toEqual(['open', ...drawnLog(request)]);
}

describe('help that stays plain text', () => {
  it.each(LEVELS)('into a pipe, opening nothing, for rafa %s', async (typed, request) => {
    const { open, inputs } = recordingOpener();
    const pipe = streamOf(false);

    const { outcome, stderr } = await run(typed, { openTerminal: open, stdout: pipe });

    expect(outcome.exitCode).toBe(0);
    expect(pipe.text()).toBe(renderHelp(request, REGISTRY));
    expect(stderr).toBe('');
    expect(inputs).toEqual([]);
    await expectDrawn(typed, request);
  });

  it('into a pipe, looking for no project, while a terminal looks for one', async () => {
    const written = async (stdout: ReturnType<typeof streamOf>): Promise<void> => drawHelp({ level: 'root' }, REGISTRY, {
      base: assembleContext({ argv: [], env: {}, stream: stdout }),
      open: recordingOpener().open,
      stdout,
      stderr: streamOf(true),
      renderHelp,
      renderHelpLines,
      cwd: () => {
        log.push('cwd');
        return PROJECT;
      },
      home: () => {
        log.push('home');
        return HOME;
      },
    });

    const pipe = streamOf(false);
    await written(pipe);
    expect(pipe.text()).toBe(renderHelp({ level: 'root' }, REGISTRY));
    expect(log).toEqual([]);

    await written(streamOf(true));
    expect(log.slice(0, 3)).toEqual(['cwd', 'home', 'open']);
  });

  it.each(LEVELS)('with no renderer of rows handed in, opening nothing, for rafa %s', async (typed, request) => {
    const { open, inputs } = recordingOpener();

    const { stdout, stderr } = await run(typed, { openTerminal: open, renderHelpLines: undefined });

    expect({ stdout, stderr }).toEqual({ stdout: renderHelp(request, REGISTRY), stderr: '' });
    expect(inputs).toEqual([]);
    await expectDrawn(typed, request);
  });

  it.each<[string, OpenTerminal | undefined]>([
    ['no opener is handed in', undefined],
    ['the opener answers null', async () => null],
    ['the opener throws', async () => {
      throw new Error('no such screen');
    }],
  ])('when %s, at each level', async (_which, opener) => {
    for (const [typed, request] of LEVELS) {
      const { outcome, stdout, stderr } = await run(typed, {
        openTerminal: opener,
        // As plain text the rows read the same, so rendering them at all is what is logged.
        renderHelpLines: (...asked) => {
          log.push('rows');
          return renderHelpLines(...asked);
        },
      });

      expect(outcome.exitCode).toBe(0);
      expect({ stdout, stderr }).toEqual({ stdout: renderHelp(request, REGISTRY), stderr: '' });
      expect(log).toEqual([]);
      await expectDrawn(typed, request);
      log = [];
    }
  });

  it('below one debug line, from verbosity 2, when the opener throws', async () => {
    const { stdout } = await run('--help -v -v', {
      openTerminal: async () => {
        throw new Error('no such screen');
      },
    });

    expect(stdout).toBe(`debug: terminal open: no such screen\n${renderHelp({ level: 'root' }, REGISTRY)}`);
  });

  it('when the project asks for the plain renderer', async () => {
    const plain = project('plain', 'output:\n  renderer: plain\n');

    const { stdout } = await run('--help', { openTerminal: configuredOpener, cwd: plain });
    expect(stdout).toBe(renderHelp({ level: 'root' }, REGISTRY));
    expect(log).toEqual([]);

    await run('--help', { openTerminal: configuredOpener });
    expect(log).toEqual([...drawnLog({ level: 'root' })]);
  });
});

describe('help in json mode', () => {
  it.each(LEVELS)('renders, opens and writes nothing but the two events, for rafa %s', async (typed, request) => {
    const { open, inputs } = recordingOpener();
    const rendered: string[] = [];

    const { stdout } = await run(`--output=json ${typed}`, {
      openTerminal: open,
      renderHelp: () => {
        rendered.push('text');
        return 'help\n';
      },
      renderHelpLines: () => {
        rendered.push('rows');
        return [line('help')];
      },
    });

    const events = stdout.trimEnd().split('\n')
      .map((row) => JSON.parse(row) as { type: string });
    expect(events.map(({ type }) => type)).toEqual(['start', 'result']);
    expect(rendered).toEqual([]);
    expect(inputs).toEqual([]);
    await expectDrawn(typed, request);
  });
});

describe('help drawn on a terminal', () => {
  it('opens it with the project, the environment, the verbosity and the streams', async () => {
    const { open, inputs } = recordingOpener();
    const stdout = streamOf(true);
    const stderr = streamOf(true);
    const env = { TERM: 'xterm' };

    await run('loop --help -v', { openTerminal: open, stdout, stderr, env });

    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ project: { root: PROJECT }, verbosity: 1, env });
    expect(inputs[0]!.stdout).toBe(stdout);
    expect(inputs[0]!.stderr).toBe(stderr);
  });

  it.each([
    ['outside a project', { cwd: OUTSIDE }],
    ['where the search for one fails', { cwd: 'not/absolute' }],
    ['with a home the search refuses', { home: 'not/absolute' }],
  ])('is drawn whole %s, handing over no project', async (_which, extra) => {
    const { open, inputs } = recordingOpener();

    const { outcome, stdout, stderr } = await run('--help', { openTerminal: open, ...extra });

    expect(outcome.exitCode).toBe(0);
    expect({ stdout, stderr }).toEqual({ stdout: '', stderr: '' });
    expect(inputs.map((input) => input.project)).toEqual([null]);
    expect(log).toEqual(['open', ...drawnLog({ level: 'root' })]);
  });

  it('is drawn whole in a project with a broken config, which it says nothing about', async () => {
    const scope = resolveScope(BROKEN, { home: HOME });
    if (!scope.found) throw new Error(`no project was found: ${scope.hint}`);
    // The control: the config is one that cannot be loaded.
    await expect(loadConfig(scope, {}, () => undefined)).rejects.toThrow();

    const { outcome, stdout, stderr } = await run('--help -v -v', { openTerminal: configuredOpener, cwd: BROKEN });

    expect(outcome.exitCode).toBe(0);
    expect({ stdout, stderr }).toEqual({ stdout: '', stderr: '' });
    expect(log).toEqual([...drawnLog({ level: 'root' })]);
  });

  it('hands the renderer the marks of the rows', async () => {
    const drawn: unknown[] = [];
    const renderer: Renderer = { ...loggedRenderer(), print: (row) => void drawn.push(row) };

    await run('loop start --help', {
      openTerminal: async ({ verbosity }) => ({
        renderer,
        output: createTerminalOutput(renderer, verbosity),
        language: 'en',
        close: async () => renderer.close(),
      }),
    });

    expect(drawn).toEqual([...renderHelpLines(LEVELS[2]![1], REGISTRY)]);
    expect(JSON.stringify(drawn)).toContain('"mark":"title"');
  });

  it('closes the terminal after the last row and before the invocation answers', async () => {
    await run('loop --help', { openTerminal: recordingOpener().open });

    expect(log).toEqual(['open', ...drawnLog(LEVELS[1]![1])]);
    expect(log.slice(-2)).toEqual(['close asked', 'closed']);
  });

  it('closes the terminal when the rows cannot be rendered, and ends as a failure', async () => {
    const { outcome } = await run('--help', {
      openTerminal: recordingOpener().open,
      renderHelpLines: () => {
        throw new Error('no rows');
      },
    });

    expect(log).toEqual(['open', 'close asked', 'closed']);
    expect(outcome).toMatchObject({ exitCode: 1, result: { ok: false, error: { code: 'command_error', message: 'no rows' } } });
  });
});

describe('the language of help', () => {
  const translate = createTranslator({ usage: 'Usage' }, { es: { usage: 'Uso' } });
  /** Rows of one word, read from a catalogue of two languages. */
  const usageRow: HelpLinesRenderer = () => [line(translate('usage'))];

  it('is the project\'s while the rows are rendered, and English after them', async () => {
    const spanish = project('spanish', 'output:\n  language: es\n');

    await run('--help', { openTerminal: configuredOpener, renderHelpLines: usageRow, cwd: spanish });
    expect(log).toEqual(['print Uso', 'close asked', 'closed']);
    expect(outputLanguage()).toBe('en');

    log = [];
    await run('--help', { openTerminal: configuredOpener, renderHelpLines: usageRow });
    expect(log[0]).toBe('print Usage');
  });

  it('is English for the plain text, whatever the project sets', async () => {
    const spanish = project('spanish-piped', 'output:\n  language: es\n');
    const pipe = streamOf(false);

    await run('--help', {
      openTerminal: configuredOpener,
      renderHelp: () => `${outputLanguage()}\n`,
      stdout: pipe,
      cwd: spanish,
    });

    expect(pipe.text()).toBe('en\n');
  });
});
