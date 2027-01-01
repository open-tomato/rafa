/**
 * The `events` Output adapter: one `rafa· ` line per named event, one
 * per error, and nothing else, so a watcher matches every line it prints
 * with a single prefix. A named event is printed as its `summary`; an
 * error, whether called or emitted as a `log` at `error`, is folded onto
 * one line after a padded `error` kind. `info`, `warn`, `debug`, `result`,
 * a `step` and a `log` below `error` write nothing.
 *
 * A typed message is printed only when it is marked `event`, as its
 * `summary` folded onto one line, the line the same facts print as a named
 * event. Any other message writes nothing. The message's `text` is never
 * called.
 *
 * Only a command declaring `events` among its outputs is given this
 * adapter; any other command reads the mode as text
 * (`cli/core/assembleContext.ts`). The output answered is frozen.
 *
 * @module adapters/output/events
 */
import type { OutputStream } from '../../core/output/index.js';
import type { CliEvent, Message, Output } from '../../ports/index.js';

/** The prefix every line this output writes starts with. */
export const EVENT_PREFIX = 'rafa· ';

/** The column a line's text starts at after its kind, so the lines read as a table. */
const KIND_COLUMN = 17;

/** A kind padded to {@link KIND_COLUMN}, with one space at least after it. */
export function padKind(kind: string): string {
  return `${kind} `.padEnd(KIND_COLUMN);
}

/** A message's lines, trimmed and joined with single spaces, blank ones dropped. */
export function oneLine(message: string): string {
  return message
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' ');
}

/** What {@link createEventsOutput} builds an output over. */
export interface CreateEventsOutputOptions {
  /** Where the lines are written. */
  readonly stream: OutputStream;
}

/** Builds the events output over `stream`; see the module note. */
export function createEventsOutput({ stream }: CreateEventsOutputOptions): Output {
  const writeLine = (line: string): void => {
    stream.write(`${EVENT_PREFIX}${line}\n`);
  };

  const error = (message: string): void => {
    writeLine(`${padKind('error')}${oneLine(message)}`);
  };

  const silent = (): void => {};

  const emit = (event: CliEvent): void => {
    if (event.type === 'event') writeLine(oneLine(event.summary));
    if (event.type === 'log' && event.level === 'error') error(event.message);
  };

  const say = (message: Message): void => {
    if (message.event === true) writeLine(oneLine(message.summary));
  };

  return Object.freeze({ info: silent, warn: silent, debug: silent, error, emit, result: silent, say });
}
