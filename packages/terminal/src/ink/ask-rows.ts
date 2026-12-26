/**
 * What an open question looks like: its words, what there is to choose from
 * or was typed, and the keys that do something. Each text is one row of the
 * terminal, so whoever draws them knows how tall they are together.
 */
import type { AskRow, AskState, OpenList, OpenQuestion } from '../questions.js';
import type { Line, LinePart } from '../types.js';

/** Stands where the next character is typed. */
const CARET = '█';

const POINTER: LinePart = { text: '❯ ', mark: 'choice' };
const NO_POINTER: LinePart = { text: '  ' };
const GROUP_INDENT: LinePart = { text: '  ' };
const ON: LinePart = { text: '[x] ' };
const OFF: LinePart = { text: '[ ] ' };

/** How the rows are made. */
export interface AskRowsOptions {
  /** The heading of the questionnaire. */
  readonly title?: Line | undefined;
  readonly columns: number;
  /** How many rows there are for all of it. */
  readonly room: number;
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
}

function dimmed(text: string): Line {
  return { parts: [{ text, mark: 'dim' }] };
}

/** The question itself. A `multi-select` says how many choices are on, since the filter may hide some of them. */
function questionLine({ question: { text, choices = [] }, ...open }: OpenQuestion): Line {
  if (open.kind !== 'multi-select') return text;
  const on = choices.filter(({ value }) => open.on.includes(value)).length;
  return { parts: [...text.parts, { text: ` (${on} on)`, mark: 'dim' }] };
}

function choiceRow(row: AskRow, { kind, on }: OpenList, isPointed: boolean): Line {
  const pointer = isPointed
    ? POINTER
    : NO_POINTER;
  if (row.kind === 'heading') return { parts: [pointer, { text: row.group, mark: 'title' }] };
  const { value, label, group } = row.choice;
  return {
    parts: [
      pointer,
      ...(group === undefined
        ? []
        : [GROUP_INDENT]),
      ...(kind === 'select'
        ? []
        : [on.includes(value)
          ? ON
          : OFF]),
      isPointed
        ? { text: label, mark: 'choice' }
        : { text: label },
    ],
  };
}

/** Says how many rows of a list are left out on either side. */
function leftOutRow(above: number, below: number): Line {
  const sides = [[above, 'above'], [below, 'below']] as const;
  const counts = sides.filter(([count]) => count > 0).map(([count, side]) => `${count} ${side}`);
  return dimmed(`  … ${counts.join(' · ')}`);
}

/** The rows around the cursor that there is `room` for. When some are left out, the last one says how many. */
function choiceRows(open: OpenList, room: number): Line[] {
  const { rows, cursor, filter } = open;
  if (rows.length === 0) {
    return [dimmed(filter === ''
      ? '  nothing to choose from'
      : '  nothing matches')];
  }
  const shown = rows.length <= room
    ? rows.length
    : Math.max(room - 1, 1);
  const last = rows.length - shown;
  const first = Math.min(Math.max(cursor - Math.floor(shown / 2), 0), last);
  return [
    ...rows.slice(first, first + shown).map((row, index) => choiceRow(row, open, first + index === cursor)),
    ...(last === 0
      ? []
      : [leftOutRow(first, last - first)]),
  ];
}

function isList(open: OpenQuestion): open is OpenList {
  return open.kind === 'select' || open.kind === 'multi-select';
}

/** What was typed, into the answer or into the filter of a list. A filter shows from its first character on. */
function typedLine(open: OpenQuestion): Line | null {
  if (open.kind === 'text') return { parts: [POINTER, { text: `${open.typed}${CARET}` }] };
  return isList(open) && open.filter !== ''
    ? { parts: [{ text: 'Filter: ', mark: 'dim' }, { text: `${open.filter}${CARET}` }] }
    : null;
}

/** The keys that mean something only to this kind of question, Enter last. */
function keysOf(open: OpenQuestion): string[] {
  switch (open.kind) {
    case 'confirm':
      return ['y yes', 'n no', open.standing
        ? 'Enter for yes'
        : 'Enter for no'];
    case 'text':
      return ['Enter done'];
    case 'select':
      return ['↑↓ move', 'type to filter', 'Enter choose'];
    case 'multi-select':
      return ['↑↓ move', 'Space on or off', 'type to filter', 'Enter done'];
  }
}

/**
 * Makes the rows of the question that is open.
 *
 * The words of the question, its problem and the keys wrap at the width of
 * the window, and so does what is typed. A choice has a row to itself, and
 * cutting that to the width is the drawing's part. A list there is no room
 * for shows the rows around its cursor.
 *
 * @param state - The questions. Once asking has ended there are no rows.
 * @param options - The heading, the size and the colours.
 * @returns The painted rows. There are more than `room` when that is too little for the question with one choice.
 */
export function askRows({ open, given }: AskState, { title, columns, room, paint }: AskRowsOptions): string[] {
  if (!open) return [];
  const wrapped = (line: Line | null | undefined, trim = true): string[] => line
    ? Bun.wrapAnsi(paint(line), columns, { hard: true, trim }).split('\n')
    : [];
  const keys = [
    ...keysOf(open),
    ...(given.length > 0
      ? ['← back']
      : []),
    'Esc cancel',
  ];
  const above = [
    ...(title
      ? [...wrapped(title), '']
      : []),
    ...wrapped(questionLine(open)),
    ...wrapped(typedLine(open), false),
  ];
  const below = [
    ...wrapped(open.problem === null
      ? null
      : { parts: [{ text: open.problem, mark: 'status', tone: 'error' }] }),
    ...wrapped(dimmed(keys.join(' · '))),
  ];
  const choices = isList(open)
    ? choiceRows(open, room - above.length - below.length).map(paint)
    : [];
  return [...above, ...choices, ...below];
}
