/**
 * The refs `rafa effort collect` records as public, run by the real CLI:
 * `bun src/rafa.ts` spawned through `./cli-capture.ts` in scratch projects
 * with a bare `origin`, one session logged on a branch that was merged and
 * deleted there, and a stand-in `gh` first on a PATH that holds no other:
 *
 *   - `effort.sync: local` records `origin`'s branches and never calls `gh`;
 *   - `effort.sync: service` calls `gh` once, records the head it answers,
 *     and a second run does not call it;
 *   - a `gh` that exits 1 is warned about once, and the run exits 0.
 *
 * Every project sets `pr.provider: gh`, since a bare `origin` on disk is
 * no GitHub remote, so the `local` case's silence is `effort.sync`'s doing.
 * The `service` projects name a `hub.url` nothing listens on, which the
 * config requires, and load no sync module, so no hub is contacted.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { sqliteStorePath, withSqliteStore } from '@open-tomato/rafa/store/sqlite';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { describeRun, expectExit, plantProjectConfig, plantScratchRepo, runRafa } from './cli-capture.js';

/** This suite's own temporary directory, removed once every case has run. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-public-refs-spawned-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How long one case may take: up to two spawned runs of a few seconds each. */
const CASE_TIMEOUT_MS = 90_000;

/** The branch that was pushed, merged into `main` and deleted. */
const GONE = 'feat/gone';

/** A branch `origin` still holds. */
const KEPT = 'feat/kept';

/** The `hub` block `service` requires: the discard port, which nothing listens on. */
const HUB_BLOCK = 'hub:\n  url: http://127.0.0.1:9\n';

/** The words of the one `gh` call that reads the pull requests' heads. */
const HEADS_CALL = 'pr list --state all --limit 5000 --json headRefName,headRefOid,isCrossRepository,number';

/** What the warning for a failed reading of the heads says. */
const HEADS_WARNING = 'the pull requests\' heads could not be read';

/** One row of `public_refs`, less the time it was first seen. */
interface RefRow {
  readonly ref: string;
  readonly tip_oid: string;
  readonly source: string;
}

/** A planted project, and the commits its refs point at. */
interface World {
  readonly scratch: ScratchRepo;
  /** The file the stand-in `gh` appends the words of each call to. */
  readonly ghLog: string;
  /** The tip of `main`, the merge of {@link GONE}. */
  readonly main: string;
  /** The tip of {@link KEPT}. */
  readonly kept: string;
  /** The head {@link GONE} had when it was merged. */
  readonly gone: string;
}

/** Runs git in the scratch repository under its isolated HOME, answering what it wrote. */
function git(scratch: ScratchRepo, ...args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd: scratch.repo,
    stdio: 'pipe',
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: scratch.home,
      GIT_CONFIG_GLOBAL: join(scratch.home, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      ...gitIdentityEnv(),
    },
  }).trim();
}

/** Commits nothing new under `message`, and answers the commit. */
function commit(scratch: ScratchRepo, message: string): string {
  git(scratch, 'commit', '-q', '--allow-empty', '-m', message);
  return git(scratch, 'rev-parse', 'HEAD');
}

/** Writes the one session log of the project, its one turn on {@link GONE}. */
function plantSessionLog(scratch: ScratchRepo): void {
  const dir = sessionLogDir(scratch.repo, scratch.home);
  const turn = {
    type: 'assistant',
    timestamp: '2026-12-01T10:00:00.000Z',
    gitBranch: GONE,
    entrypoint: 'sdk-cli',
    isSidechain: false,
    message: {
      model: 'claude-opus-5',
      usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session-on-gone.jsonl'), `${JSON.stringify(turn)}\n`, 'utf8');
}

/** Writes the stand-in `gh`: it logs its words to `log`, then runs `answer`. */
function plantGh(scratch: ScratchRepo, log: string, answer: readonly string[]): void {
  const file = join(scratch.bin, 'gh');
  writeFileSync(file, ['#!/bin/sh', `echo "$*" >> '${log}'`, ...answer, ''].join('\n'), 'utf8');
  chmodSync(file, 0o755);
}

/**
 * A project under `effort.sync` as `sync` says, whose bare `origin` holds
 * `main`, {@link KEPT} and a `HEAD`, and held {@link GONE} until it was
 * merged and deleted. The stand-in `gh` answers that pull request's head,
 * or exits 1 under `ghFails`.
 */
function plantWorld(sync: 'local' | 'service', ghFails = false): World {
  const scratch = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  const bare = join(scratch.repo, '..', 'origin.git');
  git(scratch, 'init', '-q', '--bare', '-b', 'main', bare);
  git(scratch, 'checkout', '-q', '-b', 'main');
  commit(scratch, 'root');
  git(scratch, 'remote', 'add', 'origin', bare);
  git(scratch, 'push', '-q', 'origin', 'main');
  git(scratch, 'remote', 'set-head', 'origin', 'main');

  git(scratch, 'checkout', '-q', '-b', KEPT);
  const kept = commit(scratch, 'kept');
  git(scratch, 'push', '-q', 'origin', KEPT);

  git(scratch, 'checkout', '-q', '-b', GONE, 'main');
  const gone = commit(scratch, 'gone');
  git(scratch, 'push', '-q', 'origin', GONE);
  git(scratch, 'checkout', '-q', 'main');
  git(scratch, 'merge', '-q', '--no-ff', '-m', 'merge gone', GONE);
  git(scratch, 'push', '-q', 'origin', 'main');
  git(scratch, 'push', '-q', 'origin', '--delete', GONE);
  git(scratch, 'branch', '-q', '-D', GONE);

  const hub = sync === 'service'
    ? HUB_BLOCK
    : '';
  plantProjectConfig(scratch.repo, `effort:\n  sync: ${sync}\npr:\n  provider: gh\n${hub}`);
  plantSessionLog(scratch);

  const ghLog = join(scratch.repo, '..', 'gh.log');
  const pulls = JSON.stringify([{ number: 1, headRefName: GONE, headRefOid: gone, isCrossRepository: false }]);
  plantGh(scratch, ghLog, ghFails
    ? ['echo "stand-in gh: no network" >&2', 'exit 1']
    : [`echo '${pulls}'`]);

  return { scratch, ghLog, main: git(scratch, 'rev-parse', 'main'), kept, gone };
}

/** Runs `rafa effort collect` in the world, which must resolve `gh` to the stand-in. */
function collect({ scratch }: World): CapturedRun {
  expect(Bun.which('gh', { PATH: scratch.path })).toBe(join(scratch.bin, 'gh'));
  const run = runRafa(scratch, scratch.repo, ['effort', 'collect']);
  expectExit(run, 0, scratch);
  return run;
}

/** The words of every call the stand-in `gh` logged. */
function ghCalls({ ghLog }: World): string[] {
  return existsSync(ghLog)
    ? readFileSync(ghLog, 'utf8').split('\n')
      .filter((line) => line !== '')
    : [];
}

/** What the project's store holds in `public_refs`, by ref. */
function publicRefs({ scratch }: World): RefRow[] {
  return withSqliteStore(sqliteStorePath(scratch.repo), 'read', false, (db) => db
    .query<RefRow, []>('SELECT ref, tip_oid, source FROM public_refs ORDER BY ref, tip_oid')
    .all());
}

/** The lines of either stream naming a failed reading of the heads. */
function headsWarnings({ stdout, stderr }: CapturedRun): string[] {
  return `${stdout}\n${stderr}`.split('\n').filter((line) => line.includes(HEADS_WARNING));
}

/** The rows `origin`'s own branches leave, `HEAD` not one of them. */
function originRows({ main, kept }: World): RefRow[] {
  return [
    { ref: KEPT, tip_oid: kept, source: 'origin' },
    { ref: 'main', tip_oid: main, source: 'origin' },
  ];
}

describe('rafa effort collect and the public refs, spawned', () => {
  it('records origin\'s branches and never calls gh under effort.sync: local', () => {
    const world = plantWorld('local');

    const run = collect(world);

    expect(publicRefs(world), describeRun(run, world.scratch)).toEqual(originRows(world));
    expect(ghCalls(world)).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('calls gh once under service for a merged and deleted branch, and not again on a second run', () => {
    const world = plantWorld('service');
    const expected = [{ ref: GONE, tip_oid: world.gone, source: 'provider' }, ...originRows(world)];

    const first = collect(world);

    expect(ghCalls(world), describeRun(first, world.scratch)).toEqual([HEADS_CALL]);
    expect(publicRefs(world)).toEqual(expected);
    expect(headsWarnings(first)).toEqual([]);

    const second = collect(world);

    expect(ghCalls(world), describeRun(second, world.scratch)).toEqual([HEADS_CALL]);
    expect(publicRefs(world)).toEqual(expected);
  }, CASE_TIMEOUT_MS);

  it('warns once and exits 0 when gh exits 1', () => {
    const world = plantWorld('service', true);

    const run = collect(world);

    expect(ghCalls(world), describeRun(run, world.scratch)).toEqual([HEADS_CALL]);
    const warnings = headsWarnings(run);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('stand-in gh: no network');
    expect(publicRefs(world)).toEqual(originRows(world));
  }, CASE_TIMEOUT_MS);
});
