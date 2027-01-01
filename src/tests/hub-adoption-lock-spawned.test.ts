/**
 * The acceptance of the lock (#1493): a fixture repository whose committed
 * `rafa.lock` requires a real hub, and two clones of it with session logs
 * waiting to be collected. Every command is `bun src/rafa.ts` spawned as a
 * real process, and the hub is `runHub` of `packages/rafa-hub` serving in
 * this process on loopback.
 *
 * ## The fixture
 *
 * A bare `origin` holds a tracked `.rafa/config.yaml` that names
 * `effort.sync: service` and no `hub.url`, and the `rafa.lock` a
 * maintainer's clone wrote with `rafa hub lock`, committed and pushed. The
 * two clones of the cases are two machines, each with a HOME and a secrets
 * file of its own:
 *
 *   - `joining` has no store and no login when it meets the lock, and then
 *     does what the refusal's line says. Its login is planted as `rafa hub
 *     login` leaves it, a hubs file entry and a key in the secret store;
 *     the command itself is `hub-commands-spawned.test.ts`'s.
 *   - `waiting` was cloned before the lock: it is logged in, names the hub
 *     in its own `~/.rafa/config.yaml` as an unlocked project needs, and
 *     collected a session before the lock was pulled. It never adopts. It
 *     is the control: what `joining` may do after its adoption, `waiting`
 *     is still refused.
 *
 * On each, `bin/` holds a `rafa` that is this checkout's CLI, which is what
 * `rafa stretch item` starts its loop and its collect with, a `gh` that
 * answers the two reads of a merged pull request and fails every other
 * word, and a `claude` that logs each call, so that a session started by a
 * run that should have been refused shows.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { HubServer } from '../../packages/rafa-hub/src/server.js';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { planStub } from '@open-tomato/rafa/board/naming';
import { sessionLogDir } from '@open-tomato/rafa/effort/session-log-dirs';
import { hubsFilePath, writeHubEntry } from '@open-tomato/rafa/project/hubs-file';
import { LOCK_FILE, readProjectLock } from '@open-tomato/rafa/project/lock';
import { openSqliteStore, readHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';

import { runHub } from '../../packages/rafa-hub/src/bin.js';
import { HUB_CONFIG_ENV } from '../../packages/rafa-hub/src/config.js';
import { HUB_ID_FILE } from '../../packages/rafa-hub/src/hub-id.js';
import { plantTestSecret, testSecretsFileIn } from '../../packages/rafa-hub/src/testdata/test-secrets.js';
import { NOTICE_IDS, writeDismissed } from '../notices/notices.js';

import { eventsOf, expectExit, plantProjectConfig, plantStandInClaude, spawnedEnv, startRafa } from './cli-capture.js';
import { builtPath, hostToolDirs } from './stand-in-gh.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adoption-lock-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let running: HubServer | null = null;

/** Stops the case's hub, when one still runs. */
async function stopHub(): Promise<void> {
  const server = running;
  running = null;
  await server?.stop();
}

afterEach(stopHub);

/** How long one case may take: a hub, a lock and up to a dozen spawned commands. */
const CASE_TIMEOUT = { timeout: 150_000 };

/** The CLI entry the stand-in `rafa` runs. */
const RAFA_ENTRY = fileURLToPath(new URL('../rafa.ts', import.meta.url));

/** The real `rafa-sync-service` package, which the fixture's config loads as a module. */
const SYNC_SERVICE_PACKAGE = fileURLToPath(new URL('../../packages/rafa-sync-service', import.meta.url));

/** The variable naming the hub's one API key, and the key every clone holds. */
const KEY_VARIABLE = 'RAFA_HUB_ADOPTION_LOCK_CASE_KEY';
const API_KEY = 'hub-adoption-lock-case-api-key-0000001';

/** The secret store name a login keeps the key under. */
const SECRET_NAME = 'rafa-hub@adoption-lock';

/** The issue the clones' plan is for, and the pull request its loop is taken to have opened. */
const ISSUE = 931;
const PULL_REQUEST = 7;
const STUB = planStub(ISSUE, 'Refused until adopted');
const PLAN = `.rafa/plans/PLAN-${STUB}.md`;
const LOOP_WORDS = ['loop', 'start', `--plan=${PLAN}`, '--as-worktree', '--no-ci-wait'];

/** Where `stretch item` keeps the loop's output, under `pr.base: stretch/1`. */
const ITEM_LOG = join('.rafa', 'stretch', '1', `loop-${String(ISSUE)}.log`);

/** The session logs each clone finds waiting, and the one written after the hub is gone. */
const WAITING = ['waiting-one', 'waiting-two'];
const LATER = 'written-offline';

/** The session `waiting` collected before the lock reached it. */
const OLD_SESSION = 'before-the-lock';

/** One clone of the fixture repository on a machine of its own. */
interface Clone extends ScratchRepo {
  /** The secrets file its runs read the key from. */
  readonly secretsFile: string;
}

/** The hub of a case. */
interface Hub {
  readonly url: string;
  /** `host:port`, what a file naming the hub would hold. */
  readonly address: string;
  readonly id: string;
}

/** A case's fixture: the hub, the bare `origin` and the two clones. */
interface Fixture {
  readonly hub: Hub;
  readonly origin: string;
  readonly maintainer: Clone;
  readonly joining: Clone;
  readonly waiting: Clone;
}

/** Writes an executable `sh` script called `name` into the clone's `bin/`. */
function plantScript(clone: ScratchRepo, name: string, lines: readonly string[]): void {
  const path = join(clone.bin, name);
  writeFileSync(path, ['#!/bin/sh', ...lines, ''].join('\n'), 'utf8');
  chmodSync(path, 0o755);
}

/** The `rafa`, `gh` and `claude` of a clone's `bin/`; see the module note. */
function plantStandIns(clone: ScratchRepo): void {
  const merge = 'f'.repeat(40);
  const view = { number: PULL_REQUEST, state: 'MERGED', baseRefName: 'stretch/1', headRefName: `feat/${STUB}`, body: '', mergeCommit: { oid: merge }, mergeable: 'MERGEABLE' };
  const run = { databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', headSha: merge };
  plantStandInClaude(clone);
  plantScript(clone, 'rafa', [`exec '${process.execPath}' '${RAFA_ENTRY}' "$@"`]);
  plantScript(clone, 'gh', [
    `if [ "$1 $2 $3" = "pr view ${String(PULL_REQUEST)}" ] && [ "$5" != "files" ]; then echo '${JSON.stringify(view)}'; exit 0; fi`,
    `if [ "$1 $2" = "run list" ]; then echo '${JSON.stringify([run])}'; exit 0; fi`,
    'echo "stand-in gh: unsupported: $*" >&2',
    'exit 1',
  ]);
}

/** Runs `git` in `cwd` under the clone's HOME, answering its trimmed standard output. */
function git(clone: ScratchRepo, cwd: string, ...args: readonly string[]): string {
  return execFileSync('git', [...args], { cwd, env: spawnedEnv(clone, {}), encoding: 'utf8' }).trim();
}

/** A machine with an empty HOME, its stand-ins and a clone of `origin`. */
function plantClone(origin: string, name: string): Clone {
  const root = realpathSync(mkdtempSync(join(tempBase, `${name}-`)));
  const [repo, home, bin] = [join(root, 'repo'), join(root, 'home'), join(root, 'bin')];
  for (const dir of [home, bin]) mkdirSync(dir);
  const scratch = { repo, home, bin, callLog: join(root, 'calls.log'), path: builtPath(bin, ...hostToolDirs()) };
  writeDismissed(home, NOTICE_IDS);
  plantStandIns(scratch);
  git(scratch, root, 'clone', '--quiet', origin, repo);
  return { ...scratch, secretsFile: testSecretsFileIn(home) };
}

/** Leaves `clone`'s machine as `rafa hub login` does: the key in the secret store and the hub's entry. */
function logIn(clone: Clone, hub: Hub): void {
  plantTestSecret(clone.home, SECRET_NAME, API_KEY);
  writeHubEntry(clone.home, hub.id, { url: hub.url, tokenSecret: SECRET_NAME, keyName: null });
}

/** Spawns rafa in the clone. Never synchronously: the hub serves in this process. */
async function rafa(clone: Clone, ...words: readonly string[]): Promise<CapturedRun> {
  return startRafa(clone, clone.repo, words, { RAFA_TEST_SECRETS_FILE: clone.secretsFile }).result;
}

/** A bare `origin` with one commit on `main`: the project's config, tracked, naming no hub address. */
function plantOrigin(): string {
  const root = realpathSync(mkdtempSync(join(tempBase, 'origin-')));
  const seed = join(root, 'seed');
  const origin = join(root, 'origin.git');
  const scratch = { repo: seed, home: root, bin: root, callLog: join(root, 'calls.log'), path: builtPath(...hostToolDirs()) };
  git(scratch, root, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(scratch, root, 'init', '--quiet', '--initial-branch=main', seed);
  writeFileSync(join(seed, '.gitignore'), '.rafa/*\n!.rafa/config.yaml\n', 'utf8');
  plantProjectConfig(seed, [
    'pr:',
    '  provider: none',
    '  base: stretch/1',
    'effort:',
    '  sync: service',
    'modules:',
    `  - path: ${SYNC_SERVICE_PACKAGE}`,
    'allowList:',
    '  - "@open-tomato/rafa-sync-service"',
    '',
  ].join('\n'));
  git(scratch, seed, 'add', '--all');
  git(scratch, seed, 'commit', '--quiet', '--no-verify', '-m', 'seed');
  git(scratch, seed, 'push', '--quiet', '--no-verify', origin, 'main');
  return origin;
}

/** A port nothing listens on right now; `hub.port` takes no 0. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
}

/** Starts a real hub listing the project whose root commit is `project`. */
async function startHub(project: string): Promise<Hub> {
  const dir = realpathSync(mkdtempSync(join(tempBase, 'hub-')));
  const config = join(dir, 'hub.yaml');
  writeFileSync(config, [
    'hub:',
    `  port: ${String(await freePort())}`,
    '  projects:',
    `    - id: ${project}`,
    '      name: fixture',
    '      repository: open-tomato/fixture',
    '      storePath: fixture.sqlite',
    '  auth:',
    '    adapter: api-key',
    '    apiKeys:',
    `      - ${KEY_VARIABLE}`,
    '',
  ].join('\n'), 'utf8');

  const server = await runHub(
    { [HUB_CONFIG_ENV]: config, [KEY_VARIABLE]: API_KEY },
    { log: () => undefined, hostname: '127.0.0.1' },
  );
  if (server === null) throw new Error('the hub refused its config');
  running = server;
  const { id } = JSON.parse(readFileSync(join(dir, HUB_ID_FILE), 'utf8')) as { readonly id: string };
  const url = server.url.replace(/\/+$/, '');
  return { url, address: new URL(url).host, id };
}

/** One session log: a turn on `main` is enough to be a row. */
function plantLog(clone: Clone, sessionId: string): void {
  const dir = sessionLogDir(clone.repo, clone.home);
  mkdirSync(dir, { recursive: true });
  const turn = {
    type: 'assistant',
    timestamp: '2026-12-30T08:00:00.000Z',
    gitBranch: 'main',
    entrypoint: 'sdk-cli',
    isSidechain: false,
    message: {
      model: 'claude-opus-5',
      usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify(turn)}\n`, 'utf8');
}

/** The plan a loop would run, and the logs waiting to be collected. */
function plantWork(clone: Clone): void {
  mkdirSync(join(clone.repo, '.rafa', 'plans'), { recursive: true });
  writeFileSync(join(clone.repo, PLAN), `# Plan: ${STUB}\n\n- [ ] Do the thing\n`, 'utf8');
  for (const sessionId of WAITING) plantLog(clone, sessionId);
}

/**
 * The clone that was there before the lock: logged in, its own config
 * naming the hub, and one session collected into its store.
 */
async function plantEarlierClone(origin: string, hub: Hub): Promise<Clone> {
  const clone = plantClone(origin, 'waiting');
  logIn(clone, hub);
  mkdirSync(join(clone.home, '.rafa'), { recursive: true });
  writeFileSync(join(clone.home, '.rafa', 'config.yaml'), `hub:\n  url: ${hub.url}\n  tokenSecret: ${SECRET_NAME}\n`, 'utf8');
  plantLog(clone, OLD_SESSION);
  expectExit(await rafa(clone, 'effort', 'collect'), 0, clone);
  return clone;
}

/** Writes the lock in the maintainer's clone with `rafa hub lock`, commits it and pushes it. */
async function requireHub(maintainer: Clone, hub: Hub): Promise<void> {
  logIn(maintainer, hub);
  expectExit(await rafa(maintainer, 'hub', 'lock'), 0, maintainer);
  git(maintainer, maintainer.repo, 'add', LOCK_FILE);
  git(maintainer, maintainer.repo, 'commit', '--quiet', '--no-verify', '-m', 'require the hub');
  git(maintainer, maintainer.repo, 'push', '--quiet', '--no-verify', 'origin', 'main');
}

/** The hub, the earlier clone, then the lock and the clones that hold it; see the module note. */
async function plantFixture(): Promise<Fixture> {
  const origin = plantOrigin();
  const maintainer = plantClone(origin, 'maintainer');
  const hub = await startHub(git(maintainer, maintainer.repo, 'rev-list', '--max-parents=0', 'HEAD'));
  const waiting = await plantEarlierClone(origin, hub);
  await requireHub(maintainer, hub);

  git(waiting, waiting.repo, 'pull', '--quiet', '--ff-only', 'origin', 'main');
  const joining = plantClone(origin, 'joining');
  for (const clone of [joining, waiting]) plantWork(clone);
  return { hub, origin, maintainer, joining, waiting };
}

/** The ids of the sessions the clone's store holds, sorted. */
function storedSessions(clone: Clone): string[] {
  return openSqliteStore(clone.repo).read('sessions')
    .map((row) => row.sessionId)
    .sort();
}

/**
 * What a refused command could have changed: the store's bytes, the refs,
 * the worktrees, the waiting logs, and whether a session was started.
 */
function stateOf(clone: Clone): Readonly<Record<string, unknown>> {
  const store = sqliteStorePath(clone.repo);
  return {
    store: existsSync(store)
      ? Bun.hash(readFileSync(store)).toString()
      : null,
    refs: git(clone, clone.repo, 'for-each-ref', '--format=%(refname) %(objectname)'),
    worktrees: git(clone, clone.repo, 'worktree', 'list', '--porcelain'),
    logs: WAITING.map((sessionId) => existsSync(join(sessionLogDir(clone.repo, clone.home), `${sessionId}.jsonl`))),
    session: existsSync(clone.callLog),
  };
}

/** The line `rafa effort collect` refuses with under the lock of `hub`. */
function collectLine({ id }: Hub): string {
  return `rafa effort collect: ${LOCK_FILE} requires the hub ${id}, and this project's effort store is not joined to it;`
    + ' no session log was read and nothing was stored. The first collect after adoption reads the waiting'
    + ' logs, within Claude Code\'s retention (30 days by default). Next step: rafa hub login <url>, once per'
    + ' machine, then rafa hub adopt';
}

/** The line `rafa loop start` refuses with under the lock of `hub`. */
function loopLine({ id }: Hub): string {
  return `❌ ${LOCK_FILE} requires the hub ${id}, and this project's effort store is not joined to it;`
    + ' no task was run. A loop\'s task reports and findings cannot be rebuilt by a later collect.'
    + ' Next step: rafa hub login <url>, once per machine, then rafa hub adopt';
}

/** Holds `run` to a refusal that printed `line` and nothing else. */
function expectOneLine(run: CapturedRun, line: string, clone: Clone): void {
  expectExit(run, 1, clone);
  expect({ stdout: run.stdout, stderr: run.stderr }).toEqual({ stdout: '', stderr: `${line}\n` });
}

/** Holds both refusals on `clone` to their one line, and the clone to what it held. */
async function expectBothRefused(clone: Clone, hub: Hub): Promise<void> {
  const before = stateOf(clone);
  expectOneLine(await rafa(clone, 'effort', 'collect'), collectLine(hub), clone);
  expectOneLine(await rafa(clone, ...LOOP_WORDS), loopLine(hub), clone);
  expect(stateOf(clone)).toEqual(before);
}

/** The hub line of a text `rafa status`, or null when it printed none. */
function hubLineOf({ stdout }: CapturedRun): string | null {
  return stdout.split('\n').find((line) => line.startsWith('hub: ')) ?? null;
}

/** Holds the reading commands to exit code 0 on `clone`, and its store to what it held. */
async function expectReadsWork(clone: Clone): Promise<void> {
  const before = stateOf(clone);
  const reads = [
    ['status'],
    ['effort', 'report'],
    ['effort', 'schema', '--check'],
    ['loop', 'list'],
    ['plan', 'list'],
    ['hub', 'lock', '--check'],
  ];
  for (const words of reads) {
    const run = await rafa(clone, ...words);
    expectExit(run, 0, { ...clone, command: words.join(' ') });
    expect(`${run.stdout}${run.stderr}`).not.toContain('is not joined to it');
  }
  expect(stateOf(clone)).toEqual(before);
}

/** Which tracked files, of each clone and of every commit on `origin`, hold the hub's address. */
function trackedHolding({ hub, origin, maintainer, joining, waiting }: Fixture): readonly string[] {
  const inClones = [maintainer, joining, waiting].flatMap((clone) => git(clone, clone.repo, 'ls-files')
    .split('\n')
    .filter((path) => readFileSync(join(clone.repo, path), 'utf8').includes(hub.address))
    .map((path) => join(clone.repo, path)));
  const inOrigin = git(maintainer, origin, 'rev-list', '--all')
    .split('\n')
    .flatMap((commit) => git(maintainer, origin, 'ls-tree', '-r', '--name-only', commit)
      .split('\n')
      .filter((path) => git(maintainer, origin, 'show', `${commit}:${path}`).includes(hub.address))
      .map((path) => `${commit}:${path}`));
  return [...inClones, ...inOrigin];
}

describe('a clone holding rafa.lock, before its store is adopted', () => {
  it('refuses effort collect and loop start in one line each, and changes nothing', async () => {
    const { hub, joining, waiting } = await plantFixture();
    expect(readProjectLock(joining.repo)).toMatchObject({ lockfileVersion: 2, hub: { id: hub.id, adoption: 'required' } });

    for (const clone of [joining, waiting]) await expectBothRefused(clone, hub);

    expect(existsSync(sqliteStorePath(joining.repo))).toBe(false);
    expect(storedSessions(waiting)).toEqual([OLD_SESSION]);
  }, CASE_TIMEOUT);

  it('meets the same lines through rafa stretch item, for its loop and for its collect', async () => {
    const { hub, joining } = await plantFixture();
    const before = stateOf(joining);
    const log = join(joining.repo, ITEM_LOG);

    // The loop: it ends refused before it writes a session record, and the item shows its log.
    const started = await rafa(joining, 'stretch', 'item', String(ISSUE));

    expectExit(started, 2, joining);
    expect(started.stderr).toContain('ended with exit code 1 before it wrote a session record');
    expect(started.stderr).toContain(loopLine(hub));
    expect(readFileSync(log, 'utf8')).toContain(loopLine(hub));
    expect(stateOf(joining)).toEqual(before);

    // The collect: the item's last half, on a pull request that is merged already.
    writeFileSync(log, `rafa· pr #${String(PULL_REQUEST)} opened\n`, { encoding: 'utf8', flag: 'a' });
    const resumed = await rafa(joining, 'stretch', 'item', String(ISSUE), '--resume');

    expectExit(resumed, 0, joining);
    expect(resumed.stdout).toContain('rafa effort collect');
    expect(resumed.stderr.split('\n')).toContain(collectLine(hub));
    expect(stateOf(joining)).toEqual(before);
  }, CASE_TIMEOUT);

  it('lets the reading commands work, and says the port is unadopted', async () => {
    const { joining, waiting } = await plantFixture();

    for (const clone of [joining, waiting]) await expectReadsWork(clone);

    expect(hubLineOf(await rafa(waiting, 'status'))).toEndWith('; unadopted under a lock');
    const status = await rafa(joining, '--output=json', 'status');
    expect(eventsOf(status.stdout).at(-1)).toMatchObject({ ok: true, data: { adoption: { read: true, state: 'unadopted' } } });
    expect(existsSync(sqliteStorePath(joining.repo))).toBe(false);
  }, CASE_TIMEOUT);
});

describe('a clone holding rafa.lock, once rafa hub adopt has joined its store', () => {
  it('reads the waiting logs at the first collect, and collects with the hub stopped', async () => {
    const fixture = await plantFixture();
    const { hub, maintainer, joining, waiting } = fixture;
    expectOneLine(await rafa(joining, 'effort', 'collect'), collectLine(hub), joining);

    // The two steps the line names, on this machine.
    logIn(joining, hub);
    expectExit(await rafa(joining, 'hub', 'adopt'), 0, joining);
    expect(readHubAdoption(sqliteStorePath(joining.repo), hub.id)).toMatchObject({ hubId: hub.id });
    expect(storedSessions(joining)).not.toContain(WAITING[0]);

    expectExit(await rafa(joining, 'effort', 'collect'), 0, joining);

    expect(storedSessions(joining)).toEqual(expect.arrayContaining(WAITING));
    expect(hubLineOf(await rafa(joining, 'status'))).toEndWith('; adopted');

    await stopHub();
    plantLog(joining, LATER);

    expectExit(await rafa(joining, 'effort', 'collect'), 0, joining);

    expect(storedSessions(joining)).toEqual(expect.arrayContaining([...WAITING, LATER]));
    // The other port never adopted, and its refusal asks no hub.
    await expectBothRefused(waiting, hub);

    for (const clone of [maintainer, joining, waiting]) {
      expect(git(clone, clone.repo, 'ls-files').split('\n')).toEqual(['.gitignore', '.rafa/config.yaml', LOCK_FILE]);
    }
    expect(trackedHolding(fixture)).toEqual([]);
    // The control: the address is one a search finds, in the file that is not tracked.
    expect(readFileSync(hubsFilePath(joining.home), 'utf8')).toContain(hub.address);
  }, CASE_TIMEOUT);
});
