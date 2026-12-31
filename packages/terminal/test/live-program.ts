/** Runs the scenarios of `fixtures/live-lines.ts`, and reads the rows and the terminal that those of any fixture leave. */
import type { PtyOptions, PtyRun } from './pty.js';

import { join } from 'node:path';

import { expect } from 'bun:test';

import { runInPty } from './pty.js';

/** The command that runs a scenario, but for the scenario's name. */
export const FIXTURE: readonly string[] = [process.execPath, join(import.meta.dir, 'fixtures/live-lines.ts')];

/** Any frame of the spinner. */
export const SPINNER: RegExp = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/;

/** What Ink writes behind each frame. */
const FRAME_END = '\u001b[?2026l';

/** The environment of a run with no spinner, whose screen changes only when the program says something. */
export const STILL: Readonly<Record<string, string>> = { MOTION: 'none' };

/** Starts `scenario` as the program of its terminal, with no shell in between. */
export function start(scenario: string, options: PtyOptions = {}): PtyRun {
  return runInPty([...FIXTURE, scenario], options);
}

/** Waits for two more frames of a spinner, by when the program has read all that was typed before. */
export async function twoMoreFrames(run: PtyRun): Promise<void> {
  await run.untilWritten(FRAME_END, run.output().length);
  await run.untilWritten(FRAME_END, run.output().length);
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

/** The lines a scenario prints before it draws anything. */
export function printed(count: number): string[] {
  return Array.from({ length: count }, (_none, index) => `printed ${index + 1}`);
}

/** `rows`, with blank ones below up to the height of the window. */
export function filled(rows: readonly string[], height: number): string[] {
  return [...rows, ...Array.from({ length: height - rows.length }, () => '')];
}

/**
 * Waits until the screen shows `rows` one below the other, and compares all
 * there is with them. For a program that keeps still, and for rows that are
 * written in more than one piece: a line that stays, and then the live ones.
 */
export async function expectStill(run: PtyRun, rows: readonly string[]): Promise<void> {
  await run.until(rows.join('\n'));
  expect(allRowsOf(run)).toEqual([...rows]);
}

/** Expects the program to have ended with `code`, the cursor back, and nothing but `rows` on the main screen. */
export async function expectLeft(run: PtyRun, code: number, rows: readonly string[]): Promise<void> {
  expect(await run.exited).toBe(code);
  expect(run.screen()).toMatchObject({ alternate: false, cursorShown: true });
  expect(allRowsOf(run)).toEqual([...rows]);
}

/** Expects of a `stty -a` on the screen that the terminal shows what is typed, by the line, and turns Ctrl+C into a signal. */
export function expectCooked(run: PtyRun): void {
  const settings = allRowsOf(run).flatMap((row) => row.split(/[ ;]+/));
  expect(settings).toEqual(expect.arrayContaining(['echo', 'icanon', 'isig']));
}
