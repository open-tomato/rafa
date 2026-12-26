/**
 * Turns a line into the text a terminal shows.
 *
 * A part's mark and tone pick its colour, from the sixteen a terminal's own
 * theme defines, so a line stays readable on a light and on a dark one.
 * Colour is never the only carrier of a meaning: painting adds escape
 * sequences around a part's words and changes none of them.
 */
import type { Line, LineMark, LinePart, LineTone } from './types.js';

/** What the terminal can show. */
export interface PaintOptions {
  /** Whether the words are coloured. Off, a line is its parts' text joined, links included. */
  readonly colour: boolean;
  /** Whether a part with an `href` becomes a link, for a terminal that can draw one. */
  readonly links: boolean;
}

/** The SGR code of each mark whose tone does not matter. */
const MARK_CODES: Readonly<Record<Exclude<LineMark, 'issue' | 'status'>, number>> = {
  branch: 96,
  commit: 93,
  file: 95,
  title: 1,
  command: 92,
  time: 90,
  choice: 36,
  dim: 90,
};

/** The SGR code of each kind of issue, and of how a `status` went. */
const TONE_CODES: Readonly<Record<LineTone, number>> = {
  issue: 36,
  bug: 91,
  epic: 35,
  pr: 94,
  ok: 32,
  warn: 33,
  error: 31,
  info: 34,
};

/** The sequence that puts the terminal's own colours back. */
const RESET = '\u001b[0m';

/** What opens an OSC 8 link, before its address. The same with no address closes it. */
const LINK_OPEN = '\u001b]8;;';

/** What ends the address of an OSC 8 link. */
const LINK_END = '\u001b\\';

/** The SGR code of `part`, or nothing for plain words and for a mark that needs a tone and has none. */
function codeOf({ mark, tone }: LinePart): number | undefined {
  if (mark === undefined) return undefined;
  if (mark === 'issue') return TONE_CODES[tone ?? 'issue'];
  if (mark === 'status') return tone && TONE_CODES[tone];
  return MARK_CODES[mark];
}

/**
 * `href` in the printable ASCII an OSC 8 link takes, with every other
 * character as the percent codes of its bytes, so no address can end the
 * sequence early.
 */
function linkAddress(href: string): string {
  return href.replace(/[^!-~]+/g, (run) => Buffer.from(run)
    .toString('hex')
    .toUpperCase()
    .replace(/../g, '%$&'));
}

/** One part, coloured, and linked when it leads somewhere and `links` is on. */
function paintPart(part: LinePart, links: boolean): string {
  if (part.text === '') return '';
  const code = codeOf(part);
  const words = code === undefined
    ? part.text
    : `\u001b[${code}m${part.text}${RESET}`;
  return links && part.href
    ? `${LINK_OPEN}${linkAddress(part.href)}${LINK_END}${words}${LINK_OPEN}${LINK_END}`
    : words;
}

/**
 * Paints a line.
 *
 * @param line - The line.
 * @param options - What the terminal can show.
 * @returns The text to write, with no newline at its end. With colour off it is the parts' text joined, and holds no link.
 */
export function paintLine(line: Line, options: PaintOptions): string {
  return line.parts
    .map((part) => options.colour
      ? paintPart(part, options.links)
      : part.text)
    .join('');
}
