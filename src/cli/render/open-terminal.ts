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
 * ## The config
 *
 * The project's config is read here because the terminal opens before the
 * command runs. Outside a project the defaults hold. So do they for a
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

/** The settings of the config that are read here. */
export type TerminalConfig = Pick<RafaConfig, 'outputRenderer' | 'outputMotion' | 'outputLanguage'>;

/** How {@link openTerminal} reaches the system; each left out is the system's own. */
export interface OpenTerminalSeams {
  /** Reads the config of `project`, and throws on one it cannot read. */
  readonly config?: (project: ProjectFound) => Promise<TerminalConfig>;
  /** Loads the renderer's module, or answers null. */
  readonly load?: () => Promise<TerminalModule | null>;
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
 * Opens the terminal a command is drawn on.
 *
 * It never rejects: whatever keeps the renderer from drawing is a null.
 *
 * @param input - The project, the environment, the verbosity and the two streams.
 * @param seams - How the config is read and the renderer loaded. A test hands its own; every other caller leaves it out.
 * @returns The opened terminal, which the caller closes, or null to use the plain text output; see the module note.
 */
export async function openTerminal(
  input: OpenTerminalInput,
  { config = projectConfig, load = loadTerminal }: OpenTerminalSeams = {},
): Promise<OpenedTerminal | null> {
  const { project, env, verbosity, stdout, stderr } = input;
  if (!isTerminal(stdout)) return null;

  const { outputRenderer, outputMotion, outputLanguage } = await configFor(project, config);
  if (outputRenderer === 'plain') return null;

  const { debug } = createTextOutput({ verbosity, stream: stdout });
  try {
    const terminal = await load();
    if (terminal === null) {
      debug('the terminal renderer did not load; writing plain text');
      return null;
    }
    const renderer = terminal.createRenderer({
      kind: outputRenderer,
      motion: outputMotion,
      stdout,
      stdin: process.stdin,
      // The process's own stderr, but for a test's. The renderer asks it whether it is a terminal before it draws there.
      stderr: stderr as NodeJS.WriteStream,
      env,
    });
    return Object.freeze({
      output: createTerminalOutput(renderer, verbosity),
      renderer,
      language: outputLanguage,
      close: async () => renderer.close(),
    });
  } catch (error) {
    debug(`the terminal renderer did not open; writing plain text: ${messageOf(error)}`);
    return null;
  }
}
