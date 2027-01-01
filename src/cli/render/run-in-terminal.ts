/**
 * Running a command on the terminal it is drawn on: the terminal is opened
 * before the command, the command writes through it, and it is closed
 * before anything else is written.
 *
 * {@link runInTerminal} opens nothing outside text mode, nor when it is
 * handed no opener, and the command then runs with the context it was
 * assembled with. So it does when the opener answers null
 * (`open-terminal.ts` says when).
 *
 * ## While it is open
 *
 * The command's context carries the opened output, and the command runs
 * inside two async scopes: the language messages are written in
 * (`runWithOutputLanguage`), and the terminal host (`runWithTerminalHost`)
 * over the renderer's `echo` and `lend`, through which core runs a child
 * process beside what is drawn.
 *
 * ## Who asks
 *
 * The command runs with an active asker (`runWithAsker`) in every mode:
 *
 *   - **with a terminal open**, its renderer (`renderer-asker.ts`);
 *   - **in text mode with none open**, a renderer for questions alone, when
 *     the opener of one is handed in and answers one (`open-terminal.ts`
 *     says when), else the prompts. It is opened at the first question and
 *     serves every later one. A command that asks nothing opens nothing;
 *   - **otherwise** the prompts (`createPromptAsker`).
 *
 * ## The close
 *
 * The close, of the terminal or of the renderer for questions alone, is
 * awaited however the command ends, so what the caller writes next, such as
 * a failure's line on stderr, lands below the last drawn row.
 *
 * ## A terminal that fails
 *
 * An opener that throws leaves the command on the plain text output, or its
 * questions to the prompts, and a close that throws leaves its ending as it
 * was. Each is one debug line on that plain output,
 * `<terminal|questions> <open|close>: <message>`.
 */
import type { OpenedTerminal, OpenQuestions, OpenTerminal, OpenTerminalInput } from './open-terminal.js';
import type { RendererAskerSeams } from './renderer-asker.js';
import type { Renderer } from '../../../packages/terminal/src/types.js';
import type { Asker, CliContext } from '@open-tomato/rafa/core/command';

import { runWithAsker } from '@open-tomato/rafa/core/command';
import { runWithOutputLanguage, runWithTerminalHost } from '@open-tomato/rafa/core/output';

import { messageOf } from '../ending.js';
import { createPromptAsker } from '../prompt/asker.js';

import { rendererAsker } from './renderer-asker.js';

/** What a command's terminal is opened with. */
export interface RunInTerminalInput extends Pick<OpenTerminalInput, 'project' | 'stdout' | 'stderr'> {
  /** Opens the terminal, or null to draw nothing. */
  readonly open: OpenTerminal | null;
  /** Opens the renderer for questions alone. Null or left out, the prompts ask wherever no terminal is open. */
  readonly openQuestions?: OpenQuestions | null;
  /** The context the command was assembled with: its mode, its environment, its verbosity and its plain output. */
  readonly base: CliContext;
  /** How the questions reach the system. A test hands its own; every other caller leaves it out. */
  readonly asking?: RendererAskerSeams;
}

/** What {@link attempt} names in the debug line of what failed. */
type Step = `${'terminal' | 'questions'} ${'open' | 'close'}`;

/** What `call` answers, or null and one debug line when it throws. */
async function attempt<T>(step: Step, base: CliContext, call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (error) {
    base.output.debug(`${step}: ${messageOf(error)}`);
    return null;
  }
}

/** What either opener is handed. */
function openingInput({ base, project, stdout, stderr }: RunInTerminalInput): OpenTerminalInput {
  return { project, env: base.env, verbosity: base.verbosity, stdout, stderr };
}

/** The opened terminal, or null for a command that writes plain text; see the module note. */
async function opened(input: RunInTerminalInput): Promise<OpenedTerminal | null> {
  const { open, base } = input;
  if (open === null || base.outputMode !== 'text') return null;
  return attempt('terminal open', base, async () => open(openingInput(input)));
}

/** Runs `run` in plain text, and closes the renderer its questions opened, if they did; see "Who asks" in the module note. */
async function runInPlainText<T>(input: RunInTerminalInput, run: (context: CliContext) => Promise<T>): Promise<T> {
  const { openQuestions, base, asking = {} } = input;
  const { prompts = createPromptAsker() } = asking;
  if (!openQuestions || base.outputMode !== 'text') return runWithAsker(prompts, async () => run(base));

  let opening: Promise<Renderer | null> | null = null;
  const asker: Asker = {
    ask: async (questionnaire) => {
      opening ??= attempt('questions open', base, async () => openQuestions(openingInput(input)));
      const renderer = await opening;
      return (renderer === null
        ? prompts
        : rendererAsker(renderer, { ...asking, prompts })).ask(questionnaire);
    },
  };
  try {
    return await runWithAsker(asker, async () => run(base));
  } finally {
    await attempt('questions close', base, async () => (await opening)?.close());
  }
}

/**
 * Runs `run` on the terminal it is drawn on, opened before it and closed
 * after it, with whatever asks its questions; see the module note.
 *
 * @param input - The openers, the context, the project and the two streams.
 * @param run - Runs the command with the context it is handed, whose output is the opened terminal's when there is one.
 * @returns What `run` answers. A `run` that rejects closes the terminal first, and the error goes on.
 */
export async function runInTerminal<T>(input: RunInTerminalInput, run: (context: CliContext) => Promise<T>): Promise<T> {
  const { base, asking } = input;
  const terminal = await opened(input);
  if (terminal === null) return runInPlainText(input, run);

  const { output, renderer, language, close } = terminal;
  const host = {
    echo: (text: string): void => renderer.echo(text),
    lend: async <A>(body: () => Promise<A>): Promise<A> => renderer.lend(body),
  };
  const runDrawn = async (): Promise<T> => runWithTerminalHost(host, async () => run({ ...base, output }));
  try {
    return await runWithAsker(rendererAsker(renderer, asking), async () => runWithOutputLanguage(language, runDrawn));
  } finally {
    await attempt('terminal close', base, close);
  }
}
