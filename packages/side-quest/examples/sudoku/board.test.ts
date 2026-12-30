import type { Board, Cell } from './board.js';

import { describe, expect, test } from 'bun:test';

import { conflicts, isSolved, move, newBoard, place, restore, serialise } from './board.js';
import { drawBoard } from './draw.js';
import { PUZZLES } from './puzzles.js';

/** The puzzle the tests play: cell 0 is a given 5, cell 2 is empty. */
const PUZZLE_INDEX = 3;
const puzzle = PUZZLES[PUZZLE_INDEX]?.puzzle ?? [];

const DIGITS: readonly Cell[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const withCell = (board: Board, index: number, value: Cell): Board => place({ ...board, cursor: index }, value);

const fill = (board: Board, cells: readonly Cell[]): Board => cells.reduce(
  (filled, cell, index) => withCell(filled, index, cell),
  board,
);

/** The cells of each cell's row, column and box, worked out apart from the board's own rules. */
const NEIGHBOURS: readonly (readonly number[])[] = Array.from({ length: 81 }, (_, index) => {
  const row = Math.floor(index / 9);
  const column = index % 9;
  const corner = (row - (row % 3)) * 9 + column - (column % 3);
  return Array.from({ length: 9 }, (_none, step) => [
    row * 9 + step,
    step * 9 + column,
    corner + Math.floor(step / 3) * 9 + (step % 3),
  ]).flat();
});

/** The digits an empty cell can take without a repeat. */
function candidates(board: Board, index: number): readonly Cell[] {
  const taken = new Set((NEIGHBOURS[index] ?? []).map((neighbour) => board.filled[neighbour]));
  return DIGITS.filter((digit) => !taken.has(digit));
}

/** Up to `limit` solutions, trying the empty cell with the fewest choices first. */
function solve(board: Board, limit: number): readonly (readonly Cell[])[] {
  const choices = board.filled
    .flatMap((cell, index) => cell === 0
      ? [{ index, digits: candidates(board, index) }]
      : [])
    .sort((one, other) => one.digits.length - other.digits.length);
  const [next] = choices;
  if (next === undefined) return [board.filled];
  return next.digits.reduce<readonly (readonly Cell[])[]>(
    (found, digit) => found.length >= limit
      ? found
      : [...found, ...solve(withCell(board, next.index, digit), limit - found.length)],
    [],
  );
}

describe('a board in play', () => {
  test('a given cell cannot be overwritten, an empty one can', () => {
    const board = newBoard(puzzle);
    expect(place(board, 9).filled[0]).toBe(5);
    expect(place(move(move(board, 'right'), 'right'), 4).filled[2]).toBe(4);
  });

  test('place returns a new board and leaves the old one as it was', () => {
    const board = move(move(newBoard(puzzle), 'right'), 'right');
    place(board, 4);
    expect(board.filled[2]).toBe(0);
  });

  test('placing 0 clears a cell the person filled', () => {
    const board = withCell(newBoard(puzzle), 2, 4);
    expect(place(board, 0).filled[2]).toBe(0);
  });

  test('the cursor stops at the edges', () => {
    expect(move(newBoard(puzzle), 'left').cursor).toBe(0);
    expect(move(newBoard(puzzle), 'up').cursor).toBe(0);
    const last = { ...newBoard(puzzle), cursor: 80 };
    expect(move(last, 'right').cursor).toBe(80);
    expect(move(last, 'down').cursor).toBe(80);
  });

  test('the cursor does not wrap from the end of a row to the next one', () => {
    expect(move({ ...newBoard(puzzle), cursor: 8 }, 'right').cursor).toBe(8);
    expect(move({ ...newBoard(puzzle), cursor: 9 }, 'left').cursor).toBe(9);
  });

  test('the cursor moves one cell each way', () => {
    const board = { ...newBoard(puzzle), cursor: 40 };
    expect((['up', 'down', 'left', 'right'] as const).map((direction) => move(board, direction).cursor))
      .toEqual([31, 49, 39, 41]);
  });
});

describe('conflicts', () => {
  const empty = newBoard(Array.from({ length: 81 }, () => 0));

  test('a repeated digit in a row is a conflict on both cells', () => {
    expect(conflicts(withCell(newBoard(puzzle), 2, 5))).toEqual([0, 2]);
  });

  test.each([
    ['column', 0, 72],
    ['box', 0, 20],
  ])('a repeated digit in a %s is a conflict on both cells', (_unit, one, other) => {
    expect(conflicts(withCell(withCell(empty, one, 7), other, 7))).toEqual([one, other]);
  });

  test('the same digit in cells that share nothing is none, and neither are empty cells', () => {
    expect(conflicts(withCell(withCell(empty, 0, 7), 40, 7))).toEqual([]);
  });

  test('a full board with a repeated digit is not solved', () => {
    const solved = fill(newBoard(puzzle), PUZZLES[PUZZLE_INDEX]?.solution ?? []);
    expect(isSolved(solved)).toBe(true);
    expect(isSolved(withCell(solved, 2, 5))).toBe(false);
  });
});

describe('the bundled puzzles', () => {
  test('there are at least five, no two the same', () => {
    expect(PUZZLES.length).toBeGreaterThanOrEqual(5);
    expect(new Set(PUZZLES.map(({ puzzle: cells }) => cells.join(''))).size).toBe(PUZZLES.length);
  });

  test('every bundled puzzle is solved by its solution and by nothing shorter', () => {
    for (const { puzzle: cells, solution } of PUZZLES) {
      expect(cells).toHaveLength(81);
      expect(isSolved(fill(newBoard(cells), solution))).toBe(true);
      expect(fill(newBoard(cells), solution).filled).toEqual(solution);
      expect(isSolved(newBoard(cells))).toBe(false);
    }
  });

  test('every bundled puzzle has one solution only', () => {
    for (const { puzzle: cells, solution } of PUZZLES) {
      expect(solve(newBoard(cells), 2)).toEqual([solution]);
    }
  });

  test('the solver finds a second solution where there is one', () => {
    const [first] = PUZZLES;
    const sparse = (first?.puzzle ?? []).map((cell, index) => index < 45
      ? 0
      : cell);
    expect(solve(newBoard(sparse), 2)).toHaveLength(2);
  });

  test('every bundled puzzle leaves cell 2 empty', () => {
    expect(PUZZLES.map(({ puzzle: cells }) => cells[2])).toEqual(PUZZLES.map(() => 0));
  });
});

describe('a saved board', () => {
  const board = place(move(move(newBoard(puzzle), 'right'), 'right'), 4);
  const saved = serialise(board, PUZZLE_INDEX);
  const fields = { puzzleIndex: PUZZLE_INDEX, filled: board.filled, cursor: board.cursor };
  const withValue = (index: number, value: number): readonly number[] => board.filled
    .map((cell, at) => at === index
      ? value
      : cell);

  test('a board survives serialise and restore, and damaged text restores to nothing', () => {
    expect(restore(saved)).toEqual({ board, puzzleIndex: PUZZLE_INDEX });
    expect(restore('not a board')).toBeUndefined();
    expect(restore(saved.slice(0, 20))).toBeUndefined();
  });

  test('the fields the damaged cases below are built from restore when left alone', () => {
    expect(restore(JSON.stringify(fields))).toEqual({ board, puzzleIndex: PUZZLE_INDEX });
  });

  test.each([
    ['null', null],
    ['a number', 7],
    ['a missing field', { puzzleIndex: PUZZLE_INDEX, cursor: 0 }],
    ['a puzzle that is not bundled', { ...fields, puzzleIndex: PUZZLES.length }],
    ['a puzzle index that is no number', { ...fields, puzzleIndex: 'length' }],
    ['a cursor off the board', { ...fields, cursor: 81 }],
    ['a cursor between two cells', { ...fields, cursor: 1.5 }],
    ['too few cells', { ...fields, filled: board.filled.slice(0, 80) }],
    ['a cell that holds no digit', { ...fields, filled: withValue(2, 10) }],
    ['a given digit that was changed', { ...fields, filled: withValue(0, 6) }],
    ['the cells of another puzzle', { ...fields, puzzleIndex: 0 }],
  ])('%s restores to nothing', (_name, value) => {
    expect(restore(JSON.stringify(value))).toBeUndefined();
  });

  test('the saved text holds no time', () => {
    expect(Object.keys(JSON.parse(serialise(newBoard(puzzle), 0))).sort()).toEqual(['cursor', 'filled', 'puzzleIndex']);
  });
});

describe('the drawing', () => {
  const plain = (board: Board): readonly string[] => drawBoard(board).map((line) => Bun.stripANSI(line));

  test('shows the cells in their boxes, with the cursor in brackets', () => {
    expect(plain(withCell(newBoard(puzzle), 2, 4))).toEqual([
      '┌─────────┬─────────┬─────────┐',
      '│ 5  3 [4]│ ·  7  · │ ·  ·  · │',
      '│ 6  ·  · │ 1  9  5 │ ·  ·  · │',
      '│ ·  9  8 │ ·  ·  · │ ·  6  · │',
      '├─────────┼─────────┼─────────┤',
      '│ 8  ·  · │ ·  6  · │ ·  ·  3 │',
      '│ 4  ·  · │ 8  ·  3 │ ·  ·  1 │',
      '│ 7  ·  · │ ·  2  · │ ·  ·  6 │',
      '├─────────┼─────────┼─────────┤',
      '│ ·  6  · │ ·  ·  · │ 2  8  · │',
      '│ ·  ·  · │ 4  1  9 │ ·  ·  5 │',
      '│ ·  ·  · │ ·  8  · │ ·  7  9 │',
      '└─────────┴─────────┴─────────┘',
    ]);
  });

  test('marks a given digit bold and leaves a placed one plain', () => {
    const [, firstRow] = drawBoard(withCell(newBoard(puzzle), 2, 4));
    expect(firstRow).toStartWith('│ \u001b[1m5\u001b[0m  \u001b[1m3\u001b[0m [4]│');
  });

  test('underlines both digits of a conflict', () => {
    const [, firstRow] = drawBoard(withCell(newBoard(puzzle), 2, 5));
    expect(firstRow).toStartWith('│ \u001b[1m\u001b[4;31m5\u001b[0m  \u001b[1m3\u001b[0m [\u001b[4;31m5\u001b[0m]│');
  });
});
