/**
 * What the run package's messages are built with: the translator of its
 * words, and the two ways a message is made, from lines and from the parts
 * of one sentence.
 */
import type { Translate } from '@open-tomato/rafa/core/output';
import type { Line, LinePart, Message } from '@open-tomato/rafa/ports';

import { createTranslator, line, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words. */
export const words: Translate<typeof MESSAGES_EN> = createTranslator(MESSAGES_EN);

/** The text of `lines`, one row each, as a summary holds it. */
export function summaryOf(lines: readonly Line[]): string {
  return lines.map(plainLine).join('\n');
}

/** The message `name` that draws `lines`, its summary being their text. */
export function messageOfLines<const N extends string, D>(name: N, data: D, ...lines: readonly Line[]): Message<N, D> {
  return { name, data, summary: summaryOf(lines), text: () => lines };
}

/** `parts` as rows, a new one at each newline a part holds. */
function rowsOf(parts: readonly LinePart[]): readonly Line[] {
  const rows = parts.reduce<readonly (readonly LinePart[])[]>((above, part) => {
    const [first, ...rest] = part.text.split('\n').map((text) => ({ ...part, text }));
    const open = above.at(-1) ?? [];
    return [...above.slice(0, -1), first === undefined
      ? open
      : [...open, first], ...rest.map((row) => [row])];
  }, [[]]);
  return rows.map((row) => line(row));
}

/**
 * The message `name` that says one sentence, `parts`. A value in it may
 * come from outside and hold a newline, as a test's name may: the message
 * then draws one row for each of its lines, where `line` would fold them
 * into one, and its summary holds every character as it came.
 */
export function messageOfParts<const N extends string, D>(name: N, data: D, parts: readonly LinePart[]): Message<N, D> {
  return { name, data, summary: parts.map(({ text }) => text).join(''), text: () => rowsOf(parts) };
}

/** `parts` with a blank row above them, for a message that stands apart from the line before it. */
export function belowBlank(parts: readonly LinePart[]): readonly LinePart[] {
  return [{ text: '\n' }, ...parts];
}
