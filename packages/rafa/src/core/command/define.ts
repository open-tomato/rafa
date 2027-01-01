/**
 * A command that answers with data and leaves the words to a function:
 * {@link defineCommand} over a {@link CommandDefinition}.
 *
 * ## What the author writes
 *
 * `run` returns an {@link Answer}, the result a program reads, and
 * `report` turns that result into the lines a person reads. The author
 * branches on no output mode: the `run` `defineCommand` answers does, so
 * every caller of `command.run(context)` gets the report.
 *
 * A result never holds rendered text. What the words need and the result
 * does not carry goes into the answer's `facts`: the titles, hashes and
 * branch names a template wants. A command with several shapes of answer
 * uses a union for `R`, and its facts name which one it is.
 *
 * `report` is required. A command with none stays a plain `RafaCommand`
 * whose `run` writes as it goes.
 *
 * ## What each mode gets
 *
 * | What happened | text | json and events |
 * | --- | --- | --- |
 * | `run` answers | `facts` is awaited, `report` is called, each line is said | the result is handed to `output.result` |
 * | `run` throws a `CommandExit` whose `answered.draw` is true | its report is drawn, then the same error is thrown | the same error is thrown |
 * | `run` throws anything else | the same error is thrown | the same error is thrown |
 *
 * Text never calls `output.result`, and json and events never call
 * `facts`, `report` or `width`, so neither pays for the other's half.
 *
 * Each line is said as a message named `<subject>.<action>.line`, whose
 * `text` answers the line itself, so its marks reach an output that draws
 * them, and whose summary is the line without them.
 *
 * ## When drawing fails
 *
 * An error `facts`, `width` or `report` throws reaches the caller, and no
 * line was said by then: the whole report is made before its first line.
 * That holds while a failed command's report is drawn as well, where the
 * drawing error is thrown in place of the `CommandExit`.
 */
import type { RafaCommand, RafaContext } from './command.js';
import type { CommandDeclaration } from './lazy.js';
import type { Line } from '../../ports/message.js';

import { plainLine } from '../output/line.js';
import { sayTo } from '../output/say.js';

import { CommandExit } from './command.js';

/** What a command answers with: the result, and what only its words need. */
export interface Answer<R, F = undefined> {
  /** What the command found or did, as data. Never rendered text. */
  readonly result: R;
  /**
   * Reads what the report needs beside the result. Called only when words
   * are drawn. Left out, the report's `facts` is `undefined`, so a command
   * whose `F` is anything else gives one.
   */
  readonly facts?: () => F | Promise<F>;
}

/** What a report is drawn with, beside the result. */
export interface ReportView<F> {
  /** The columns there are to draw in, or `undefined` when that is not known, as on a pipe. */
  readonly width: number | undefined;
  /** What the answer's `facts` gave, or `undefined` when it has none. */
  readonly facts: F;
}

/** A command as its author writes it: the declaration, a `run` that answers and the `report` of an answer. */
export interface CommandDefinition<R, F> extends CommandDeclaration {
  /** Does the work and answers with it. Throws `CommandExit` to refuse. */
  readonly run: (context: RafaContext) => Promise<Answer<R, F>>;
  /** The lines a person reads for a result, top to bottom. */
  readonly report: (result: R, view: ReportView<F>) => readonly Line[];
  /** The columns there are to draw in: `process.stdout.columns` when left out. */
  readonly width?: () => number | undefined;
}

/** The columns of the terminal standard output is, or `undefined` when it is none. */
function terminalColumns(): number | undefined {
  return process.stdout.columns;
}

/**
 * The command over `definition`: its declaration under a `run` that hands
 * the result over or draws its report, by the context's output mode. See
 * the module note.
 *
 * @param definition - The command's declaration, its `run`, its `report` and its `width`.
 * @returns The command, frozen, with neither `report` nor `width` on it.
 *
 * @example
 * const command = defineCommand({
 *   ...DECLARATION,
 *   run: async () => ({ result: { open: 2 } }),
 *   report: ({ open }) => [line(`${open} open`)],
 * });
 */
export function defineCommand<R, F = undefined>(definition: CommandDefinition<R, F>): RafaCommand {
  const { run: answerOf, report, width = terminalColumns, ...declaration } = definition;
  const name = `${declaration.subject}.${declaration.action}.line`;

  const draw = async (context: RafaContext, answer: Answer<R, F>): Promise<void> => {
    const facts = await answer.facts?.();
    // An answer with no `facts` is one whose F is undefined; see `Answer.facts`.
    const lines = report(answer.result, { width: width(), facts: facts as F });
    for (const value of lines) {
      sayTo(context.output, { name, data: {}, summary: plainLine(value), text: () => value });
    }
  };

  const run = async (context: RafaContext): Promise<void> => {
    const drawsWords = context.outputMode === 'text';
    let answer: Answer<R, F>;
    try {
      answer = await answerOf(context);
    } catch (error) {
      if (drawsWords && error instanceof CommandExit && error.answered?.draw === true) {
        // The refusal is this command's own, so its answer is one this report takes.
        await draw(context, error.answered.answer as Answer<R, F>);
      }
      throw error;
    }
    if (drawsWords) {
      await draw(context, answer);
      return;
    }
    context.output.result(answer.result);
  };

  return Object.freeze({ ...declaration, run });
}
