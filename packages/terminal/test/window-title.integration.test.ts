/**
 * The title of the window as a person sees it beside a program, from the one
 * the shell had set to the one there is when the program has gone. Each case
 * runs one scenario of `fixtures/window-title.ts` in a pseudo-terminal, most
 * of them after a shell that sets the title `earlier`.
 */
import type { PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE: readonly string[] = [process.execPath, join(import.meta.dir, 'fixtures/window-title.ts')];

const CTRL_C = '\u0003';
const CTRL_Z = '\u001a';
const HIDE_CURSOR = '\u001b[?25l';
/** What every title starts with, and the save and the restore. */
const TITLE = '\u001b]0;';
const SAVE = '\u001b[22;0t';
const RESTORE = '\u001b[23;0t';

const RUN = 'exec "$0" "$@"';

/** The code that sets `title`. */
function codeOf(title: string): string {
  return `${TITLE}${title}\u0007`;
}

/** Runs `script` in a shell that has set the title `earlier`, where `"$0" "$@"` is the fixture with `scenario`. */
function startIn(script: string, scenario: string, env: Readonly<Record<string, string>> = STILL): PtyRun {
  return runInPty(['sh', '-c', `printf '\\033]0;earlier\\007'; ${script}`, ...FIXTURE, scenario], { env });
}

/** Expects the program to have ended with `code`, and the title the shell had set to be there again, after the program's own. */
async function expectPutBack(run: PtyRun, code: number): Promise<void> {
  expect(await run.exited).toBe(code);
  expect(run.output()).toContain(codeOf('own'));
  expect(run.title()).toBe('earlier');
}

describe('the title of the window', () => {
  it('is set at once, put back for null and on close, and loads no module under src/ink/', async () => {
    await using run = startIn(RUN, 'closes');
    await run.until('one');
    expect(run.title()).toBe('first');

    run.resize(80, 24);
    await run.until('two');
    expect(run.title()).toBe('second');

    run.resize(90, 24);
    await run.until('three');
    expect(run.title()).toBe('earlier');

    run.resize(80, 24);
    await run.until('modules: some of src, 0 of src/ink');
    expect(run.title()).toBe('third');

    // Read while the program still runs: its end would put the title back too.
    run.resize(90, 24);
    await run.until('closed');
    expect(run.title()).toBe('earlier');

    run.resize(80, 24);
    expect(await run.exited).toBe(0);
  });

  it('is left alone by a screen and a question over a live line, and put back at an end without a close', async () => {
    await using run = startIn(RUN, 'covered');
    await run.until('shown');
    expect(run.title()).toBe('own');

    run.resize(80, 24);
    await run.until('Go on?');
    expect(run.title()).toBe('own');
    run.write('y');
    await run.until('Worked');
    expect(run.output().split(TITLE)).toHaveLength(['', 'earlier', 'own'].length);

    run.resize(90, 24);
    await expectPutBack(run, 0);
  });

  it('holds no escape sequence and no newline of the text it is given', async () => {
    await using run = startIn(RUN, 'cleans');
    await run.until('ready');

    expect(run.title()).toBe('one[31m]0;two three2J');
    expect(run.output()).toContain(`${SAVE}${codeOf('one[31m]0;two three2J')}ready`);
  });
});

describe('the title at Ctrl+C', () => {
  it('is put back for a program with no handler, which ends by the signal', async () => {
    await using run = startIn(RUN, 'live');
    await run.until('Working');
    expect(run.title()).toBe('own');

    run.write(CTRL_C);

    await expectPutBack(run, 130);
    expect(run.endedBy()).toBe('SIGINT');
  });

  it('is put back for good by a handler that closes the renderer', async () => {
    await using run = startIn(RUN, 'closesOnInterrupt');
    await run.until('Working');

    run.write(CTRL_C);

    await expectPutBack(run, 130);
    expect(run.endedBy()).toBeNull();
    expect(allRowsOf(run)).toEqual(['Working', 'stopped']);
  });

  it('is set again when the program goes on, as its handler wants it', async () => {
    await using run = startIn(RUN, 'goesOnAfterInterrupt');
    await run.until('Working');
    const from = run.output().length;

    run.write(CTRL_C);
    await run.untilWritten(codeOf('interrupted'), from);

    expect(run.output().slice(from)).toContain(RESTORE);
    expect(run.title()).toBe('interrupted');
  });

  // The terminal raises the signal itself then, and Ink ends the program.
  it.each<readonly [string, string, string]>([
    ['a line is live', 'live', 'Working'],
    ['a screen is open', 'screen', 'shown'],
  ])('is put back with stdin piped while %s', async (_what, scenario, text) => {
    await using run = startIn('echo x | "$0" "$@"', scenario);
    await run.until(text);
    expect(run.title()).toBe('own');

    run.write(CTRL_C);

    await expectPutBack(run, 130);
    expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
  });

  it('stays behind with nothing drawn and no handler, the one end the README names', async () => {
    await using run = startIn(RUN, 'undrawn');
    await run.until('ready');

    run.write(CTRL_C);

    expect(await run.exited).toBe(130);
    expect(run.title()).toBe('own');
  });
});

describe('the title at Ctrl+Z', () => {
  it('is put back while the program is suspended, and set again when it is resumed', async () => {
    await using run = startIn('set -m; "$0" "$@"; echo "st:$?"; read a; fg', 'live');
    await run.until('Working');

    run.write(CTRL_Z);
    await run.until('st:148');
    expect(run.title()).toBe('earlier');

    const from = run.output().length;
    run.write('\r');
    await run.untilWritten(HIDE_CURSOR, from);
    await run.until('Working');
    expect(run.title()).toBe('own');

    run.write(CTRL_C);
    await run.exited;
    expect(run.title()).toBe('earlier');
  });
});

describe('the title at the end of a program that never closed', () => {
  it.each<readonly [string, string, number]>([
    ['throws with nothing drawn', 'throws', 1],
    ['throws while a line is live', 'throwsLive', 1],
    ['leaves a promise rejected', 'rejects', 1],
    ['exits', 'exits', 3],
    ['has nothing left to do', 'ends', 0],
  ])('is put back for one that %s', async (_what, scenario, code) => {
    await using run = startIn(RUN, scenario);

    await expectPutBack(run, code);
  });

  it('is put back for one that throws while a screen is open', async () => {
    await using run = startIn(RUN, 'throwsOnScreen');
    await run.until('shown');
    expect(run.title()).toBe('own');

    run.write('x');

    await expectPutBack(run, 1);
    expect(allRowsOf(run)).toContain('error: boom');
  });
});

describe('the title around lend', () => {
  it('is put back for the child, and is afterwards the one the program wants by then', async () => {
    await using run = startIn(RUN, 'lends');
    await run.until('reading');
    expect(run.title()).toBe('earlier');
    expect(run.output()).not.toContain('later');

    run.write('hi\r');
    await run.until('Working');

    expect(run.title()).toBe('later');
  });

  it('is so with nothing live too', async () => {
    await using run = startIn(RUN, 'lendsUndrawn');
    await run.until('reading');
    expect(run.title()).toBe('earlier');

    run.write('hi\r');
    await run.until('back');

    expect(run.title()).toBe('own');
  });
});

describe('a title for a place that has none, under kind ink', () => {
  /** What the scenario writes until its live line shows, with `kind` set to `ink`. */
  async function writtenWith(env: Readonly<Record<string, string>>, script: string = RUN): Promise<string> {
    await using run = runInPty(['sh', '-c', script, ...FIXTURE, 'live'], { env: { KIND: 'ink', ...env } });
    await run.until('Working');
    run.write(CTRL_C);
    await run.exited;
    return run.output();
  }

  it.each<readonly [string, Readonly<Record<string, string>>]>([
    ['CI=1', { CI: '1' }],
    ['TERM=dumb', { TERM: 'dumb' }],
  ])('is not written with %s, where a live line is drawn all the same', async (_name, env) => {
    const output = await writtenWith(env);

    expect(output).toContain(HIDE_CURSOR);
    for (const code of [TITLE, SAVE, RESTORE]) expect(output).not.toContain(code);
  });

  it('is not written with stdout piped', async () => {
    const output = await writtenWith({}, '"$0" "$@" | cat');

    expect(output).toStartWith('Working\r\n');
    expect(output).not.toContain('\u001b');
  });

  it('control: is written by the same program in a terminal', async () => {
    const output = await writtenWith({});

    for (const code of [codeOf('own'), SAVE, RESTORE]) expect(output).toContain(code);
  });
});
