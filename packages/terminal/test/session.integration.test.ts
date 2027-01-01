/**
 * A whole run, not one member at a time: `fixtures/session.ts` works through
 * two tasks with two live lines, a child's text echoed in split pieces, a
 * lent terminal and a printed line. In a terminal each case compares all that
 * is left when it has ended, the rows and the scrollback apart. With `stdout`
 * piped it compares every byte.
 */
import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { SPINNER } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

/** What the fixture is stopped after when it never ends. */
const FIXTURE_LIMIT_MS = 15_000;
const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/session.ts')];

/** The child's coloured line, which reaches the terminal and the pipe with its codes as they came. */
const COLOURED = '\u001b[32mok\u001b[0m linked';

/** Every row a terminal keeps of the run: no live line, and no copy of one. */
const KEPT = [
  'resolving dependencies',
  'fetched 12 packages',
  'ok linked',
  'building the package',
  'built 3 files',
  'Installed and built',
  'reviewer: reading the diff',
  'reviewer: no findings',
  'Committed a1b2c3d',
  'Reviewed and committed',
  'Run done: 2 tasks',
];

/**
 * The same run appended to a pipe: each change of a live line's words is a row
 * of its own, and one that comes while the child is in the middle of a row
 * ends that row first.
 */
const PIPED = [
  'Run: 0 of 2 tasks done',
  'Installing the packages',
  'resolving dependencies',
  'fetched 12 packages',
  COLOURED,
  'building ',
  'Building the package',
  'the package',
  'built 3 files',
  'Installed and built',
  'Run: 1 of 2 tasks done',
  'Reviewing the change',
  'reviewer: reading the diff',
  'reviewer: no findings',
  'Committing the change',
  'Committed a1b2c3d',
  'Reviewed and committed',
  'Run done: 2 tasks',
];

/** The blank rows of a screen below what was written. */
function blankRows(count: number): string[] {
  return Array.from({ length: count }, () => '');
}

describe('a run of tasks in a terminal', () => {
  // The cursor keeps the row below the last line, so eight rows show seven.
  it.each([
    { height: 24, scrollback: [], rows: [...KEPT, ...blankRows(24 - KEPT.length)] },
    { height: 8, scrollback: KEPT.slice(0, -7), rows: [...KEPT.slice(-7), ...blankRows(1)] },
  ])('leaves its kept lines and no live one in $height rows', async ({ height, scrollback, rows }) => {
    await using run = runInPty(FIXTURE, { rows: height });
    await run.until('Run done: 2 tasks');

    expect(await run.exited).toBe(0);
    expect(run.screen()).toEqual({ alternate: false, cursorShown: true, rows, scrollback });
    // It was drawn, and not only printed: else there was no live line to lose.
    expect(run.output()).toMatch(SPINNER);
    expect(run.output()).toContain(COLOURED);
    // The lent line came back below the child's text, before anything changed
    // it: the screen at the end cannot tell.
    expect(run.output().slice(run.output().indexOf('reviewer: no findings'))).toContain('Reviewing the change');
  });
});

describe('a run of tasks with stdout piped', () => {
  it('appends every row, with no escape sequence but the child\'s own', async () => {
    // The plain renderer raises no signal, so the program may share the
    // runner's group. No CI and no dumb TERM: the pipe alone makes it plain.
    await using child = Bun.spawn(FIXTURE, {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        TERM: 'xterm-256color',
      },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: FIXTURE_LIMIT_MS,
    });
    const [output, errors, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);

    expect(errors).toBe('');
    expect(code).toBe(0);
    expect(output).toBe(PIPED.map((row) => `${row}\n`).join(''));
  });
});
