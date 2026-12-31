/**
 * The sample, `sample/main.ts`, as a person at a terminal uses it, from its
 * live line to the window and back. It runs from the source, and once more
 * from a copy that holds only what somebody who installed the package has:
 * there its imports go through the published `exports` to the built files.
 *
 * The shell it starts reads the same terminal, so it runs in a pseudo-terminal
 * alone.
 */
import type { PtyRun } from './pty.js';

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { build } from '../scripts/build.js';

import { allRowsOf, expectLeft } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(60_000);

const PACKAGE_DIR = resolve(import.meta.dir, '..');
const SAMPLE = 'sample/main.ts';

const ROWS = 24;
const TAB = '\t';
const ENTER = '\r';
/** The frame a quiet line keeps. */
const QUIET_FRAME = '⠋';
const LISTENING = 'Listening: + opens the window, q ends';
const QUIET = 'No key for';
/** What the shell of `s` shows when it reads: one of our own, since each `sh` has another. */
const PROMPT = 'lent>';

/** Starts the sample in `dir` by `args`, after a shell that has set the title `earlier`. */
function start(dir: string, args: readonly string[]): PtyRun {
  const script = 'cd "$0" && printf \'\\033]0;earlier\\007\' && export PS1="$1" && shift && exec "$@"';
  return runInPty(['sh', '-c', script, dir, PROMPT, process.execPath, ...args], { rows: ROWS });
}

/** Every frame of the spinner written in front of `words` after the first `from` characters, each once. */
function framesBefore(run: PtyRun, words: string, from: number): string[] {
  const written = run.output().slice(from)
    .matchAll(new RegExp(`([⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏])(?:\\u001b\\[[\\d;]*m| )*${words}`, 'g'));
  return [...new Set([...written].map(([, frame = '']) => frame))];
}

/** Waits until the live line has turned, twice, so no single frame of it passes for a spinner. */
async function expectTurning(run: PtyRun): Promise<void> {
  await run.until(`⠹ ${LISTENING}`);
  await run.until(`⠼ ${LISTENING}`);
}

/** The whole window of the sample, with the focus on `Keys` or on `Window`. */
function windowRows(focus: 'Keys' | 'Window', columns: number, rows: number): string[] {
  const inside = columns / 2 - 2;
  const both = (left: string, right: string): string => `│${left.padEnd(inside)}││${right.padEnd(inside)}│`;
  const heading = (name: string): string => `${name === focus
    ? '›'
    : ' '} ${name}`;
  const edge = '─'.repeat(inside);
  const content = [
    both(heading('Keys'), heading('Window')),
    both('  Tab moves the focus', `  ${columns} columns`),
    both('  s starts a shell', `  ${rows} rows`),
    both('  q leaves', ''),
  ];
  const blank = Array.from({ length: rows - content.length - 3 }, () => both('', ''));
  return ['Sample', `╭${edge}╮╭${edge}╮`, ...content, ...blank, `╰${edge}╯╰${edge}╯`];
}

/** Waits for the whole window and nothing else on the screen. */
async function expectWindow(run: PtyRun, focus: 'Keys' | 'Window', columns: number = 90, rows: number = ROWS): Promise<void> {
  const all = windowRows(focus, columns, rows);
  await run.until(all.join('\n'));
  expect(run.screen()).toMatchObject({ alternate: true, cursorShown: false, rows: all });
}

/** Takes the sample through all it does, up to its end. */
async function drive(run: PtyRun): Promise<void> {
  await expectTurning(run);
  expect(run.title()).toBe('Terminal sample');

  // With no key it goes quiet by itself, and stands still while its words count on.
  await run.until(QUIET);
  const quiet = run.output().length;
  await run.until(`${QUIET} 7 s`);
  expect(framesBefore(run, QUIET, 0)).toEqual([QUIET_FRAME]);
  expect(framesBefore(run, LISTENING, quiet)).toEqual([]);
  run.write('x');
  await expectTurning(run);

  run.write('+');
  await expectWindow(run, 'Keys');
  expect(run.title()).toBe('Terminal sample');
  run.write(TAB);
  await expectWindow(run, 'Window');
  run.write(TAB);
  await expectWindow(run, 'Keys');
  run.write(TAB);
  await expectWindow(run, 'Window');

  run.write('s');
  await run.until(PROMPT);
  // Of these words, only the shell's answer holds the number.
  run.write(`echo "in the $((40 + 2))nd shell"${ENTER}`);
  await run.until('in the 42nd shell');
  expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
  expect(run.title()).toBe('earlier');
  run.write(`exit${ENTER}`);
  await expectWindow(run, 'Window');
  expect(run.title()).toBe('Terminal sample');

  run.resize(60, 12);
  await expectWindow(run, 'Window', 60, 12);
  run.resize(100, 30);
  await expectWindow(run, 'Window', 100, 30);

  run.write('q');
  await run.until('Left the window\n');
  await expectTurning(run);
  expect(run.screen().alternate).toBe(false);
  expect(allRowsOf(run).filter((row) => row === 'Left the window')).toHaveLength(1);
  expect(allRowsOf(run).at(-1)).toEndWith(LISTENING);

  run.write('q');
  expect(await run.exited).toBe(0);
  expect(run.endedBy()).toBeNull();
  expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
  expect(allRowsOf(run).slice(-2)).toEqual(['Left the window', 'Done']);
  expect(run.title()).toBe('earlier');
}

describe('the sample, run from the source', () => {
  it('does all it says, from its title to the one that was there before', async () => {
    await using run = start(PACKAGE_DIR, ['--conditions=source', SAMPLE]);

    await drive(run);
  });

  it('leaves one line and Done when nothing was run in a shell', async () => {
    await using run = start(PACKAGE_DIR, ['--conditions=source', SAMPLE]);
    await run.until(LISTENING);
    run.write('+');
    await expectWindow(run, 'Keys');
    run.write('q');
    await run.until(LISTENING);
    run.write('q');

    await expectLeft(run, 0, ['Left the window', 'Done']);
  });

  it('keeps the name of each panel in a window too narrow for its rows', async () => {
    await using run = start(PACKAGE_DIR, ['--conditions=source', SAMPLE]);
    await run.until(LISTENING);
    run.write('+');
    await expectWindow(run, 'Keys');

    run.resize(30, 8);
    await run.until([
      'Sample',
      '╭─────────────╮╭─────────────╮',
      '│› Keys       ││  Window     │',
      '│  Tab moves …││  30 columns │',
      '│  s starts a…││  8 rows     │',
      '│  q leaves   ││             │',
      '│             ││             │',
      '╰─────────────╯╰─────────────╯',
    ].join('\n'));
    run.resize(90, ROWS);
    await expectWindow(run, 'Keys');
  });
});

describe('the sample, run from a copy of what is published', () => {
  let scratch = '';
  let copy = '';

  beforeAll(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'terminal-sample-')));
    copy = join(scratch, 'copy');
    const built = join(scratch, 'built');
    build(built);
    mkdirSync(copy);
    cpSync(built, join(copy, 'dist'), { recursive: true });
    for (const name of ['package.json', 'sample']) {
      cpSync(join(PACKAGE_DIR, name), join(copy, name), { recursive: true });
    }
  });

  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it('does the same with the built files, and no node_modules in reach', async () => {
    const reach: string[] = [];
    for (let dir = copy; dir !== dirname(dir); dir = dirname(dir)) {
      reach.push(join(dir, 'node_modules'));
    }
    expect(reach.filter((dir) => existsSync(dir))).toEqual([]);
    expect(readdirSync(copy).sort()).toEqual(['dist', 'package.json', 'sample']);

    // bun would fetch a package it does not find, but for `--no-install`.
    await using run = start(copy, ['--no-install', SAMPLE]);

    await drive(run);
  });

  it('control: without its dist/ the copy finds no package to run on', async () => {
    const bare = join(scratch, 'bare');
    for (const name of ['package.json', 'sample']) {
      cpSync(join(copy, name), join(bare, name), { recursive: true });
    }

    await using run = start(bare, ['--no-install', SAMPLE]);

    expect(await run.exited).toBe(1);
    expect(run.output()).toContain('@open-tomato/terminal');
  });
});
