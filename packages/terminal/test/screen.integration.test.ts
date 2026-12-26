/**
 * Screens as a person at a terminal sees them: each case runs one scenario
 * of `fixtures/screens.ts` in a pseudo-terminal and compares the rows of the
 * alternate screen, or the output that comes back when it goes. An interrupt
 * reaches a whole process group, so no program here runs outside one.
 */
import type { PtyOptions, PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, expectCooked } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/screens.ts')];

const ENTER = '\r';
const ESCAPE = '\u001b';
const CTRL_C = '\u0003';
const CTRL_Z = '\u001a';
const OPEN = '\u001b[?1049h';
const LEAVE = '\u001b[?1049l';

/** The lines a scenario prints before its screen opens. */
function printed(count: number): string[] {
  return Array.from({ length: count }, (_none, index) => `printed ${index + 1}`);
}

/** `rows`, with blank ones below up to the height of the window. */
function filled(rows: readonly string[], height: number): string[] {
  return [...rows, ...Array.from({ length: height - rows.length }, () => '')];
}

function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], { ...options, env: { ...STILL, ...options.env } });
}

/** Runs `script` in a shell, where `"$0" "$@"` is the fixture with `scenario`. */
function startIn(script: string, scenario: string): PtyRun {
  return runInPty(['sh', '-c', script, ...FIXTURE, scenario], { env: STILL });
}

/** Expects the program to have ended with `code`, the cursor back, and nothing but `rows` on the main screen. */
async function expectLeft(run: PtyRun, code: number, rows: readonly string[]): Promise<void> {
  expect(await run.exited).toBe(code);
  expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
  expect(allRowsOf(run)).toEqual([...rows]);
}

/** Types `key` and waits until the screen has gone and come back. Answers what was written meanwhile. */
async function openedAgain(run: PtyRun, key: string): Promise<string> {
  const from = run.output().length;
  run.write(key);
  await run.untilWritten(LEAVE, from);
  await run.untilWritten(OPEN, run.output().indexOf(LEAVE, from));
  return run.output().slice(from);
}

describe('a content screen', () => {
  const VIEW = [
    'Title',
    'First #12',
    '',
    'wrapped wrapped wrapped wrapped wrapped wrapped wrapped wrapped wrapped wrapped wrapped',
    'wrapped',
    'Last',
  ];

  it('starts on row 0 of the alternate screen, with 15 lines printed before', async () => {
    await using run = start('content');
    await run.until('Last');

    expect(run.screen()).toEqual({ alternate: true, cursorShown: false, rows: filled(VIEW, 24), scrollback: [] });
    expect(run.output()).toContain('\u001b]8;;https://example.com/12');
  });

  it('is as tall as its content in a window of 50 rows, a long line wrapped', async () => {
    await using run = start('content', { rows: 50 });
    await run.until('Last');

    expect(run.screen().rows).toEqual(filled(VIEW, 50));
  });

  it('stays at the top when the window changes its size and the program does nothing about it', async () => {
    await using run = start('content');
    await run.until('Last');

    for (const [columns, rows] of [[94, 50], [90, 10]] as const) {
      const from = run.output().length;
      run.resize(columns, rows);
      await run.untilWritten('Last', from);
      await run.until('Last');
      expect(run.screen().rows).toEqual(filled(VIEW, rows));
    }
  });

  it('is cut off at the last row of a window it does not fit', async () => {
    await using run = start('overfull', { columns: 30, rows: 4 });
    await run.until('line 2');

    expect(run.screen().rows).toEqual(['Title', 'line 1 line 1 line 1 line 1', 'line 1 line 1', 'line 2 line 2 line 2 line 2']);
  });
});

describe('a window screen', () => {
  function rowsFor(columns: number, rows: number): string[] {
    return Array.from({ length: rows }, (_none, index) => `row ${index + 1} of ${rows}, ${columns} columns`);
  }

  it('is given every row, and the new size when the window grows and shrinks', async () => {
    await using run = start('window');
    await run.until('row 24 of 24');
    expect(run.screen()).toMatchObject({ alternate: true, rows: rowsFor(90, 24) });

    run.resize(100, 30);
    await run.until('row 30 of 30');
    expect(run.screen().rows).toEqual(rowsFor(100, 30));

    run.resize(40, 10);
    await run.until('row 10 of 10');
    expect(run.screen().rows).toEqual(rowsFor(40, 10));
  });

  it('gives each line one row and cuts it to the width', async () => {
    await using run = start('overfull', { columns: 30, rows: 4, env: { FIT: 'window' } });
    await run.until('line 3');

    expect(run.screen().rows).toEqual([
      'Title',
      'line 1 line 1 line 1 line 1 l…',
      'line 2 line 2 line 2 line 2 l…',
      'line 3 line 3 line 3 line 3 l…',
    ]);
  });
});

describe('the keys of a screen', () => {
  it('are told by name to a handler, until it is stopped', async () => {
    await using run = start('keys');
    await run.until('ready');

    const typed: readonly (readonly [string, string])[] = [
      ['\u001b[A', 'up'],
      ['\u001b[B', 'down'],
      ['\u001b[C', 'right'],
      ['\u001b[D', 'left'],
      [ESCAPE, 'escape'],
      ['\u00e9', 'char'],
      ['q', 'char'],
    ];
    for (const [input, name] of typed) {
      run.write(input);
      await run.until(`first ${name} ${JSON.stringify(input)}`);
    }
    run.write(`z${ENTER}`);
    await run.until('ready again');
    run.write('k');
    await run.until('second char');

    expect(allRowsOf(run)).toEqual([
      'ready',
      ...typed.map(([input, name]) => `first ${name} ${JSON.stringify(input)}`),
      'ready again',
      'second char',
    ]);
  });
});

describe('leaving a screen', () => {
  it('brings the output back and adds the one line it leaves, and answers its value', async () => {
    await using run = start('leaves');
    await run.until('shown');

    run.write(ENTER);

    // The scenario ends with the value for its exit code.
    await expectLeft(run, 7, [...printed(15), 'Picked seven']);
  });

  it('brings back a full window, whose first rows scroll off for the line alone', async () => {
    await using run = start('leaves', { rows: 10 });
    await run.until('shown');

    run.write(ENTER);

    expect(await run.exited).toBe(7);
    expect(run.screen()).toMatchObject({ rows: filled([...printed(15), 'Picked seven'].slice(-9), 10), scrollback: printed(7) });
  });

  it('does so in CI too when the program asks for ink', async () => {
    await using run = start('leaves', { env: { CI: '1', KIND: 'ink' } });
    await run.until('shown');
    expect(run.screen()).toMatchObject({ alternate: true });

    run.write(ENTER);

    await expectLeft(run, 7, [...printed(15), 'Picked seven']);
  });

  it('gives the keyboard back to the program', async () => {
    await using run = start('afterwards');
    await run.until('shown');
    run.write(ENTER);
    await run.until('echo on');

    run.write(`hi${ENTER}`);

    await expectLeft(run, 0, ['left', 'echo on', 'hi', 'program got:hi']);
  });

  it('draws a live line again', async () => {
    await using run = start('liveSame');
    await run.until('shown');
    expect(allRowsOf(run)).toEqual(['shown']);

    run.write(ENTER);
    await run.until('left\nWorking');

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: false });
    expect(allRowsOf(run)).toEqual(['left', 'Working']);
  });

  it('draws a live line that Ink had no time to draw before', async () => {
    await using run = start('early');
    await run.until('shown');

    run.write(ENTER);
    await run.until('left\nWorking');

    expect(allRowsOf(run)).toEqual(['left', 'Working']);
  });

  it('writes what was printed, echoed and settled meanwhile above the line it leaves', async () => {
    await using run = start('live');
    await run.until('shown');
    expect(allRowsOf(run)).toEqual(['shown']);

    run.write(ENTER);
    await run.until('Still working');

    expect(allRowsOf(run)).toEqual(['printed', 'echoed', 'Built', 'left', 'Still working']);
  });
});

describe('a screen that makes room', () => {
  it('does so for a child that is lent the terminal, and comes back as it was', async () => {
    await using run = start('lends');
    await run.until('shown');
    run.write(ENTER);
    await run.until('reading');
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });

    run.write(`hi${ENTER}`);
    await run.until('shown');
    expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false });
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'reading', 'hi', 'child got:hi', 'left']);
  });

  it('does so for a second one, and comes back when that ends', async () => {
    await using run = start('nested');
    await run.until('outer');
    run.write(ENTER);
    await run.until('inner');
    expect(allRowsOf(run)).toEqual(['inner']);
    run.write(ENTER);
    await run.until('outer');
    expect(allRowsOf(run)).toEqual(['outer']);
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'inner left', 'outer left']);
  });
});

describe('close while a screen is open', () => {
  it('ends it, after which its body prints the line it leaves like any other', async () => {
    await using run = start('closes');
    await run.until('shown');

    run.write(ENTER);
    await run.until('left\nWorking');

    expect(run.screen()).toMatchObject({ alternate: false });
    expect(allRowsOf(run)).toEqual([...printed(2), 'closed', 'left', 'Working']);
    expect(run.output()).not.toContain('too late');
  });
});

describe('Ctrl+C in a screen', () => {
  it('restores the main screen and ends a program with no handler by the signal', async () => {
    await using run = start('leaves');
    await run.until('shown');

    run.write(CTRL_C);

    await expectLeft(run, 130, printed(15));
    expect(run.endedBy()).toBe('SIGINT');
  });

  it('reaches the program\'s own handler and a running child on the main screen, and the screen comes back', async () => {
    await using run = start('interrupted');
    await run.until('shown');

    const written = await openedAgain(run, CTRL_C);
    await run.until('sleep ended by SIGINT');

    expect(written.slice(written.indexOf(LEAVE), written.lastIndexOf(OPEN))).toContain('caught');
    expect(run.screen()).toMatchObject({ alternate: true });
    run.write(ENTER);
    await expectLeft(run, 0, [...printed(2), 'caught', 'left']);
  });

  it('lets a handler close the renderer, which loses no line and opens the screen no more', async () => {
    await using run = start('closesOnInterrupt');
    await run.until('shown');

    run.write(CTRL_C);

    await expectLeft(run, 130, ['printed', 'Working', 'stopped']);
    expect(run.endedBy()).toBeNull();
  });
});

describe('Ctrl+Z in a screen', () => {
  it('suspends the program on the main screen, and the screen is there again when it is resumed', async () => {
    await using run = startIn('set -m; "$0" "$@"; echo "st:$?"; read a; fg', 'leaves');
    await run.until('shown');

    run.write(CTRL_Z);
    await run.until('st:148');
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run)).toEqual([...printed(15), 'st:148']);

    run.write(ENTER);
    await run.until('shown');
    expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false });
    run.write(ENTER);

    expect(await run.exited).toBe(7);
    expect(allRowsOf(run).at(-1)).toBe('Picked seven');
  });
});

describe('a screen that ends badly', () => {
  it('restores the main screen when its body throws, draws the live line, and passes the error on', async () => {
    await using run = start('throws');
    await run.until('shown');

    run.write(ENTER);
    await run.until('caught Error: boom\nWorking');

    expect(run.screen()).toMatchObject({ alternate: false });
    expect(allRowsOf(run)).toEqual(['caught Error: boom', 'Working']);
  });

  it('restores it before an error nobody caught is shown', async () => {
    await using run = start('uncaught');
    await run.until('shown');

    run.write('x');

    expect(await run.exited).toBe(1);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    const rows = allRowsOf(run);
    expect(rows.slice(0, 3)).toEqual([...printed(2), 'held']);
    expect(rows).toContain('error: boom');
    expect(rows).not.toContain('shown');
  });

  it('comes back when the program handles such an error', async () => {
    await using run = start('uncaught', { env: { HANDLED: '1' } });
    await run.until('shown');

    await openedAgain(run, 'x');
    await run.until('shown');
    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'held', 'handled Error: boom', 'left']);
  });

  it('restores it when the program ends itself, and loses no line', async () => {
    await using run = start('exits');
    await run.until('shown');

    run.write('x');

    await expectLeft(run, 3, [...printed(2), 'held']);
  });

  it('restores it, and the keyboard, when a signal ends the program that nobody handles', async () => {
    await using run = startIn('"$0" "$@"; echo "st:$?"; stty -a', 'terminated');
    await run.exited;

    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
    expect(allRowsOf(run).slice(0, 2)).toEqual(printed(2));
    expect(allRowsOf(run)).toContain('st:143');
    expectCooked(run);
  });
});

describe('a screen that only waits for a key', () => {
  it('keeps the program running until it comes', async () => {
    await using run = start('unwatched');
    await run.until('still shown');

    run.write(ENTER);

    await expectLeft(run, 0, [...printed(2), 'left']);
  });

  it('restores the main screen when the program ends because no key can come', async () => {
    await using run = startIn('echo x | "$0" "$@"', 'unwatched');

    await expectLeft(run, 0, printed(2));
    expect(run.output()).toContain('shown');
  });
});
