/**
 * Building a `Line` and reading it back as plain text.
 *
 * A line is a list of parts (`packages/rafa/src/ports/message.ts`).
 * {@link line} makes one from strings and parts, and the three helpers
 * make the parts a module needs most: an issue number, a status and any
 * other marked piece of text. {@link nextLine} is the one place that
 * builds the line naming one next command. {@link plainLine} joins the parts back into
 * the text a pipe reads, with every mark, tone and link dropped.
 *
 * ## One line, one row
 *
 * A part often holds text from outside, such as an issue's title, and a
 * line break inside it would print two rows for one line. So a run of line
 * breaks (`\n`, `\r\n` or a lone `\r`) inside a part folds to one space.
 * {@link line} folds as it builds, and {@link plainLine} folds as it reads,
 * since a `Line` is a plain object a module may write by hand. No other
 * white space is touched. Text meant as two rows is two lines.
 */
import type { Line, LineMark, LinePart } from '../../ports/message.js';

/** A run of line breaks, which prints as one space. */
const LINE_BREAKS = /[\r\n]+/g;

/** What the line naming one next command opens with. */
const NEXT_LEAD = '↳ next: ';

/** What {@link line} takes: plain words, one part, or a list of parts such as a translator answers. */
export type LineInput = string | LinePart | readonly LinePart[];

/** `text` with each run of line breaks folded to one space. */
function onOneRow(text: string): string {
  return text.replace(LINE_BREAKS, ' ');
}

/** The parts one input stands for, as they were handed in. */
function partsOf(input: LineInput): readonly LinePart[] {
  if (typeof input === 'string') return [{ text: input }];
  return 'text' in input
    ? [input]
    : input;
}

/**
 * Makes a line from `input`, left to right, adding nothing between two
 * inputs: the spaces are the caller's. A string becomes a part with no
 * mark.
 *
 * @example
 * plainLine(line('Merged ', issueRef(13, 'pr'), ' into main')); // 'Merged #13 into main'
 */
export function line(...input: readonly LineInput[]): Line {
  const parts = input
    .flatMap(partsOf)
    .map((part) => ({ ...part, text: onOneRow(part.text) }));
  return { parts };
}

/** The text of `value` on one row, without its marks, tones and links. It ends in no newline. */
export function plainLine(value: Line): string {
  return value.parts
    .map((part) => onOneRow(part.text))
    .join('');
}

/** An issue's number as a part, `#12`. The tone says what the number is of, an `issue` unless named. */
export function issueRef(number: number, tone: 'issue' | 'bug' | 'epic' | 'pr' = 'issue'): LinePart {
  return { text: `#${number}`, mark: 'issue', tone };
}

/** How something went, as a part: `text` is the word or sign, `tone` which way it went. */
export function statusMark(tone: 'ok' | 'warn' | 'error' | 'info', text: string): LinePart {
  return { text, mark: 'status', tone };
}

/**
 * `text` marked as what it is, with a link when `href` is given. The two
 * marks that carry a tone, `issue` and `status`, have {@link issueRef} and
 * {@link statusMark} instead.
 */
export function marked(mark: Exclude<LineMark, 'issue' | 'status'>, text: string, href?: string): LinePart {
  return href === undefined
    ? { text, mark }
    : { text, mark, href };
}

/**
 * The line that names one next command: `command` marked as one, then
 * `why` after a dash when it is given. A list of several steps under a
 * heading is not this line.
 *
 * @example
 * plainLine(nextLine('rafa pr merge 41', 'merge #41')); // '↳ next: rafa pr merge 41 — merge #41'
 */
export function nextLine(command: string, why?: string): Line {
  const named = line(NEXT_LEAD, marked('command', command));
  return why === undefined
    ? named
    : line(named.parts, ` — ${why}`);
}
