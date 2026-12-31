/**
 * The return cell: the lines printed when the main thread takes the window
 * back. It is a pure function of the run's record, so its times are about
 * the run and none says when the person looked, answered or came back.
 */
import type { SeatMessage } from '../contract/events.js';
import type { StoredStatus, WatchSpan } from '../store/store.js';

import { formatSpan } from './format.js';

/** What the return cell is drawn from. */
export interface ReturnInput {
  /** The host's label of the wait. */
  readonly label: string;
  /** What the host does next, shown as the host's words. */
  readonly pending?: string;
  /** The person's own line. */
  readonly note?: string;
  /** The statuses after the last one shown, in order. */
  readonly statuses: readonly StoredStatus[];
  /**
   * When the run was watched, in order. Every gap that has a status after
   * it is stated, so a caller leaves out the spans that ended before the
   * last status shown, or an old gap is stated again.
   */
  readonly spans: readonly WatchSpan[];
  /** The question that waits for the person. */
  readonly waiting?: string;
  /** Writes a time as the person reads it, such as `14:02`. */
  readonly clockText: (at: number) => string;
}

/** A time no seat watched the run, with both its ends known. */
type Gap = Required<WatchSpan>;

/** One status line: the last of the statuses it stands for, and their number. */
interface Change {
  readonly last: StoredStatus;
  readonly count: number;
  /** The gaps stated just above the line. */
  readonly gaps: readonly Gap[];
}

/** The width of the column of labels, so the values line up. */
const LABEL_WIDTH = 23;
const FIELD_INDENT = '    ';
const CHANGE_INDENT = '      ';

const MARK_SIGNS: Readonly<Record<NonNullable<SeatMessage['mark']>, string>> = { ok: '✓', warn: '⚠', fail: '✗' };
const FOLDED_SIGN = '↻';
const UNMARKED_SIGN = '·';

function fieldLine(label: string, value: string): string {
  return `${FIELD_INDENT}${`${label}:`.padEnd(LABEL_WIDTH)}${value}`;
}

/**
 * The gaps between one span and the next. A span with no end leaves no gap
 * to state: when its watching stopped is not known.
 */
function gapsBetween(spans: readonly WatchSpan[]): readonly Gap[] {
  return spans.slice(1).flatMap((next, index) => {
    const from = spans[index]?.to;
    return from !== undefined && from < next.from
      ? [{ from, to: next.from }]
      : [];
  });
}

/** Whether a status may share a line: a `warn` and a `fail` never do. */
function isFoldable({ message }: StoredStatus): boolean {
  return message.mark !== 'warn' && message.mark !== 'fail';
}

/**
 * Folds each row of repeats into one change. A gap between two repeats
 * keeps them apart, since its line stands between them.
 */
function foldChanges(statuses: readonly StoredStatus[], gaps: readonly Gap[]): readonly Change[] {
  const placed = gaps.map((gap) => ({ gap, index: statuses.findIndex(({ at }) => at >= gap.to) }));
  return statuses.reduce<readonly Change[]>((changes, status, index) => {
    const above = placed.filter((entry) => entry.index === index).map(({ gap }) => gap);
    const previous = changes.at(-1);
    const repeats = previous !== undefined
      && above.length === 0
      && previous.last.message.name === status.message.name
      && isFoldable(previous.last)
      && isFoldable(status);
    return repeats
      ? [...changes.slice(0, -1), { ...previous, last: status, count: previous.count + 1 }]
      : [...changes, { last: status, count: 1, gaps: above }];
  }, []);
}

function changeLine({ last, count }: Change): string {
  const { mark, summary } = last.message;
  if (count > 1) return `${CHANGE_INDENT}${FOLDED_SIGN} ${summary} (×${count})`;
  const sign = mark === undefined
    ? UNMARKED_SIGN
    : MARK_SIGNS[mark];
  return `${CHANGE_INDENT}${sign} ${summary}`;
}

/** The away part: its heading, then the changes with the gaps between them. */
function awayLines({ statuses, spans, clockText }: ReturnInput): readonly string[] {
  const label = 'while you were away';
  const first = statuses[0];
  const newest = statuses.at(-1);
  if (first === undefined || newest === undefined) return [fieldLine(label, 'nothing changed')];
  const changes = foldChanges(statuses, gapsBetween(spans));
  const noun = changes.length === 1
    ? 'change'
    : 'changes';
  return [
    fieldLine(label, `${formatSpan(newest.at - first.at)} · ${changes.length} ${noun}`),
    ...changes.flatMap((change) => [
      ...change.gaps.map(({ from, to }) => `${CHANGE_INDENT}… not watched from ${clockText(from)} to ${clockText(to)}`),
      changeLine(change),
    ]),
  ];
}

/**
 * Draws the return cell.
 *
 * Statuses in a row with one name fold into their last one, with their
 * number; a `warn` or a `fail` always keeps its own line. A time the run
 * was not watched is stated above the first status after it, and waits for
 * a later cell when there is none yet.
 *
 * @param input - The run's record since the last status shown, and what waits.
 * @returns The lines, with no newline and no color.
 */
export function renderReturnCell(input: ReturnInput): readonly string[] {
  const { label, pending, note, waiting } = input;
  return [
    `▾ back to: ${label}`,
    ...(pending === undefined
      ? []
      : [fieldLine('pending (from rafa)', pending)]),
    ...(note === undefined
      ? []
      : [fieldLine('your note', `"${note}"`)]),
    ...awayLines(input),
    waiting === undefined
      ? `${FIELD_INDENT}nothing is waiting`
      : fieldLine('waiting on you', waiting),
  ];
}
