/**
 * The bundled puzzles, from the most given digits to the fewest. Each has one
 * solution only, which `board.test.ts` checks with a solver of its own.
 *
 * A saved board names its puzzle by its place in this list, so a new puzzle
 * goes at the end.
 */
import type { Cell } from './board.js';

/** A puzzle and the one board that solves it, 81 cells each, row by row. */
export interface Puzzle {
  /** The given digits, 0 where a cell is empty. */
  readonly puzzle: readonly Cell[];
  /** The solved board. */
  readonly solution: readonly Cell[];
}

/** The digit a character stands for; anything but 1 to 9 is an empty cell. */
const DIGITS: Readonly<Record<string, Cell>> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9 };

/** The cells of nine rows, an empty cell written as a dot. */
function readCells(rows: readonly string[]): readonly Cell[] {
  return [...rows.join('')].map((character) => DIGITS[character] ?? 0);
}

/** The puzzles a game picks from. */
export const PUZZLES: readonly Puzzle[] = [
  {
    puzzle: readCells([
      '45.9...72',
      '.1.2.5..9',
      '....4.58.',
      '7.1..4293',
      '....7....',
      '6243..7.8',
      '.79.6....',
      '2..5.7.3.',
      '34...8.67',
    ]),
    solution: readCells([
      '456981372',
      '817235649',
      '932746581',
      '781654293',
      '593872416',
      '624319758',
      '179463825',
      '268597134',
      '345128967',
    ]),
  },
  {
    puzzle: readCells([
      '69.3..1.5',
      '7.35.....',
      '285....7.',
      '5...87.6.',
      '.4.....8.',
      '.2.96...1',
      '.7....652',
      '.....67.3',
      '3.2..5.48',
    ]),
    solution: readCells([
      '694378125',
      '713542896',
      '285691374',
      '531287469',
      '946153287',
      '827964531',
      '178439652',
      '459826713',
      '362715948',
    ]),
  },
  {
    puzzle: readCells([
      '...2.....',
      '...671.5.',
      '3..9.81.7',
      '4.8......',
      '19.8.3.64',
      '......7.1',
      '9.15.2..3',
      '.2.714...',
      '.....6...',
    ]),
    solution: readCells([
      '719235846',
      '284671359',
      '356948127',
      '468127935',
      '197853264',
      '532469781',
      '941582673',
      '623714598',
      '875396412',
    ]),
  },
  {
    puzzle: readCells([
      '53..7....',
      '6..195...',
      '.98....6.',
      '8...6...3',
      '4..8.3..1',
      '7...2...6',
      '.6....28.',
      '...419..5',
      '....8..79',
    ]),
    solution: readCells([
      '534678912',
      '672195348',
      '198342567',
      '859761423',
      '426853791',
      '713924856',
      '961537284',
      '287419635',
      '345286179',
    ]),
  },
  {
    puzzle: readCells([
      '19...6...',
      '..25...93',
      '4..3.....',
      '...9..4.8',
      '7..8.2..1',
      '6.4..1...',
      '.....8..7',
      '23...76..',
      '...6...24',
    ]),
    solution: readCells([
      '193286745',
      '862574193',
      '475319286',
      '321965478',
      '759842361',
      '684731952',
      '946128537',
      '238457619',
      '517693824',
    ]),
  },
  {
    puzzle: readCells([
      '......9.5',
      '7.5..4...',
      '.4.2.3..6',
      '..4.8...7',
      '8.......9',
      '5...6.8..',
      '6..4.1.2.',
      '...7..6.1',
      '2.9......',
    ]),
    solution: readCells([
      '321876945',
      '765914382',
      '948253716',
      '134589267',
      '876342159',
      '592167834',
      '687491523',
      '453728691',
      '219635478',
    ]),
  },
];
