/**
 * A sudoku board and what a person can do to it. Everything here is pure:
 * each step returns a new board.
 */
import { PUZZLES } from './puzzles.js';

/** What a cell holds; 0 is an empty cell. */
export type Cell = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** A board in play. Cells run row by row from the top left, 81 of them. */
export interface Board {
  /** The puzzle's own digits, 0 where the person fills one in. */
  readonly given: readonly Cell[];
  /** What each cell holds now, the given digits included. */
  readonly filled: readonly Cell[];
  /** The index of the cell the person is on. */
  readonly cursor: number;
}

/** A way the cursor can go. */
export type Direction = 'up' | 'down' | 'left' | 'right';

/** Cells in a row, rows on a board. */
export const SIDE = 9;

/** Cells across a box, and rows down it. */
export const BOX_SIDE = 3;

const CELL_COUNT = SIDE * SIDE;

/** The row and column steps of each direction. */
const STEPS: Readonly<Record<Direction, { readonly row: number; readonly column: number }>> = {
  up: { row: -1, column: 0 },
  down: { row: 1, column: 0 },
  left: { row: 0, column: -1 },
  right: { row: 0, column: 1 },
};

const rowOf = (index: number): number => Math.floor(index / SIDE);
const columnOf = (index: number): number => index % SIDE;
const boxOf = (index: number): number => Math.floor(rowOf(index) / BOX_SIDE) * BOX_SIDE
  + Math.floor(columnOf(index) / BOX_SIDE);

/** Starts a puzzle, with the cursor in the top left cell. */
export function newBoard(puzzle: readonly Cell[]): Board {
  return { given: [...puzzle], filled: [...puzzle], cursor: 0 };
}

/** Puts a digit in the cell under the cursor, or clears it with 0. A given cell is never changed. */
export function place(board: Board, value: Cell): Board {
  if (board.given[board.cursor] !== 0) return board;
  return {
    ...board,
    filled: board.filled.map((cell, index) => index === board.cursor
      ? value
      : cell),
  };
}

/** Moves the cursor one cell. It stops at the edges. */
export function move(board: Board, direction: Direction): Board {
  const step = STEPS[direction];
  const row = rowOf(board.cursor) + step.row;
  const column = columnOf(board.cursor) + step.column;
  const isInside = row >= 0 && row < SIDE && column >= 0 && column < SIDE;
  return isInside
    ? { ...board, cursor: row * SIDE + column }
    : board;
}

/** Whether two cells may not hold the same digit. */
function areRivals(one: number, other: number): boolean {
  return one !== other && (
    rowOf(one) === rowOf(other)
    || columnOf(one) === columnOf(other)
    || boxOf(one) === boxOf(other)
  );
}

/** The cells whose digit stands again in their row, column or box, lowest index first. */
export function conflicts(board: Board): readonly number[] {
  return board.filled.flatMap((cell, index) => {
    const isRepeated = cell !== 0
      && board.filled.some((other, otherIndex) => other === cell && areRivals(index, otherIndex));
    return isRepeated
      ? [index]
      : [];
  });
}

/** Whether every cell is filled and no digit is repeated. */
export function isSolved(board: Board): boolean {
  return !board.filled.includes(0) && conflicts(board).length === 0;
}

/** The text a game is saved as. It names its puzzle and holds no time. */
export function serialise(board: Board, puzzleIndex: number): string {
  return JSON.stringify({ puzzleIndex, filled: board.filled, cursor: board.cursor });
}

/** Reads JSON, `undefined` for text that is none. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Whether a value is a whole number from 0 up to, and not including, `end`. */
function isIndexBelow(value: unknown, end: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < end;
}

/** Whether a value is a board's cells with the puzzle's given digits still in place. */
function areCellsOf(value: unknown, given: readonly Cell[]): value is readonly Cell[] {
  return Array.isArray(value)
    && value.length === CELL_COUNT
    && value.every((cell: unknown) => isIndexBelow(cell, SIDE + 1))
    && given.every((digit, index) => digit === 0 || digit === value[index]);
}

/** Reads a saved game back; `undefined` for text that is damaged or names a puzzle not bundled. */
export function restore(text: string): { readonly board: Board; readonly puzzleIndex: number } | undefined {
  const saved = parseJson(text);
  if (typeof saved !== 'object' || saved === null) return undefined;
  if (!('puzzleIndex' in saved && 'filled' in saved && 'cursor' in saved)) return undefined;
  const { puzzleIndex, filled, cursor } = saved;
  if (!isIndexBelow(puzzleIndex, PUZZLES.length) || !isIndexBelow(cursor, CELL_COUNT)) return undefined;
  const given = PUZZLES[puzzleIndex]?.puzzle;
  if (given === undefined || !areCellsOf(filled, given)) return undefined;
  return { board: { given: [...given], filled: [...filled], cursor }, puzzleIndex };
}
