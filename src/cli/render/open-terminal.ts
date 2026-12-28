/**
 * Opening the terminal a command is drawn on: whether anything is drawn,
 * with which renderer, and in which language.
 *
 * {@link openTerminal} answers null when nothing is to be drawn, and the
 * command then writes through the plain text output it already has:
 *
 *   - **`stdout` is no terminal.** This is asked first, so piped output
 *     costs no config read here and never loads the renderer;
 *   - **`output.renderer` is `plain`.** The renderer is not loaded;
 *   - **the renderer does not load or does not open.** One debug line says
 *     so, as the text output writes one: on `stdout`, from verbosity 2.
 *     `loadTerminal` gives no reason for a load that failed, so the line
 *     of that case names none.
 *
 * With `output.renderer: auto` the renderer itself still prints plainly in
 * CI and on a terminal that can only append text. That is an opened
 * terminal all the same, not a null.
 *
 * ## The renderer for questions alone
 *
 * With `stdout` sent to a file or a pipe a person can still be asked, on
 * `stderr`. {@link openQuestions} makes the renderer for that, with `stderr`
 * as its `stdout` too, so what it prints is on the screen and never in the
 * file. It answers null, and the questions then go to the prompts:
 *
 *   - **`stdout` is a terminal.** {@link openTerminal} opened one there, or
 *     had a reason not to;
 *   - **`stdin` or `stderr` is no terminal.** Nobody can be asked. Like the
 *     first, it is read before the config;
 *   - **`output.renderer` is `plain`**, or **the renderer does not load or
 *     does not open**, with the same debug line on `stdout`.
 *
 * ## The config
 *
 * The project's config is read here because the terminal opens before the
 * command runs, or at a question of the command's. Outside a project the defaults hold. So do they for a
 * config that cannot be read: the command that reads it reports the
 * problem itself, so nothing is written about it here. The load's warnings
 * are dropped for the same reason, and it runs in logger settings of its
 * own, so the project's `logger` keys reach no reader outside it.
 */
import type { TerminalModule } from './load-terminal.js';
import type { Renderer } from '../../../packages/terminal/src/types.js';
import type { CliContext } from '@open-tomato/rafa/core/command';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { OutputStream } from '@open-tomato/rafa/core/output';
import type { Output } from '@open-tomato/rafa/ports';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { runWithLoggerSettings } from '@open-tomato/rafa/adapters/logger/settings';
import { CORE_SECTION } from '@open-tomato/rafa/core/config';
import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { createTextOutput } from '@open-tomato/rafa/core/output';

import { messageOf } from '../ending.js';

import { loadTerminal } from './load-terminal.js';
import { createTerminalOutput } from './terminal-output.js';

/** A terminal that is being drawn on. */
export interface OpenedTerminal {
  /** What the command writes through. */
  readonly output: Output;
  /** What draws it, for the callers that lend the terminal to a child. */
  readonly renderer: Renderer;
  /** The language messages are written in, `output.language`. */
  readonly language: string;
  /** Settles what is still live and gives the terminal back. */
  readonly close: () => Promise<void>;
}

/** What a terminal is opened from. */
export interface OpenTerminalInput {
  /** The project whose config is read, or null for the defaults. */
  readonly project: ProjectFound | null;
  /** The environment the renderer decides colour and drawing by. */
  readonly env: CliContext['env'];
  /** How much the output draws, and whether a failure's debug line is written. */
  readonly verbosity: 0 | 1 | 2 | 3;
  /** Where lines are drawn. Anything but a terminal opens nothing. */
  readonly stdout: OutputStream;
  /** Where questions are drawn. */
  readonly stderr: OutputStream;
}

/** Opens the terminal a command is drawn on, or answers null: use the plain text output. */
export type OpenTerminal = (input: OpenTerminalInput) => Promise<OpenedTerminal | null>;

/**
 * Opens the renderer that asks questions and draws nothing else, or answers
 * null: use the prompts. The caller closes what it answers.
 */
export type OpenQuestions = (input: OpenTerminalInput) => Promise<Renderer | null>;

/** The settings of the config that are read here. */
export type TerminalConfig = Pick<RafaConfig, 'outputRenderer' | 'outputMotion' | 'outputLanguage'>;

/** How {@link openTerminal} and {@link openQuestions} reach the system; each left out is the system's own. */
export interface OpenTerminalSeams {
  /** Reads the config of `project`, and throws on one it cannot read. */
  readonly config?: (project: ProjectFound) => Promise<TerminalConfig>;
  /** Loads the renderer's module, or answers null. */
  readonly load?: () => Promise<TerminalModule | null>;
  /** Where keys are read. */
  readonly stdin?: NodeJS.ReadStream;
}

/** A renderer, and the language it was opened to write in. */
interface OpenedRenderer {
  readonly renderer: Renderer;
  readonly language: string;
}

/** Whether `stream` is a terminal. Only a TTY's own stream says so with `isTTY`. */
function isTerminal(stream: OutputStream): stream is NodeJS.WriteStream {
  return 'isTTY' in stream && stream.isTTY === true;
}

/** The config `loadConfig` resolves for `project`, its warnings dropped. */
async function projectConfig({ root, stateRoot, home }: ProjectFound): Promise<TerminalConfig> {
  return (await loadConfig({ root, stateRoot, home }, {}, () => undefined)).config;
}

/** The settings to open with; see "The config" in the module note. */
async function configFor(
  project: ProjectFound | null,
  read: (project: ProjectFound) => Promise<TerminalConfig>,
): Promise<TerminalConfig> {
  if (project === null) return CORE_SECTION.defaults;
  try {
    return await runWithLoggerSettings(null, async () => read(project));
  } catch {
    // The command that needs the config reports what is wrong with it.
    return CORE_SECTION.defaults;
  }
}

/**
 * Makes the renderer the config names, whose lines are drawn on `drawnOn`.
 * Null for `plain`, and with a debug line ending in `instead` for one that
 * does not load or does not open.
 */
async function openRenderer(
  { project, env, verbosity, stdout, stderr }: OpenTerminalInput,
  drawnOn: OutputStream,
  instead: string,
  { config = projectConfig, load = loadTerminal, stdin = process.stdin }: OpenTerminalSeams,
): Promise<OpenedRenderer | null> {
  const { outputRenderer, outputMotion, outputLanguage } = await configFor(project, config);
  if (outputRenderer === 'plain') return null;

  const { debug } = createTextOutput({ verbosity, stream: stdout });
  try {
    const terminal = await load();
    if (terminal === null) {
      debug(`the terminal renderer did not load; ${instead}`);
      return null;
    }
    const renderer = terminal.createRenderer({
      kind: outputRenderer,
      motion: outputMotion,
      // The process's own streams, but for a test's. The renderer asks each whether it is a terminal before it draws there.
      stdout: drawnOn as NodeJS.WriteStream,
      stdin,
      stderr: stderr as NodeJS.WriteStream,
      env,
    });
    return { renderer, language: outputLanguage };
  } catch (error) {
    debug(`the terminal renderer did not open; ${instead}: ${messageOf(error)}`);
    return null;
  }
}

/**
 * Opens the terminal a command is drawn on.
 *
 * It never rejects: whatever keeps the renderer from drawing is a null.
 *
 * @param input - The project, the environment, the verbosity and the two streams.
 * @param seams - How the config is read and the renderer loaded. A test hands its own; every other caller leaves it out.
 * @returns The opened terminal, which the caller closes, or null to use the plain text output; see the module note.
 */
export async function openTerminal(input: OpenTerminalInput, seams: OpenTerminalSeams = {}): Promise<OpenedTerminal | null> {
  const { verbosity, stdout } = input;
  if (!isTerminal(stdout)) return null;

  const opened = await openRenderer(input, stdout, 'writing plain text', seams);
  if (opened === null) return null;
  const { renderer, language } = opened;
  return Object.freeze({
    output: createTerminalOutput(renderer, verbosity),
    renderer,
    language,
    close: async () => renderer.close(),
  });
}

/**
 * Opens the renderer for questions alone, for a command whose `stdout` is
 * no terminal.
 *
 * It never rejects, as {@link openTerminal} never does, and it is to be
 * called at the first question: it reads the config and loads the renderer.
 *
 * @param input - What {@link openTerminal} is handed. Nothing but a debug line is written to its `stdout`.
 * @param seams - How the config is read, the renderer loaded and the keys read. Every caller but a test leaves it out.
 * @returns The renderer, which the caller closes, or null to ask through the prompts; see the module note.
 */
export async function openQuestions(input: OpenTerminalInput, seams: OpenTerminalSeams = {}): Promise<Renderer | null> {
  const { stdout, stderr } = input;
  const { stdin = process.stdin } = seams;
  if (isTerminal(stdout) || !isTerminal(stderr) || stdin.isTTY !== true) return null;

  const opened = await openRenderer(input, stderr, 'asking through the prompts', seams);
  return opened === null
    ? null
    : opened.renderer;
}
