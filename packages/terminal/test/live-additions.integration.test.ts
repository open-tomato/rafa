/**
 * A window title, a quiet live line and a key heard while a line is live, over
 * one another in one program, `fixtures/live-additions.ts`, run in a
 * pseudo-terminal after a shell that has set the title `earlier`.
 */
import type { PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { expectLeft } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE: readonly string[] = [process.execPath, join(import.meta.dir, 'fixtures/live-additions.ts')];

const ENTER = '\r';
const ROWS = 24;
/** What Ink writes behind each frame. */
const FRAME_END = '\u001b[?2026l';
/** The frame a quiet line keeps. */
const QUIET = '⠋';
/** Frames of a spinner that has turned on, far apart from each other. */
const LATER_FRAMES = ['⠹', '⠼', '⠧', '⠙'];

/** The code that sets `title`. */
function codeOf(title: string): string {
  return `\u001b]0;${title}\u0007`;
}

/** Every frame written in front of `words` after the first `from` characters, each once. */
function framesBefore(run: PtyRun, words: string, from: number): string[] {
  const written = run.output().slice(from)
    .matchAll(new RegExp(`([⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏])(?:\\u001b\\[[\\d;]*m| )*${words}`, 'g'));
  return [...new Set([...written].map(([, frame = '']) => frame))];
}

/** Waits for several turns of the line `Compiling`, and expects the quiet line to stand still above it at each. */
async function expectQuiet(run: PtyRun, above: readonly string[]): Promise<void> {
  const from = run.output().length;
  for (const frame of LATER_FRAMES) {
    await run.until(`${frame} Compiling`);
    expect(run.screen().rows.slice(0, above.length + 1)).toEqual([...above, `${QUIET} Waiting`]);
  }
  expect(framesBefore(run, 'Waiting', from).filter((frame) => frame !== QUIET)).toEqual([]);
}

describe('a title, a quiet line and a key together', () => {
  it('keep the screen whole and the line quiet, and give the title, cursor and echo back', async () => {
    await using run = runInPty(['sh', '-c', 'printf \'\\033]0;earlier\\007\'; exec "$0" "$@"', ...FIXTURE, 'together'], { rows: ROWS });

    // The control: the line turns before it is marked.
    await run.until('⠹ Working');
    expect(run.title()).toBe('own');
    run.write('m');
    await run.until(`${QUIET} Waiting`);
    await expectQuiet(run, []);

    const every = Array.from({ length: ROWS }, (_none, index) => `row ${index + 1} of ${ROWS}`);
    const opened = run.output().length;
    run.write('o');
    await run.until(every.at(-1) ?? '');
    // The rows can show before the end of their frame has arrived.
    await run.untilWritten(FRAME_END, run.output().indexOf(every.at(-1) ?? '', opened));
    expect(run.screen()).toMatchObject({ alternate: true, rows: every });
    expect(run.title()).toBe('own');

    const changed = run.output().length;
    run.write('t');
    await run.untilWritten(codeOf('in the screen'), changed);
    expect(run.title()).toBe('in the screen');
    expect(run.screen()).toMatchObject({ alternate: true, rows: every });
    // The title is all that was written: no row was drawn again or moved.
    expect(run.output().slice(changed)).toBe(codeOf('in the screen'));

    run.write(ENTER);
    await run.until(`${QUIET} Waiting`);
    expect(run.screen().alternate).toBe(false);
    await expectQuiet(run, ['left']);
    expect(run.title()).toBe('in the screen');

    run.write('e');
    await run.until('heard char 65');
    await expectQuiet(run, ['left', 'heard char 65']);

    run.write('c');
    await run.until('closed: ');
    const left = ['left', 'heard char 65', 'before close: echo off', 'Waiting', 'Compiling', 'closed: echo on'];
    // Read while the program still runs: its end would put the title back too.
    expect(run.title()).toBe('earlier');
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });

    run.resize(90, ROWS + 1);
    await expectLeft(run, 0, left);
    expect(run.title()).toBe('earlier');
  });
});
