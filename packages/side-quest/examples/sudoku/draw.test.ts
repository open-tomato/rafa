/** The whole screen of a game. The board's own drawing is tested in `board.test.ts`. */
import type { Notices } from './draw.js';

import { describe, expect, test } from 'bun:test';

import { newBoard } from './board.js';
import { drawBoard, drawScreen } from './draw.js';
import { PUZZLES } from './puzzles.js';

const board = newBoard(PUZZLES[3]?.puzzle ?? []);
const HELP = 'arrows or hjkl move · 1-9 place · 0 or space clears · q quits';

const draw = (notices: Notices, cols = 80, rows = 23): readonly string[] => drawScreen(board, notices, { cols, rows })
  .map((line) => Bun.stripANSI(line));

describe('the screen of a game', () => {
  test('is the title, the board and the help, with blank lines down to the last row', () => {
    const lines = draw({});
    expect(lines).toHaveLength(23);
    expect(lines.slice(0, 2)).toEqual(['Sudoku', '']);
    expect(lines.slice(2, 15)).toEqual(drawBoard(board).map((line) => Bun.stripANSI(line)));
    expect(lines.slice(15, 18)).toEqual(['', HELP, '']);
  });

  test('says why the main thread needs the person, without the control characters of the host', () => {
    const [title, banner] = draw({ needsYou: 'checks \u001b[31mgreen\u001b[0m,\nmerge?' });
    expect(title).toBe('Sudoku');
    expect(banner).toBe(' The main thread needs you: checks green, merge? ');
  });

  test.each([
    [120_000, 'about 2 min left'],
    [95_000, 'about 2 min left'],
    [80_000, 'about 1 min left'],
    [5_000, 'about 1 min left'],
  ])('a last call of %d ms says %s', (remainingMs, text) => {
    expect(draw({ remainingMs })[0]).toBe(`Sudoku · ${text}`);
  });

  test('says that the game is not saved, and why', () => {
    expect(draw({ saveProblem: 'no space left' })[15]).toBe('This game is not saved: no space left');
  });

  test('a low window cuts the bottom and a narrow one the right, so nothing wraps or scrolls', () => {
    const lines = draw({ needsYou: 'checks green, merge?' }, 20, 5);
    expect(lines).toHaveLength(5);
    expect(lines.map((line) => Bun.stringWidth(line))).toEqual([6, 20, 20, 20, 20]);
    expect(lines[1]).toBe(' The main thread nee');
  });

  test('a cut line does not leave its style on', () => {
    const [, banner = ''] = drawScreen(board, { needsYou: 'checks green, merge?' }, { cols: 20, rows: 5 });
    expect(banner).toStartWith('\u001b[7m');
    expect(banner.endsWith('\u001b[0m') || banner.endsWith('\u001b[27m')).toBe(true);
  });
});
