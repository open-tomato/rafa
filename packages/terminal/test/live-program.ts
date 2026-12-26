/** Runs the scenarios of `fixtures/live-lines.ts`, and reads the rows and the terminal they leave. */
import type { PtyOptions, PtyRun } from './pty.js';

import { join } from 'node:path';

import { expect } from 'bun:test';

import { runInPty } from './pty.js';

/** The command that runs a scenario, but for the scenario's name. */
export const FIXTURE: readonly string[] = [process.execPath, join(import.meta.dir, 'fixtures/live-lines.ts')];

/** Any frame of the spinner. */
export const SPINNER: RegExp = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/;

/** The environment of a run with no spinner, whose screen changes only when the program says something. */
export const STILL: Readonly<Record<string, string>> = { MOTION: 'none' };

/** Starts `scenario` as the program of its terminal, with no shell in between. */
export function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], options);
}

/** The rows of the screen down to the last that holds something, with `*` for whichever frame the spinner shows. */
export function rowsOf(run: PtyRun): string[] {
  return run.screen().rows
    .join('\n')
    .trimEnd()
    .split('\n')
    .map((row) => row.replace(SPINNER, '*'));
}

/** Everything the terminal still holds, scrollback first. */
export function allRowsOf(run: PtyRun): string[] {
  return [...run.screen().scrollback, ...rowsOf(run)];
}

/** Expects of a `stty -a` on the screen that the terminal shows what is typed, by the line, and turns Ctrl+C into a signal. */
export function expectCooked(run: PtyRun): void {
  const settings = allRowsOf(run).flatMap((row) => row.split(/[ ;]+/));
  expect(settings).toEqual(expect.arrayContaining(['echo', 'icanon', 'isig']));
}
