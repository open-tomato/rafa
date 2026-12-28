/**
 * The board's progress on a drawn terminal, seen as a person sees it: the
 * bundles are built into a scratch folder by `scripts/build/bundle.ts`, and
 * the built `rafa board sync` runs from there in a pseudo-terminal, with a
 * stand-in `gh` on its PATH.
 *
 * The stand-in is the one of `./project-stand-in-spawn.ts`, behind a shell
 * gate. The gate counts the field writes and the adds, and holds the calls a
 * case names until the case releases them, so the screen is read while a
 * phase runs. It can also refuse the first field write as a network
 * timeout, which rafa retries.
 *
 * The phases are timed by the system clock, so their elapsed times are
 * masked. `progressSeconds` is at its least, 1 s, and the wait before the
 * retry is 1 s too, so the write that succeeds after it has a progress line.
 *
 * No case reaches GitHub.
 */
import type { ScratchRepo } from './cli-capture.js';
import type { PtyRun } from '../../packages/terminal/test/pty.js';

import { chmodSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';

import { scratchHomeEnv } from '@open-tomato/rafa/tests/scratch-home-env';

import { allRowsOf } from '../../packages/terminal/test/live-program.js';
import { runInPty } from '../../packages/terminal/test/pty.js';
import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { expectExit, plantProjectConfig, plantScratchRepo } from './cli-capture.js';
import { plantStandInGh } from './project-stand-in-spawn.js';

// The build and a whole sync whose every `gh` call is a process, both far above bun's 5 s.
setDefaultTimeout(90_000);

/** How long a run gets to reach a held call. */
const HELD_WAIT_MS = 30_000;

/** The checkout root, two folders above this file's. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Wide enough that no line of a run wraps. */
const COLUMNS = 1000;

/** The first pass's 12 changes go in three writes: 5, 5 and 2. */
const CONFIG = [
  'tracker:',
  '  default: local',
  'board:',
  '  project:',
  '    number: 6',
  '    progressSeconds: 1',
  '    retryWaitSeconds: 1',
  '    writeBatchSize: 5',
  '    writePauseMs: 0',
  '',
].join('\n');

/** The line of the one retry, above the row of the phase it falls in. */
const RETRY_LINE = 'retrying w0 (1 of 3): operation timed out';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-board-progress-')));
/** Where the bundles are built. */
const built = join(scratch, 'built', 'dist');

/** A project with a stand-in `gh`, and the gate's two controls. */
interface World {
  readonly repo: ScratchRepo;
  /** Lets the held call `call` go on: `write-<n>` or `add-<n>`, counted from 1. */
  readonly release: (call: string) => void;
}

/** What the gate in front of the stand-in does. */
interface Gate {
  /** The calls held until released. */
  readonly held: readonly string[];
  /** Whether the first field write fails as a network timeout. */
  readonly timesOut: boolean;
}

/** The shell lines counting a call of `kind` and holding it when the case asked. A held one gives up after a minute. */
function countedCall(dir: string, kind: 'write' | 'add'): string[] {
  return [
    `    n=$(($(cat '${dir}/${kind}s' 2>/dev/null || echo 0) + 1))`,
    `    echo "$n" > '${dir}/${kind}s'`,
    '    tries=0',
    `    while [ -e "${dir}/held-${kind}-$n" ] && [ "$tries" -lt 1200 ]; do sleep 0.05; tries=$((tries + 1)); done`,
  ];
}

/** Plants a project whose `gh` is the stand-in behind `gate`, and a HOME with both notices dismissed. */
function plantWorld({ held, timesOut }: Gate): World {
  const repo = plantScratchRepo(scratch);
  plantProjectConfig(repo.repo, CONFIG);
  writeDismissed(repo.home, NOTICE_IDS);
  plantStandInGh(repo);

  const dir = dirname(repo.repo);
  for (const call of held) writeFileSync(join(dir, `held-${call}`), '', 'utf8');
  const gh = join(repo.bin, 'gh');
  const standIn = join(dir, 'gh-stand-in');
  renameSync(gh, standIn);
  writeFileSync(gh, [
    '#!/bin/sh',
    'case "$*" in',
    '  *updateProjectV2ItemFieldValue*|*clearProjectV2ItemFieldValue*)',
    ...countedCall(dir, 'write'),
    ...timesOut
      ? ['    if [ "$n" -eq 1 ]; then echo \'read: operation timed out\' >&2; exit 1; fi']
      : [],
    '    ;;',
    '  *addProjectV2ItemById*)',
    ...countedCall(dir, 'add'),
    '    ;;',
    'esac',
    `exec '${standIn}' "$@"`,
    '',
  ].join('\n'), 'utf8');
  chmodSync(gh, 0o755);

  return { repo, release: (call) => rmSync(join(dir, `held-${call}`)) };
}

/** Starts the built `rafa board sync` in `world`, in a terminal of its own. */
function startSync({ repo }: World): PtyRun {
  if (Bun.which('gh', { PATH: repo.path }) !== join(repo.bin, 'gh')) {
    throw new Error('gh does not resolve to the stand-in');
  }
  const command = [process.execPath, '--no-install', join(built, 'cli.js'), 'board', 'sync'];
  return runInPty(['sh', '-c', 'cd "$1" && shift && exec "$@"', 'sh', repo.repo, ...command], {
    columns: COLUMNS,
    env: {
      RAFA_TEST: '1',
      TMPDIR: scratch,
      ...scratchHomeEnv(repo.home),
      GIT_CONFIG_NOSYSTEM: '1',
      PATH: repo.path,
    },
  });
}

/** Every row the terminal holds, each elapsed time as `<time>`. */
function rowsNow(run: PtyRun): string[] {
  return allRowsOf(run).map((row) => row.replace(/, (?:\d+h )?(?:\d+m )?\d+s$/u, ', <time>'));
}

beforeAll(() => {
  const build = Bun.spawnSync([process.execPath, 'scripts/build/bundle.ts', '--out', built], {
    cwd: ROOT,
    env: process.env,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  expectExit({ exitCode: build.exitCode, stdout: build.stdout.toString(), stderr: build.stderr.toString() }, 0);
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('a phase of rafa board sync on a terminal', () => {
  it('is one row that each line redraws, below a retry line, and then one settled line', async () => {
    const world = plantWorld({ held: ['write-1', 'write-3', 'add-1'], timesOut: true });
    await using run = startSync(world);
    const facts = 'reading facts: 5/5, 0 refused, <time>';

    // The first write is held, so the phase has said its start line alone.
    await run.until('writing fields: 12', HELD_WAIT_MS);
    expect(rowsNow(run)).toEqual([facts, '* writing fields: 12']);

    // It times out, is sent again, and the second write is held.
    world.release('write-1');
    await run.until('writing fields: 5/12', HELD_WAIT_MS);
    expect(rowsNow(run)).toEqual([facts, RETRY_LINE, '* writing fields: 5/12, <time>']);
    // The row was drawn with its old words before it was drawn with these.
    expect(run.output()).toContain('writing fields: 12');

    // The adds are held, so the screen keeps what the writes left.
    world.release('write-3');
    await run.until('adding issues: 2', HELD_WAIT_MS);
    expect(rowsNow(run).slice(0, -1)).toEqual([facts, RETRY_LINE, 'writing fields: 12/12, 0 refused, <time>']);

    world.release('add-1');
    expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);
  });

  it('is followed by a row of its own for the next phase, which settles below it', async () => {
    const world = plantWorld({ held: ['add-1'], timesOut: false });
    await using run = startSync(world);
    const settled = ['reading facts: 5/5, 0 refused, <time>', 'writing fields: 12/12, 0 refused, <time>'];

    await run.until('adding issues: 2', HELD_WAIT_MS);
    expect(rowsNow(run)).toEqual([...settled, '* adding issues: 2']);

    world.release('add-1');
    expectExit({ exitCode: await run.exited, stdout: run.output(), stderr: '' }, 0);
    const rows = rowsNow(run);

    expect(rows.slice(0, 3)).toEqual([...settled, 'adding issues: 2/2, 0 refused, <time>']);
    // Every phase of the run, the second pass's two included, left its end line and no other.
    const ofPhases = rows.filter((row) => /(?:reading facts|writing fields|adding issues):/u.test(row));
    expect(ofPhases).toHaveLength(5);
    expect(ofPhases.filter((row) => !row.includes(' refused, '))).toEqual([]);
    expect(rows.at(-1)).toStartWith('Synced project #6: ');
    expect(run.screen().cursorShown).toBe(true);
  });
});
