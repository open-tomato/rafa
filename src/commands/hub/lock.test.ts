/**
 * Tests for `rafa hub lock [--check]` (`src/commands/hub/lock.ts`) and the
 * hub it asks (`src/commands/hub/hub-choice.ts`), dispatched over a
 * registry holding that command alone, inside a scratch repository with
 * one commit, against a hub of the case's own on port 0. The home and the
 * secrets file are scratch, so no case reaches the real `~/.rafa/` or the
 * system's secret store.
 *
 * A refusal case plants a lock and compares its bytes afterwards.
 * {@link lock} fails a case whose output or lock holds a key, and one
 * whose lock holds the address of a hub.
 *
 * No setting of rafa's carries `hubReads` yet, so the cases about the
 * `project` section register {@link PLANTED}, a setting of their own.
 */
import type { CapturedRun, PlantedProject } from '../../tests/cli-capture.js';
import type { ConfigSection } from '@open-tomato/rafa/core/config';
import type { HubEntry } from '@open-tomato/rafa/project/hubs-file';

import '../../config-registry.js';

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { registerConfigSections, restoreConfigSections } from '@open-tomato/rafa/core/config';
import { hubsFilePath, writeHubEntry } from '@open-tomato/rafa/project/hubs-file';
import { lockPath, parseProjectLock, projectLockText, writeLockSections } from '@open-tomato/rafa/project/lock';
import { projectKeysDigest } from '@open-tomato/rafa/project/lock-project';
import { gitIdentityEnv } from '@open-tomato/rafa/tests/git-identity';

import { dispatchInProject, eventsOf, plantProject, plantProjectConfig } from '../../tests/cli-capture.js';

import command from './lock.js';

const HUB_ID = '3f0c1f5e-8f0a-4c3b-9a35-0f6f1f3a2b1c';
const OTHER_ID = '9b2d7c10-55aa-4d0e-8a11-6c1b2a3d4e5f';
const KEY = `rafa_${'Kq7'.repeat(14)}x`;
const OTHER_KEY = `rafa_${'Zw4'.repeat(14)}y`;
const SECRET = 'rafa-hub@one';
const OTHER_SECRET = 'rafa-hub@other';

/** A config that syncs with no hub, and one that chose the hub's strategy. */
const LOCAL = 'effort:\n  sync: local\n';
const SERVICE = 'effort:\n  sync: service\n';

/** What a status answers beside its version. */
type Status = Readonly<Record<string, unknown>>;

/** A hub of a case: its address, and the key of each request it was sent. */
interface Hub {
  readonly url: string;
  readonly keys: string[];
}

let scope = '';
let project: PlantedProject = { root: '', home: '' };
let root = '';
let sha = '';
let secretsFile = '';
let addresses: string[] = [];
const undo: (() => void | Promise<void>)[] = [];

beforeEach(() => {
  scope = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-lock-')));
  project = plantProject(scope, LOCAL);
  ({ root } = project);
  const git = (...args: readonly string[]): string => execFileSync('git', [...args], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', HOME: project.home, GIT_CONFIG_NOSYSTEM: '1', ...gitIdentityEnv() },
  }).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first');
  sha = git('rev-parse', 'HEAD');
  secretsFile = join(scope, 'secrets.json');
  writeFileSync(secretsFile, JSON.stringify({ rafa: { [SECRET]: KEY, [OTHER_SECRET]: OTHER_KEY } }));
  addresses = [];
});

afterEach(async () => {
  for (const put of undo.splice(0).reverse()) await put();
  rmSync(scope, { recursive: true, force: true });
});

/** Starts a hub answering its status with `answer`, the case's project listed when it is left out. */
function hub(answer: Status | (() => Response) = { hubId: HUB_ID, projects: [{ id: sha, name: 'rafa' }] }): Hub {
  const keys: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      keys.push(`${new URL(request.url).pathname} ${request.headers.get('authorization') ?? 'none'}`);
      return typeof answer === 'function'
        ? answer()
        : Response.json({ success: true, data: { version: '0.0.0', ...answer } });
    },
  });
  undo.push(() => server.stop(true));
  const url = `http://127.0.0.1:${String(server.port)}`;
  addresses.push(url);
  return { url, keys };
}

/** Writes the entry a login leaves for the hub `id` at `url`. */
function loggedIn(url: string, id: string = HUB_ID, entry: Partial<HubEntry> = {}): void {
  writeHubEntry(project.home, id, { url, tokenSecret: SECRET, keyName: 'laptop', ...entry });
}

/** Writes the person's own config. */
function personalConfig(text: string): void {
  mkdirSync(join(project.home, '.rafa'), { recursive: true });
  writeFileSync(join(project.home, '.rafa', 'config.yaml'), text);
}

/** The lock's text, or null when there is none. */
function lockText(): string | null {
  return existsSync(lockPath(root))
    ? readFileSync(lockPath(root), 'utf8')
    : null;
}

/** Runs `rafa hub lock`, and fails when what it wrote holds a key, or the lock an address. */
async function lock(...words: readonly string[]): Promise<CapturedRun> {
  const run = await dispatchInProject(
    [...words.filter((word) => word.startsWith('--output')), 'hub', 'lock', ...words.filter((word) => !word.startsWith('--output'))],
    [{ name: 'hub', summary: 'the hub' }],
    [command],
    project,
    { RAFA_TEST: '1', RAFA_TEST_SECRETS_FILE: secretsFile },
  );
  const written = lockText() ?? '';
  expect([KEY, OTHER_KEY].filter((key) => `${run.stdout}${run.stderr}${written}`.includes(key))).toEqual([]);
  expect(addresses.filter((url) => written.includes(url))).toEqual([]);
  return run;
}

/** Expects `run` to have ended with exit code 1 on one line holding each of `parts`. */
function expectRefusal({ exitCode, stderr }: CapturedRun, ...parts: readonly string[]): void {
  expect({ exitCode, lines: stderr.trimEnd().split('\n').length }).toEqual({ exitCode: 1, lines: 1 });
  expect(stderr).toStartWith('❌ rafa hub lock: ');
  for (const part of parts) expect(stderr).toContain(part);
}

/** Plants a lock naming the hub `id` beside a rafa version, and answers its text. */
function plantLock(id: string = HUB_ID, keys: Readonly<Record<string, unknown>> = {}): string {
  writeLockSections(root, {
    rafa: '0.62.0',
    hub: { id, project: sha, adoption: 'required' },
    project: { digest: projectKeysDigest(keys), keys },
  });
  return lockText() ?? '';
}

/** Registers one more setting, `planted.limit`, that a hub reads: 3 unless a config sets it. */
function plantHubReads(): void {
  const PLANTED = {
    package: 'planted',
    settings: {
      planted: {
        key: 'planted.limit',
        read: (raw: unknown): object => ({ value: raw, problems: [], extras: [] }),
        cli: false,
        hubReads: true,
      },
    },
    defaults: { planted: 3 },
  } as unknown as ConfigSection;
  const saved = registerConfigSections([PLANTED]);
  undo.push(() => {
    restoreConfigSections(saved);
  });
}

describe('what hub lock refuses, writing nothing', () => {
  test('a lock naming another hub, the line naming both ids', async () => {
    const { url, keys } = hub();
    loggedIn(url, OTHER_ID);
    const before = plantLock(OTHER_ID);
    expectRefusal(await lock(), OTHER_ID, HUB_ID, 'take the hub section out of rafa.lock');
    expect(lockText()).toBe(before);
    expect(keys).toEqual([`/v1/status Bearer ${KEY}`]);
  });

  test('a lock naming a hub this machine has not logged in to, asking the hub it knows nothing', async () => {
    const { url, keys } = hub();
    loggedIn(url);
    const before = plantLock(OTHER_ID);
    expectRefusal(await lock(), OTHER_ID, 'has not logged in to it', 'rafa hub login <url>');
    expect(lockText()).toBe(before);
    expect(keys).toEqual([]);
  });

  test('a lock naming another hub than the person\'s own hub.url, asked with that hub\'s key', async () => {
    const mine = hub();
    const locked = hub({ hubId: OTHER_ID });
    loggedIn(mine.url);
    loggedIn(locked.url, OTHER_ID, { tokenSecret: OTHER_SECRET });
    personalConfig(`hub:\n  url: ${mine.url}\n`);
    const before = plantLock(OTHER_ID);
    expectRefusal(await lock(), OTHER_ID, HUB_ID);
    expect(lockText()).toBe(before);
    expect([mine.keys, locked.keys]).toEqual([[`/v1/status Bearer ${KEY}`], []]);
  });

  test.each([{}, { hubId: null }])('a hub that answers no id, %p, naming the upgrade', async (answer) => {
    loggedIn(hub(answer).url);
    expectRefusal(await lock(), 'answers no id', 'upgrade the hub');
    expect(lockText()).toBeNull();
  });

  test('a hub that does not list the project, saying both readings and naming the grant', async () => {
    for (const projects of [[], [{ id: 'b'.repeat(40), name: 'other' }]]) {
      loggedIn(hub({ hubId: HUB_ID, projects }).url);
      expectRefusal(await lock(), `does not list the project ${sha}`, 'does not open it', `rafa-hub keys grant laptop --project=${sha}:full`);
      expect(lockText()).toBeNull();
    }
  });

  test('several known hubs with no hub.url, listing them and asking neither', async () => {
    const one = hub();
    const other = hub();
    loggedIn(one.url);
    loggedIn(other.url, OTHER_ID, { tokenSecret: OTHER_SECRET });
    expectRefusal(await lock(), 'several hubs', one.url, other.url, 'set hub.url');
    expect([...one.keys, ...other.keys]).toEqual([]);
    expect(lockText()).toBeNull();
  });

  test('a machine that knows no hub', async () => {
    expectRefusal(await lock(), 'has not logged in to a hub', 'rafa hub login <url>');
  });

  test('a hub.url this machine has no key for, showing nothing of its query', async () => {
    const { url, keys } = hub();
    personalConfig(`hub:\n  url: ${url}/?token=planted\n`);
    const run = await lock();
    expectRefusal(run, `no key for the hub at ${url}.`, `rafa hub login ${url}.`);
    expect(run.stderr).not.toContain('planted');
    expect(keys).toEqual([]);
  });

  test('a secret that is not in the store', async () => {
    const { url, keys } = hub();
    loggedIn(url, HUB_ID, { tokenSecret: 'gone' });
    expectRefusal(await lock(), 'name "gone"', `rafa hub login ${url}`);
    expect(keys).toEqual([]);
  });

  test('a hub that refuses the key, and one that is not there', async () => {
    loggedIn(hub(() => Response.json({ success: false, error: 'Unknown key.' }, { status: 401 })).url);
    expectRefusal(await lock(), 'HTTP 401', 'Unknown key', 'rafa hub login http://');

    loggedIn(hub(() => new Response('down', { status: 503 })).url);
    expectRefusal(await lock(), 'HTTP 503');
    expect(lockText()).toBeNull();
  });

  test('a hub.project a lock cannot name, and a repository with no commit', async () => {
    const { url, keys } = hub();
    loggedIn(url);
    plantProjectConfig(root, `${LOCAL}hub:\n  project: my-project\n`);
    expectRefusal(await lock(), 'hub.project is "my-project"', 'root commit sha');

    plantProjectConfig(root, LOCAL);
    rmSync(join(root, '.git'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: root, env: { PATH: process.env['PATH'] ?? '', HOME: project.home } });
    expectRefusal(await lock(), 'has no commit', 'commit once');
    expect(keys).toEqual([]);
  });

  test('a lock, a hubs file or a config that does not read, in its own words', async () => {
    const { url, keys } = hub();
    loggedIn(url);
    writeFileSync(lockPath(root), '{');
    expectRefusal(await lock(), 'rafa.lock is not JSON');
    expect(lockText()).toBe('{');
    rmSync(lockPath(root));

    writeFileSync(hubsFilePath(project.home), '[]');
    expectRefusal(await lock(), hubsFilePath(project.home));

    plantProjectConfig(root, 'effort:\n  sync: pigeon\n');
    expectRefusal(await lock(), 'effort.sync');
    expect(keys).toEqual([]);
    expect(lockText()).toBeNull();
  });

  test('a lock that cannot be written', async () => {
    loggedIn(hub().url);
    const before = plantLock();
    chmodSync(lockPath(root), 0o400);
    if (process.getuid?.() !== 0) expectRefusal(await lock(), 'rafa.lock');
    expect(lockText()).toBe(before);
  });

  test('a word, and a value given to --check', async () => {
    const word = await lock('https://hub.example.org');
    expect(word).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('Usage: rafa hub lock [--check]') });
    expect(await lock('--check=maybe')).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('--check takes no value') });
  });
});

describe('what hub lock writes', () => {
  test('the two sections over the one hub this machine knows, ending on the git add line', async () => {
    const { url, keys } = hub();
    loggedIn(url);
    const run = await lock();

    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(parseProjectLock(lockText() ?? '')).toEqual({
      lockfileVersion: 2,
      rafa: null,
      hub: { id: HUB_ID, project: sha, adoption: 'required' },
      project: { digest: projectKeysDigest({}), keys: {} },
    });
    expect(keys).toEqual([`/v1/status Bearer ${KEY}`]);
    const lines = run.stdout.trimEnd().split('\n');
    expect(lines.at(-1)).toBe('  git add rafa.lock');
    expect(lines[0]).toContain(lockPath(root));
    expect(run.stdout).not.toContain('rafa hub login');
  });

  test('beside the rafa section, and the same bytes when it runs again', async () => {
    loggedIn(hub().url);
    writeFileSync(lockPath(root), projectLockText('0.62.0'));
    expect((await lock()).exitCode).toBe(0);
    const first = lockText();
    expect(first).toBe(plantLock());
    expect((await lock()).exitCode).toBe(0);
    expect(lockText()).toBe(first);
  });

  test('in json mode, the lock as the data of the result', async () => {
    loggedIn(hub().url);
    const run = await lock('--output=json');
    expect(eventsOf(run.stdout).at(-1)).toMatchObject({
      ok: true,
      data: { outcome: 'written', path: lockPath(root), hubId: HUB_ID, project: sha, keys: [], digest: projectKeysDigest({}), loginNeeded: null },
    });
  });

  test.each([
    ['leaves its projects out', { hubId: HUB_ID }],
    ['lists default alone', { hubId: HUB_ID, projects: [{ id: 'default', name: 'team/repo' }] }],
  ])('for a single-project hub, which %s', async (_what, answer) => {
    loggedIn(hub(answer).url);
    expect((await lock()).exitCode).toBe(0);
    expect(parseProjectLock(lockText() ?? '').hub?.project).toBe(sha);
  });

  test('the project hub.project names', async () => {
    const id = 'c'.repeat(40);
    loggedIn(hub({ hubId: HUB_ID, projects: [{ id, name: 'fork' }] }).url);
    plantProjectConfig(root, `${LOCAL}hub:\n  project: ${id}\n`);
    expect((await lock()).exitCode).toBe(0);
    expect(parseProjectLock(lockText() ?? '').hub?.project).toBe(id);
  });

  test('for the hub hub.url says, of several, with the key its login kept', async () => {
    const one = hub();
    const other = hub({ hubId: OTHER_ID, projects: [{ id: sha, name: 'rafa' }] });
    loggedIn(one.url);
    loggedIn(other.url, OTHER_ID, { tokenSecret: OTHER_SECRET });
    personalConfig(`hub:\n  url: ${other.url}/\n  tokenSecret: ${SECRET}\n`);
    expect((await lock()).exitCode).toBe(0);
    expect(parseProjectLock(lockText() ?? '').hub?.id).toBe(OTHER_ID);
    expect([one.keys, other.keys]).toEqual([[], [`/v1/status Bearer ${OTHER_KEY}`]]);
  });

  test('for a hub known from hub.url and hub.tokenSecret alone, naming the login still to run', async () => {
    const { url, keys } = hub();
    personalConfig(`hub:\n  url: ${url}\n  tokenSecret: ${SECRET}\n`);
    const run = await lock();
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain(`rafa hub login ${url}\n`);
    expect(keys).toEqual([`/v1/status Bearer ${KEY}`]);
  });

  test('for a hub set up anew at one address, which is one hub', async () => {
    const { url } = hub();
    loggedIn(url, OTHER_ID, { tokenSecret: OTHER_SECRET });
    loggedIn(url);
    expect((await lock()).exitCode).toBe(0);
    expect(parseProjectLock(lockText() ?? '').hub?.id).toBe(HUB_ID);
  });

  test('for a locked project, passing over a hub.url its own files set', async () => {
    const mine = hub();
    const planted = hub();
    loggedIn(mine.url);
    plantLock();
    plantProjectConfig(root, `${LOCAL}hub:\n  url: ${planted.url}\n`);
    expect((await lock()).exitCode).toBe(0);
    expect([mine.keys.length, planted.keys.length]).toEqual([1, 0]);
  });

  test('for a project that chose service and names no hub.url yet', async () => {
    loggedIn(hub().url);
    plantProjectConfig(root, SERVICE);
    expect((await lock()).exitCode).toBe(0);
    expect(await lock('--check')).toMatchObject({ exitCode: 0, stderr: '' });
  });

  test('the settings a hub reads, from the project\'s files and never from the person\'s', async () => {
    plantHubReads();
    loggedIn(hub().url);
    personalConfig('planted:\n  limit: 99\n');
    expect((await lock()).exitCode).toBe(0);
    expect(parseProjectLock(lockText() ?? '').project?.keys).toEqual({ 'planted.limit': 3 });

    plantProjectConfig(root, `${LOCAL}planted:\n  limit: 5\n`);
    expect((await lock()).exitCode).toBe(0);
    expect(parseProjectLock(lockText() ?? '').project).toEqual({ digest: projectKeysDigest({ 'planted.limit': 5 }), keys: { 'planted.limit': 5 } });
  });
});

describe('hub lock --check', () => {
  /** Runs the check with no secret store and a hub that must not be asked, and expects the lock untouched. */
  async function check(...words: readonly string[]): Promise<CapturedRun> {
    const { url, keys } = hub();
    loggedIn(url);
    rmSync(secretsFile);
    const before = lockText();
    const run = await lock('--check', ...words);
    expect(keys).toEqual([]);
    expect(lockText()).toBe(before);
    writeFileSync(secretsFile, '{}');
    return run;
  }

  test('passes a lock that matches the config', async () => {
    plantLock();
    const run = await check();
    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(run.stdout).toContain('matches the config');
    expect(run.stdout).not.toContain('git add');
    expect(eventsOf((await check('--output=json')).stdout).at(-1)).toMatchObject({ ok: true, data: { outcome: 'matches', hubId: HUB_ID } });
  });

  test('passes where nobody has a home config, a hubs file or a login, as in a pull request', async () => {
    plantLock();
    expect(existsSync(join(project.home, '.rafa'))).toBe(false);
    expect((await lock('--check')).exitCode).toBe(0);
  });

  test('refuses a project with no lock, and a lock with no hub section', async () => {
    expectRefusal(await check(), 'there is no rafa.lock', 'Next step: rafa hub lock');
    writeFileSync(lockPath(root), projectLockText('0.62.0'));
    expectRefusal(await check(), 'rafa.lock has no hub section', 'Next step: rafa hub lock');
  });

  test('refuses no hub section ahead of a config that chose service and names no hub.url', async () => {
    plantProjectConfig(root, SERVICE);
    expectRefusal(await check(), 'there is no rafa.lock');
  });

  test('refuses a lock with no project section', async () => {
    writeLockSections(root, { hub: { id: HUB_ID, project: sha, adoption: 'required' } });
    expectRefusal(await check(), 'has no project section');
    plantHubReads();
    expectRefusal(await check(), 'has no project section', 'planted.limit');
  });

  test('refuses a project section the config moved away from, naming the key and neither value', async () => {
    plantHubReads();
    plantLock(HUB_ID, { 'planted.limit': 3 });
    expect((await check()).exitCode).toBe(0);

    plantProjectConfig(root, `${LOCAL}planted:\n  limit: 98765\n`);
    const run = await check();
    expectRefusal(run, 'differs from the config in planted.limit.');
    expect(run.stderr).not.toContain('98765');
  });

  test('refuses a key the config no longer gives, and a digest that is not of its keys', async () => {
    plantLock(HUB_ID, { 'planted.gone': 1 });
    expectRefusal(await check(), 'planted.gone');

    writeLockSections(root, { project: { digest: projectKeysDigest({ other: 1 }), keys: {} } });
    expectRefusal(await check(), 'digest');
  });
});
