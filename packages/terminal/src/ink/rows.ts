/**
 * What the rows of the live lines say. Each has a spinner, the line's own
 * words and, when the end of the work is known, a bar with its percentage.
 * The spinner of a quiet line stands still.
 */
import type { LiveView } from './store.js';
import type { Line, LinePart, LiveState } from '../types.js';

/** The dots of the spinner, one for each of its frames. */
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

/** The turn whose frame a quiet line keeps. It is one for all, so the frame is the same after the spinner began anew. */
const QUIET_TURN = 0;

const BAR_CELLS = 20;
const DONE_CELL = '█';
const LEFT_CELL = '░';

/** How the live lines are drawn at one moment. */
export interface RowsOptions {
  /** How many times the spinner has turned, or `null` for lines that keep still. */
  readonly turn: number | null;
  /** How many rows there are for the live lines, one at least. */
  readonly room: number;
}

/**
 * How many of `parts` the work has done, rounded down so that only finished
 * work reads as full. Work past its total is finished, and work with no
 * total has not begun.
 */
function doneOf(parts: number, { done, total }: NonNullable<LiveState['progress']>): number {
  if (total <= 0) return 0;
  return Math.min(Math.max(Math.floor((done * parts) / total) || 0, 0), parts);
}

function barOf(progress: NonNullable<LiveState['progress']>): LinePart[] {
  const cells = doneOf(BAR_CELLS, progress);
  return [
    { text: ' ' },
    { text: DONE_CELL.repeat(cells), mark: 'status', tone: 'info' },
    { text: LEFT_CELL.repeat(BAR_CELLS - cells), mark: 'dim' },
    { text: ` ${doneOf(100, progress)}%` },
  ];
}

function spinnerOf(turn: number, quiet: boolean): LinePart[] {
  const shown = quiet
    ? QUIET_TURN
    : turn;
  const frame = SPINNER_FRAMES[shown % SPINNER_FRAMES.length] ?? SPINNER_FRAMES[0];
  return [{ text: frame, mark: 'status', tone: 'info' }, { text: ' ' }];
}

function rowOf({ line, progress, quiet = false }: LiveState, turn: number | null): Line {
  return {
    parts: [
      ...(turn === null
        ? []
        : spinnerOf(turn, quiet)),
      ...line.parts,
      ...(progress
        ? barOf(progress)
        : []),
    ],
  };
}

/** How many columns `line` takes, before it is cut to any window. */
export function widthOf({ parts }: Line): number {
  return Bun.stringWidth(parts.map(({ text }) => text).join(''));
}

/**
 * Makes the rows of the live lines, in the order the lines came.
 *
 * There are never more than `room`: a terminal cannot redraw a row that has
 * left its window, and would keep a copy of it for each frame. The last row
 * then says how many lines are not shown.
 *
 * @param live - What each live line shows.
 * @param options - The spinner and the room.
 * @returns The rows. Each is as long as its words make it: cutting it to the window is the drawing's part.
 */
export function liveRows(live: LiveView['live'], { turn, room }: RowsOptions): Line[] {
  const states = [...live.values()];
  if (states.length <= room) return states.map((state) => rowOf(state, turn));
  const shown = states.slice(0, room - 1);
  return [
    ...shown.map((state) => rowOf(state, turn)),
    { parts: [{ text: `… ${states.length - shown.length} more`, mark: 'dim' }] },
  ];
}
