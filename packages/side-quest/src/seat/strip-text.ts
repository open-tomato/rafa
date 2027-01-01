/**
 * The text of the strip, the one row that shows the main thread while a
 * quest has the rest of the window.
 */
import { formatSpan } from '../return/format.js';
import { cutToWidth, toPlainLine } from '../surface/width.js';

const SEPARATOR = ' · ';

/** What keeps the menu hint apart from the text before it. */
const HINT_GAP = '  ';

/** What the strip is made from. */
export interface StripFacts {
  /** The host's label of the wait. */
  readonly label: string;
  /** The summary of the last status; left out before the first one. */
  readonly summary?: string;
  /** How long the wait has gone on. */
  readonly elapsedMs: number;
  /** How long the host expects the wait to be; left out when it has no estimate. */
  readonly expectedMs?: number;
  /** The time since the last status; left out before the first one. */
  readonly sinceReportMs?: number;
  /** What the quest itself cannot say, such as `about 2 min left`. It stands before the summary, so a narrow window cuts it last. */
  readonly note?: string;
  /** Something the person has to read now. It takes the place of the note, the summary, the times and the menu hint. */
  readonly notice?: string;
  /** The chord that opens the menu, as the person reads it, such as `^]`. */
  readonly chord: string;
}

/** The parts after the label, when no notice takes their place. */
function progressParts(facts: StripFacts): readonly (string | undefined)[] {
  const { note, summary, elapsedMs, expectedMs, sinceReportMs } = facts;
  const elapsed = formatSpan(elapsedMs);
  return [
    note,
    summary,
    expectedMs === undefined
      ? elapsed
      : `${elapsed} of ~${formatSpan(expectedMs)}`,
    sinceReportMs === undefined
      ? undefined
      : `last report ${formatSpan(sinceReportMs)} ago`,
  ];
}

/**
 * Writes the strip's row. The menu hint stands at the right end; when the
 * window has no room for it, it is left out, and then the text is cut.
 *
 * @param facts - What is known of the wait. Escape sequences and line ends in the host's words are taken out.
 * @param cols - The window's width.
 * @returns The row, exactly `cols` columns wide.
 */
export function stripText(facts: StripFacts, cols: number): string {
  const { label, notice, chord } = facts;
  const parts = notice === undefined
    ? [label, ...progressParts(facts)]
    : [label, notice];
  const text = toPlainLine(parts.filter((part) => part !== undefined && part !== '').join(SEPARATOR));
  const hint = notice === undefined
    ? `${HINT_GAP}${chord} menu`
    : '';
  const room = cols - Bun.stringWidth(text) - Bun.stringWidth(hint);
  if (room >= 0) return text + ' '.repeat(room) + hint;
  const cut = cutToWidth(text, cols);
  return cut + ' '.repeat(Math.max(0, cols - Bun.stringWidth(cut)));
}
