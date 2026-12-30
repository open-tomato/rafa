/**
 * Tests for `rafa hub adopt [--dry-run]` (`src/commands/hub/adopt.ts`),
 * dispatched over a registry holding that command alone, inside a scratch
 * repository with a bare `origin`. The sync is the real `service` module,
 * loaded by the path the project's config gives, over the in-process hub
 * the module's own tests use
 * (`packages/rafa-sync-service/src/testdata/stand-in-hub.ts`), behind a
 * front of the case's own on port 0 that records each request and answers
 * the ones a case wants refused. The home, the secrets file and every store
 * are scratch.
 *
 * Every refusal case plants a project that would adopt and changes one
 * thing. {@link expectNothingDone} then reads that no store was made, no row
 * reached the hub and no file of the project or the home changed; the
 * control is the first case under `what hub adopt does`, the same project
 * with nothing changed.
 *
 * {@link adopt} fails a case whose output, or a file it left, holds a key.
 */
import type { StandInHub } from '../../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { CommitEffortRow, SessionEffortRow } from '@open-tomato/rafa/store';

import '../../config-registry.js';

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { writeHubEntry } from '@open-tomato/rafa/project/hubs-file';
import { writeLockSections } from '@open-tomato/rafa/project/lock';
import { projectKeysDigest } from '@open-tomato/rafa/project/lock-project';
import { openSqliteStore, readHubAdoption, readStoreOrigin } from '@open-tomato/rafa/store';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';

import { SYNC_STATE_FILE_NAME } from '../../../packages/rafa-sync-service/src/state.js';
import { startStandInHub } from '../../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';
import { dispatchInProject, eventsOf, plantProject, plantProjectConfig } from '../../tests/cli-capture.js';

import command, { createHubAdoptCommand } from './adopt.js';

const HUB_ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const OTHER_ID = '9b2d7c10-55aa-4d0e-8a11-6c1b2a3d4e5f';
const KEY = `rafa_${'Kq7'.repeat(14)}x`;
const SECRET = 'rafa-hub@one';
const SECRETS_VARIABLE = 'RAFA_TEST_SECRETS_FILE';
const TEST_VARIABLE = 'RAFA_TEST';

/** The branch of the checkout that never reached `origin`. */
const LOCAL = 'spike/local';

/** The real `service` module, which a project's config names by path. */
const SYNC_SERVICE = fileURLToPath(new URL('../../../packages/rafa-sync-service', import.meta.url));

const PULL = 'GET /v1/effort/pull';
const PUSH = 'POST /v1/effort/push';
const STATUS = 'GET /v1/status';
/** The pull that names no device, which asks whether the key may pull. */
const ACCESS = `${PULL} with no device`;

const base = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-adopt-command-')));
const variablesBefore = [SECRETS_VARIABLE, TEST_VARIABLE].map((name) => [name, process.env[name]] as const);

let scope = '';
let project: PlantedProject = { root: '', home: '' };
let root = '';
let sha = '';
let secretsFile = '';
const undo: (() => void | Promise<void>)[] = [];

/** Runs git in `cwd` with no `GIT_*` variable reaching it, and answers what it printed. */
function git(cwd: string, ...args: readonly string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const ran = Bun.spawnSync(['git', '-c', 'user.name=rafa-test', '-c', 'user.email=rafa-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${ran.stderr.toString()}`);
  return ran.stdout.toString().trim();
}

beforeEach(() => {
  scope = mkdtempSync(join(base, 'case-'));
  project = plantProject(scope);
  ({ root } = project);
  const bare = join(scope, 'origin.git');
  git(scope, 'init', '-q', '--bare', '--initial-branch=main', bare);
  git(root, 'init', '-q', '--initial-branch=main');
  git(root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'root');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '--no-verify', 'origin', 'main');
  git(root, 'branch', LOCAL);
  sha = git(root, 'rev-parse', 'HEAD');
  secretsFile = join(scope, 'secrets.json');
  writeFileSync(secretsFile, JSON.stringify({ rafa: { [SECRET]: KEY } }));
  // The module picks its secret store off the process's own environment: without both it is the system's.
  process.env[SECRETS_VARIABLE] = secretsFile;
  process.env[TEST_VARIABLE] = '1';
});

afterEach(async () => {
  for (const put of undo.splice(0).reverse()) await put();
  for (const [name, value] of variablesBefore) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** A hub of a case. */
interface Hub {
  readonly url: string;
  /** The stand-in behind the front, with the rows it holds. */
  readonly held: StandInHub['held'];
  readonly standIn: StandInHub;
  /** Every request, in order: its method and path, `with no device` added to a pull naming none. */
  readonly asked: string[];
}

/** How the front of a hub answers a request itself; null lets the stand-in behind it answer. */
type Front = (asked: string) => Response | null;

/** Starts a hub listing the case's project, `front` answering first. */
function hub(front: Front = () => null): Hub {
  const standIn = startStandInHub();
  standIn.setHubId(HUB_ID);
  standIn.setProjects([{ id: sha, name: 'rafa' }]);
  const asked: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const { pathname, search, searchParams } = new URL(request.url);
      const named = `${request.method} ${pathname}`;
      const seen = named === PULL && !searchParams.has('device')
        ? ACCESS
        : named;
      asked.push(seen);
      if (request.headers.get('authorization') !== `Bearer ${KEY}`) return refused(401, 'Unknown key.');
      const answer = front(seen);
      if (answer !== null) return answer;
      if (seen === ACCESS) return refused(400, 'The query names no device.');
      const { method, headers } = request;
      return fetch(`${standIn.url}${pathname}${search}`, { method, headers, ...method === 'POST' && { body: await request.text() } });
    },
  });
  undo.push(() => standIn.stop(), () => server.stop(true));
  return { url: `http://127.0.0.1:${String(server.port)}`, held: standIn.held, standIn, asked };
}

/** The hub's failure envelope. */
function refused(status: number, error: string): Response {
  return Response.json({ success: false, error }, { status });
}

/** The status of a hub, its fields `data` alone. */
function statusOf(data: Readonly<Record<string, unknown>>): Front {
  return (asked) => (asked === STATUS
    ? Response.json({ success: true, data: { version: '0.0.0', ...data } })
    : null);
}

/** What a case's config says. */
interface Configured {
  readonly sync?: string;
  readonly url?: string | null;
  readonly tokenSecret?: string | null;
  readonly store?: string;
  readonly module?: boolean;
}

/** Writes the project's config: the `service` strategy over the hub at `url`, unless a case says otherwise. */
function configure({ sync = 'service', url = null, tokenSecret = SECRET, store = 'sqlite', module = true }: Configured): void {
  plantProjectConfig(root, [
    `store: ${store}`,
    'pr:',
    '  provider: none',
    'effort:',
    `  sync: ${sync}`,
    ...url === null
      ? []
      : ['hub:', `  url: ${url}`, ...tokenSecret === null
        ? []
        : [`  tokenSecret: ${tokenSecret}`]],
    ...module
      ? ['modules:', `  - path: ${SYNC_SERVICE}`, 'allowList:', '  - "@open-tomato/rafa-sync-service"']
      : [],
    '',
  ].join('\n'));
}

/** Writes the entry a login leaves for the hub `id` at `url`. */
function loggedIn(url: string, id: string = HUB_ID): void {
  writeHubEntry(project.home, id, { url, tokenSecret: SECRET, keyName: 'laptop' });
}

/** Locks the project to the hub `id`. */
function lockTo(id: string): void {
  writeLockSections(root, {
    hub: { id, project: sha, adoption: 'required' },
    project: { digest: projectKeysDigest({}), keys: {} },
  });
}

/** Records the session `sessionId` on `branch` in the project's store, making it when there is none. */
function record(sessionId: string, branch: string): void {
  openSqliteStore(root).append('sessions', [{ sessionId, gitBranchCounts: { [branch]: 1 } } as unknown as SessionEffortRow]);
}

/** Every file under `dir` but git's, by path, with its hash: a store, its side files and the cursor file among them. */
function filesUnder(dir: string): Readonly<Record<string, string>> {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.startsWith(join(root, '.git')))
    .sort()
    .map((path) => [path, new Bun.CryptoHasher('sha256').update(readFileSync(path))
      .digest('hex')]));
}

/** What a run leaves alone when it writes nothing: every file, and every folder, of the project, the home and the case. */
function everything(): unknown {
  const folders = readdirSync(scope, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.startsWith(join(root, '.git')))
    .sort();
  return { files: filesUnder(scope), folders };
}

/** Runs `rafa hub adopt`, and fails when what it printed, or a file beside the secrets file, holds the key. */
async function adopt(words: readonly string[] = [], adopting = command): Promise<CapturedRun> {
  const run = await dispatchInProject(
    [...words.filter((word) => word.startsWith('--output')), 'hub', 'adopt', ...words.filter((word) => !word.startsWith('--output'))],
    [{ name: 'hub', summary: 'the hub' }],
    [adopting],
    project,
    { [TEST_VARIABLE]: '1', [SECRETS_VARIABLE]: secretsFile },
  );
  expect(`${run.stdout}${run.stderr}`).not.toContain(KEY);
  const holding = Object.keys(filesUnder(scope)).filter((path) => readFileSync(path).includes(KEY));
  expect(holding).toEqual([secretsFile]);
  return run;
}

/** The lines of a stream, the empty last one left out. */
function lines(text: string): readonly string[] {
  return text.split('\n').filter((line) => line !== '');
}

/** Expects `run` to have ended with exit code 1 on one line holding each of `parts`. */
function expectRefusal({ exitCode, stderr }: CapturedRun, ...parts: readonly string[]): void {
  expect({ exitCode, lines: lines(stderr).length }).toEqual({ exitCode: 1, lines: 1 });
  expect(stderr).toStartWith('❌ rafa hub adopt: ');
  for (const part of parts) expect(stderr).toContain(part);
}

/**
 * Runs the adoption, and the dry run, over the project as it stands, each
 * refused with `parts`, and expects neither to make a store, to change a
 * file or to pull from or push to `over`.
 */
async function expectNothingDone(over: Hub | null, ...parts: readonly string[]): Promise<void> {
  const before = everything();
  for (const words of [[], ['--dry-run']]) expectRefusal(await adopt(words), ...parts);
  expect(everything()).toEqual(before);
  expect(existsSync(sqliteStorePath(root))).toBe(false);
  expect(over?.asked.filter((asked) => asked === PULL || asked === PUSH) ?? []).toEqual([]);
}

describe('what hub adopt refuses, making no store and sending no row', () => {
  test('effort.sync other than service, asking no hub', async () => {
    const over = hub();
    for (const sync of ['local', 'file']) {
      configure({ sync, url: over.url });
      await expectNothingDone(over, `effort.sync is "${sync}"`, 'syncs with no hub', 'set effort.sync to service');
    }
    expect(over.asked).toEqual([]);
  });

  test('a store kept as NDJSON', async () => {
    const over = hub();
    configure({ url: over.url, store: 'ndjson' });
    await expectNothingDone(over, 'store: ndjson', 'rafa effort move --to=sqlite');
  });

  test('a repository with no commit, asking no hub', async () => {
    const over = hub();
    configure({ url: over.url });
    rmSync(join(root, '.git'), { recursive: true });
    git(root, 'init', '-q');
    await expectNothingDone(over, 'has no commit', 'commit once');
    expect(over.asked).toEqual([]);
  });

  test('a hub that is not there, and one that is down', async () => {
    const gone = hub();
    configure({ url: gone.url });
    for (const put of undo.splice(0).reverse()) await put();
    await expectNothingDone(null, 'could not reach the hub');

    const down = hub(() => refused(503, 'The store did not answer.'));
    configure({ url: down.url });
    await expectNothingDone(down, 'HTTP 503', 'The store did not answer.');
  });

  test('a hub that answers no id, naming the upgrade', async () => {
    const over = hub(statusOf({ projects: [{ id: sha, name: 'rafa' }] }));
    configure({ url: over.url });
    await expectNothingDone(over, 'answers no id', 'upgrade the hub');
  });

  test('a project the hub does not list, saying both readings and naming the grant', async () => {
    const over = hub(statusOf({ hubId: HUB_ID, projects: [{ id: 'b'.repeat(40), name: 'other' }] }));
    configure({ url: over.url });
    await expectNothingDone(over, `does not list the project ${sha}`, 'does not open it', `rafa-hub keys grant <key> --project=${sha}:full`);

    loggedIn(over.url);
    await expectNothingDone(over, `rafa-hub keys grant laptop --project=${sha}:full`);
  });

  test('a key at read, with the hub\'s line and the grant', async () => {
    const over = hub((asked) => (asked === STATUS
      ? null
      : refused(403, `laptop may not take effort.pull on project ${sha}.`)));
    configure({ url: over.url });
    loggedIn(over.url);
    await expectNothingDone(over, `may not take effort.pull on project ${sha}`, 'needs a key at full', `rafa-hub keys grant laptop --project=${sha}:full`);
    expect(over.asked).toEqual([STATUS, ACCESS, STATUS, ACCESS]);
  });

  test('a key at read on a single-project hub, whose grant names default', async () => {
    const reads: Front = (asked) => (asked === ACCESS
      ? refused(403, 'laptop may not take effort.pull for a request naming no project.')
      : null);
    for (const projects of [undefined, [{ id: 'default', name: 'default' }]]) {
      const over = hub((asked) => statusOf({ hubId: HUB_ID, projects })(asked) ?? reads(asked));
      configure({ url: over.url });
      await expectNothingDone(over, '--project=default:full');
    }
  });

  test('a key the hub answers no status to, and one it does not know', async () => {
    const paused = hub(() => refused(403, 'Key laptop is paused.'));
    configure({ url: paused.url });
    await expectNothingDone(paused, 'Key laptop is paused', 'If the key does not open this project', `--project=${sha}:full`);

    const unknown = hub(() => refused(401, 'Unknown key.'));
    configure({ url: unknown.url });
    await expectNothingDone(unknown, 'Unknown key', `rafa hub login ${unknown.url}`);
  });

  test('a secret that is not in the store, and a config naming none', async () => {
    const over = hub();
    configure({ url: over.url, tokenSecret: 'gone' });
    await expectNothingDone(over, 'name "gone"', `rafa hub login ${over.url}`);
    configure({ url: over.url, tokenSecret: null });
    await expectNothingDone(over, 'hub.tokenSecret', `rafa hub login ${over.url}`);
    expect(over.asked).toEqual([]);
  });

  test('a hub that is not the one the lock names, the line naming both ids', async () => {
    const over = hub();
    configure({});
    loggedIn(over.url, OTHER_ID);
    lockTo(OTHER_ID);
    await expectNothingDone(over, OTHER_ID, HUB_ID, 'name the address of the required hub');
  });

  test('a lock naming a hub this machine has not logged in to', async () => {
    configure({});
    lockTo(HUB_ID);
    await expectNothingDone(null, HUB_ID, 'has not logged in to it', 'rafa hub login <url>');
  });

  test('a lock that does not read, and a config that does not', async () => {
    configure({});
    writeFileSync(join(root, 'rafa.lock'), '{');
    await expectNothingDone(null, 'rafa.lock is not JSON');
    configure({ sync: 'pigeon' });
    await expectNothingDone(null, 'effort.sync');
  });

  test('no module for the strategy, keeping the config lines that load one', async () => {
    const over = hub();
    configure({ url: over.url, module: false });
    const run = await adopt();
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toStartWith('❌ rafa hub adopt: effort.sync is "service", and no module');
    expect(run.stderr).toContain('\nmodules:\n  - path: ');
    expect(over.asked).toEqual([]);
    expect(existsSync(sqliteStorePath(root))).toBe(false);
  });

  test('a word, and a value given to --dry-run', async () => {
    expect(await adopt(['now'])).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('Usage: rafa hub adopt [--dry-run]') });
    expect(await adopt(['--dry-run=maybe'])).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('--dry-run takes no value') });
  });
});

/** What the store holds of an adoption by {@link HUB_ID}. */
function recorded(): unknown {
  return readHubAdoption(sqliteStorePath(root), HUB_ID);
}

/** The terminal result of a json run. */
function resultOf({ stdout }: CapturedRun): unknown {
  return eventsOf(stdout).at(-1);
}

/** Leaves a session of another device of the project on `over`, taken from a store of its own in a clone. */
async function seedPeer(over: Hub, sessionId: string): Promise<void> {
  const mine = { project, root };
  const clone = join(scope, `peer-${sessionId}`);
  git(scope, 'clone', '-q', join(scope, 'origin.git'), join(clone, 'project'));
  mkdirSync(join(clone, 'home'));
  project = { root: join(clone, 'project'), home: join(clone, 'home') };
  ({ root } = project);
  configure({ url: over.url });
  record(sessionId, 'main');
  expect((await adopt()).exitCode).toBe(0);
  ({ project, root } = mine);
}

describe('what hub adopt does', () => {
  test('makes a store with an origin when there is none, and records the adoption with the key\'s name', async () => {
    const over = hub();
    configure({ url: over.url });
    loggedIn(over.url);
    expect(existsSync(sqliteStorePath(root))).toBe(false);

    const run = await adopt();

    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(readStoreOrigin(sqliteStorePath(root))).not.toBeNull();
    expect(recorded()).toEqual({ hubId: HUB_ID, project: sha, keyName: 'laptop', adoptedAt: expect.any(String) });
    const printed = lines(run.stdout);
    expect(printed).toEqual([
      'Total: 0 shared, 0 held',
      expect.stringMatching(/^hub: reachable, contract \d+, project rafa; pulled 0 rows$/),
      `Adopted: this store syncs with the hub ${HUB_ID} at ${over.url}, as the project ${sha}. A held row goes with the push after its branch is seen on origin.`,
    ]);
    expect(over.asked).toEqual([STATUS, ACCESS, STATUS, PULL, PUSH]);
  });

  test('pulls the hub\'s rows, pushes the shared ones, keeps the held ones, and prints both per table', async () => {
    const over = hub();
    await seedPeer(over, 'peer');
    configure({ url: over.url });
    record('s-1', 'main');
    record('s-2', 'main');
    record('s-3', LOCAL);

    const run = await adopt();

    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(lines(run.stdout).slice(0, 3)).toEqual([
      'sessions: 3 shared, 1 held',
      'Total: 3 shared, 1 held',
      expect.stringContaining('pulled 1 rows'),
    ]);
    expect(over.held('sessions').map((row) => row['session_id'])).toEqual(['peer', 's-1', 's-2']);
    expect([...openSqliteStore(root).keys('sessions')].sort()).toEqual(['peer', 's-1', 's-2', 's-3']);
    expect(recorded()).toMatchObject({ hubId: HUB_ID, keyName: null });
  });

  test('gives the counts as typed messages and as the data of the json result', async () => {
    const over = hub();
    configure({ url: over.url });
    record('s-1', 'main');
    record('s-2', LOCAL);
    const tables = [{ table: 'sessions', shared: 1, held: 1 }];
    const totals = { shared: 1, held: 1 };

    for (const [words, outcome] of [[['--dry-run'], 'dry-run'], [[], 'adopted']] as const) {
      const run = await adopt(['--output=json', ...words]);

      expect(run.exitCode).toBe(0);
      expect(eventsOf(run.stdout).filter((event) => JSON.stringify(event).includes('hub.adopt.'))).toEqual([
        expect.objectContaining({ type: 'log', message: 'sessions: 1 shared, 1 held', fields: { name: 'hub.adopt.table', data: tables[0] } }),
        expect.objectContaining({ type: 'log', message: 'Total: 1 shared, 1 held', fields: { name: 'hub.adopt.total', data: totals } }),
      ]);
      const adopted = outcome === 'adopted';
      expect(resultOf(run)).toMatchObject({
        ok: true,
        data: {
          outcome,
          hubId: HUB_ID,
          url: over.url,
          project: sha,
          keyName: null,
          adoptedAt: adopted
            ? expect.any(String)
            : null,
          tables,
          totals,
          problem: null,
          pull: adopted
            ? { added: 0, heldBack: 0, conflicts: 0 }
            : null,
          hub: adopted
            ? expect.stringContaining('hub: reachable')
            : null,
        },
      });
    }
  });

  test('reaches the hub the lock names through the hubs file, with no hub.url', async () => {
    const over = hub();
    configure({});
    loggedIn(over.url);
    lockTo(HUB_ID);
    record('s-1', 'main');
    expect((await adopt()).exitCode).toBe(0);
    expect(over.held('sessions')).toHaveLength(1);
    expect(recorded()).toMatchObject({ project: sha, keyName: 'laptop' });
  });

  test('names no key when the hub at the address is not the one that was logged in to', async () => {
    const over = hub();
    configure({ url: over.url });
    loggedIn(over.url, OTHER_ID);
    expect((await adopt()).exitCode).toBe(0);
    expect(recorded()).toMatchObject({ keyName: null });
  });

  test('shares a row whose branch only a pull request still shows, which the dry run counts as held', async () => {
    const over = hub();
    configure({ url: over.url });
    record('s-1', 'feat/gone');
    const roots: unknown[] = [];
    const adopting = createHubAdoptCommand({
      pullRequestHeads: async (given) => {
        roots.push(given);
        return async () => [{ headRefName: 'feat/gone', headRefOid: 'c'.repeat(40) }] as never;
      },
    });

    expect((await adopt(['--dry-run'], adopting)).stdout).toContain('Total: 0 shared, 1 held');
    expect(roots).toEqual([]);
    expect((await adopt([], adopting)).stdout).toContain('Total: 1 shared, 0 held');
    expect(roots).toEqual([{ root, stateRoot: root, home: project.home }]);
    expect(over.held('sessions')).toHaveLength(1);
  });

  test('counts the rows in conflict, and says where the store lists them', async () => {
    const over = hub();
    await seedPeer(over, 'both');
    configure({ url: over.url });
    openSqliteStore(root).append('sessions', [{ sessionId: 'both', gitBranchCounts: { main: 2 } } as unknown as SessionEffortRow]);
    const run = await adopt();
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('1 rows differ from the hub\'s copy. The store lists them in merge_conflicts.');
  });

  test('writes no record when the push fails, names the step, and completes when it is run again', async () => {
    let down = true;
    const over = hub((asked) => (asked === PUSH && down
      ? refused(503, 'The store did not answer.')
      : null));
    configure({ url: over.url });
    record('s-1', 'main');

    expectRefusal(await adopt(), 'HTTP 503', 'stopped at the push', 'no record was written', 'Next step: rafa hub adopt');
    expect(recorded()).toBeNull();
    expect(over.held('sessions')).toEqual([]);

    down = false;
    expect((await adopt()).exitCode).toBe(0);
    expect(recorded()).not.toBeNull();
    expect(over.held('sessions')).toHaveLength(1);
  });

  test('names the grant when the hub takes the pull and refuses the push', async () => {
    const over = hub((asked) => (asked === PUSH
      ? refused(403, `laptop may not take effort.push on project ${sha}.`)
      : null));
    configure({ url: over.url });
    loggedIn(over.url);
    expectRefusal(await adopt(), `effort.push on project ${sha}`, 'stopped at the push', `rafa-hub keys grant laptop --project=${sha}:full`);
    expect(recorded()).toBeNull();
  });

  test('cuts out the key a hub repeats, and sends a person back to this command', async () => {
    const over = hub((asked) => (asked === PUSH
      ? refused(400, `Refused: ${KEY}`)
      : null));
    configure({ url: over.url });
    // `adopt` fails the case when the key is printed.
    expectRefusal(await adopt(), 'Refused: <key>');

    over.standIn.setExtraMigrations(['9999-newer']);
    const behind = await adopt();
    expectRefusal(behind, 'this rafa is behind the hub', 'then rafa hub adopt', 'stopped at the pull');
    expect(behind.stderr).not.toContain('effort sync');
  });

  test('shows nothing of the query of hub.url, in the dry run and in a refusal', async () => {
    const over = hub();
    configure({ url: `${over.url}/?token=planted` });
    const counted = await adopt(['--dry-run']);
    expect(counted.stdout).toContain(` at ${over.url}.`);
    for (const { stdout, stderr } of [counted, await adopt()]) expect(`${stdout}${stderr}`).not.toContain('planted');
  });
});

describe('hub adopt --dry-run', () => {
  test('writes nothing over an adopted store with rows waiting: not the store, the cursor file or the state root', async () => {
    const over = hub();
    configure({ url: over.url });
    record('s-1', 'main');
    expect((await adopt()).exitCode).toBe(0);
    record('s-2', 'main');
    record('s-3', LOCAL);
    const files = Object.keys(filesUnder(root));
    expect(files).toEqual(expect.arrayContaining([sqliteStorePath(root), join(dirname(sqliteStorePath(root)), SYNC_STATE_FILE_NAME)]));
    const before = everything();
    const asked = over.asked.length;

    const run = await adopt(['--dry-run']);

    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(lines(run.stdout)).toEqual([
      'sessions: 2 shared, 1 held',
      'Total: 2 shared, 1 held',
      `Dry run: nothing was written, sent or pulled. The key opens the project ${sha} on the hub at ${over.url}. Next step: rafa hub adopt`,
    ]);
    expect(everything()).toEqual(before);
    expect(over.asked.slice(asked)).toEqual([STATUS, ACCESS]);
    expect(over.held('sessions')).toHaveLength(1);

    // The control: the same comparison over a run that does write.
    expect((await adopt()).exitCode).toBe(0);
    expect(everything()).not.toEqual(before);
  });

  test('counts zeros and makes no store or folder in a project that has none', async () => {
    const over = hub();
    configure({ url: over.url });
    const before = everything();
    const run = await adopt(['--dry-run']);
    expect(run.exitCode).toBe(0);
    expect(lines(run.stdout)[0]).toBe('Total: 0 shared, 0 held');
    expect(everything()).toEqual(before);
    expect(existsSync(dirname(sqliteStorePath(root)))).toBe(false);
  });

  test('says when git could not tell which rows are public, counting them as held', async () => {
    const over = hub();
    configure({ url: over.url });
    openSqliteStore(root).append('commits', [{ sha: 'd'.repeat(40), timestamp: '2026-12-30T08:00:00.000Z' } as CommitEffortRow]);
    // A branch of origin whose tip is an object that does not read; HEAD and the root commit still do.
    const broken = 'e'.repeat(40);
    mkdirSync(join(root, '.git', 'objects', 'ee'), { recursive: true });
    writeFileSync(join(root, '.git', 'objects', 'ee', broken.slice(2)), 'no object');
    writeFileSync(join(root, '.git', 'refs', 'remotes', 'origin', 'broken'), `${broken}\n`);
    const run = await adopt(['--dry-run', '--output=json']);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('git could not say what is on origin (');
    expect(resultOf(run)).toMatchObject({ data: { problem: expect.any(String), totals: { shared: 0, held: 1 } } });
  });
});
