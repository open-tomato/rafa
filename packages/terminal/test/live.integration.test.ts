/**
 * Live lines as a person at a terminal sees them: each case runs one
 * scenario of `fixtures/live-lines.ts` in a pseudo-terminal and compares the
 * rows left on the screen, and what scrolled off it.
 */
import type { PtyOptions, PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/live-lines.ts')];
const SPINNER = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/;
const SHOW_CURSOR = '\u001b[?25h';
const HIDE_CURSOR = '\u001b[?25l';
/** The longest live line of the fixture, 62 columns wide with its bar. */
const LONG = 'Packing the libraries and their types █████░░░░░░░░░░░░░░░ 25%';

function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], options);
}

/** The rows of the screen down to the last that holds something, with `*` for whichever frame the spinner shows. */
function rowsOf(run: PtyRun): string[] {
  return run.screen().rows
    .join('\n')
    .trimEnd()
    .split('\n')
    .map((row) => row.replace(SPINNER, '*'));
}

/** Everything the terminal still holds, scrollback first. */
function allRowsOf(run: PtyRun): string[] {
  return [...run.screen().scrollback, ...rowsOf(run)];
}

/**
 * Waits until the screen shows `rows` one below the other, and compares all
 * there is with them. For a program that keeps still, and for rows that are
 * written in more than one piece: a line that stays, and then the live ones.
 */
async function expectStill(run: PtyRun, rows: readonly string[]): Promise<void> {
  await run.until(rows.join('\n'));
  expect(allRowsOf(run)).toEqual([...rows]);
}

const STILL = { MOTION: 'none' } as const;

describe('a live line', () => {
  it('is redrawn on one row', async () => {
    await using run = start('redraw');
    await run.until('Step 3');

    expect(allRowsOf(run)).toEqual(['* Step 3']);
    expect(run.output()).toContain('Step 1');
    expect(run.output()).toContain('Step 2');
  });

  it('turns its spinner', async () => {
    await using run = start('redraw');
    await run.until('Step 3');

    await run.until('⠹');
    await run.until('⠸');

    expect(allRowsOf(run)).toEqual(['* Step 3']);
  });

  it('settles as one line above a later live one', async () => {
    await using run = start('settle', { env: STILL });

    await expectStill(run, ['Built first', 'Building second']);
  });

  it('draws a bar for its progress', async () => {
    await using run = start('progress');
    await run.until('25%');

    expect(allRowsOf(run)).toEqual(['* Packing █████░░░░░░░░░░░░░░░ 25%']);
  });

  it('stays below what is printed, whose empty and long lines read as anywhere else', async () => {
    await using run = start('print', { columns: 40, env: STILL });

    await expectStill(run, [
      'Read #12',
      '',
      'longer longer longer longer longer longe',
      'r longer longer',
      'Working',
    ]);
    expect(run.output()).toContain('\u001b]8;;https://example.com/12');
  });

  it('stays below what the program says through console', async () => {
    await using run = start('console', { env: STILL });

    await expectStill(run, ['said by console', 'Working']);
  });

  it('is drawn again after every other one has settled', async () => {
    await using run = start('again');
    await run.until('Building second');

    expect(allRowsOf(run)).toEqual(['Built first', 'between', '* Building second']);
  });

  it('draws with stdin piped', async () => {
    await using run = runInPty(['sh', '-c', 'echo x | "$0" "$@"', ...FIXTURE, 'redraw']);
    await run.until('Step 3');

    expect(allRowsOf(run)).toEqual(['* Step 3']);
  });

  it('draws in CI when the program asks for ink', async () => {
    await using run = start('redraw', { env: { CI: '1', KIND: 'ink' } });
    await run.until('Step 3');

    expect(allRowsOf(run)).toEqual(['* Step 3']);
  });

  it('has no spinner frame with motion none', async () => {
    await using still = start('redraw', { env: STILL });
    await still.until('Step 3');
    await using moving = start('redraw');
    await moving.until('Step 3');

    expect(allRowsOf(still)).toEqual(['Step 3']);
    expect(still.output()).not.toMatch(SPINNER);
    expect(moving.output()).toMatch(SPINNER);
  });
});

describe('a live line in a small window', () => {
  it('is cut to 20 columns', async () => {
    await using run = start('long', { columns: 20 });
    await run.until('…');

    expect(allRowsOf(run)).toEqual(['* Packing the libra…']);
  });

  it('leaves one copy when the window shrinks to 40 columns, and one when it grows back', async () => {
    // Still: the screen here takes its new size at once, and a spinner frame
    // written just before would be read after it, as if drawn too wide.
    await using run = start('long', { env: STILL });
    await run.until('25%');
    expect(allRowsOf(run)).toEqual([LONG]);

    run.resize(40, 24);
    // The control: the terminal has wrapped the row into two by itself.
    expect(allRowsOf(run)).toEqual([LONG.slice(0, 40), LONG.slice(40)]);
    await run.until('…');
    expect(allRowsOf(run)).toEqual([`${LONG.slice(0, 39)}…`]);

    run.resize(90, 24);
    await run.until('25%');
    expect(allRowsOf(run)).toEqual([LONG]);
  });

  /** The nine live lines of the fixture in a window of eight rows, the last of which the cursor has. */
  const COUNTED = ['First line', 'Line 2', 'Line 3', 'Line 4', 'Line 5', 'Line 6', '… 3 more'];

  it('gives way to a count when there are more than the window has rows', async () => {
    await using run = start('many', { rows: 8 });
    await run.until('First line');

    expect(allRowsOf(run)).toEqual(['before', ...COUNTED.slice(0, -1).map((row) => `* ${row}`), '… 3 more']);
  });

  it('is counted, and shown again, as the window gets lower and higher', async () => {
    await using run = start('many', { env: STILL });
    await run.until('First line');
    expect(allRowsOf(run)).toEqual(['before', ...COUNTED.slice(0, -1), 'Line 7', 'Line 8', 'Line 9']);

    // What scrolled off the lower window is out of reach, so the rows of the
    // screen alone are compared.
    run.resize(90, 8);
    await run.until('more');
    expect(rowsOf(run)).toEqual(COUNTED);

    run.resize(90, 24);
    await run.until('Line 9');
    expect(rowsOf(run).slice(-3)).toEqual(['Line 7', 'Line 8', 'Line 9']);
  });
});

describe('calls made before Ink has loaded', () => {
  it('appear in order', async () => {
    await using run = start('early');
    await run.until('Building second');

    expect(allRowsOf(run)).toEqual([
      'one',
      'two',
      'Built first',
      'three, modules: some of src, 0 of src/ink',
      '* Building second',
    ]);
  });

  it('are not lost by a close, which settles what never was drawn', async () => {
    await using run = start('closeEarly');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['Building first', 'after']);
  });
});

describe('the end of a program', () => {
  it('finds each line left live settled by close, and the cursor back', async () => {
    await using run = start('close');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['Building first', 'Building second']);
    expect(run.output()).toContain(HIDE_CURSOR);
    expect(run.output().lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(run.output().lastIndexOf(HIDE_CURSOR));
  });

  it('comes by itself without a close too, and the cursor is back', async () => {
    await using run = start('unclosed');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['* Working']);
    expect(run.output().lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(run.output().lastIndexOf(HIDE_CURSOR));
  });
});

describe('a program that only prints', () => {
  it('loads no module under src/ink/', async () => {
    await using run = start('printOnly');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['one', 'two', 'modules: some of src, 0 of src/ink']);
  });

  it('control: the same report names modules once a live line was drawn', async () => {
    await using run = start('report');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run).at(-1)).toMatch(/^modules: some of src, [1-9]\d* of src\/ink$/);
  });
});
