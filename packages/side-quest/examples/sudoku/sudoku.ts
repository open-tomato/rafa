#!/usr/bin/env bun
/**
 * Sudoku as a quest that speaks the contract:
 *
 *     bun examples/sudoku/sudoku.ts
 *
 * In a seat it plays from the state file the host names: it saves after
 * each digit, at `pause` and at `stop`, and ends with a `game.ended`
 * result. Outside a seat it plays as well, and keeps its game in the
 * system's temporary folder. It shows no timer and stores no time.
 */
import type { Board } from './board.js';
import type { Notices } from './draw.js';
import type { Action } from './keys.js';
import type { HostEvent, QuestClient, ResultOutcome } from '../../index.js';

import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { connectQuest, PROTOCOL } from '../../index.js';

import { isSolved, move, newBoard, place, restore, serialise } from './board.js';
import { drawScreen } from './draw.js';
import { readKeys } from './keys.js';
import { PUZZLES } from './puzzles.js';

/** The game's file outside a seat, in the system's temporary folder. */
const LONE_STATE_FILE = 'side-quest-sudoku.json';

/** The window of a terminal that does not say its size. */
const UNKNOWN_SIZE = { cols: 80, rows: 24 };

/** Shown between `ready` and `start`. A seat that did not hear `ready` in time never says `start`. */
const WAITING = 'Sudoku · waiting for the seat to start the game';

const ENTER_SCREEN = '\u001b[?1049h';
const LEAVE_SCREEN = '\u001b[?25h\u001b[?1049l';
/** The board marks its own cursor. The seat shows the terminal's again each time it hides the game. */
const HIDE_CURSOR = '\u001b[?25l';
const CURSOR_HOME = '\u001b[H';
const CLEAR_LINE = '\u001b[K';

/** A game that is open. */
interface Game {
  readonly board: Board;
  readonly puzzleIndex: number;
  /** Where it is saved. */
  readonly stateFile: string;
  readonly notices: Notices;
}

/** Reads a saved game. A file that cannot be read reads as empty, which restores to no game. */
function readSaved(stateFile: string): string {
  try {
    return readFileSync(stateFile, 'utf8');
  } catch {
    return '';
  }
}

/** Opens the saved game, or a new puzzle when there is none to go on with: none saved, a damaged one, a solved one. */
function openGame(stateFile: string, isResumed: boolean): Game {
  const saved = isResumed
    ? restore(readSaved(stateFile))
    : undefined;
  if (saved !== undefined && !isSolved(saved.board)) return { ...saved, stateFile, notices: {} };
  const puzzleIndex = Math.floor(Math.random() * PUZZLES.length);
  return { board: newBoard(PUZZLES[puzzleIndex]?.puzzle ?? []), puzzleIndex, stateFile, notices: {} };
}

/** Writes the game to its file. The game it returns says why, when that did not work. */
function save(game: Game): Game {
  const withProblem = (saveProblem?: string): Game => ({ ...game, notices: { ...game.notices, saveProblem } });
  try {
    writeFileSync(game.stateFile, serialise(game.board, game.puzzleIndex));
    return withProblem();
  } catch (error) {
    return withProblem(error instanceof Error
      ? error.message
      : String(error));
  }
}

/** The game after a key of the person's, saved when it changed a digit. */
function press(game: Game, action: Exclude<Action, { readonly kind: 'quit' }>): Game {
  if (action.kind === 'move') return { ...game, board: move(game.board, action.direction) };
  const board = place(game.board, action.value);
  return board === game.board
    ? game
    : save({ ...game, board });
}

/** The game after an event of the host's that does not end it. */
function hear(game: Game, event: HostEvent): Game {
  const { notices } = game;
  switch (event.event) {
    case 'pause':
      // The last call was about the wait that this pause ends.
      return save({ ...game, notices: { needsYou: event.reason } });
    case 'resume':
      return { ...game, notices: { ...notices, needsYou: undefined } };
    case 'last-call':
      return { ...game, notices: { ...notices, remainingMs: event.remainingMs } };
    default:
      return game;
  }
}

/** The terminal the game is played on. */
interface GameTerminal {
  readonly size: () => { readonly cols: number; readonly rows: number };
  readonly show: (lines: readonly string[]) => void;
  /** Starts the reading. What was typed before is kept until then. */
  readonly listen: (onText: (text: string) => void, onEnd: () => void) => void;
  readonly onResize: (listener: () => void) => void;
  readonly leave: () => void;
}

/** Takes the terminal over: keys come one by one, and none is shown. */
function openTerminal(): GameTerminal {
  const { stdin, stdout } = process;
  const setRaw = (isRaw: boolean): void => {
    if (stdin.isTTY) stdin.setRawMode(isRaw);
  };
  setRaw(true);
  stdout.write(ENTER_SCREEN);

  return {
    size: () => ({ cols: stdout.columns || UNKNOWN_SIZE.cols, rows: stdout.rows || UNKNOWN_SIZE.rows }),
    // Each line is cleared before it is written: after a full row the clearing would take its last character.
    show: (lines) => { stdout.write(HIDE_CURSOR + CURSOR_HOME + lines.map((line) => CLEAR_LINE + line).join('\r\n')); },
    listen(onText: (text: string) => void, onEnd: () => void): void {
      stdin.setEncoding('utf8');
      stdin.on('data', (text) => onText(String(text)));
      stdin.on('end', onEnd);
    },
    onResize: (listener) => { stdout.on('resize', listener); },
    leave(): void {
      stdout.write(LEAVE_SCREEN);
      setRaw(false);
    },
  };
}

/** Leaves the terminal as it was, tells the seat or the person how the game went, and exits. */
function finish(terminal: GameTerminal, client: QuestClient | undefined, game: Game, outcome: ResultOutcome): never {
  const solved = isSolved(game.board);
  const kept = game.notices.saveProblem === undefined
    ? 'board kept'
    : 'board not kept';
  const ownSummary = solved
    ? 'solved'
    : 'quit';
  const summary = outcome === 'stopped'
    ? kept
    : ownSummary;
  terminal.leave();
  client?.send({ event: 'result', type: 'game.ended', typeVersion: 1, outcome, summary, data: { solved } });
  if (client === undefined) process.stdout.write(`Sudoku · ${summary}\n`);
  process.exit(0);
}

/** Plays a game that was opened until it ends, which exits the process. */
function play(opened: Game, terminal: GameTerminal, client: QuestClient | undefined): void {
  let game = opened;
  let unread = '';
  const draw = (): void => terminal.show(drawScreen(game.board, game.notices, terminal.size()));
  const end = (outcome: ResultOutcome): never => finish(terminal, client, game, outcome);

  terminal.listen((text) => {
    const { actions, rest } = readKeys(unread + text);
    unread = rest;
    actions.forEach((action) => {
      if (action.kind === 'quit') end('done');
      else game = press(game, action);
      if (isSolved(game.board)) end('done');
    });
    draw();
  }, () => end('done'));
  terminal.onResize(draw);
  client?.onEvent((event) => {
    if (event.event === 'stop') {
      game = save(game);
      end('stopped');
    }
    game = hear(game, event);
    draw();
  });
  draw();
}

/** Opens the game the seat names, or the lone one outside a seat. */
function run(client: QuestClient | undefined): void {
  const terminal = openTerminal();
  if (client === undefined) {
    play(openGame(join(tmpdir(), LONE_STATE_FILE), true), terminal, client);
    return;
  }
  terminal.show([WAITING]);
  client.onEvent((event) => {
    if (event.event === 'start') play(openGame(event.stateFile, event.resumed), terminal, client);
    if (event.event !== 'close') return;
    // The person dropped the game, so nothing is saved and there is no answer to give.
    terminal.leave();
    process.exit(0);
  });
  client.send({ event: 'ready', protocol: PROTOCOL });
}

if (import.meta.main) run(connectQuest());
