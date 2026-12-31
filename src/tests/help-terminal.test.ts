/**
 * Help as a person at a terminal reads it, and as a pipe does, over the
 * pieces rafa runs with: `dispatch`, the core registry, `openTerminal` and
 * the renderer of `packages/terminal/src/`.
 *
 * The renderer is loaded from its source through the opener's `load` seam,
 * so no case needs a built `@open-tomato/terminal`: `loadTerminal` is
 * pointed at the source entry. A static import of it would bring its `.tsx`
 * files into a type check that sets no `--jsx`. It draws into a
 * stand-in stream that says it is a terminal of a given width. A terminal
 * that stayed plain would write the snapshot too, so every drawn case also
 * holds the escape codes and the one load of the renderer.
 *
 * The spawned cases run `bun src/rafa.ts --help` with `stdout` piped.
 */
import type { OutputStream } from '@open-tomato/rafa/core/output';

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'bun:test';

import { loadConfig } from '@open-tomato/rafa/core/config/load';
import { resolveScope } from '@open-tomato/rafa/project/scope';

import { dispatch } from '../cli/dispatch.js';
import { renderHelp, renderHelpLines } from '../cli/help.js';
import { loadTerminal } from '../cli/render/load-terminal.js';
import { openTerminal } from '../cli/render/open-terminal.js';
import { CORE_REGISTRY } from '../commands/index.js';

import { expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

/** The renderer's source entry, where `loadTerminal` is pointed. It has no second place to look. */
const TERMINAL_SOURCE = { bundled: new URL('../../packages/terminal/src/index.ts', import.meta.url), specifier: '' };

/** Where the frozen snapshots live. */
const SNAPSHOT_DIR = fileURLToPath(new URL('../cli/testdata/help/', import.meta.url));

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-help-terminal-')));
const HOME = join(tempBase, 'home');
const OUTSIDE = join(tempBase, 'outside');

for (const dir of [HOME, OUTSIDE]) mkdirSync(dir);

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The text of the snapshot file `name`. */
function snapshot(name: string): string {
  return readFileSync(join(SNAPSHOT_DIR, name), 'utf8');
}

/** Each help the cases read: the words typed, and the file that froze its text. */
const HELPS: readonly (readonly [typed: string, file: string])[] = [
  ['--help', 'rafa.txt'],
  ['loop --help', 'rafa-loop.txt'],
  ['loop start --help', 'rafa-loop-start.txt'],
];

const WIDTHS: readonly number[] = [80, 60];

/** A stand-in terminal stream, which keeps what is written to it. */
function terminalStream(columns: number): OutputStream & { readonly isTTY: true; readonly text: () => string } {
  const chunks: string[] = [];
  const stream = { isTTY: true as const, columns, rows: 24, write: (chunk: string) => chunks.push(chunk) > 0 };
  return { ...stream, text: () => chunks.join('') };
}

/** What one help drawn on the stand-in terminal left. */
interface Drawn {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  /** How many times the opener loaded the renderer. */
  readonly loads: number;
}

/** Dispatches the words of `typed` at a terminal `columns` wide, outside any project, under `env`. */
async function draw(typed: string, columns: number, env: Readonly<Record<string, string>> = {}): Promise<Drawn> {
  const stdout = terminalStream(columns);
  const stderr = terminalStream(columns);
  let loads = 0;
  const load: typeof loadTerminal = async () => {
    loads += 1;
    return loadTerminal(TERMINAL_SOURCE);
  };
  const { exitCode } = await dispatch(typed.split(' '), {
    registry: CORE_REGISTRY,
    env: { TERM: 'xterm-256color', ...env },
    stdout,
    stderr,
    now: () => new Date('2026-12-31T12:00:00.000Z'),
    cwd: OUTSIDE,
    home: HOME,
    renderHelp,
    renderHelpLines,
    openTerminal: async (input) => openTerminal(input, { load, stdin: { isTTY: false } as NodeJS.ReadStream }),
  });
  return { exitCode, stdout: stdout.text(), stderr: stderr.text(), loads };
}

/**
 * The words of `text` that carry the SGR code `code`, each run as it was
 * painted. The renderer closes every run with the reset sequence.
 */
function painted(text: string, code: number): readonly string[] {
  return text.split(`\u001b[${code}m`).slice(1)
    .map((rest) => rest.slice(0, rest.indexOf('\u001b[0m')));
}

/** The SGR codes the renderer gives a heading and a command. */
const TITLE_CODE = 1;
const COMMAND_CODE = 92;

/** The row of `text` that holds `words` once its escape codes are stripped, with its codes. */
function rowOf(text: string, words: string): string {
  const row = text.split('\n').find((one) => Bun.stripANSI(one).includes(words));
  if (row === undefined) throw new Error(`no row holds ${words}`);
  return row;
}

describe('help drawn by the terminal renderer', () => {
  describe.each(WIDTHS)('at %i columns', (columns) => {
    it.each(HELPS)('writes every row of rafa %s whole, as %s holds it', async (typed, file) => {
      const { exitCode, stdout, stderr, loads } = await draw(typed, columns);

      expect({ exitCode, stderr, loads }).toEqual({ exitCode: 0, stderr: '', loads: 1 });
      // The control: the text was painted, so it is not the plain fallback.
      expect(stdout).toContain('\u001b[');
      expect(Bun.stripANSI(stdout)).toBe(snapshot(file));
    });
  });

  it.each<[typed: string, heading: string, command: string, commandRow: string, summary: string]>([
    ['--help', 'Subjects', 'loop', '  loop  ', 'start a plan; stop, pause, resume'],
    ['loop --help', 'Actions', 'pause', '  pause  ', 'pause a running session once the task it is running ends'],
    ['loop start --help', 'See also', 'rafa loop stop', 'rafa loop stop, rafa loop pause', ''],
  ])('colours the headings and commands of rafa %s and no summary', async (typed, heading, command, commandRow, summary) => {
    const { stdout } = await draw(typed, 80);

    expect(painted(stdout, TITLE_CODE)).toContain(heading);
    expect(painted(stdout, COMMAND_CODE)).toContain(command);
    expect(rowOf(stdout, commandRow)).toContain(`\u001b[${COMMAND_CODE}m`);
    if (summary === '') return;
    // The summary follows its command on the row, after the codes are closed, and holds none.
    const row = rowOf(stdout, summary);
    expect(row.slice(row.lastIndexOf('\u001b[0m') + '\u001b[0m'.length)).toContain(summary);
  });

  it('colours no summary of the actions of a subject', async () => {
    const { stdout } = await draw('loop --help', 80);
    const actions = CORE_REGISTRY.commands().filter((command) => command.subject === 'loop');

    // The control: there are summaries to read.
    expect(actions.length).toBeGreaterThan(1);
    const coloured = [...painted(stdout, TITLE_CODE), ...painted(stdout, COMMAND_CODE)].join('\n');
    const plain = Bun.stripANSI(stdout);
    for (const { summary } of actions) {
      const opening = summary.slice(0, 30);
      expect(plain).toContain(opening);
      expect(coloured).not.toContain(opening);
    }
  });

  it('writes no code with colour off, and the same text', async () => {
    const { stdout, loads } = await draw('--help', 80, { NO_COLOR: '1' });

    expect(loads).toBe(1);
    expect(stdout).toBe(snapshot('rafa.txt'));
  });
});

describe('rafa --help into a pipe', () => {
  const SPANISH = 'output:\n  language: es\n';

  it('writes the root snapshot byte for byte in a project set to es', async () => {
    const scratch = plantScratchRepo(tempBase, { project: false });
    plantProjectConfig(scratch.repo, SPANISH);
    const scope = resolveScope(scratch.repo, { home: scratch.home });
    if (!scope.found) throw new Error(`no project was found: ${scope.hint}`);
    // The control: the config is one that loads, and sets the language.
    expect((await loadConfig(scope, {}, () => undefined)).config.outputLanguage).toBe('es');

    const run = runRafa(scratch, scratch.repo, ['--help']);

    expectExit(run, 0, scratch);
    expect(Buffer.from(run.stdout)).toEqual(readFileSync(join(SNAPSHOT_DIR, 'rafa.txt')));
  });

  it('writes the root snapshot byte for byte outside any project', () => {
    const scratch = plantScratchRepo(tempBase, { project: false });
    // The control: nothing above the directory is a project.
    expect(resolveScope(scratch.repo, { home: scratch.home }).found).toBe(false);

    const run = runRafa(scratch, scratch.repo, ['--help']);

    expectExit(run, 0, scratch);
    expect(Buffer.from(run.stdout)).toEqual(readFileSync(join(SNAPSHOT_DIR, 'rafa.txt')));
  });
});
