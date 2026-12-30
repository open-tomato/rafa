/**
 * Which hub a project's sync reaches, run end to end: `rafa effort sync`
 * spawned as the real CLI (`./cli-capture.ts`) with the real
 * `rafa-sync-service` module, against stand-in hubs this process serves
 * (`packages/rafa-sync-service/src/testdata/stand-in-hub.ts`). The rule is
 * `resolveHubAddress`'s and the id check `hub-id-check.ts`'s, both in
 * `packages/rafa-effort/src/effort/sync/`; their own suites hold each row
 * over stubs, and this one holds that a command over real files obeys them.
 *
 * Every case plants a fixture of its own: a repository whose
 * `.rafa/config.yaml`, and `rafa.lock` when it is locked, are committed,
 * with one commit row in its store, beside a scratch HOME and a secrets
 * file. A locked project's hubs file is written by `writeHubEntry`, as a
 * login leaves it. Every spawn names the secrets file, so no case reaches
 * the system secret store.
 *
 * ## The controls
 *
 * A hub that must see nothing has read no status, taken no push and no pull
 * of the device's, and holds no row. Each such reading sits beside a run of
 * the same fixture that does reach that hub or another, so the silence is
 * the rule's and not a hub nothing could reach. A decoy hub answers the id
 * the lock requires, so the id check cannot stand in for the address rule.
 */
import type { CapturedRun, ScratchRepo } from './cli-capture.js';
import type { SeenRequest, StandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';
import type { CommitEffortRow } from '@open-tomato/rafa/store';

import '../config-registry.js';

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { writeHubEntry } from '@open-tomato/rafa/project/hubs-file';
import { LOCK_FILE, writeLockSection } from '@open-tomato/rafa/project/lock';
import { encodeWirePayload, openSqliteStore, WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { SQLITE_MIGRATIONS } from '@open-tomato/rafa/store/migrations';

import { startStandInHub } from '../../packages/rafa-sync-service/src/testdata/stand-in-hub.js';

import { expectExit, plantProjectConfig, plantScratchRepo, spawnedEnv, startRafa } from './cli-capture.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-address-sync-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

let hubs: StandInHub[] = [];

afterEach(async () => {
  await Promise.all(hubs.map((started) => started.stop()));
  hubs = [];
});

/** How long one case may take: up to three spawned runs of a few seconds each. */
const CASE_TIMEOUT_MS = 90_000;

/** The sync-service package, the module whose `service` strategy a fixture loads. */
const SYNC_SERVICE_PACKAGE = fileURLToPath(new URL('../../packages/rafa-sync-service', import.meta.url));

/** The id the lock requires, and another hub's. */
const HUB_ID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const OTHER_ID = '9c8b7a6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

/** The secret a hubs file entry names, and the one a project's own file names, each with its token. */
const ENTRY_SECRET = 'entry-hub-token';
const ENTRY_TOKEN = 'ghp_entry_hub_token_0000000001';
const PROJECT_SECRET = 'project-hub-token';
const PROJECT_TOKEN = 'ghp_project_hub_token_00000002';

/** The secret a login to another hub than the lock's leaves, and its token. */
const OTHER_SECRET = 'other-hub-token';
const OTHER_TOKEN = 'ghp_other_hub_token_0000000003';

/** The device name the seeding push gives, so its request is told apart from a fixture's. */
const SEEDER = 'peer';

/** The sha of the one commit row each fixture's store holds. */
const ROW_SHA = 'a1'.repeat(20);

/**
 * A stand-in hub answering `hubId`, or no id when it is null, holding this
 * rafa's migrations and no row: a hub holding none is refused as behind.
 */
async function startHub(hubId: string | null): Promise<StandInHub> {
  const hub = startStandInHub();
  hubs = [...hubs, hub];
  hub.setHubId(hubId);
  const body = encodeWirePayload({
    format: WIRE_FORMAT,
    version: WIRE_VERSION,
    migrations: SQLITE_MIGRATIONS.map(({ id }) => id),
    tables: {},
    cursor: {},
  });
  const seeded = await fetch(`${hub.url}/v1/push?device=${SEEDER}`, { method: 'POST', body });
  if (!seeded.ok) throw new Error(`the stand-in hub refused the seeding push: ${String(seeded.status)}`);
  return hub;
}

/** The pushes and pulls `hub` took from a fixture, the seeding push left out. */
function fromFixture(hub: StandInHub): readonly SeenRequest[] {
  return hub.requests.filter(({ device }) => device !== SEEDER);
}

/** Fails unless `hub` was asked nothing by a fixture and holds no row of one. */
function expectUntouched(hub: StandInHub): void {
  expect(hub.statusReads()).toBe(0);
  expect(fromFixture(hub)).toEqual([]);
  expect(hub.held('commits')).toEqual([]);
}

/** Fails unless `hub` took the fixture's row, every request under `token`. */
function expectSynced(hub: StandInHub, token: string): void {
  const requests = fromFixture(hub);
  expect(requests.map(({ method }) => method).sort()).toEqual(['GET', 'POST']);
  expect(requests.map(({ authorization }) => authorization)).toEqual(requests.map(() => `Bearer ${token}`));
  expect(hub.held('commits').map((row) => row['sha'])).toEqual([ROW_SHA]);
}

/** One case's project: its scratch repository, the secrets file its runs read, and its root commit. */
interface Fixture {
  readonly scratch: ScratchRepo;
  readonly secretsFile: string;
  readonly rootCommit: string;
}

/** What a fixture's committed files say. */
interface FixtureInput {
  /** The `hub.url` the project's own config names; it names no `hub` block when left out. */
  readonly trackedUrl?: string;
  /** What `rafa.lock` holds: the `hub` section, the `rafa` section alone, or no lock at all. */
  readonly lock: 'hub' | 'rafa' | 'none';
}

/** Runs `git` in the fixture's repository, under its scratch HOME. */
function git(scratch: ScratchRepo, ...args: string[]): string {
  return execFileSync('git', args, { cwd: scratch.repo, env: spawnedEnv(scratch, {}), encoding: 'utf8' }).trim();
}

/** The project config: `service` through the sync module, and `hub.url` when the project names one. */
function configText(trackedUrl: string | undefined): string {
  return [
    'effort:',
    '  sync: service',
    '  syncRefs: all',
    ...trackedUrl === undefined
      ? []
      : ['hub:', `  url: ${trackedUrl}`, `  tokenSecret: ${PROJECT_SECRET}`],
    'modules:',
    `  - path: ${SYNC_SERVICE_PACKAGE}`,
    'allowList:',
    '  - "@open-tomato/rafa-sync-service"',
    '',
  ].join('\n');
}

/** Plants a fixture whose config and lock are committed, its store holding one commit row. */
function plantFixture({ trackedUrl, lock }: FixtureInput): Fixture {
  const scratch = plantScratchRepo(tempBase, { project: false });
  plantProjectConfig(scratch.repo, configText(trackedUrl));
  git(scratch, 'add', '.rafa/config.yaml');
  git(scratch, 'commit', '-q', '--no-verify', '-m', 'config');
  const rootCommit = git(scratch, 'rev-list', '--max-parents=0', 'HEAD');

  if (lock === 'rafa') writeLockSection(scratch.repo, 'rafa', '0.62.0');
  if (lock === 'hub') writeLockSection(scratch.repo, 'hub', { id: HUB_ID, project: rootCommit, adoption: 'required' });
  if (lock !== 'none') {
    git(scratch, 'add', LOCK_FILE);
    git(scratch, 'commit', '-q', '--no-verify', '-m', 'lock');
  }

  openSqliteStore(scratch.repo).append('commits', [{ sha: ROW_SHA, timestamp: '2026-10-01T08:00:00.000Z' } as CommitEffortRow]);

  const secretsFile = join(dirname(scratch.repo), 'secrets.json');
  writeFileSync(secretsFile, JSON.stringify({ rafa: {} }), 'utf8');
  return { scratch, secretsFile, rootCommit };
}

/** Stores every token in the fixture's secrets file, the test's secret store. */
function storeSecrets({ secretsFile }: Fixture): void {
  const tokens = { [ENTRY_SECRET]: ENTRY_TOKEN, [PROJECT_SECRET]: PROJECT_TOKEN, [OTHER_SECRET]: OTHER_TOKEN };
  writeFileSync(secretsFile, JSON.stringify({ rafa: tokens }), 'utf8');
}

/** Leaves what a login to the required hub at `url` leaves: its hubs file entry and the stored secret. */
function logIn(fixture: Fixture, url: string): void {
  writeHubEntry(fixture.scratch.home, HUB_ID, { url, tokenSecret: ENTRY_SECRET, keyName: 'laptop' });
  storeSecrets(fixture);
}

/** The person's own config file under the fixture's HOME. */
function userConfigPath({ scratch }: Fixture): string {
  return join(scratch.home, '.rafa', 'config.yaml');
}

/** Sets `hub.url` in the person's own config. */
function setPersonalUrl(fixture: Fixture, url: string): void {
  const path = userConfigPath(fixture);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `hub:\n  url: ${url}\n`, 'utf8');
}

/** Runs `rafa effort sync` in the fixture without blocking the hubs this process serves. */
async function sync({ scratch, secretsFile }: Fixture): Promise<CapturedRun> {
  const run = await startRafa(scratch, scratch.repo, ['effort', 'sync'], { RAFA_TEST_SECRETS_FILE: secretsFile }).result;
  for (const token of [ENTRY_TOKEN, PROJECT_TOKEN, OTHER_TOKEN]) expect(`${run.stdout}${run.stderr}`).not.toContain(token);
  return run;
}

/** The lines of a run that the sync wrote: a contact's own and the hub line. */
function syncLines({ stdout, stderr }: CapturedRun): readonly string[] {
  return `${stdout}\n${stderr}`.split('\n').filter((line) => line.includes('effort sync:') || line.startsWith('hub:'));
}

/** The hub line of a sync that pulled nothing: no other device pushed a row. */
function hubLineOf({ rootCommit }: Fixture): string {
  return `hub: reachable, contract 1, project ${rootCommit}; pulled 0 rows`;
}

describe('rafa effort sync in a locked project, spawned', () => {
  it('is refused naming rafa hub login with no hubs entry, and syncs once the entry and the secret exist', async () => {
    const hub = await startHub(HUB_ID);
    const fixture = plantFixture({ lock: 'hub' });

    const refused = await sync(fixture);

    expectExit(refused, 1, fixture.scratch);
    expect(syncLines(refused)).toEqual([
      `warn: effort sync: rafa.lock requires the hub ${HUB_ID}, and this machine has not logged in to it.`
      + ' Next step: rafa hub login <url>',
    ]);
    expectUntouched(hub);

    logIn(fixture, hub.url);
    const synced = await sync(fixture);

    expectExit(synced, 0, fixture.scratch);
    expect(syncLines(synced)).toEqual([hubLineOf(fixture)]);
    expectSynced(hub, ENTRY_TOKEN);
  }, CASE_TIMEOUT_MS);

  it('passes over the hub.url the project tracks, which an unlocked checkout of it reaches', async () => {
    const required = await startHub(HUB_ID);
    const decoy = await startHub(HUB_ID);
    const fixture = plantFixture({ trackedUrl: decoy.url, lock: 'hub' });
    logIn(fixture, required.url);

    const locked = await sync(fixture);

    expectExit(locked, 0, fixture.scratch);
    expect(syncLines(locked)).toEqual([hubLineOf(fixture)]);
    expectSynced(required, ENTRY_TOKEN);
    expectUntouched(decoy);

    rmSync(join(fixture.scratch.repo, LOCK_FILE));
    const unlocked = await sync(fixture);

    expectExit(unlocked, 0, fixture.scratch);
    expectSynced(decoy, PROJECT_TOKEN);
  }, CASE_TIMEOUT_MS);

  it('refuses a hub.url of the person\'s that reaches another hub, sending neither hub a row nor that hub the required one\'s key', async () => {
    const required = await startHub(HUB_ID);
    const other = await startHub(OTHER_ID);
    const fixture = plantFixture({ lock: 'hub' });
    logIn(fixture, required.url);
    writeHubEntry(fixture.scratch.home, OTHER_ID, { url: other.url, tokenSecret: OTHER_SECRET, keyName: 'laptop' });
    setPersonalUrl(fixture, other.url);

    const refused = await sync(fixture);

    expectExit(refused, 1, fixture.scratch);
    expect(syncLines(refused)).toEqual([
      `warn: effort sync: rafa.lock requires the hub ${HUB_ID}, and the hub at ${other.url} is ${OTHER_ID};`
      + ' nothing was sent or merged. Next step: name the address of the required hub,'
      + ' with rafa hub login <url> or in a hub.url of your own',
    ]);
    expect(other.statusAuthorizations).toEqual([`Bearer ${OTHER_TOKEN}`]);
    expect(fromFixture(other)).toEqual([]);
    expect(other.held('commits')).toEqual([]);
    expectUntouched(required);

    rmSync(userConfigPath(fixture));
    const synced = await sync(fixture);

    expectExit(synced, 0, fixture.scratch);
    expectSynced(required, ENTRY_TOKEN);
  }, CASE_TIMEOUT_MS);
});

describe('rafa effort sync in an unlocked project, spawned', () => {
  it.each([
    ['no rafa.lock', 'none'],
    ['a rafa.lock holding rafa alone', 'rafa'],
  ] as const)('syncs with a hub that answers no id, under %s', async (_label, lock) => {
    const hub = await startHub(null);
    const fixture = plantFixture({ trackedUrl: hub.url, lock });
    storeSecrets(fixture);

    const synced = await sync(fixture);

    expectExit(synced, 0, fixture.scratch);
    expect(syncLines(synced)).toEqual([hubLineOf(fixture)]);
    expectSynced(hub, PROJECT_TOKEN);
  }, CASE_TIMEOUT_MS);
});
