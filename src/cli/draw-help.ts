/**
 * Writing the help a request asks for: drawn on the terminal when there is
 * one, and as one plain string everywhere else.
 *
 * {@link drawHelp} is the help branch of the dispatcher (`dispatch.ts`).
 * Help is for a person, so it writes in text mode alone: in every other
 * mode it renders nothing.
 *
 * ## When it is drawn
 *
 * Help is drawn when the caller hands in an opener and a renderer of rows,
 * and `stdout` is a terminal. `runInTerminal` (`render/run-in-terminal.ts`)
 * then opens the terminal, and the rows are said through it as one message.
 * They are rendered while it is open, so their words are read in
 * `output.language`. The terminal is closed before `drawHelp` answers.
 *
 * ## When it is plain
 *
 * In every other case the {@link HelpRenderer}'s string is written to
 * `stdout` as it is. That holds too for an opener that answers null or
 * throws. A throw also writes the debug line `runInTerminal` gives a
 * command, from verbosity 2.
 *
 * ## The project
 *
 * Help answers outside a project as it does inside one. The project is
 * looked for only to draw, since its config holds the `output.*` keys the
 * opener reads. A search that finds none, and one that fails, both leave
 * the defaults. So does a config that cannot be read, which is the opener's
 * rule (`render/open-terminal.ts`). A pipe looks for no project at all.
 */
import type { RunInTerminalInput } from './render/run-in-terminal.js';
import type { HelpRequest } from './route.js';
import type { CommandRegistry } from '@open-tomato/rafa/cli/registry';
import type { Line } from '@open-tomato/rafa/ports';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { sayTo } from '@open-tomato/rafa/core/output';
import { resolveScope } from '@open-tomato/rafa/project/scope';

import { streamIsTerminal } from './ending.js';
import { runInTerminal } from './render/run-in-terminal.js';

/** Renders the text a help request writes. */
export type HelpRenderer = (request: HelpRequest, registry: CommandRegistry) => string;

/** Renders the rows a help request draws on a terminal, top to bottom. */
export type HelpLinesRenderer = (request: HelpRequest, registry: CommandRegistry) => readonly Line[];

/** What help is written with. */
export interface DrawHelpInput extends Pick<RunInTerminalInput, 'open' | 'base' | 'stdout' | 'stderr'> {
  /** Renders the plain text. */
  readonly renderHelp: HelpRenderer;
  /** Renders the rows drawn on a terminal, or null to write the plain text on one too. */
  readonly renderHelpLines: HelpLinesRenderer | null;
  /** The directory the project is looked for from, read only to draw. */
  readonly cwd: () => string;
  /** The home that search passes over, read only to draw. */
  readonly home: () => string;
}

/**
 * The help the dispatcher writes when its caller names no renderer: one
 * usage line for the level asked. The three-level renderer is
 * `src/cli/help.ts`'s, and a caller hands it in.
 */
export function renderUsage(request: HelpRequest): string {
  switch (request.level) {
    case 'root':
      return 'usage: rafa <subject> <action> [args] [flags]\n';
    case 'subject':
      return `usage: rafa ${request.subject.name} <action> [args] [flags]\n`;
    case 'action':
      return `usage: rafa ${request.spelling} [args] [flags]\n`;
  }
}

/** The words after `rafa` that `request` asks about, empty for the root. */
function askedOf(request: HelpRequest): string {
  switch (request.level) {
    case 'root':
      return '';
    case 'subject':
      return request.subject.name;
    case 'action':
      return request.spelling;
  }
}

/** The project the `output.*` keys are read from, or null; see "The project" in the module note. */
function projectOf({ cwd, home }: DrawHelpInput): ProjectFound | null {
  try {
    const scope = resolveScope(cwd(), { home: home() });
    return scope.found
      ? scope
      : null;
  } catch {
    // Help needs no project, so whatever keeps one from being found is told by the command that does.
    return null;
  }
}

/**
 * Writes the help for `request`: drawn on the terminal, as plain text, or
 * not at all outside text mode. See the module note.
 *
 * @param request - The level asked for, and the subject or command of it.
 * @param registry - The commands and subjects the renderers read.
 * @param input - The two renderers, the opener, the context, the streams and where the project is looked for.
 */
export async function drawHelp(request: HelpRequest, registry: CommandRegistry, input: DrawHelpInput): Promise<void> {
  const { open, base, stdout, stderr, renderHelp, renderHelpLines } = input;
  if (base.outputMode !== 'text') return;

  const writePlain = (): void => {
    stdout.write(renderHelp(request, registry));
  };
  if (open === null || renderHelpLines === null || !streamIsTerminal(stdout)) {
    writePlain();
    return;
  }

  await runInTerminal({ open, base, project: projectOf(input), stdout, stderr }, async (context) => {
    // With no terminal opened, the context handed back is the one handed in.
    if (context === base) {
      writePlain();
      return;
    }
    const asked = askedOf(request);
    sayTo(context.output, {
      name: 'help.shown',
      data: { level: request.level, asked },
      summary: `help for ${`rafa ${asked}`.trimEnd()}`,
      text: () => renderHelpLines(request, registry),
    });
  });
}
