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
 * ## The close
 *
 * The close is awaited however the command ends, so what the caller writes
 * next, such as a failure's line on stderr, lands below the last drawn row.
 *
 * ## A terminal that fails
 *
 * An opener that throws leaves the command on the plain text output, and a
 * close that throws leaves its ending as it was. Each is one debug line on
 * that plain output, `terminal <open|close>: <message>`.
 */
import type { OpenedTerminal, OpenTerminal, OpenTerminalInput } from './open-terminal.js';
import type { CliContext } from '@open-tomato/rafa/core/command';

import { runWithOutputLanguage, runWithTerminalHost } from '@open-tomato/rafa/core/output';

import { messageOf } from '../ending.js';

/** What a command's terminal is opened with. */
export interface RunInTerminalInput extends Pick<OpenTerminalInput, 'project' | 'stdout' | 'stderr'> {
  /** Opens the terminal, or null to draw nothing. */
  readonly open: OpenTerminal | null;
  /** The context the command was assembled with: its mode, its environment, its verbosity and its plain output. */
  readonly base: CliContext;
}

/** The opened terminal, or null for a command that writes plain text; see the module note. */
async function opened({ open, base, project, stdout, stderr }: RunInTerminalInput): Promise<OpenedTerminal | null> {
  if (open === null || base.outputMode !== 'text') return null;
  try {
    return await open({ project, env: base.env, verbosity: base.verbosity, stdout, stderr });
  } catch (error) {
    base.output.debug(`terminal open: ${messageOf(error)}`);
    return null;
  }
}

/**
 * Runs `run` on the terminal it is drawn on, opened before it and closed
 * after it; see the module note.
 *
 * @param input - The opener, the context, the project and the two streams.
 * @param run - Runs the command with the context it is handed, whose output is the opened terminal's when there is one.
 * @returns What `run` answers. A `run` that rejects closes the terminal first, and the error goes on.
 */
export async function runInTerminal<T>(input: RunInTerminalInput, run: (context: CliContext) => Promise<T>): Promise<T> {
  const { base } = input;
  const terminal = await opened(input);
  if (terminal === null) return run(base);

  const { output, renderer, language, close } = terminal;
  const host = {
    echo: (text: string): void => renderer.echo(text),
    lend: async <A>(body: () => Promise<A>): Promise<A> => renderer.lend(body),
  };
  try {
    return await runWithOutputLanguage(language, async () => runWithTerminalHost(host, async () => run({ ...base, output })));
  } finally {
    try {
      await close();
    } catch (error) {
      base.output.debug(`terminal close: ${messageOf(error)}`);
    }
  }
}
