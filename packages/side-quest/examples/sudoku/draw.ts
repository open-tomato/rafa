/**
 * Draws a game as lines of text. Pure: the program puts them on the screen.
 *
 * No mark is by colour alone: the cursor is in brackets, a given digit is
 * bold, and a digit in conflict is underlined as well as red.
 */
import type { Board, Cell } from './board.js';

import { toPlainLine } from '../../src/surface/width.js';

import { BOX_SIDE, conflicts, SIDE } from './board.js';

const RESET = '\u001b[0m';
const BOLD = '\u001b[1m';
const REVERSED = '\u001b[7m';
const UNDERLINED_RED = '\u001b[4;31m';

const TITLE = 'Sudoku';
const HELP = 'arrows or hjkl move · 1-9 place · 0 or space clears · q quits';
const MINUTE_MS = 60_000;

/** What an empty cell shows. */
const EMPTY = '·';

/** The columns one cell takes: its digit and a mark or a space on each side. */
const CELL_WIDTH = 3;

const BOX_EDGE = '─'.repeat(BOX_SIDE * CELL_WIDTH);
const BOX_EDGES: readonly string[] = Array.from({ length: SIDE / BOX_SIDE }, () => BOX_EDGE);
const TOP = `┌${BOX_EDGES.join('┬')}┐`;
const BETWEEN = `├${BOX_EDGES.join('┼')}┤`;
const BOTTOM = `└${BOX_EDGES.join('┴')}┘`;

/** The items in groups of `size`. */
function inGroups<Item>(items: readonly Item[], size: number): readonly (readonly Item[])[] {
  return Array.from(
    { length: Math.ceil(items.length / size) },
    (_, group) => items.slice(group * size, (group + 1) * size),
  );
}

/** Draws one cell, three columns wide. */
function drawCell(board: Board, cell: Cell, index: number, isInConflict: boolean): string {
  const digit = cell === 0
    ? EMPTY
    : String(cell);
  const style = [
    board.given[index] === 0
      ? ''
      : BOLD,
    isInConflict
      ? UNDERLINED_RED
      : '',
  ].join('');
  const styled = style === ''
    ? digit
    : `${style}${digit}${RESET}`;
  return index === board.cursor
    ? `[${styled}]`
    : ` ${styled} `;
}

/** Draws the board: 13 lines, 31 columns wide. */
export function drawBoard(board: Board): readonly string[] {
  const inConflict = new Set(conflicts(board));
  const cells = board.filled.map((cell, index) => drawCell(board, cell, index, inConflict.has(index)));
  const rows = inGroups(cells, SIDE)
    .map((row) => `│${inGroups(row, BOX_SIDE).map((box) => box.join(''))
      .join('│')}│`);
  const bands = inGroups(rows, BOX_SIDE);
  return [
    TOP,
    ...bands.flatMap((band, index) => index === 0
      ? band
      : [BETWEEN, ...band]),
    BOTTOM,
  ];
}

/** What the person has to know beside the board. */
export interface Notices {
  /** Why the main thread needs the person, in the host's words. */
  readonly needsYou?: string | undefined;
  /** How long the wait still was when the host gave its last call. */
  readonly remainingMs?: number | undefined;
  /** Why the game could not be saved. */
  readonly saveProblem?: string | undefined;
}

/** The part of the window a game is drawn in. */
export interface DrawingSize {
  readonly cols: number;
  readonly rows: number;
}

/** The first line: the title, and the last call once there was one. */
function titleLine({ remainingMs }: Notices): string {
  return remainingMs === undefined
    ? TITLE
    : `${TITLE} · about ${Math.max(1, Math.round(remainingMs / MINUTE_MS))} min left`;
}

/**
 * Draws the whole screen of a game. What the person has to read stands above
 * the board, so a low window cuts the help first.
 *
 * @param board - The board in play.
 * @param notices - What stands beside it. Escape sequences and line ends in it are taken out.
 * @param size - The window. A longer line is cut, never wrapped.
 * @returns Exactly `size.rows` lines, so that they cover what was drawn before.
 */
export function drawScreen(board: Board, notices: Notices, { cols, rows }: DrawingSize): readonly string[] {
  const { needsYou, saveProblem } = notices;
  const lines = [
    titleLine(notices),
    needsYou === undefined
      ? ''
      : `${REVERSED} The main thread needs you: ${toPlainLine(needsYou)} ${RESET}`,
    ...drawBoard(board),
    saveProblem === undefined
      ? ''
      : `This game is not saved: ${toPlainLine(saveProblem)}`,
    HELP,
  ];
  return Array.from({ length: rows }, (_, row) => Bun.sliceAnsi(lines[row] ?? '', 0, cols));
}
