/**
 * Row scope run by the real CLI: `bun src/rafa.ts` spawned through
 * `./cli-capture.ts` in a scratch project that names no `effort.syncRefs`,
 * syncing through the `service` strategy of `packages/rafa-sync-service`
 * with a hub this process serves, so a session goes to the hub only once
 * the branch it was logged on has been seen on `origin`:
 *
 *   - `effort collect` sends the session on `main` and keeps back the one
 *     on a local-only branch, and `effort sync --status` counts nothing
 *     waiting;
 *   - once the branch is pushed, `effort sync` delivers that session;
 *   - once the branch is deleted on `origin`, `effort sync` still delivers
 *     a later session of it.
 *
 * `effort sync` reads `origin`'s branches and records none, so a second
 * `effort collect` runs while the branch is on `origin`: that records it,
 * which is what keeps it public after the deletion. The later session is
 * collected while the hub refuses pushes, so that the third sync, and not
 * the collect before it, is what delivers it.
 *
 * The project's `pr.provider` is `none` and its PATH holds no `gh`, so no
 * pull request head can make the branch public. The hub is the stand-in of
 * `packages/rafa-sync-service/src/testdata/stand-in-hub.ts`, and every
 * spawn is one that does not block it.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { StandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { startStandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';

import { describeRun, expectExit, plantProjectConfig, plantScratchRepo, spawnedEnv, startRafa } from './cli-capture.js';

/** This suite's own temporary directory, removed once every case has run. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-row-scope-spawned-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** How long the case may take: seven spawned runs of a few seconds each. */
const CASE_TIMEOUT_MS = 180_000;

/** How long one spawned run may take before it is killed. */
const RUN_TIMEOUT_MS = 30_000;

/** The sync-service package, the module whose `service` strategy the project loads. */
const SYNC_SERVICE_PACKAGE = join(import.meta.dir, '..', '..', 'packages', 'rafa-sync-service');

/** The branch only the clone has until the case pushes it. */
const LOCAL = 'feat/local';

/** The secret `hub.tokenSecret` names: the stand-in hub takes any token. */
const SECRET_NAME = 'row-scope-hub-token';

/** A planted project, and what a spawned run needs beside the scratch variables. */
interface World {
  readonly scratch: ScratchRepo;
  readonly env: Readonly<Record<string, string>>;
}

/** Runs git in the scratch repository under its isolated HOME, answering what it wrote. */
function git(scratch: ScratchRepo, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: scratch.repo,
    stdio: 'pipe',
    encoding: 'utf8',
    env: { ...spawnedEnv(scratch, {}), ...gitIdentityEnv() },
  }).trim();
}

/** Writes the log of the session `sessionId`, its one turn on `branch`. */
function plantSession(scratch: ScratchRepo, sessionId: string, branch: string): void {
  const dir = sessionLogDir(scratch.repo, scratch.home);
  const turn = {
    type: 'assistant',
    timestamp: '2026-12-01T10:00:00.000Z',
    gitBranch: branch,
    entrypoint: 'sdk-cli',
    isSidechain: false,
    message: {
      model: 'claude-opus-5',
      usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify(turn)}\n`, 'utf8');
}

/**
 * A project syncing through `hubUrl`, naming no `effort.syncRefs`, whose
 * bare `origin` holds `main` alone, with {@link LOCAL} in the clone and one
 * session logged on each of the two branches.
 */
function plantWorld(hubUrl: string): World {
  const scratch = plantScratchRepo(tempBase, { project: false, gitOnlyPath: true });
  const bare = join(dirname(scratch.repo), 'origin.git');
  git(scratch, 'init', '-q', '--bare', '-b', 'main', bare);
  git(scratch, 'checkout', '-q', '-b', 'main');
  git(scratch, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'root');
  git(scratch, 'remote', 'add', 'origin', bare);
  git(scratch, 'push', '-q', '--no-verify', 'origin', 'main');
  git(scratch, 'branch', LOCAL);

  plantProjectConfig(scratch.repo, [
    'pr:',
    '  provider: none',
    'effort:',
    '  sync: service',
    'hub:',
    `  url: ${hubUrl}`,
    `  tokenSecret: ${SECRET_NAME}`,
    'modules:',
    `  - path: ${SYNC_SERVICE_PACKAGE}`,
    'allowList:',
    '  - "@open-tomato/rafa-sync-service"',
    '',
  ].join('\n'));
  plantSession(scratch, 'session-on-main', 'main');
  plantSession(scratch, 'session-on-local', LOCAL);

  const secretsFile = join(dirname(scratch.repo), 'secrets.json');
  writeFileSync(secretsFile, JSON.stringify({ rafa: { [SECRET_NAME]: 'fixture-token' } }), 'utf8');

  return { scratch, env: { RAFA_TEST_SECRETS_FILE: secretsFile } };
}

/** Runs `rafa <words>` without blocking the hub this process serves; the run must exit 0. */
async function rafa({ scratch, env }: World, ...words: string[]): Promise<CapturedRun> {
  const running = startRafa(scratch, scratch.repo, words, env);
  const killer = setTimeout(() => process.kill(running.pid, 'SIGKILL'), RUN_TIMEOUT_MS);
  const run = await running.result;
  clearTimeout(killer);
  expectExit(run, 0, scratch);
  return run;
}

/** The sessions `hub` holds, in the order it took them. */
function sessionsAt(hub: StandInHub): string[] {
  return hub.held('sessions').map((row) => String(row['session_id']));
}

/** What `effort sync --status` printed about the rows waiting to push. */
function waitingOf({ stdout }: CapturedRun): string | undefined {
  return /\d+ rows waiting to push/u.exec(stdout)?.[0];
}

describe('row scope under effort.sync: service, spawned', () => {
  let hub: StandInHub;

  beforeEach(() => {
    hub = startStandInHub();
  });

  afterEach(async () => {
    await hub.stop();
  });

  it('keeps a local-only branch\'s session off the hub until the branch is pushed, and shares it after its deletion', async () => {
    const world = plantWorld(hub.url);
    const { scratch } = world;

    const collected = await rafa(world, 'effort', 'collect');

    expect(sessionsAt(hub), describeRun(collected, scratch)).toEqual(['session-on-main']);

    const status = await rafa(world, 'effort', 'sync', '--status');

    expect(waitingOf(status), describeRun(status, scratch)).toBe('0 rows waiting to push');
    expect(sessionsAt(hub)).toEqual(['session-on-main']);

    git(scratch, 'push', '-q', '--no-verify', 'origin', LOCAL);
    const delivered = await rafa(world, 'effort', 'sync');

    expect(sessionsAt(hub), describeRun(delivered, scratch)).toEqual(['session-on-main', 'session-on-local']);

    // Records the branch while `origin` still holds it; see the module note.
    await rafa(world, 'effort', 'collect');
    git(scratch, 'push', '-q', '--no-verify', 'origin', '--delete', LOCAL);
    expect(git(scratch, 'for-each-ref', '--format=%(refname)', 'refs/remotes/origin')).toBe('refs/remotes/origin/main');
    plantSession(scratch, 'session-after-deletion', LOCAL);
    hub.setFault(() => new Response('the hub is down', { status: 503 }));
    await rafa(world, 'effort', 'collect');
    hub.setFault(null);
    const waiting = await rafa(world, 'effort', 'sync', '--status');

    // The session and its `skill_invocations` row, which follows its session.
    expect(waitingOf(waiting), describeRun(waiting, scratch)).toBe('2 rows waiting to push');
    expect(sessionsAt(hub)).toEqual(['session-on-main', 'session-on-local']);

    const third = await rafa(world, 'effort', 'sync');

    expect(sessionsAt(hub), describeRun(third, scratch)).toEqual(['session-on-main', 'session-on-local', 'session-after-deletion']);
  }, CASE_TIMEOUT_MS);
});
