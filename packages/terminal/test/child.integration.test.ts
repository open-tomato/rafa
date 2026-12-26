/**
 * What a child writes while a line is live: its captured text through
 * `echo`, and its own through a terminal that `lend` handed over. Each case
 * runs one scenario of `fixtures/live-lines.ts` in a pseudo-terminal.
 */
import type { PtyRun } from './pty.js';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, start } from './live-program.js';

setDefaultTimeout(30_000);

/** Waits until the screen shows `rows` one below the other, and compares all there is with them. */
async function expectStill(run: PtyRun, rows: readonly string[]): Promise<void> {
  await run.until(rows.join('\n'));
  expect(allRowsOf(run)).toEqual([...rows]);
}

describe('echo while a line is live', () => {
  it('writes whole lines above it, with their codes untouched and their long rows wrapped', async () => {
    await using run = start('echo', { columns: 40, env: STILL });

    await expectStill(run, [
      'red and bold',
      '        tab',
      'longer longer longer longer longer longe',
      'r longer longer',
      'Working',
    ]);
    expect(run.output()).toContain('\u001b[31mred and \u001b[1mbold\u001b[0m\r\n\ttab\r\n');
    expect(run.output()).not.toContain('hal');
  });

  it('keeps a colour the child left on out of the live line', async () => {
    await using run = start('echoOpen', { env: STILL });

    await expectStill(run, ['red', 'Working']);
    expect(run.output()).toContain('\u001b[31mred\r\n\u001b[39m');
  });

  it('holds an unfinished line until its newline, and close writes one that never had any', async () => {
    await using run = start('echoHalf', { env: STILL });
    await expectStill(run, ['printed', 'Working']);
    expect(run.output()).not.toContain('Fetching');

    run.resize(80, 24);

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['printed', 'Fetching done', 'tail', 'Working', 'after']);
  });

  it('leaves one copy of it when the window shrinks before the program has heard so', async () => {
    await using run = start('echoNarrow', { env: STILL });
    await run.untilWritten('\u001b[95m');

    run.resize(40, 24);
    await run.until('two');
    await run.until('…');

    expect(allRowsOf(run)).toEqual(['one', 'two', 'Packing the libraries and their types █…']);
  });
});

describe('lend while a line is live', () => {
  it('takes it away, leaves the keyboard to the child, and draws it again with the keyboard held', async () => {
    await using run = start('lend', { env: STILL });
    await run.until('reading');
    expect(allRowsOf(run)).toEqual(['reading']);
    expect(run.screen()).toMatchObject({ cursorShown: true });

    run.write('hi\r');

    await expectStill(run, ['reading', 'hi', 'child got:hi', 'child ended with 3, live: echo off', 'Working']);
    expect(run.screen()).toMatchObject({ cursorShown: false });
  });

  it('turns its spinner again after it', async () => {
    await using run = start('lend');
    await run.until('reading');
    run.write('hi\r');
    await run.until('Working');

    await run.until('⠹');
    await run.until('⠸');

    expect(allRowsOf(run).at(-1)).toBe('* Working');
  });

  it('writes what is printed, echoed and settled meanwhile after the child\'s text, in order', async () => {
    await using run = start('lendCalls', { env: STILL });

    await expectStill(run, ['child', 'printed', 'echoed', 'Built', 'half a line', 'printed last', 'Still working']);
  });

  it('leaves text that ends without a newline on a row of its own', async () => {
    await using run = start('lendHalf', { env: STILL });

    await expectStill(run, ['no newline', 'Working']);
  });

  it('does so for text that ends in the last column', async () => {
    await using run = start('lendHalf', { columns: 'no newline'.length, env: STILL });

    await expectStill(run, ['no newline', 'Working']);
  });

  it('draws it again when the body throws, and passes the error on', async () => {
    await using run = start('lendThrows', { env: STILL });

    await expectStill(run, ['child', 'caught Error: boom', 'Working']);
  });

  it('keeps it away when Ink has loaded only meanwhile', async () => {
    await using run = start('lendEarly', { env: STILL });

    await expectStill(run, ['child', 'Working']);
  });

  it('loses nothing when Ctrl+C has the program close the renderer and end', async () => {
    await using run = start('lendInterrupted', { env: STILL });
    await run.until('reading');

    run.write('\u0003');

    expect(await run.exited).toBe(130);
    expect(allRowsOf(run)).toEqual(['reading', '^C', 'printed', 'Working', 'stopped']);
  });
});

describe('lend with nothing live', () => {
  it('runs its body and loads no module under src/ink/', async () => {
    await using run = start('lendOnly');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['one', 'half', 'child ended with 7, modules: some of src, 0 of src/ink']);
  });
});
