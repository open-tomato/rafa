/**
 * Live lines as a person at a terminal sees them: each case runs one
 * scenario of `fixtures/live-lines.ts` in a pseudo-terminal and compares the
 * rows left on the screen, and what scrolled off it.
 */
import type { PtyRun } from './pty.js';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { REST_MS } from '../src/ink/drag.js';

import { FIXTURE, SPINNER, STILL, allRowsOf, expectStill, rowsOf, start } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const HIDE_CURSOR = '\u001b[?25l';
/** The longest live line of the fixture, 62 columns wide with its bar. */
const LONG = 'Packing the libraries and their types █████░░░░░░░░░░░░░░░ 25%';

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

describe('a quiet live line', () => {
  /** What the quiet line reads as, at whichever turn of the others. */
  const QUIET = '⠋ Waiting';

  /** Every frame written in front of `words`, each once. */
  function framesBefore(run: PtyRun, words: string): string[] {
    const written = Bun.stripANSI(run.output()).matchAll(new RegExp(`(${SPINNER.source}) ${words}`, 'g'));
    return [...new Set([...written].map(([, frame = '']) => frame))];
  }

  /** Waits for several turns of the line `Compiling`, and expects the rows above it to be `above` at each. */
  async function expectAbove(run: PtyRun, above: readonly string[]): Promise<void> {
    for (const frame of ['⠹', '⠼', '⠧', '⠙']) {
      await run.until(`${frame} Compiling`);
      expect(run.screen().rows.slice(0, above.length)).toEqual([...above]);
    }
  }

  it('shows one frame over several turns of another line, and turns again after its update', async () => {
    await using run = start('quiet');
    // The control: it turns before it is marked.
    await run.until('⠹ Working');

    run.resize(90, 25);
    await run.until('Waiting');
    await expectAbove(run, [QUIET]);
    expect(framesBefore(run, 'Waiting')).toEqual(['⠋']);

    run.resize(90, 26);
    await run.until('⠹ Working again');
    await run.until('⠸ Working again');
    expect(allRowsOf(run)).toEqual(['* Working again', '* Compiling']);
  });

  it('shows the same frame after a screen was open over it', async () => {
    await using run = start('quietCovered');
    await expectAbove(run, [QUIET]);

    run.resize(90, 25);
    await run.until('shown');
    expect(run.screen()).toMatchObject({ alternate: true });
    expect(run.screen().rows.join('\n')).not.toContain('Waiting');

    run.resize(90, 26);
    await expectAbove(run, ['left', QUIET]);
    expect(framesBefore(run, 'Waiting')).toEqual(['⠋']);
  });

  it('is told by its words alone with motion none', async () => {
    await using run = start('quiet', { env: STILL });
    await expectStill(run, ['Working', 'Compiling']);

    run.resize(90, 25);
    await expectStill(run, ['Waiting', 'Compiling']);
    expect(run.output()).not.toMatch(SPINNER);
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

  it('is left out of a window that gets too narrow for it until that rests, so a drag wraps it once', async () => {
    await using run = start('long', { env: STILL });
    await run.until('25%');
    const from = performance.now();
    run.resize(40, 24);
    await run.until('…');

    // A slow machine only adds to it.
    expect(performance.now() - from).toBeGreaterThanOrEqual(REST_MS);
    expect(allRowsOf(run)).toEqual([`${LONG.slice(0, 39)}…`]);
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
    expect(run.screen()).toMatchObject({ cursorShown: true });
  });

  it('comes by itself without a close too, and the cursor is back', async () => {
    await using run = start('unclosed');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['* Working']);
    expect(run.output()).toContain(HIDE_CURSOR);
    expect(run.screen()).toMatchObject({ cursorShown: true });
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
