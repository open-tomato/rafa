/**
 * Views as a person at a terminal sees them: each case runs one scenario of
 * `fixtures/views.ts` in a pseudo-terminal, whose screens are drawn by Ink
 * elements of the program and opened with `viewScreen` of the `/ink` entry.
 * An interrupt reaches a whole process group, so no program here runs
 * outside one.
 */
import type { PtyOptions, PtyRun } from './pty.js';

import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, expectCooked, expectLeft, filled, printed } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/views.ts')];

const ENTER = '\r';
const ESCAPE = '\u001b';
const CTRL_C = '\u0003';
const CTRL_Z = '\u001a';
const OPEN = '\u001b[?1049h';
const LEAVE = '\u001b[?1049l';
const ROWS = 24;

function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], { ...options, env: { ...STILL, ...options.env } });
}

/** Runs `script` in a shell, where `"$0" "$@"` is the fixture with `scenario`. */
function startIn(script: string, scenario: string, env: Readonly<Record<string, string>> = {}): PtyRun {
  return runInPty(['sh', '-c', script, ...FIXTURE, scenario], { env: { ...STILL, ...env } });
}

/** Types `key` and waits until the view has gone and come back. Answers what was written meanwhile, up to its return. */
async function openedAgain(run: PtyRun, key: string): Promise<string> {
  const from = run.output().length;
  run.write(key);
  await run.untilWritten(LEAVE, from);
  const left = run.output().indexOf(LEAVE, from);
  await run.untilWritten(OPEN, left);
  return run.output().slice(from, run.output().indexOf(OPEN, left));
}

/** Waits until the screen starts with `rows`, one below the other, and compares all of it with them and blank ones below. */
async function expectShown(run: PtyRun, rows: readonly string[], height: number = ROWS): Promise<void> {
  const all = filled(rows, height);
  await run.until(all.join('\n'));
  expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false, rows: all });
}

/** The rows of a `window` view: the title, `first`, and `last row` at the bottom of the window. */
function windowRows(first: string): string[] {
  return ['Title', first, ...Array.from({ length: ROWS - 3 }, () => ''), 'last row'];
}

describe('a view', () => {
  it('draws over every row, hears a key, and leaves one line and its value', async () => {
    await using run = start('leaves', { rows: ROWS });
    await run.until('last row');
    expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false, rows: windowRows('last key: none') });

    run.write('k');
    await run.until('last key: k');
    expect(run.screen()).toMatchObject({ alternate: true, rows: windowRows('last key: k') });
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(15), 'left with k', 'answered k']);
  });

  it('that ends through exit() of Ink rejects with the way to end it, and the program goes on with its title', async () => {
    await using run = start('exits');
    await run.until('shown');

    run.write('k');
    await run.until('leave(value, line)');
    await run.untilWritten('\u001b]0;own\u0007', run.output().indexOf('caught'));

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(run.title()).toBe('own');
    expect(allRowsOf(run)[0]).toStartWith('caught Error: The view ended through Ink\'s exit()');
  });
});

describe('the keys of a view', () => {
  it('reach useInput: a character, an arrow and an Escape', async () => {
    await using run = start('keys');
    await expectShown(run, ['ready']);

    const rows = ['ready'];
    const typed: readonly (readonly [string, string])[] = [
      ['x', 'heard char "x"'],
      ['\u001b[A', 'heard upArrow ""'],
      [ESCAPE, 'heard escape ""'],
      ['y', 'heard char "y"'],
    ];
    for (const [key, row] of typed) {
      rows.push(row);
      run.write(key);
      await expectShown(run, rows);
    }
    run.write(ENTER);

    await expectLeft(run, 0, ['left']);
  });

  it('stay held when the one component with useInput goes, and one that comes later hears none typed before', async () => {
    await using run = start('goes');
    await expectShown(run, ['listening']);

    run.write('g');
    await expectShown(run, ['gone, echo off']);
    run.write('q');
    await expectShown(run, ['gone, echo off', 'read 71']);

    // A size the window does not have yet, or the program is told of nothing.
    run.resize(80, ROWS);
    await expectShown(run, ['gone, echo off', 'read 71', 'listening']);
    run.write('w');
    const heard = ['gone, echo off', 'read 71', 'heard w'];
    await expectShown(run, [...heard, 'listening']);

    // With it gone again, Ctrl+C is still the renderer's to raise, and the view comes back as the program left it.
    run.write('g');
    await expectShown(run, [...heard, 'gone, echo off']);
    const meanwhile = await openedAgain(run, CTRL_C);
    expect(meanwhile).toContain('caught');
    await expectShown(run, [...heard, 'gone, echo off']);

    run.resize(90, ROWS);
    await expectShown(run, [...heard, 'gone, echo off', 'listening']);
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'caught', 'left']);
    expect(run.output()).not.toContain('q');
  });
});

describe('Ctrl+C in a view', () => {
  it('restores the main screen and ends a program with no handler by the signal', async () => {
    await using run = start('interrupted');
    await run.until('drawn 1');

    run.write(CTRL_C);

    await expectLeft(run, 130, printed(2));
    expect(run.endedBy()).toBe('SIGINT');
  });

  it('gives the keyboard back to the shell of such a program', async () => {
    // The signal is the shell's too, which goes on for its trap.
    await using run = startIn('trap : INT; "$0" "$@"; echo "st:$?"; stty -a', 'interrupted');
    await run.until('drawn 1');

    run.write(CTRL_C);

    expect(await run.exited).toBe(0);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run)).toContain('st:130');
    expectCooked(run);
  });

  it('reaches the program\'s own handler with the output back, and the view is drawn again', async () => {
    await using run = start('interrupted', { env: { HANDLED: '1' } });
    await expectShown(run, ['drawn 1']);

    const meanwhile = await openedAgain(run, CTRL_C);

    expect(meanwhile).toContain('caught, echo on');
    await expectShown(run, ['drawn 2']);
    run.write(ENTER);
    await expectLeft(run, 0, [...printed(2), 'caught, echo on', 'left']);
  });
});

describe('Ctrl+Z in a view', () => {
  it('suspends the program on the main screen, and the view is drawn again when it is resumed', async () => {
    await using run = startIn('set -m; "$0" "$@"; echo "st:$?"; read a; fg', 'interrupted');
    await run.until('drawn 1');

    run.write(CTRL_Z);
    await run.until('st:148');
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run)).toEqual([...printed(2), 'st:148']);

    run.write(ENTER);
    await expectShown(run, ['drawn 2']);
    run.write(ENTER);

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run).at(-1)).toBe('left');
  });
});

describe('a view that makes room', () => {
  it('gives the keyboard to a child that is lent the terminal, and comes back', async () => {
    await using run = start('lends');
    await expectShown(run, ['drawn 1']);

    run.write('l');
    await run.until('reading');
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    run.write(`hi${ENTER}`);
    await expectShown(run, ['drawn 2']);
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'reading', 'hi', 'child got:hi', 'left']);
  });

  it('writes what was printed, echoed and settled meanwhile above the line it leaves', async () => {
    await using run = start('meanwhile');
    await expectShown(run, ['shown']);

    run.write('p');
    await expectShown(run, ['shown', 'said']);
    run.write(ENTER);
    await run.until('Still working');

    expect(run.screen()).toMatchObject({ alternate: false });
    expect(allRowsOf(run)).toEqual(['printed', 'echoed', 'Built', 'left', 'Still working']);
  });
});

describe('a view in a window that changes its size', () => {
  const TITLE = 'a title a title a title a title a title a title a title a title';
  const ROW = 'words words words words words words words words words words';
  /** The row as a window of 40 columns wraps it. */
  const ROW_WRAPPED = ['words words words words words words', 'words words words words'];

  /** `top` at the top of the window, `last row` at its bottom. */
  function spread(top: readonly string[], height: number): string[] {
    return [...filled(top, height - 1), 'last row'];
  }

  it('is given every row when it fits the window, with the title cut to the width', async () => {
    await using run = start('fits', { env: { FIT: 'window' } });
    await expectShown(run, spread([TITLE, ROW], ROWS));

    run.resize(40, 10);
    await expectShown(run, spread(['a title a title a title a title a title…', ...ROW_WRAPPED], 10), 10);

    run.resize(100, 30);
    await expectShown(run, spread([TITLE, ROW], 30), 30);
  });

  it('is as tall as its content when it fits that, with the title wrapped to the width', async () => {
    await using run = start('fits');
    await expectShown(run, [TITLE, ROW, 'last row']);

    run.resize(40, 10);
    await expectShown(run, [
      'a title a title a title a title a title',
      'a title a title a title',
      ...ROW_WRAPPED,
      'last row',
    ], 10);

    run.resize(100, 30);
    await expectShown(run, [TITLE, ROW, 'last row'], 30);
  });
});

describe('leaving a view', () => {
  it('counts once: a later call of leave adds no line and changes no value', async () => {
    await using run = start('twice');
    await expectShown(run, ['shown']);

    run.write('x');

    await expectLeft(run, 0, [...printed(2), 'left first', 'answered first', 'called again']);
  });
});

describe('a view that throws', () => {
  it.each<readonly [string, string, string]>([
    ['while its element is made', 'made', ''],
    ['at its first drawing', 'first', ''],
    ['in an effect', 'effect', ''],
    ['at a later drawing', 'later', 'x'],
    ['as its element is made again', 'again', 'x'],
  ])('%s rejects, with the main screen, the cursor and the echo back', async (_name, when, key) => {
    await using run = start('throws', { env: { WHEN: when } });
    if (key !== '') {
      await run.until('shown');
      run.write(key);
    }

    await run.until('echo ');

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run)).toEqual([...printed(2), 'caught Error: boom', 'echo on']);
  });
});

describe('close while a view is open', () => {
  const CLOSED = 'Error: The renderer was closed while the view was open, so it was left with no value.';

  it('ends it with an error that says so, and gives the terminal back', async () => {
    await using run = start('closes', { columns: 120 });
    await run.until('shown');

    run.write('x');
    await run.until('echo ');

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run)).toEqual([...printed(2), CLOSED, 'echo on']);
  });

  it('ends one that Ink is still loading for, which is never drawn', async () => {
    await using run = start('closesAtOnce', { columns: 120 });

    await expectLeft(run, 0, [...printed(2), CLOSED]);
    expect(run.output()).not.toContain(OPEN);
  });
});

describe('a renderer that no view can be opened on', () => {
  const REFUSAL = 'Error: viewScreen cannot draw on this renderer.';
  let copy = '';

  beforeAll(async () => {
    copy = await mkdtemp(join(tmpdir(), 'terminal-copy-'));
    await cp(join(import.meta.dir, '../src'), join(copy, 'src'), { recursive: true });
  });

  afterAll(async () => {
    await rm(copy, { recursive: true, force: true });
  });

  /** Expects the view to have been refused, with no element made, nothing of Ink's tree loaded and nothing drawn. */
  async function expectRefused(run: PtyRun): Promise<void> {
    expect(await run.exited).toBe(0);
    const output = run.output();
    expect(output).toContain(REFUSAL);
    expect(output).toContain('element made: false');
    expect(output).toContain('0 of src/ink');
    expect(output).not.toContain(OPEN);
    expect(output).not.toContain('opened');
  }

  it('is a plain one', async () => {
    await using run = start('refused', { env: { KIND: 'plain' } });

    await expectRefused(run);
  });

  it('is one with stdout piped, under kind ink', async () => {
    await using run = startIn('"$0" "$@" | cat', 'refused', { KIND: 'ink' });

    await expectRefused(run);
  });

  it('is one from another copy of the package, which that copy would draw on', async () => {
    await using run = start('copied', { env: { COPY: join(copy, 'src') } });

    await expectRefused(run);
    expect(run.output()).toContain('known to its own copy: true');
  });
});
