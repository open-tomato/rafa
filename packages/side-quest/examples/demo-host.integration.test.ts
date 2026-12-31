/**
 * The demo host as a person uses it: the program in a pseudo-terminal,
 * started from the checkout root on a scratch folder, with a real quest and
 * real time. Nothing is faked and no flag shortens the countdown, so the
 * first run waits out its 10 seconds.
 */
import type { Board } from './sudoku/board.js';

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import manifest from '../package.json';

import { restore } from './sudoku/board.js';
import { drawBoard } from './sudoku/draw.js';

const CHECKOUT = join(import.meta.dir, '..', '..', '..');
const DEMO = relative(CHECKOUT, join(import.meta.dir, '..', manifest.bin['side-quest-demo']));

/** The most the two runs may take together. */
const LIMIT_MS = 30_000;
/** A wait gives up before the test does, so that a failure says what it waited for. */
const GIVE_UP_MS = LIMIT_MS - 2_000;
const POLL_MS = 10;

const CHORD = '\x1d';
const ESCAPE = '\x1b';

const MERGE = 'checks green, merge?';
const QUESTION = `${MERGE} y/n`;
const OFFER_BACK = 'resume Sudoku · ^] r';

/** A run of 17 seconds that needs the person after 4, so the countdown ends at 14. */
const WITH_PULL_BACK = ['--minutes', '0.29', '--rhythm', '1', '--needs-you-at', '0.06', '--changes-safe'];
/** A run of 3 seconds, which is there to open the list in. */
const SHORT = ['--minutes', '0.05', '--rhythm', '1', '--changes-safe'];

/** The demo host in its terminal. */
interface Host {
  /** Types keys, and answers the mark from before them. */
  readonly press: (keys: string) => number;
  /** What was written since a mark, without its escape sequences. */
  readonly textSince: (mark: number) => string;
  /** The same without the strip, which the seat may draw in the middle of a quest's drawing. */
  readonly questTextSince: (mark: number) => string;
  /** Waits until a check of the output holds. */
  readonly see: (what: string, check: () => boolean) => Promise<void>;
  /** Waits until a text was written since a mark. */
  readonly seeText: (text: string, since: number) => Promise<void>;
  readonly exited: Promise<number>;
}

let scratch = '';
let giveUpAt = 0;
let cleanups: readonly (() => void)[] = [];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'side-quest-demo-run-'));
  giveUpAt = performance.now() + GIVE_UP_MS;
});

afterEach(() => {
  cleanups.forEach((cleanUp) => cleanUp());
  cleanups = [];
  rmSync(scratch, { recursive: true, force: true });
});

const toText = (written: string): string => Bun.stripANSI(written).replace(/\r+\n/g, '\n');

/** Takes out each redraw of the strip, from the saving of the cursor to its return. */
function withoutStrip(written: string): string {
  return written.split('\x1b7')
    .map((part, index) => index === 0
      ? part
      : part.slice(part.indexOf('\x1b8') + '\x1b8'.length))
    .join('');
}

/** Starts the demo from the checkout root. `--dir` is relative, as a person types it. */
function startHost(args: readonly string[]): Host {
  const decoder = new TextDecoder();
  let output = '';
  const terminal = new Bun.Terminal({
    cols: 100,
    rows: 30,
    data: (_terminal, chunk) => { output += decoder.decode(chunk, { stream: true }); },
  });
  const child = Bun.spawn([process.execPath, DEMO, ...args, '--dir', relative(CHECKOUT, scratch)], { cwd: CHECKOUT, terminal });
  cleanups = [...cleanups, () => {
    child.kill('SIGKILL');
    terminal.close();
  }];
  const textSince = (mark: number): string => toText(output.slice(mark));
  const see = async (what: string, check: () => boolean): Promise<void> => {
    while (!check()) {
      if (performance.now() > giveUpAt) throw new Error(`never saw ${what}; the output ends:\n${toText(output).slice(-2_000)}`);
      await Bun.sleep(POLL_MS);
    }
  };

  return {
    press(keys: string): number {
      const mark = output.length;
      terminal.write(keys);
      return mark;
    },
    textSince,
    questTextSince: (mark) => toText(withoutStrip(output.slice(mark))),
    see,
    seeText: (text, since) => see(JSON.stringify(text), () => textSince(since).includes(text)),
    exited: child.exited,
  };
}

/** The saved game, when there is one. */
function savedBoard(): Board | undefined {
  try {
    return restore(readFileSync(join(scratch, 'quests', 'sudoku', 'state'), 'utf8'))?.board;
  } catch {
    return undefined;
  }
}

const boardText = (board: Board): string => drawBoard(board).map((line) => Bun.stripANSI(line))
  .join('\n');

/** Opens the menu and the quest list, and answers the list once sudoku is on it. */
async function openList(host: Host): Promise<string> {
  await host.seeText('side quests (', 0);
  const since = host.press(`${CHORD}q`);
  await host.see('sudoku in the quest list', () => / Sudoku\n[\s\S]*Esc back/.test(host.textSince(since)));
  return host.textSince(since);
}

/** Picks sudoku from the list and puts a 4 in the third cell, which every puzzle leaves empty. */
async function playSudoku(host: Host): Promise<Board> {
  const list = await openList(host);
  const key = /^ {2}(\S) Sudoku$/m.exec(list)?.[1] ?? '';
  const picked = host.press(key);
  await host.seeText('note for when you come back', picked);
  const opened = host.press('\r');
  await host.seeText('└', opened);
  host.press('ll4');
  await host.see('the digit in the state file', () => savedBoard()?.filled[2] === 4);
  const board = savedBoard();
  if (board === undefined) throw new Error('the saved game is gone');
  await host.see('the digit on the board', () => host.questTextSince(opened).includes(boardText(board)));
  return board;
}

/** Lets the countdown run out with no key pressed, then answers on the main thread. */
async function answerPullBack(host: Host): Promise<void> {
  await host.seeText('main thread needs you · switching in', 0);
  await host.seeText(`The main thread needs you: ${MERGE}`, 0);
  await host.seeText(`waiting on you:        ${MERGE}`, 0);
  await host.seeText(QUESTION, 0);
  const answered = host.press('y');
  await host.seeText(OFFER_BACK, answered);
}

/** Resumes the game, sees the same board again, and goes back to the main thread. */
async function resumeAndLeave(host: Host, board: Board): Promise<number> {
  const resumed = host.press(`${CHORD}r`);
  await host.see('the board again, digit and all', () => host.questTextSince(resumed).includes(boardText(board)));
  const left = host.press(`${CHORD}m`);
  await host.seeText(OFFER_BACK, left);
  return left;
}

/** The end of the green run: the merge question again, and then the game is stopped and saved. */
async function finishFirstRun(host: Host, since: number): Promise<void> {
  await host.seeText(QUESTION, since);
  const answered = host.press('y');
  await host.seeText('Sudoku is open: k keep going · s stop and save · c close', answered);
  const stopped = host.press('s');
  expect(await host.exited).toBe(0);
  await host.seeText('Sudoku · board kept', stopped);
  await host.seeText('demo: green, merge answered with yes', stopped);
}

describe('the demo host in a terminal', () => {
  test('sudoku is played, left for a pull-back, resumed, and offered again by the next run', async () => {
    const first = startHost(WITH_PULL_BACK);
    const board = await playSudoku(first);
    await answerPullBack(first);
    const left = await resumeAndLeave(first, board);
    await finishFirstRun(first, left);
    expect(savedBoard()?.filled[2]).toBe(4);

    const second = startHost(SHORT);
    expect(await openList(second)).toContain('resume:\n  1 Sudoku\n');
    const closed = second.press(ESCAPE);
    await second.seeText(QUESTION, closed);
    second.press('y');
    expect(await second.exited).toBe(0);
  }, LIMIT_MS);
});
