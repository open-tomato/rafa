/**
 * The island warning and `rafa cleanup`, spawned as the real binary
 * (#1731). A repository tracking a `rafa.config.ts` has two linked
 * worktrees under `.rafa/worktrees/`: one whose own `.rafa/` holds an
 * `effort/` folder (an island), and one whose own `.rafa/` holds only
 * `status-seen.json`, which makes none.
 *
 * Held: a command from the island prints the warning once in text and as
 * one warning event under `--output=json`; the seen-file worktree prints
 * none; `rafa cleanup` lists the island with an `island` blocker, so it
 * stays unticked, and lists the other without one.
 */
import type { ScratchRepo } from './cli-capture.js';

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { eventsOf, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

const RUN_TIMEOUT = { timeout: 120_000 };

const CONFIG_YAML = 'store: ndjson\npr:\n  provider: none\n';

/** The text every island warning holds. */
const WARNING_MARK = 'keeps state rafa no longer reads';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-island-warning-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

interface Planted {
  readonly scratch: ScratchRepo;
  /** A worktree whose own `.rafa/` holds `effort/`. */
  readonly island: string;
  /** A worktree whose own `.rafa/` holds `status-seen.json` alone. */
  readonly seenOnly: string;
}

function git(scratch: ScratchRepo, cwd: string, args: readonly string[]): void {
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      HOME: scratch.home,
      GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
    },
  });
}

function plant(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

let planted: Planted;
beforeAll(() => {
  const scratch = plantScratchRepo(tempBase, { trackedConfig: true });
  plantProjectConfig(scratch.repo, CONFIG_YAML);
  const island = join(scratch.repo, '.rafa', 'worktrees', 'island-probe');
  const seenOnly = join(scratch.repo, '.rafa', 'worktrees', 'seen-probe');
  git(scratch, scratch.repo, ['worktree', 'add', '-q', '-b', 'feat/island-probe', island]);
  git(scratch, scratch.repo, ['worktree', 'add', '-q', '-b', 'feat/seen-probe', seenOnly]);
  plant(join(island, '.rafa', 'effort', 'effort.sqlite'), 'not a store\n');
  plant(join(seenOnly, '.rafa', 'status-seen.json'), '{}\n');
  planted = { scratch, island, seenOnly };
});

/** The warning events of a json run: `log` events at `warn` level. */
function warningEvents(stdout: string): readonly Record<string, unknown>[] {
  return eventsOf(stdout).filter((event) => {
    const record = event as unknown as Record<string, unknown>;
    return record.type === 'log' && record.level === 'warn';
  }) as unknown as Record<string, unknown>[];
}

describe('the island warning, spawned', () => {
  it('prints once in text from a worktree holding an island', () => {
    const { scratch, island } = planted;

    const run = runRafa(scratch, island, ['plan', 'list']);

    expectExit(run, 0, scratch);
    const lines = run.stdout.split('\n').filter((line) => line.startsWith('warn: ') && line.includes(WARNING_MARK));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('effort/');
    expect(lines[0]).toContain(join(island, '.rafa'));
  }, RUN_TIMEOUT);

  it('is one warning event under --output=json', () => {
    const { scratch, island } = planted;

    const run = runRafa(scratch, island, ['plan', 'list', '--output=json']);

    expectExit(run, 0, scratch);
    const warnings = warningEvents(run.stdout).filter((event) => JSON.stringify(event).includes(WARNING_MARK));
    expect(warnings).toHaveLength(1);
  }, RUN_TIMEOUT);

  it('prints none for a worktree holding status-seen.json alone, in text or json', () => {
    const { scratch, seenOnly } = planted;

    const text = runRafa(scratch, seenOnly, ['plan', 'list']);
    const json = runRafa(scratch, seenOnly, ['plan', 'list', '--output=json']);

    expectExit(text, 0, scratch);
    expectExit(json, 0, scratch);
    expect(text.stdout).not.toContain(WARNING_MARK);
    expect(json.stdout).not.toContain(WARNING_MARK);
  }, RUN_TIMEOUT);
});

describe('rafa cleanup, spawned, with an island worktree', () => {
  it('lists the island worktree with an island blocker, unticked, and leaves it on disk', () => {
    const { scratch, island, seenOnly } = planted;

    const run = runRafa(scratch, scratch.repo, ['cleanup', '--output=json']);

    expectExit(run, 0, scratch);
    const result = eventsOf(run.stdout).find((event) => event.type === 'result') as unknown as {
      data: { worktrees: { path: string; tickable: boolean; ticked: boolean; blockers: string[] }[] };
    };
    const rows = new Map(result.data.worktrees.map((row) => [row.path, row]));
    const islandRow = rows.get(island);
    expect(islandRow?.tickable).toBe(false);
    expect(islandRow?.ticked).toBe(false);
    expect(islandRow?.blockers).toContain('island');
    const seenRow = rows.get(seenOnly);
    expect(seenRow?.blockers).not.toContain('island');
    expect(existsSync(join(island, '.rafa', 'effort', 'effort.sqlite'))).toBe(true);
  }, RUN_TIMEOUT);
});
