/**
 * Tests for `openTerminal` over streams that collect what is written, a
 * loader that hands back a renderer drawing nothing, and configs planted
 * in a scratch folder. None of them needs a built `@open-tomato/terminal`.
 */
import type { TerminalModule } from './load-terminal.js';
import type { OpenTerminalInput, OpenTerminalSeams, TerminalConfig } from './open-terminal.js';
import type { Line, Renderer, RendererOptions } from '../../../packages/terminal/src/types.js';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { activeLoggerSettings, runWithLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import { createTextOutput, runWithActiveOutput } from '@open-tomato/rafa/core/output';
import { resolveScope } from '@open-tomato/rafa/project/scope';

import { plantProject, plantProjectConfig } from '../../tests/cli-capture.js';

import { openTerminal } from './open-terminal.js';

/** The debug line of a renderer that did not load. */
const NOT_LOADED = 'debug: the terminal renderer did not load; writing plain text\n';

/** What the config defaults hand over. */
const DEFAULTS = { kind: 'auto', motion: 'full', language: 'en' };

/** A stream that collects what is written, with `isTTY` when it is given. */
interface FakeStream extends OutputStream {
  readonly isTTY?: boolean;
  readonly text: () => string;
}

function fakeStream(isTTY?: boolean): FakeStream {
  const chunks: string[] = [];
  return {
    write: (chunk) => chunks.push(chunk),
    text: () => chunks.join(''),
    ...(isTTY === undefined
      ? {}
      : { isTTY }),
  };
}

/** A loader whose renderer lists what it printed, with the options it was made from. */
interface FakeLoader {
  readonly load: () => Promise<TerminalModule>;
  readonly made: readonly RendererOptions[];
  readonly printed: readonly Line[];
  readonly renderer: Renderer;
  readonly closes: () => number;
}

function fakeLoader(): FakeLoader {
  const made: RendererOptions[] = [];
  const printed: Line[] = [];
  let closed = 0;
  const unused = (): never => {
    throw new Error('opening a terminal called a method it does not use');
  };
  const renderer: Renderer = {
    print: (row) => void printed.push(row),
    live: unused,
    settle: unused,
    ask: unused,
    screen: unused,
    echo: unused,
    lend: unused,
    close: async () => {
      await Promise.resolve();
      closed += 1;
    },
  };
  const createRenderer = (options: RendererOptions): Renderer => {
    made.push(options);
    return renderer;
  };
  return { load: async () => ({ createRenderer }), made, printed, renderer, closes: () => closed };
}

/** The input for a terminal at the loudest verbosity, so a line nobody expects is seen. */
function inputWith(over: Partial<OpenTerminalInput> = {}): OpenTerminalInput & { stdout: FakeStream; stderr: FakeStream } {
  return { project: null, env: {}, verbosity: 3, ...over, stdout: fakeStream(true), stderr: fakeStream(true) };
}

/** A seam that answers `config` for any project. */
function configOf(config: Partial<TerminalConfig>): NonNullable<OpenTerminalSeams['config']> {
  return async () => ({ outputRenderer: 'auto', outputMotion: 'full', outputLanguage: 'en', ...config });
}

/** What the terminal opened with, as the settings that chose it. */
async function openedWith(project: ProjectFound | null, config?: OpenTerminalSeams['config']): Promise<unknown> {
  const { load, made } = fakeLoader();
  const input = inputWith({ project });
  const opened = await openTerminal(input, { load, config });
  expect(input.stdout.text() + input.stderr.text()).toBe('');
  return { kind: made[0]?.kind, motion: made[0]?.motion, language: opened?.language };
}

let scratch = '';

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-open-terminal-')));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A project whose `.rafa/config.yaml` holds `text`, found as the dispatcher finds one. */
function projectWith(text: string): ProjectFound {
  const { root, home } = plantProject(scratch, text);
  const scope = resolveScope(root, { home });
  if (!scope.found) throw new Error(`no project was found: ${scope.hint}`);
  return scope;
}

describe('a terminal that does not open', () => {
  test.each([
    ['says nothing of a terminal', undefined],
    ['says it is none', false],
  ])('answers null for a stdout that %s, and calls neither the config nor the loader', async (_which, isTTY) => {
    const called: string[] = [];
    const stdout = fakeStream(isTTY);
    const input = { ...inputWith({ project: projectWith('') }), stdout };
    const { load } = fakeLoader();
    const seams: OpenTerminalSeams = {
      config: async (project) => {
        called.push('config');
        return configOf({})(project);
      },
      load: async () => {
        called.push('load');
        return load();
      },
    };

    expect(await openTerminal(input, seams)).toBeNull();
    expect(called).toEqual([]);
    expect(stdout.text() + input.stderr.text()).toBe('');

    // The control: on a terminal the same seams are both called, the config first.
    expect(await openTerminal({ ...input, stdout: fakeStream(true) }, seams)).not.toBeNull();
    expect(called).toEqual(['config', 'load']);
  });

  test('answers null for output.renderer plain, and does not load the renderer', async () => {
    const input = inputWith({ project: projectWith('output:\n  renderer: plain\n') });
    let loads = 0;
    const load = async (): Promise<null> => {
      loads += 1;
      return null;
    };

    expect(await openTerminal(input, { load })).toBeNull();
    expect(loads).toBe(0);
    expect(input.stdout.text() + input.stderr.text()).toBe('');
  });

  test('answers null for a renderer that does not load, with one debug line on stdout from verbosity 2', async () => {
    for (const [verbosity, written] of [[0, ''], [1, ''], [2, NOT_LOADED], [3, NOT_LOADED]] as const) {
      const input = inputWith({ verbosity });

      expect(await openTerminal(input, { load: async () => null })).toBeNull();
      expect(input.stdout.text()).toBe(written);
      expect(input.stderr.text()).toBe('');
    }
  });

  test('answers null for a renderer that throws as it opens, with one debug line naming why', async () => {
    const input = inputWith();
    const createRenderer = (): never => {
      throw new Error('planted');
    };

    expect(await openTerminal(input, { load: async () => ({ createRenderer }) })).toBeNull();
    expect(input.stdout.text()).toBe('debug: the terminal renderer did not open; writing plain text: planted\n');
    expect(input.stderr.text()).toBe('');
  });
});

describe('a terminal that opens', () => {
  test('hands the renderer the settings, the streams, the process\'s stdin and the environment', async () => {
    const { load, made } = fakeLoader();
    const input = inputWith({ project: projectWith(''), env: { TERM: 'xterm' } });

    await openTerminal(input, { load, config: configOf({ outputRenderer: 'ink', outputMotion: 'none' }) });

    expect(made).toHaveLength(1);
    expect(Object.keys(made[0]!).sort()).toEqual(['env', 'kind', 'motion', 'stderr', 'stdin', 'stdout']);
    expect(made[0]).toMatchObject({ kind: 'ink', motion: 'none' });
    expect(made[0]!.stdout as unknown).toBe(input.stdout);
    expect(made[0]!.stderr as unknown).toBe(input.stderr);
    expect(made[0]!.stdin).toBe(process.stdin);
    expect(made[0]!.env).toBe(input.env);
  });

  test('answers an output that draws with the renderer at the verbosity given, and the renderer', async () => {
    const { load, printed, renderer } = fakeLoader();
    const input = inputWith({ verbosity: 0 });
    const opened = await openTerminal(input, { load });

    opened!.output.info('hello');
    opened!.output.debug('not at verbosity 0');

    expect(printed).toEqual([{ parts: [{ text: 'hello' }] }]);
    expect(opened!.renderer).toBe(renderer);
    expect(input.stdout.text() + input.stderr.text()).toBe('');
  });

  test('closes the renderer once close settles, and not before it is called', async () => {
    const { load, closes } = fakeLoader();
    const opened = await openTerminal(inputWith(), { load });

    expect(closes()).toBe(0);
    await opened!.close();
    expect(closes()).toBe(1);
  });
});

describe('the config a terminal opens with', () => {
  /** A config that sets all three settings off their defaults. */
  const ALL_SET = 'output:\n  renderer: ink\n  motion: none\n  language: es\n';
  const ALL_READ = { kind: 'ink', motion: 'none', language: 'es' };

  test('is the project\'s', async () => {
    expect(await openedWith(projectWith(ALL_SET))).toEqual(ALL_READ);
  });

  test('is read under the state root and the home of the project', async () => {
    const project = projectWith('output:\n  renderer: ink\n');
    const stateRoot = join(scratch, 'main');
    plantProjectConfig(stateRoot, 'output:\n  motion: none\n');
    mkdirSync(join(scratch, 'user'));
    plantProjectConfig(join(scratch, 'user'), 'output:\n  language: es\n');

    expect(await openedWith({ ...project, stateRoot, home: join(scratch, 'user') }))
      .toEqual({ kind: 'auto', motion: 'none', language: 'es' });
  });

  test('is the defaults outside a project, and no config is read', async () => {
    let reads = 0;
    const config = async (project: ProjectFound): Promise<TerminalConfig> => {
      reads += 1;
      return configOf({ outputLanguage: 'es' })(project);
    };

    expect(await openedWith(null, config)).toEqual(DEFAULTS);
    expect(reads).toBe(0);
  });

  test.each([
    ['a value that is refused', `${ALL_SET}  mode: rust\n`],
    ['a document that does not parse', `${ALL_SET}  : [\n`],
  ])('is the defaults for a config with %s, and nothing is written', async (_which, text) => {
    expect(await openedWith(projectWith(text))).toEqual(DEFAULTS);
  });

  test('is read with no warning written', async () => {
    const active = fakeStream();
    const project = projectWith(`${ALL_SET}nobodyKnowsThisKey: 1\n`);

    await runWithActiveOutput(createTextOutput({ verbosity: 3, stream: active }), 'text', async () => {
      expect(await openedWith(project)).toEqual(ALL_READ);
    });

    expect(active.text()).toBe('');
  });

  test('is read in logger settings of its own', async () => {
    const project = projectWith(`${ALL_SET}logger:\n  level: error\n`);

    await runWithLoggerSettings(null, async () => {
      expect(await openedWith(project)).toEqual(ALL_READ);
      expect(activeLoggerSettings().level).toBe('warn');
    });
  });
});
