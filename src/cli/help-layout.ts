/**
 * How help is laid out: prose wrapped on spaces at {@link HELP_WIDTH}, and
 * rows of two columns whose right texts align. `./help.ts` says what each
 * level holds, and hands its texts here to get the `Line`s they fall on.
 *
 * ## Widths are counted on plain text
 *
 * A text is a `LineInput`: a string, or parts that carry marks. Its width is
 * the length of its plain text, so a mark never moves a break or a column.
 * No row ends in a space.
 *
 * ## Words and their marks
 *
 * A word is a `LineInput` no row is broken inside. It may hold a space,
 * which is how a spend mark such as `🪙 with --resolve` stays whole, and it
 * may hold several parts, such as a command and the comma after it.
 *
 * Words are marked one by one and packed after that, so a marked text of
 * several words that falls on two rows carries its mark on both. The space
 * between two words of one row takes a mark only when the words on both
 * sides of it carry the same one. So `rafa loop start` is one marked part,
 * and the space after a comma is plain. The spaces of an indent and those
 * that pad a column never carry a mark.
 */
import type { LineInput } from '@open-tomato/rafa/core/output';
import type { Line, LinePart } from '@open-tomato/rafa/ports';

import { line, plainLine } from '@open-tomato/rafa/core/output';

/** The column help's prose is wrapped at. */
export const HELP_WIDTH = 80;

/** The indent of a block's lines under its heading. */
export const INDENT = '  ';

/** The indent of a note or a description under a row. */
const NOTE_INDENT = '      ';

/** The spaces between a row's left column and its right, past the longest left. */
const GAP = 3;

/** The fewest columns wrapped text is given, however deep its indent. */
const MIN_TEXT_WIDTH = 20;

/**
 * A row of two columns: the left, and the text beside it, which may be
 * empty, then a spend mark wrapped as one word, or null for none.
 */
export type Row = readonly [left: LineInput, right: string, mark?: string | null];

/** A table row: the left column, the attributes beside it, and the description below. */
export type TableRow = readonly [left: string, attributes: string, description: string];

/** The columns `text` takes, its marks left out. */
function widthOf(text: LineInput): number {
  return plainLine(line(text)).length;
}

/** The words of `text`, split on whitespace. */
export function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((part) => part !== '');
}

/**
 * `words` packed into rows, the first at most `first` columns wide and
 * each later one at most `rest`. A longer word stands alone, and no word is
 * split.
 */
function pack(words: readonly LineInput[], first: number, rest: number): LineInput[][] {
  const packed: LineInput[][] = [];
  let used = 0;
  for (const word of words) {
    const current = packed.at(-1);
    const limit = packed.length === 1
      ? first
      : rest;
    const width = widthOf(word);
    if (current !== undefined && used + 1 + width <= limit) {
      current.push(word);
      used += 1 + width;
    } else {
      packed.push([word]);
      used = width;
    }
  }
  return packed;
}

/** `parts` with `next` after them, as one part with the last when both say the same of their text. */
function withPart(parts: readonly LinePart[], next: LinePart): LinePart[] {
  const last = parts.at(-1);
  return last !== undefined && last.mark === next.mark && last.tone === next.tone && last.href === next.href
    ? [...parts.slice(0, -1), { ...last, text: `${last.text}${next.text}` }]
    : [...parts, next];
}

/** The words of one row with a space between each two; see the module note for the space's mark. */
function spaced(words: readonly LineInput[]): readonly LinePart[] {
  const parts = words.map((word) => line(word).parts);
  return parts.flatMap((word, index) => {
    const before = parts[index - 1]?.at(-1);
    if (before === undefined) return word;
    const space = before.mark === word[0]?.mark
      ? { ...before, text: ' ' }
      : { text: ' ' };
    return [space, ...word];
  }).reduce<readonly LinePart[]>(withPart, []);
}

/**
 * `words` wrapped after `prefix` on their first row and after `indent` on
 * each later one, or no row when there are none.
 */
export function hangWords(prefix: LineInput, words: readonly LineInput[], indent: string): Line[] {
  const room = (used: LineInput): number => Math.max(HELP_WIDTH - widthOf(used), MIN_TEXT_WIDTH);
  return pack(words, room(prefix), room(indent)).map((packed, index) => (index === 0
    ? line(prefix, spaced(packed))
    : line(indent, spaced(packed))));
}

/** The words of `text` wrapped at `indent`, or no row when `text` is empty. */
export function hang(indent: string, text: string): Line[] {
  return hangWords(indent, wordsOf(text), indent);
}

/** `text` wrapped at the indent of a note: what an example does, or a table row's description. */
export function note(text: string): Line[] {
  return hang(NOTE_INDENT, text);
}

/** The column a row's right text starts at: past the longest left that has a right, and the gap. */
function columnOf(entries: readonly Row[]): number {
  const lefts = entries.filter(([, right]) => right !== '').map(([left]) => widthOf(left));
  return INDENT.length + Math.max(0, ...lefts) + GAP;
}

/** One row under a heading, its right text and its mark wrapped at `column`. */
function row([left, right, mark = null]: Row, column: number): Line[] {
  const words = mark === null
    ? wordsOf(right)
    : [...wordsOf(right), mark];
  if (words.length === 0) return [line(INDENT, left)];
  const padding = ' '.repeat(Math.max(0, column - INDENT.length - widthOf(left)));
  return hangWords(line(INDENT, left, padding).parts, words, ' '.repeat(column));
}

/** Rows under a heading, their right texts aligned. */
export function rows(entries: readonly Row[]): Line[] {
  const column = columnOf(entries);
  return entries.flatMap((entry) => row(entry, column));
}

/** A table's rows: each head aligned, each description wrapped below it. */
export function table(entries: readonly TableRow[]): Line[] {
  const column = columnOf(entries.map(([left, attributes]) => [left, attributes]));
  return entries.flatMap(([left, attributes, description]) => [
    ...row([left, attributes], column),
    ...note(description),
  ]);
}
