/**
 * The keyboard while a line is live: what a person types, and Ctrl+C and
 * Ctrl+Z, whose signals reach a whole process group. So every program here
 * runs in a pseudo-terminal, with a group to itself.
 */
import type { PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { FIXTURE, STILL, allRowsOf, expectCooked, expectStill, rowsOf, start } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const CTRL_C = '\u0003';
const CTRL_Z = '\u001a';
const SHOW_CURSOR = '\u001b[?25h';
const HIDE_CURSOR = '\u001b[?25l';
/** What Ink writes behind each frame. */
const FRAME_END = '\u001b[?2026l';

/** Runs `script` in a shell, where `"$0" "$@"` is the fixture with `scenario`. */
function startIn(script: string, scenario: string, env: Readonly<Record<string, string>> = STILL): PtyRun {
  return runInPty(['sh', '-c', script, ...FIXTURE, scenario], { env });
}

/** Waits for two more frames of a spinner, by when the program has read all that was typed before. */
async function twoMoreFrames(run: PtyRun): Promise<void> {
  await run.untilWritten(FRAME_END, run.output().length);
  await run.untilWritten(FRAME_END, run.output().length);
}

/** Types Ctrl+C or Ctrl+Z and waits until the live line that says `text` was drawn again. Answers what was written until then. */
async function drawnAgain(run: PtyRun, key: string, text: string): Promise<string> {
  const from = run.output().length;
  run.write(key);
  await run.untilWritten(SHOW_CURSOR, from);
  const shown = run.output().indexOf(SHOW_CURSOR, from);
  await run.untilWritten(HIDE_CURSOR, shown);
  await run.untilWritten(text, run.output().indexOf(HIDE_CURSOR, shown));
  return run.output().slice(from);
}

describe('the keyboard', () => {
  it('is held while a line is live, and at no other time', async () => {
    await using run = start('held');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual(['before: echo on', 'live: echo off', 'Worked', 'after: echo on']);
  });

  it('leaves one copy of the line when Enter is pressed ten times', async () => {
    await using run = start('redraw');
    await run.until('Step 3');

    for (let pressed = 0; pressed < 10; pressed += 1) run.write('\r');
    await twoMoreFrames(run);

    expect(allRowsOf(run)).toEqual(['* Step 3']);
  });

  it('control: without a terminal on stdin nobody holds it, and one Enter leaves a copy', async () => {
    await using run = startIn('echo x | "$0" "$@"', 'redraw', {});
    await run.until('Step 3');

    run.write('\r');
    await twoMoreFrames(run);

    expect(allRowsOf(run)).toEqual(['* Step 3', '* Step 3']);
  });

  it('goes to a child, and to the program, once nothing is live, without what was typed before', async () => {
    await using run = start('handsOver');
    await run.until('Working');
    run.write('early\r');
    await twoMoreFrames(run);

    run.resize(80, 24);
    await run.until('reading');
    run.write('late\r');
    await run.until('your turn');
    run.write('last\r');

    expect(await run.exited).toBe(0);
    expect(allRowsOf(run)).toEqual([
      'Worked',
      'reading',
      'late',
      'child got:late',
      'Working again',
      'your turn',
      'last',
      'program got:last',
    ]);
  });

  it('is left to the shell by a program started with &, which keeps running and drawing', async () => {
    const SCRIPT = 'set -m; "$0" "$@" & read x; echo "shell got:$x"; jobs; stty -a; read y; kill %1';
    await using run = startIn(SCRIPT, 'redraw', {});
    await run.until('Step 3');
    await twoMoreFrames(run);

    run.write('hi\r');
    await run.until('shell got:hi');
    await run.until('Running');
    await run.until('echoke');
    expectCooked(run);
    await twoMoreFrames(run);

    run.write('\r');
    await run.exited;
  });
});

describe('the foreground', () => {
  const FOREGROUND = [process.execPath, join(import.meta.dir, 'fixtures/foreground.ts')];

  it('is told from the background, by the system\'s table where there is one and by ps alike', async () => {
    await using run = runInPty(['sh', '-c', 'set -m; "$0" "$@"; "$0" "$@" & wait; echo over', ...FOREGROUND]);
    await run.exited;

    expect(allRowsOf(run).filter((row) => row.startsWith('foreground'))).toEqual([
      'foreground: true, by ps: true',
      'foreground: false, by ps: false',
    ]);
  });
});

describe('Ctrl+C while a line is live', () => {
  it('reaches the program\'s own handler and a running child, and the line is drawn again', async () => {
    await using run = start('interrupted', { env: STILL });
    await run.until('Working');

    const written = await drawnAgain(run, CTRL_C, 'Working');

    expect(written).toContain('caught 1');
    // The child's message and the live line below it come in two writes (#1857).
    await expectStill(run, ['caught 1', 'sleep ended by SIGINT', 'Working']);
    expect(run.screen()).toMatchObject({ cursorShown: false });
  });

  it('does so each time, and shows nowhere as a key', async () => {
    await using run = start('interrupted', { env: STILL });
    await run.until('Working');
    await drawnAgain(run, CTRL_C, 'Working');
    await run.until('sleep ended by SIGINT');

    await drawnAgain(run, CTRL_C, 'Working');

    expect(allRowsOf(run)).toEqual(['caught 1', 'sleep ended by SIGINT', 'caught 2', 'Working']);
    expect(run.output()).not.toContain('^C');
  });

  it('lets a handler close the renderer, which keeps the line and draws no more', async () => {
    await using run = start('closesOnInterrupt');
    await run.until('Working');

    run.write(CTRL_C);

    expect(await run.exited).toBe(130);
    expect(run.endedBy()).toBeNull();
    expect(allRowsOf(run)).toEqual(['Working', 'stopped']);
    expect(run.screen()).toMatchObject({ cursorShown: true });
  });

  it('ends a program with no handler by the signal, with the line gone and the cursor shown', async () => {
    await using run = start('redraw');
    await run.until('Step 3');
    expect(run.screen()).toMatchObject({ cursorShown: false });

    run.write(CTRL_C);

    expect(await run.exited).toBe(130);
    expect(run.endedBy()).toBe('SIGINT');
    expect(run.screen()).toMatchObject({ cursorShown: true });
    expect(allRowsOf(run)).toEqual(['']);
  });
});

describe('Ctrl+Z while a line is live', () => {
  it('suspends the program under a shell with job control, and one copy is drawn when it is resumed', async () => {
    await using run = startIn('set -m; "$0" "$@"; echo "st:$?"; read a; stty -a; read b; fg', 'redraw');
    await run.until('Step 3');

    run.write(CTRL_Z);
    await run.until('st:148');
    expect(run.output()).not.toContain('^Z');
    run.write('\r');
    await run.until('echoke');
    expect(allRowsOf(run).join('\n')).not.toContain('Step');
    expect(run.screen()).toMatchObject({ cursorShown: true });
    expectCooked(run);

    run.write('go\r');
    await run.until('Step 3');
    expect(allRowsOf(run).filter((row) => row.includes('Step'))).toEqual(['Step 3']);
    expect(rowsOf(run).at(-1)).toBe('Step 3');
    expect(run.screen()).toMatchObject({ cursorShown: false });
  });

  it('draws one copy again too when the kernel throws the suspend away, as it does with no shell to resume it', async () => {
    await using run = start('redraw', { env: STILL });
    await run.until('Step 3');

    await drawnAgain(run, CTRL_Z, 'Step 3');

    expect(allRowsOf(run)).toEqual(['Step 3']);
    expect(run.screen()).toMatchObject({ cursorShown: false });
  });
});

describe('a program that ends badly while a line is live', () => {
  const SCRIPT = '"$0" "$@"; echo "st:$?"; stty -a';

  it('has the cursor and the echo restored after an uncaught throw', async () => {
    await using run = startIn(SCRIPT, 'throws');
    await run.exited;

    const rows = allRowsOf(run);
    expect(rows.filter((row) => row === 'Working')).toHaveLength(1);
    expect(rows).toEqual(expect.arrayContaining(['error: boom', 'st:1']));
    expectCooked(run);
    expect(run.screen()).toMatchObject({ cursorShown: true });
  });

  it('is given room below the line for the first error alone, since on a terminal that is gone that is the next one', async () => {
    await using run = start('errors', { env: STILL });
    await run.until('said last');

    expect(allRowsOf(run)).toEqual(['Working', 'said below', 'said last']);
    expect(run.output().split('\u001b[?25h')).toHaveLength(2);
  });

  it('has them restored when a signal ends it that nobody handles', async () => {
    await using run = startIn(SCRIPT, 'terminated');
    await run.exited;

    expect(allRowsOf(run)).toContain('st:143');
    expectCooked(run);
    expect(run.screen()).toMatchObject({ cursorShown: true });
  });
});
