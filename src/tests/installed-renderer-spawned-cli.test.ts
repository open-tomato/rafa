/**
 * The renderer of an installed rafa, which is its `dist/` alone
 * (`rafa self-update` copies nothing else). The bundles are built into a
 * scratch folder by `scripts/build/bundle.ts`, and `dist/` is copied to a
 * folder with no `node_modules` in reach, where `cli.js config show` runs in
 * a pseudo-terminal over a scratch project and HOME. So what draws there is
 * `dist/terminal/` or nothing. A second copy, with `terminal/` deleted, is
 * the run that has nothing to draw with: the control of every case that
 * expects colour.
 *
 * The bundles are all the build makes here. The prompts and the bundled
 * tier that `bun run build` copies beside them are read by no run below.
 *
 * Every program runs with `--no-install`: with no `node_modules` above it,
 * bun would otherwise look for `@open-tomato/terminal` in the registry.
 *
 * `config show` only prints lines, which the renderer writes without loading
 * Ink, so the last case draws a live line with the copy's own
 * `terminal/index.js`.
 */
import type { PtyRun } from '../../packages/terminal/test/pty.js';

import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { allRowsOf } from '../../packages/terminal/test/live-program.js';
import { runInPty } from '../../packages/terminal/test/pty.js';

import { expectExit } from './cli-capture.js';

// The build alone is several seconds, above bun's 5 s.
setDefaultTimeout(60_000);

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Wide enough that no line of `config show` wraps, the unknown key's warning included. */
const COLUMNS = 1000;

/** What starts every escape sequence, a colour code among them. */
const ESCAPE = '\u001b';

/** The `warn: ` prefix as the renderer paints it: yellow, then the terminal's own colours back. */
const PAINTED_WARN = `${ESCAPE}[33mwarn: ${ESCAPE}[0m`;

/** How the unknown key's warning begins. */
const UNKNOWN_KEY_WARNING = 'warn: rafa config: unknown key "nonesuch" in ';

/** The debug line of a renderer that did not load. */
const NOT_LOADED = 'debug: the terminal renderer did not load; writing plain text';

/**
 * A program beside a copied `dist/` that draws one live line three times
 * over, waits for the terminal to be given another size, and settles it.
 */
const DRAW_PROGRAM = `
import { createRenderer } from './dist/terminal/index.js';

const { stdout, stdin, stderr, env } = process;
const renderer = createRenderer({ kind: 'ink', motion: 'full', stdout, stdin, stderr, env });
const line = (text) => ({ parts: [{ text }] });

/** Shows \`text\` on the live line and ends once it was written. */
async function drawn(text) {
  const write = stdout.write.bind(stdout);
  const written = Promise.withResolvers();
  stdout.write = (...given) => {
    if (String(given[0]).includes(text)) written.resolve();
    return write(...given);
  };
  renderer.live('step', { line: line(text) });
  await written.promise;
  stdout.write = write;
}

const resized = new Promise((resolve) => stdout.once('resize', resolve));
await drawn('Step 1');
await drawn('Step 2');
await drawn('Step 3');
// Neither a live line nor the wait for a resize keeps a program running.
const held = setTimeout(() => {}, 60_000);
await resized;
clearTimeout(held);
renderer.settle('step', line('Stepped'));
await renderer.close();
`;

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-installed-renderer-')));
/** Where the bundles are built. */
const built = join(scratch, 'built', 'dist');
/** The copy of `dist/` alone, as installed. */
const installed = join(scratch, 'installed', 'dist');
/** The same copy with its `terminal/` deleted. */
const stripped = join(scratch, 'stripped', 'dist');
const project = join(scratch, 'project');
const home = join(scratch, 'home');

/** The scratch HOME a run gets, and the scratch folder as its temporary directory. */
function scratchEnv(): Readonly<Record<string, string>> {
  return { TMPDIR: scratch, ...scratchHomeEnv(home) };
}

/** What a `config show` run gets beside `PATH` and `TERM`. */
function envAt(verbosity: 0 | 2): Readonly<Record<string, string>> {
  return { ...scratchEnv(), RAFA_VERBOSITY: String(verbosity) };
}

/** The command line that runs `config show` with the `cli.js` of `dist`. */
function configShow(dist: string): string[] {
  return [process.execPath, '--no-install', join(dist, 'cli.js'), 'config', 'show'];
}

/** Runs `command` to its end with both streams piped, throwing unless it exits 0. */
function piped(command: readonly string[], cwd: string, env: Readonly<Record<string, string | undefined>>): { readonly stdout: string; readonly stderr: string } {
  const run = Bun.spawnSync([...command], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  const captured = { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
  expectExit(captured, 0);
  return captured;
}

/** `config show` of `dist` with no terminal, in an environment as small as a pseudo-terminal run's. */
function pipedShow(dist: string, verbosity: 0 | 2): { readonly stdout: string; readonly stderr: string } {
  return piped(configShow(dist), project, { PATH: process.env.PATH, TERM: 'xterm-256color', ...envAt(verbosity) });
}

/** The lines `config show` of `dist` writes to a pipe, which hold the words a terminal should show. */
function pipedRows(dist: string, verbosity: 0 | 2): string[] {
  return pipedShow(dist, verbosity).stdout.trimEnd().split('\n');
}

/** Runs `config show` of `dist` in a pseudo-terminal to its end, throwing unless it exits 0. */
async function shownShow(dist: string, verbosity: 0 | 2): Promise<PtyRun> {
  // `runInPty` takes no working directory, so a shell moves to the project first.
  const run = runInPty(['sh', '-c', 'cd "$1" && shift && exec "$@"', 'sh', project, ...configShow(dist)], {
    columns: COLUMNS,
    env: envAt(verbosity),
  });
  expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);
  return run;
}

/** The debug lines of `rows` that name the renderer. */
function rendererDebugLines(rows: readonly string[]): string[] {
  return rows.filter((row) => row.startsWith('debug: ') && row.includes('renderer'));
}

beforeAll(() => {
  piped([process.execPath, 'scripts/build/bundle.ts', '--out', built], ROOT, process.env);
  cpSync(built, installed, { recursive: true });
  cpSync(installed, stripped, { recursive: true });
  rmSync(join(stripped, 'terminal'), { recursive: true });

  mkdirSync(join(project, '.rafa'), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(project, '.rafa', 'config.yaml'), 'version: 1\noutput:\n  renderer: ink\nnonesuch: 1\n', 'utf8');
  piped(['git', 'init', '--quiet'], project, { ...process.env, ...scratchEnv() });
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('a copy of dist/ alone', () => {
  it('has no node_modules in reach, and only one copy has a renderer', () => {
    const reach: string[] = [];
    for (let dir = installed; dir !== dirname(dir); dir = dirname(dir)) {
      reach.push(join(dir, 'node_modules'));
    }

    expect(reach.filter((dir) => existsSync(dir))).toEqual([]);
    expect(existsSync(join(installed, 'terminal', 'index.js'))).toBe(true);
    expect(existsSync(join(stripped, 'terminal'))).toBe(false);
  });

  it('draws config show on a terminal with its own renderer', async () => {
    const expected = pipedRows(installed, 2);

    await using run = await shownShow(installed, 2);
    const rows = allRowsOf(run);

    expect(rows).toEqual(expected);
    expect(rows).toEqual(expect.arrayContaining(['version: 1', '  renderer: "ink"']));
    expect(rows.filter((row) => row.startsWith(UNKNOWN_KEY_WARNING))).toHaveLength(1);
    expect(run.output()).toContain(PAINTED_WARN);
    expect(rendererDebugLines(rows)).toEqual([]);
  });

  it('writes plain text and one debug line about the renderer once terminal/ is gone', async () => {
    const expected = pipedRows(stripped, 2);

    await using run = await shownShow(stripped, 2);
    const rows = allRowsOf(run);

    expect(rendererDebugLines(rows)).toEqual([NOT_LOADED]);
    expect(rows.filter((row) => row !== NOT_LOADED)).toEqual(expected);
    expect(expected).toContain('  renderer: "ink"');
    expect(run.output()).not.toContain(ESCAPE);
  });

  it('writes no debug line about it at verbosity 0', async () => {
    const expected = pipedRows(stripped, 0);

    await using run = await shownShow(stripped, 0);
    const rows = allRowsOf(run);

    expect(rows).toEqual(expected);
    expect(rows.filter((row) => row.startsWith(UNKNOWN_KEY_WARNING))).toHaveLength(1);
    expect(rows.filter((row) => row.startsWith('debug: '))).toEqual([]);
    expect(run.output()).not.toContain(ESCAPE);
  });

  it('writes no colour code on either stream when piped', () => {
    const { stdout, stderr } = pipedShow(installed, 2);

    expect(stdout).toContain(UNKNOWN_KEY_WARNING);
    expect(rendererDebugLines(stdout.split('\n'))).toEqual([]);
    expect(stdout).not.toContain(ESCAPE);
    expect(stderr).not.toContain(ESCAPE);
  });

  it('redraws a live line in place and settles it, with the Ink it carries', async () => {
    const program = join(dirname(installed), 'draw.mjs');
    writeFileSync(program, DRAW_PROGRAM, 'utf8');

    await using run = runInPty([process.execPath, '--no-install', program], { env: scratchEnv() });
    await run.until('Step 3');

    // The spinner and the one row are Ink's: `allRowsOf` shows its frame as `*`.
    expect(allRowsOf(run)).toEqual(['* Step 3']);
    expect(run.output()).toContain('Step 1');
    expect(run.output()).toContain('Step 2');

    run.resize(80, 24);
    expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);

    expect(allRowsOf(run)).toEqual(['Stepped']);
    expect(run.screen().cursorShown).toBe(true);
  });
});
