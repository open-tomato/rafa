/**
 * The named builds of a served hub: a real hub server (`server.ts`) over
 * the real `sqlite` connector, its vector extension held off, rebuilding
 * after each push, while `rafa-hub index rollback` runs as a process of
 * its own (`bin.ts`, spawned, never imported) over the same store.
 *
 * Opening the connector makes an empty build, and each of two pushes with
 * new rows makes one more. The refused rollback, of a name no build has,
 * exits 1 with one line listing the three, and changes nothing. The
 * rollback to the first push's build sends the hub no signal: the
 * following search of the index the server opened answers from that
 * build, and a third push makes a build that serves in its place.
 *
 * The hub has no search route, so "what the hub serves" is asked of the
 * index the running server holds.
 */
import type { StandInGitHub } from './identity/testdata/stand-in-github.js';
import type { HubLogEntry, HubServer } from './server.js';
import type { QuotableTemplate } from './store/contract-quotables.js';
import type { HubIndex, IndexBuildSummary } from './store/port.js';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodeWirePayload } from '@open-tomato/rafa/store';
import { createLoaderState } from '@open-tomato/rafa-index/loader';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';

import { DEFAULT_PROJECT_ID, HUB_CONFIG_ENV } from './config.js';
import { openGitHubIdentity } from './identity/github.js';
import { startStandInGitHub } from './identity/testdata/stand-in-github.js';
import { HUB_ROUTES, startHubServer } from './server.js';
import { quotableBuilders, readQuotableTemplate } from './store/contract-quotables.js';
import { connectSqliteHub } from './store/sqlite.js';

const BIN = join(import.meta.dir, 'bin.ts');
const REPOSITORY = 'open-tomato/rafa';
const WRITER = 'ghp_hub_builds_writer_00001';
const VERSION = '0.0.0-hub-builds';
const STORE_FILE = 'rafa-hub.sqlite';
const DEVICE = 'aaaaaaaa-0000-4000-8000-00000000000a';
const CONTRACT_VERSION = 1;

/** How long a rebuild, or the spawned command, may take. */
const WITHIN_MS = 15_000;

/** The case's own timeout: its pushes, their rebuilds and a child. */
const CASE_TIMEOUT_MS = 60_000;

/** The words each fixture finding carries in its `what`, in push order. */
const WORDS = ['zebrafish', 'quokka', 'axolotl'] as const;

let root = '';
let github: StandInGitHub;
let hub: HubServer | null = null;
let logged: HubLogEntry[] = [];
let served: HubIndex | null = null;
let template: QuotableTemplate | undefined;

const { finding, payload } = quotableBuilders(() => {
  if (template === undefined) throw new Error('the template was not read');
  return template;
});

beforeAll(() => {
  template = readQuotableTemplate();
});

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-index-builds-')));
  mkdirSync(join(root, 'hub'));
  logged = [];
  served = null;
  github = startStandInGitHub({ [WRITER]: { login: 'writer', roles: { [REPOSITORY]: 'write' } } });
});

afterEach(async () => {
  await hub?.stop();
  hub = null;
  await github.stop();
  rmSync(root, { recursive: true, force: true });
});

/** Starts the hub on a free port and waits until its store and index are open. */
async function startHub(): Promise<HubServer> {
  const server = startHubServer({
    port: 0,
    hostname: '127.0.0.1',
    version: VERSION,
    identity: openGitHubIdentity({ projects: [{ id: DEFAULT_PROJECT_ID, repository: REPOSITORY }], cacheForMs: null, apiBase: github.url }),
    openConnected: async () => {
      const connected = await connectSqliteHub(
        { directory: join(root, 'hub'), now: () => new Date() },
        { fileName: STORE_FILE, loader: { platform: 'darwin', library: null, state: createLoaderState() }, project: REPOSITORY },
      );
      served = connected.index;
      return connected;
    },
    rebuildAfterPush: true,
    project: REPOSITORY,
    log: (entry) => {
      logged.push(entry);
    },
  });
  hub = server;
  const opened = await fetch(`${server.url}${HUB_ROUTES.status}`, { headers: { authorization: `Bearer ${WRITER}` } });
  expect(opened.status).toBe(200);
  return server;
}

/** The index the running server opened. */
function servedIndex(): HubIndex {
  if (served === null) throw new Error('the hub has not opened its index yet');
  return served;
}

/** Waits until `count` rebuilds have been logged as done, failing at once on a failed one. */
async function waitForRebuilds(count: number): Promise<void> {
  const deadline = Date.now() + WITHIN_MS;
  while (Date.now() < deadline) {
    const failed = logged.filter((entry) => entry.event === 'index.rebuild-failed');
    if (failed.length > 0) throw new Error(`a rebuild failed: ${JSON.stringify(failed)}`);
    if (logged.filter((entry) => entry.event === 'index.rebuilt').length >= count) return;
    await Bun.sleep(25);
  }
  throw new Error(`${String(count)} rebuilds were not logged within ${String(WITHIN_MS)}ms: ${JSON.stringify(logged)}`);
}

/**
 * Pushes the `nth` word's finding over HTTP, a row the hub does not hold,
 * waits for the rebuild it started and answers the build that rebuild made.
 */
async function pushWord(server: HubServer, nth: 1 | 2 | 3): Promise<string> {
  const row = finding(DEVICE, nth, { what: `${WORDS[nth - 1] ?? ''} sighted` });
  const response = await fetch(`${server.url}${HUB_ROUTES.push}?device=${DEVICE}&contractVersion=${String(CONTRACT_VERSION)}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${WRITER}` },
    body: encodeWirePayload(payload({ findings: [row] })),
  });
  const body = await response.json() as { readonly data?: { readonly added: number } };
  expect(response.status).toBe(200);
  expect(body.data?.added).toBe(1);

  await waitForRebuilds(nth);
  const rebuilt = logged.filter((entry) => entry.event === 'index.rebuilt')[nth - 1];
  expect(rebuilt?.['made']).not.toBe('none');
  return String(rebuilt?.['build']);
}

/** The builds the served index lists, oldest first. */
async function heldByServed(): Promise<readonly IndexBuildSummary[]> {
  return (await servedIndex().builds({ project: REPOSITORY })).builds;
}

/** The build a search for each word answers from, and the words the served index finds. */
async function answers(): Promise<{ readonly builds: readonly (string | null)[]; readonly found: readonly string[] }> {
  const searched = await Promise.all(WORDS.map(async (word) => ({ word, ...await servedIndex().search({ mode: 'fts', query: word }) })));
  return {
    builds: [...new Set(searched.map(({ build }) => build))],
    found: searched.filter(({ hits }) => hits.length > 0).map(({ word }) => word),
  };
}

/** What one `rafa-hub` child answered. */
interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Spawns `rafa-hub index rollback <build>` over the case's config; async, as the server shares this process's event loop. */
async function rollbackInChild(build: string): Promise<Ran> {
  const config = join(root, 'hub.yaml');
  writeFileSync(config, `hub:\n  repository: ${REPOSITORY}\n  port: 7373\n  storePath: hub/${STORE_FILE}\n`);
  const child = Bun.spawn([process.execPath, BIN, 'index', 'rollback', build], {
    env: { ...process.env, [HUB_CONFIG_ENV]: config },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: WITHIN_MS,
  });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, stdout, stderr };
}

describe('rafa-hub index rollback beside a served hub over sqlite', () => {
  it('exits 1 for a build none holds, listing those held, and leaves the served build as it was', async () => {
    const server = await startHub();
    const first = await pushWord(server, 1);
    const second = await pushWord(server, 2);
    const before = await heldByServed();

    const run = await rollbackInChild('nope');

    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    const names = before.map(({ name }) => name);
    expect(names.slice(1)).toEqual([first, second]);
    expect(run.stderr).toBe(`rafa-hub index rollback: no build "nope" is held; the builds held are: ${REPOSITORY}: ${names.join(', ')}\n`);
    expect(await heldByServed()).toEqual(before);
    expect(await answers()).toEqual({ builds: [second], found: ['zebrafish', 'quokka'] });
  }, CASE_TIMEOUT_MS);

  it('changes the build the served index answers from, until a third push makes one that serves', async () => {
    const server = await startHub();

    // Two pushes, two builds made by them, after the empty one the open made.
    const first = await pushWord(server, 1);
    const second = await pushWord(server, 2);
    const afterTwo = await heldByServed();
    expect(afterTwo.map(({ rows }) => rows)).toEqual([0, 1, 2]);
    expect(afterTwo.slice(1).map(({ name }) => name)).toEqual([first, second]);
    expect(await answers()).toEqual({ builds: [second], found: ['zebrafish', 'quokka'] });

    const run = await rollbackInChild(first);

    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    expect(run.stdout).toBe(
      `rafa-hub index rollback: ${REPOSITORY} now serves the build ${first}; a later push that adds rows makes a build from the hub's rows and points at it\n`,
    );
    expect(await answers()).toEqual({ builds: [first], found: ['zebrafish'] });
    // The hub rebuilt nothing of its own for the rollback.
    expect(logged.filter((entry) => entry.event === 'index.rebuilt')).toHaveLength(2);

    // The third push: a build of all three rows, the two before it still held.
    const third = await pushWord(server, 3);
    expect([first, second]).not.toContain(third);
    expect(await answers()).toEqual({ builds: [third], found: [...WORDS] });
    const afterThree = await heldByServed();
    expect(afterThree.map(({ name }) => name)).toEqual([...afterTwo.map(({ name }) => name), third]);
    expect(afterThree.map(({ rows }) => rows)).toEqual([0, 1, 2, 3]);
    expect(afterThree.filter(({ serving }) => serving).map(({ name }) => name)).toEqual([third]);
  }, CASE_TIMEOUT_MS);
});
