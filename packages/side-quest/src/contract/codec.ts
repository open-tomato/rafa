/**
 * The JSON-lines codec of the contract: an event to one line, and a stream
 * of text back to events.
 *
 * The other end of a pipe is any program in any language, so nothing it
 * sends is trusted. A parser checks every field by hand and answers a new
 * object holding only the fields the contract names, or `undefined`; the
 * decoder keeps a bounded part of an unfinished line. Neither one throws
 * on what the other end wrote.
 */
import type { HostEvent, QuestEvent, ResultOutcome, SeatMessage, WaitFacts } from './events.js';

import { MAX_EVENT_LINE_BYTES } from './events.js';

/** A stream of text read as events, one per line. */
export interface LineDecoder<E> {
  /**
   * Reads the next text of the stream, cut anywhere but inside a character
   * (a streaming `TextDecoder` cuts it so).
   *
   * @returns The events of the lines this text completed, in order.
   */
  push(chunk: string): readonly E[];
  /**
   * How many lines were dropped so far for not being JSON or for passing
   * {@link MAX_EVENT_LINE_BYTES}. A JSON line that is no known event is
   * skipped and not counted: a newer contract may send one.
   */
  ignored(): number;
}

/** A JSON object whose fields are still to be checked. */
export type Fields = Readonly<Record<string, unknown>>;

/** Whether a value is a JSON object, neither `null` nor a list. */
export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value is text. */
export function isText(value: unknown): value is string {
  return typeof value === 'string';
}

/** A number JSON can carry: `1e999` parses to infinity, which no event means. */
export function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isMark(value: unknown): value is NonNullable<SeatMessage['mark']> {
  return value === 'ok' || value === 'warn' || value === 'fail';
}

function isOutcome(value: unknown): value is ResultOutcome {
  return value === 'done' || value === 'stopped' || value === 'failed';
}

/** Whether an optional field is absent, or present and right. */
export function isAbsentOr<T>(value: unknown, check: (value: unknown) => value is T): value is T | undefined {
  return value === undefined || check(value);
}

function parseWait(value: unknown): WaitFacts | undefined {
  if (!isFields(value)) return undefined;
  const { label, expectedMs, rhythmMs } = value;
  if (!isText(label) || !isAbsentOr(expectedMs, isAmount) || !isAbsentOr(rhythmMs, isAmount)) return undefined;
  return {
    label,
    ...(expectedMs !== undefined && { expectedMs }),
    ...(rhythmMs !== undefined && { rhythmMs }),
  };
}

/**
 * Reads a parsed JSON value as a host's message.
 *
 * @param value - Anything `JSON.parse` answers.
 * @returns The message with its known fields alone, or `undefined` for a wrong field.
 */
export function parseMessage(value: unknown): SeatMessage | undefined {
  if (!isFields(value)) return undefined;
  const { name, data, summary, mark } = value;
  if (!isText(name) || !isFields(data) || !isText(summary) || !isAbsentOr(mark, isMark)) return undefined;
  return { name, data, summary, ...(mark !== undefined && { mark }) };
}

function parseStart(fields: Fields): HostEvent | undefined {
  const { protocol, run, pending, stateFile, resumed } = fields;
  const wait = parseWait(fields.wait);
  if (!isAmount(protocol) || !isText(run) || wait === undefined) return undefined;
  if (!isAbsentOr(pending, isText) || !isText(stateFile) || typeof resumed !== 'boolean') return undefined;
  return { event: 'start', protocol, run, wait, ...(pending !== undefined && { pending }), stateFile, resumed };
}

/** Parses the host events that belong to one run, `start` aside. */
function parseRunEvent(fields: Fields): HostEvent | undefined {
  const { event, run, remainingMs, reason, inMs } = fields;
  if (!isText(run)) return undefined;
  switch (event) {
    case 'status': {
      const message = parseMessage(fields.message);
      return message && { event, run, message };
    }
    case 'last-call':
      return isAmount(remainingMs)
        ? { event, run, remainingMs }
        : undefined;
    case 'pause':
      return isText(reason) && isAmount(inMs)
        ? { event, run, reason, inMs }
        : undefined;
    case 'resume':
      return { event, run };
    default:
      return undefined;
  }
}

function parseResult(fields: Fields): QuestEvent | undefined {
  const { type, typeVersion, outcome, summary, data } = fields;
  if (!isText(type) || !isAmount(typeVersion) || !isOutcome(outcome)) return undefined;
  if (!isText(summary) || !isFields(data)) return undefined;
  return { event: 'result', type, typeVersion, outcome, summary, data };
}

/**
 * Writes an event as one line of JSON.
 *
 * @param event - The event to send.
 * @returns The line, ending with its one newline.
 */
export function encodeEvent(event: HostEvent | QuestEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/**
 * Reads a parsed JSON value as an event the host sends.
 *
 * @param value - Anything `JSON.parse` answers.
 * @returns The event with its known fields alone, or `undefined` for an unknown event or a wrong field.
 */
export function parseHostEvent(value: unknown): HostEvent | undefined {
  if (!isFields(value)) return undefined;
  const { event, graceMs } = value;
  if (event === 'start') return parseStart(value);
  if (event === 'stop' || event === 'close') {
    return isAmount(graceMs)
      ? { event, graceMs }
      : undefined;
  }
  return parseRunEvent(value);
}

/**
 * Reads a parsed JSON value as an event a quest sends.
 *
 * @param value - Anything `JSON.parse` answers.
 * @returns The event with its known fields alone, or `undefined` for an unknown event or a wrong field.
 */
export function parseQuestEvent(value: unknown): QuestEvent | undefined {
  if (!isFields(value)) return undefined;
  const { event, protocol, state } = value;
  switch (event) {
    case 'ready':
      return isAmount(protocol)
        ? { event, protocol }
        : undefined;
    case 'state':
      return state === 'busy' || state === 'idle'
        ? { event, state }
        : undefined;
    case 'result':
      return parseResult(value);
    default:
      return undefined;
  }
}

/**
 * Parses one line of JSON.
 *
 * @returns The value in a holder, or `undefined` when the line is not JSON.
 */
function parseJson(line: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(line) as unknown };
  } catch {
    // Not JSON: the caller counts the line, which is all the contract asks.
    return undefined;
  }
}

/**
 * Makes a decoder for one stream of event lines. It holds at most
 * {@link MAX_EVENT_LINE_BYTES} of an unfinished line; past that it lets go
 * of the line, counts it once, and skips to the next newline.
 *
 * @param parse - Reads one parsed line, {@link parseHostEvent} or {@link parseQuestEvent}.
 * @returns The decoder, with its own unfinished line and its own count.
 */
export function createLineDecoder<E>(parse: (value: unknown) => E | undefined): LineDecoder<E> {
  const encoder = new TextEncoder();
  let line = '';
  let lineBytes = 0;
  let skipping = false;
  let ignored = 0;

  const extend = (part: string): void => {
    if (skipping) return;
    lineBytes += encoder.encode(part).length;
    skipping = lineBytes > MAX_EVENT_LINE_BYTES;
    if (skipping) ignored += 1;
    line = skipping
      ? ''
      : line + part;
  };

  const finish = (): readonly E[] => {
    const parsed = skipping
      ? undefined
      : parseJson(line);
    if (!skipping && parsed === undefined) ignored += 1;
    line = '';
    lineBytes = 0;
    skipping = false;
    const event = parsed && parse(parsed.value);
    return event === undefined
      ? []
      : [event];
  };

  return {
    push(chunk: string): readonly E[] {
      const [head = '', ...rest] = chunk.split('\n');
      extend(head);
      return rest.flatMap((part) => {
        const events = finish();
        extend(part);
        return events;
      });
    },
    ignored: () => ignored,
  };
}
