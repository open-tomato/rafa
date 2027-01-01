/**
 * Saying a message through an output, whether or not the output has a
 * `say` of its own.
 *
 * `say` is optional on the `Output` port, so an output written before
 * messages existed, a test's double among them, still satisfies it. A
 * module calls {@link sayTo} and never `output.say`, and such an output
 * gets what it can already carry: the summary through `info`, or a named
 * event for a message marked `event`.
 *
 * {@link messageLines} is for the outputs that draw a message for a
 * person. One that writes for a program reads the name, the data and the
 * summary, and never calls the message's `text`.
 */
import type { Output } from '../../ports/index.js';
import type { Line, Message } from '../../ports/message.js';

import { line } from './line.js';

/**
 * Says `message` through `output`: its `say` when it has one, and
 * otherwise a named event stamped with the current time for a message
 * marked `event`, or `info` with the summary for any other. The fallback
 * reads no `detail`, `live` or `settled`: it writes every message.
 */
export function sayTo(output: Output, message: Message): void {
  if (output.say !== undefined) {
    output.say(message);
    return;
  }
  if (message.event === true) {
    const { name, summary, data } = message;
    output.emit({ type: 'event', name, summary, data, ts: new Date().toISOString() });
    return;
  }
  output.info(message.summary);
}

/**
 * The lines a person reads for `message`: the ones its `text` answers, in
 * a list even when it answers one, and one line holding the summary when
 * it has no `text`. A `text` answering an empty list draws nothing.
 */
export function messageLines(message: Message): readonly Line[] {
  if (message.text === undefined) return [line(message.summary)];
  const drawn = message.text();
  return 'parts' in drawn
    ? [drawn]
    : drawn;
}
