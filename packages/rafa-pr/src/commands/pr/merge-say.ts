/**
 * Where the lines of `rafa pr merge` go: the one function each of its
 * helpers says a message through, and the report `./merge.ts` hands them.
 *
 * A helper of the merge reports through the `info` it is handed, one
 * string at a time, and takes an optional `say` beside it. With `say` the
 * message goes there whole, name and data included; without it `info` gets
 * the message's summary, which is the same string. So a test that hands in
 * an array's `push` reads the lines, and the command, which hands in both,
 * says typed messages. {@link sayMerge} is the one place that chooses, so
 * no helper calls `info` with a string of its own.
 *
 * A warning is no message: `warn` stays a string beside the two.
 */
import type { Message, Output } from '@open-tomato/rafa/ports';

import { sayTo } from '@open-tomato/rafa/core/output';

/** Takes one typed message. */
export type SayMessage = (message: Message) => void;

/** Where a helper's lines go: one string at a time, or as messages where `say` is given. */
export interface MergeReport {
  /** Takes a message's summary, where there is no `say`. */
  readonly info: (message: string) => void;
  /** Takes the message itself, and wins over `info`. */
  readonly say?: SayMessage;
}

/** What the command hands its helpers: both ways to say a line, and where its warnings go. */
export interface CommandReport extends MergeReport {
  readonly say: SayMessage;
  readonly warn: (message: string) => void;
}

/** Says `message` through `report`: its `say` when there is one, else `info` with the summary. */
export function sayMerge(report: MergeReport, message: Message): void {
  const { info, say } = report;
  if (say === undefined) info(message.summary);
  else say(message);
}

/** The report whose lines and warnings go to `output`. */
export function reportTo(output: Output): CommandReport {
  return {
    info: output.info.bind(output),
    say: (message) => {
      sayTo(output, message);
    },
    warn: (message) => {
      output.warn(message);
    },
  };
}
