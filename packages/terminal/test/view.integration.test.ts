/**
 * Views as a person at a terminal sees them: each case runs one scenario of
 * `fixtures/views.ts` in a pseudo-terminal, whose screens are drawn by Ink
 * elements of the program and opened with `viewScreen` of the `/ink` entry.
 * An interrupt reaches a whole process group, so no program here runs
 * outside one.
 */
import type { PtyOptions, PtyRun } from './pty.js';

import { join } from 'node:path';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import { STILL, allRowsOf, expectLeft, printed } from './live-program.js';
import { runInPty } from './pty.js';

setDefaultTimeout(30_000);

const FIXTURE = [process.execPath, join(import.meta.dir, 'fixtures/views.ts')];

const ENTER = '\r';
const ROWS = 24;

function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], { ...options, env: { ...STILL, ...options.env } });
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
