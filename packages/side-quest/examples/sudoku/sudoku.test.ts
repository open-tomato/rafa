/**
 * The sudoku program under the real launcher: what it sends, what it saves
 * and what stands on its screen. Nothing is faked.
 */
import type { Board, Cell } from './board.js';
import type { HostEvent } from '../../src/contract/events.js';
import type { RealQuest } from '../../src/testdata/real-quest.js';

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { hangUpRealQuests, launchRealQuest, until } from '../../src/testdata/real-quest.js';

import { newBoard, place, restore, serialise } from './board.js';
import { drawBoard } from './draw.js';
import { PUZZLES } from './puzzles.js';

const SUDOKU = join(import.meta.dir, 'sudoku.ts');

/** The tests' puzzle: cell 0 is a given 5, cell 2 is empty. */
const PUZZLE_INDEX = 3;
const puzzle = PUZZLES[PUZZLE_INDEX]?.puzzle ?? [];
const solution = PUZZLES[PUZZLE_INDEX]?.solution ?? [];

/** A game with a 4 in cell 2 and the cursor on it. */
const played = place({ ...newBoard(puzzle), cursor: 2 }, 4);

let scratch = '';
let stateFile = '';

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'side-quest-sudoku-'));
  stateFile = join(scratch, 'state');
});

afterEach(async () => {
  await hangUpRealQuests();
  rmSync(scratch, { recursive: true, force: true });
});

const startEvent = (fields: { readonly stateFile?: string; readonly resumed: boolean }): HostEvent => ({
  event: 'start', protocol: 1, run: 'r', wait: { label: 'a wait' }, stateFile, ...fields,
});

/** Launches the program and starts its game once it says it is ready. */
async function startSudoku(fields: { readonly stateFile?: string; readonly resumed: boolean }): Promise<RealQuest> {
  const running = launchRealQuest([SUDOKU]);
  await until(() => running.events.some((event) => event.event === 'ready'));
  running.quest.send(startEvent(fields));
  await until(() => screen(running.output()).some((line) => line.startsWith('└')));
  return running;
}

/** Starts the program on a saved game. */
function resumeSudoku(board: Board): Promise<RealQuest> {
  writeFileSync(stateFile, serialise(board, PUZZLE_INDEX));
  return startSudoku({ resumed: true });
}

function savedBoard(path = stateFile): Board | undefined {
  return existsSync(path)
    ? restore(readFileSync(path, 'utf8'))?.board
    : undefined;
}

/**
 * The lines on the screen: each drawing starts at the top left and covers
 * the one before. The terminal puts a `\r` of its own before each `\n`.
 */
function screen(output: string): readonly string[] {
  return Bun.stripANSI(output.slice(output.lastIndexOf('\u001b[H')))
    .split(/\r*\n/);
}

const plainBoard = (board: Board): readonly string[] => drawBoard(board).map((line) => Bun.stripANSI(line));

/** Whether the last drawing shows this board, cursor and all. */
function shows(output: string, board: Board): boolean {
  return screen(output).slice(2, 15)
    .join('\n') === plainBoard(board).join('\n');
}

describe('sudoku in a seat', () => {
  test('says ready, saves a placement, and stops with its state kept', async () => {
    const { quest, events } = await startSudoku({ resumed: false });
    expect(events).toEqual([{ event: 'ready', protocol: 1 }]);
    quest.write('ll4');
    await until(() => savedBoard()?.filled[2] === 4);
    quest.send({ event: 'stop', graceMs: 1_000 });
    expect(await quest.exited).toBe(0);
    expect(events.slice(1)).toEqual([
      { event: 'result', type: 'game.ended', typeVersion: 1, outcome: 'stopped', summary: 'board kept', data: { solved: false } },
    ]);
    expect(savedBoard()?.filled[2]).toBe(4);
  });

  test('stop saves what changed since the last digit', async () => {
    const { quest, output } = await resumeSudoku(newBoard(puzzle));
    quest.write('ll');
    await until(() => shows(output(), { ...newBoard(puzzle), cursor: 2 }));
    expect(savedBoard()?.cursor).toBe(0);
    quest.send({ event: 'stop', graceMs: 1_000 });
    await quest.exited;
    expect(savedBoard()?.cursor).toBe(2);
  });

  test('says that it waits until the seat starts the game', async () => {
    const { output } = launchRealQuest([SUDOKU]);
    await until(() => screen(output())[0] === 'Sudoku · waiting for the seat to start the game');
  });

  test('keys typed right behind start are not lost', async () => {
    const { quest, events } = launchRealQuest([SUDOKU]);
    await until(() => events.length > 0);
    quest.send(startEvent({ resumed: false }));
    quest.write('ll4');
    await until(() => savedBoard()?.filled[2] === 4);
  });

  test('started again as resumed, it shows the saved board', async () => {
    const { output } = await resumeSudoku(played);
    await until(() => shows(output(), played));
  });

  test('started as new, it leaves the saved board alone and opens a puzzle', async () => {
    writeFileSync(stateFile, serialise(played, PUZZLE_INDEX));
    const { output } = await startSudoku({ resumed: false });
    await until(() => PUZZLES.some(({ puzzle: cells }) => shows(output(), newBoard(cells))));
  });

  test('the arrows move, a digit is drawn, and space clears it', async () => {
    const { quest, output } = await resumeSudoku(newBoard(puzzle));
    quest.write('\u001b[C\u001b[C4');
    await until(() => shows(output(), played));
    quest.write(' ');
    await until(() => shows(output(), { ...newBoard(puzzle), cursor: 2 }));
    await until(() => savedBoard()?.filled[2] === 0);
  });

  test('an arrow whose bytes come apart is one key', async () => {
    const { quest, output } = await resumeSudoku(newBoard(puzzle));
    quest.write('l\u001b');
    await until(() => shows(output(), { ...newBoard(puzzle), cursor: 1 }));
    quest.write('[C');
    await until(() => shows(output(), { ...newBoard(puzzle), cursor: 2 }));
  });

  test('pause saves and draws the reason, resume draws the board again', async () => {
    const { quest, output } = await resumeSudoku(played);
    rmSync(stateFile);
    quest.send({ event: 'pause', run: 'r', reason: 'checks green, merge?', inMs: 10_000 });
    await until(() => screen(output())[1]?.includes('checks green, merge?') === true);
    await until(() => savedBoard() !== undefined);
    expect(savedBoard()).toEqual(played);
    const before = output().length;
    quest.send({ event: 'resume', run: 'r' });
    await until(() => screen(output())[1] === '' && shows(output(), played));
    // The seat showed the terminal's cursor when it hid the game.
    expect(output().slice(before)).toContain('\u001b[?25l');
  });

  test('a last call is shown until the pause that ends its wait', async () => {
    const { quest, output } = await resumeSudoku(played);
    quest.send({ event: 'last-call', run: 'r', remainingMs: 120_000 });
    await until(() => screen(output())[0] === 'Sudoku · about 2 min left');
    quest.send({ event: 'pause', run: 'r', reason: 'x', inMs: 10 });
    await until(() => screen(output())[0] === 'Sudoku');
  });

  test.each([
    ['text that is no JSON', '{broken'],
    ['a puzzle that is not bundled', serialise(played, PUZZLES.length)],
    ['nothing', ''],
  ])('a state file that holds %s starts a new puzzle and does not exit', async (_what, text) => {
    writeFileSync(stateFile, text);
    const { quest, output } = await startSudoku({ resumed: true });
    await until(() => PUZZLES.some(({ puzzle: cells }) => shows(output(), newBoard(cells))));
    quest.write('ll4');
    await until(() => savedBoard()?.filled[2] === 4);
  });

  test('missing state starts a new puzzle', async () => {
    const { output } = await startSudoku({ resumed: true });
    await until(() => PUZZLES.some(({ puzzle: cells }) => shows(output(), newBoard(cells))));
  });

  test.each([
    ['q', 'q'],
    ['Ctrl+C', '\u0003'],
  ])('%s ends the game as done and not solved', async (_name, key) => {
    const { quest, events } = await resumeSudoku(played);
    quest.write(key);
    expect(await quest.exited).toBe(0);
    expect(events.at(-1)).toEqual({ event: 'result', type: 'game.ended', typeVersion: 1, outcome: 'done', summary: 'quit', data: { solved: false } });
  });

  test('the last digit ends the game as solved, and a solved game is not gone on with', async () => {
    const withoutLast: readonly Cell[] = solution.map((cell, index) => index === 2
      ? 0
      : cell);
    const { quest, events } = await resumeSudoku({ given: puzzle, filled: withoutLast, cursor: 2 });
    quest.write('4');
    expect(await quest.exited).toBe(0);
    expect(events.at(-1)).toMatchObject({ outcome: 'done', summary: 'solved', data: { solved: true } });
    expect(savedBoard()?.filled).toEqual(solution);
    const next = await startSudoku({ resumed: true });
    await until(() => PUZZLES.some(({ puzzle: cells }) => shows(next.output(), newBoard(cells))));
  });

  test('close exits without saving and without a result', async () => {
    const { quest, events, output } = await resumeSudoku(newBoard(puzzle));
    quest.write('ll');
    await until(() => shows(output(), { ...newBoard(puzzle), cursor: 2 }));
    quest.send({ event: 'close', graceMs: 1_000 });
    expect(await quest.exited).toBe(0);
    expect(events).toEqual([{ event: 'ready', protocol: 1 }]);
    // A save would have kept the cursor's new place.
    expect(savedBoard()?.cursor).toBe(0);
  });

  test('a game that cannot be saved goes on, and says so', async () => {
    const folder = join(scratch, 'folder');
    mkdirSync(folder);
    const { quest, events, output } = await startSudoku({ stateFile: folder, resumed: true });
    quest.write('ll4');
    await until(() => screen(output())[15]?.startsWith('This game is not saved: ') === true);
    quest.send({ event: 'stop', graceMs: 1_000 });
    expect(await quest.exited).toBe(0);
    expect(events.at(-1)).toMatchObject({ outcome: 'stopped', summary: 'board not kept' });
  });

  test('a window of another size gets a drawing that fits', async () => {
    const { quest, output } = await resumeSudoku(played);
    await until(() => screen(output()).length === 24);
    quest.resize(80, 10);
    await until(() => screen(output()).length === 10);
  });
});

describe('sudoku outside a seat', () => {
  const lone = (keys: string): ReturnType<typeof Bun.spawnSync> => Bun.spawnSync([SUDOKU], {
    env: { ...process.env, SIDE_QUEST_PROTOCOL: undefined, TMPDIR: scratch },
    stdin: new TextEncoder().encode(keys),
  });
  const file = (): string => join(scratch, 'side-quest-sudoku.json');

  test('plays, saves in the temporary folder, and goes on from there', () => {
    const first = lone('ll4q');
    expect(first.exitCode).toBe(0);
    expect(String(first.stderr)).toBe('');
    expect(String(first.stdout)).toEndWith('\u001b[?25h\u001b[?1049lSudoku · quit\n');
    expect(savedBoard(file())?.filled[2]).toBe(4);
    writeFileSync(file(), serialise(played, PUZZLE_INDEX));
    expect(shows(String(lone('q').stdout).split('\u001b[?25h')[0] ?? '', played)).toBe(true);
  });

  test('ends when its input does', () => {
    expect(lone('ll').exitCode).toBe(0);
  });

  test('takes its keys one by one from a terminal, and shows none of them', async () => {
    let output = '';
    const decoder = new TextDecoder();
    const child = Bun.spawn([SUDOKU], {
      env: { ...process.env, SIDE_QUEST_PROTOCOL: undefined, TMPDIR: scratch },
      terminal: { cols: 80, rows: 24, data: (_terminal, bytes) => { output += decoder.decode(bytes, { stream: true }); } },
    });
    try {
      await until(() => screen(output).some((line) => line.startsWith('└')));
      child.terminal?.write('ll4');
      await until(() => savedBoard(file())?.filled[2] === 4);
      child.terminal?.write('q');
      expect(await child.exited).toBe(0);
      expect(output).not.toContain('ll4');
    } finally {
      child.kill();
      child.terminal?.close();
    }
  });
});
