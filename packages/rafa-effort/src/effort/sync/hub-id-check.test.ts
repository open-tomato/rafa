/**
 * Tests for the hub id check (`hub-id-check.ts` beside this file), alone and
 * as a contact (`contact.ts`) makes it in each of its four kinds.
 *
 * A stub `service` strategy is registered on a registry of this file's own
 * and handed to the loader as its base, as `contact-status.test.ts` does. It
 * records every call it is asked, and its push and pull each write a file
 * under the project's root, as a real one moves its cursor and merges, so
 * "nothing was sent or written" is read twice: as the calls that were not
 * made and as a folder left as it was. The control is the same project over
 * the hub its lock requires, whose every kind makes the calls, and each whole
 * run writes its files.
 *
 * Every case makes a root of its own, which is its home too, holding the
 * `rafa.lock` and hubs file that are read. The file makes a registry of its
 * own the active one for its cases and puts back the one it found.
 */
import type { HubContact } from './contact.js';
import type { HubAddress } from './hub-address.js';
import type { AdapterRegistry, AnyAdapter } from '@open-tomato/rafa/core/adapters';
import type { Sync, SyncPullRequest, SyncPushRequest } from '@open-tomato/rafa/ports';

import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { activeAdapterRegistry, createAdapterRegistry, PORT_VERSIONS, restoreAdapters } from '@open-tomato/rafa/core/adapters';
import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { WIRE_CONTRACT_VERSION } from '@open-tomato/rafa/store';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { createHubContact, HUB_TOKEN_ERROR, HUB_UNREACHABLE, refusalCauseOf } from './contact.js';
import { checkedHubId, endedAtCheck, hubIdOf, HubIdRefused, statusOnce } from './hub-id-check.js';
import { createLocalSync } from './select.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-id-check-')));

/** The active registry before this file's own, put back after its last case. */
let previous: AdapterRegistry | null = null;

beforeAll(() => {
  previous = activeAdapterRegistry();
  restoreAdapters(createAdapterRegistry([{ port: 'sync', kind: 'local', portVersion: PORT_VERSIONS.sync, create: () => createLocalSync() }]));
});

afterAll(() => {
  if (previous !== null) restoreAdapters(previous);
  rmSync(tempBase, { recursive: true, force: true });
});

const HUB_ID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const OTHER_ID = '9c8b7a6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

/** The hub the hubs file names under {@link HUB_ID}. */
const ENTRY_URL = 'http://127.0.0.1:7999';

/** The hub the project's own file names, which only an unlocked project reaches. */
const TRACKED_URL = 'http://127.0.0.1:7373';

/** The address of a project locked to {@link HUB_ID}. */
const LOCKED: HubAddress = { url: ENTRY_URL, tokenSecret: 'entry-secret', hubId: HUB_ID };

/** The address of a project that is not locked. */
const OPEN: HubAddress = { url: TRACKED_URL, tokenSecret: null, hubId: null };

/** The migration this file's contacts know and its hub holds. */
const KNOWN: readonly string[] = ['init'];

/** A hub status naming no id, as a hub older than the id answers. */
const STATUS = Object.freeze({ contractVersion: WIRE_CONTRACT_VERSION, projectId: '4f3421e0c0ffee', projectName: 'rafa', migrations: KNOWN });

/** The line a hub answering {@link OTHER_ID} is refused with. */
const OTHER_LINE = `effort sync: rafa.lock requires the hub ${HUB_ID}, and the hub at ${ENTRY_URL} is ${OTHER_ID};`
  + ' nothing was sent or merged. Next step: name the address of the required hub, with rafa hub login <url> or in a hub.url of your own';

/** The line a hub answering no id is refused with. */
const NO_ID_LINE = `effort sync: rafa.lock requires the hub ${HUB_ID}, and the hub at ${ENTRY_URL} answers no id, so it is an older one;`
  + ` nothing was sent or merged. Next step: upgrade the hub at ${ENTRY_URL}, then rafa effort sync`;

/** The one offline line, for {@link unreachable}. */
const OFFLINE_LINE = `effort sync: the hub at ${ENTRY_URL} is unreachable (connect ECONNREFUSED on status);`
  + ' this command used the local store, and its rows sync on the next contact';

/** A named error as a module throws it, importing no value from core. */
function named(name: string, message: string): Error {
  return Object.assign(new Error(message), { name });
}

/** A status read answering `hubId`, or none when it is left out. */
function answering(hubId?: string): () => Promise<unknown> {
  return () => Promise.resolve(hubId === undefined
    ? STATUS
    : { ...STATUS, hubId });
}

/** A status read finding the hub unreachable. */
function unreachable(): Promise<never> {
  return Promise.reject(named(HUB_UNREACHABLE, 'connect ECONNREFUSED on status'));
}

/** One case's contact, the calls its strategy was asked, the lines it wrote, and the files its root holds. */
interface Case {
  readonly contact: HubContact;
  readonly calls: string[];
  readonly lines: string[];
  readonly files: () => readonly string[];
}

/** The files every root holds before a contact. */
const PLANTED: readonly string[] = ['.rafa', '.rafa/hubs.json', 'rafa.lock'];

/** What a contact is planted over. */
interface CaseInput {
  /** The strategy's status read; `absent` for a strategy with none. */
  readonly hubStatus: (() => Promise<unknown>) | 'absent';
  /** Whether `rafa.lock` has a `hub` section; true when left out. */
  readonly locked?: boolean;
  readonly syncMerge?: 'ff-only' | 'merge';
}

/** A contact over a root of its own whose strategy writes a file for each push and pull that moves rows. */
function planted({ hubStatus, locked = true, syncMerge = 'ff-only' }: CaseInput): Case {
  const root = mkdtempSync(join(tempBase, 'project-'));
  mkdirSync(join(root, '.rafa'));
  writeFileSync(join(root, 'rafa.lock'), JSON.stringify(locked
    ? { lockfileVersion: 2, hub: { id: HUB_ID, project: 'a'.repeat(40), adoption: 'required' } }
    : { lockfileVersion: 1, rafa: '0.62.0' }));
  writeFileSync(join(root, '.rafa', 'hubs.json'), JSON.stringify({ [HUB_ID]: { url: ENTRY_URL, tokenSecret: 'entry-secret', keyName: null } }));

  const calls: string[] = [];
  const moved = (direction: 'pushed' | 'pulled', dryRun: unknown): void => {
    calls.push(dryRun === true
      ? `${direction} dry`
      : direction);
    if (dryRun !== true) writeFileSync(join(root, direction), '');
  };
  const create = (): Sync => ({
    kind: 'service',
    push: (request: SyncPushRequest) => {
      moved('pushed', (request as { readonly dryRun?: unknown }).dryRun);
      return Promise.resolve({ status: 'pushed', path: null } as const);
    },
    pull: (request: SyncPullRequest) => {
      moved('pulled', request.dryRun);
      return Promise.resolve({ status: 'nothing-to-sync' } as const);
    },
    pendingPush: () => {
      calls.push('pendingPush');
      return Promise.resolve(0);
    },
    ...hubStatus === 'absent'
      ? {}
      : {
        hubStatus: () => {
          calls.push('hubStatus');
          return hubStatus();
        },
      },
  } as Sync);
  const service: AnyAdapter = { port: 'sync', kind: 'service', portVersion: PORT_VERSIONS.sync, create };
  const adapters = createAdapterRegistry([service]);

  const text = `effort:\n  sync: service\n  syncMerge: ${syncMerge}\nhub:\n  url: ${TRACKED_URL}\n`;
  const resolved = resolveConfig({ cli: {}, file: parseConfigText(text, join(root, '.rafa', 'config.yaml')), user: null });
  const lines: string[] = [];
  const contact = createHubContact(
    { root, home: root, resolved, warn: (line) => lines.push(line) },
    { modules: { adapters, manifest: { rafaVersion: '0.1.0', portVersions: PORT_VERSIONS } }, migrations: KNOWN },
  );
  const files = (): readonly string[] => readdirSync(root, { recursive: true }).map(String)
    .sort();
  return { contact, calls, lines, files };
}

/** One kind of a contact: how it runs, the calls it makes over the right hub, and what a check that ended it reads. */
interface Kind {
  readonly name: string;
  readonly syncMerge: 'ff-only' | 'merge';
  readonly run: (contact: HubContact) => Promise<unknown>;
  /** Every call the kind makes over the hub the lock requires, in order. */
  readonly passes: readonly string[];
  /** The reading's steps when the check ended the run with `step`. */
  readonly ended: (step: object) => object;
}

const SKIPPED = { outcome: 'skipped' };

/** What a `sync()` run that ended at its status read answers. */
const syncEnded = (step: object): object => ({ status: step, pending: null, push: null, pull: null, hub: SKIPPED });

const KINDS: readonly Kind[] = [
  {
    name: 'pull()',
    syncMerge: 'ff-only',
    run: (contact) => contact.pull(),
    passes: ['hubStatus', 'pulled'],
    ended: (step) => ({ push: null, pull: step }),
  },
  {
    name: 'pushThenPull() under ff-only',
    syncMerge: 'ff-only',
    run: (contact) => contact.pushThenPull(),
    passes: ['hubStatus', 'pulled', 'pendingPush', 'pushed'],
    ended: (step) => ({ push: SKIPPED, pull: step }),
  },
  {
    name: 'pushThenPull() under merge',
    syncMerge: 'merge',
    run: (contact) => contact.pushThenPull(),
    passes: ['hubStatus', 'pendingPush', 'pushed', 'pulled'],
    ended: (step) => ({ push: step, pull: SKIPPED }),
  },
  {
    name: 'status()',
    syncMerge: 'ff-only',
    run: (contact) => contact.status(),
    passes: ['hubStatus', 'pulled'],
    ended: (step) => ({ push: null, pull: step, hub: SKIPPED }),
  },
  {
    name: 'sync() under ff-only',
    syncMerge: 'ff-only',
    run: (contact) => contact.sync(),
    passes: ['hubStatus', 'pulled', 'pushed'],
    ended: syncEnded,
  },
  {
    name: 'sync() under merge',
    syncMerge: 'merge',
    run: (contact) => contact.sync(),
    passes: ['hubStatus', 'pushed', 'pulled'],
    ended: syncEnded,
  },
  {
    name: 'sync() stopping at status',
    syncMerge: 'ff-only',
    run: (contact) => contact.sync({ stop: 'status' }),
    passes: ['hubStatus', 'pendingPush'],
    ended: syncEnded,
  },
  {
    name: 'sync() stopping at dry-run',
    syncMerge: 'ff-only',
    run: (contact) => contact.sync({ stop: 'dry-run' }),
    passes: ['hubStatus', 'pulled dry', 'pushed dry'],
    ended: syncEnded,
  },
];

describe.each(KINDS)('$name in a locked checkout', ({ syncMerge, run, passes, ended }) => {
  it.each([
    ['another id, naming both', answering(OTHER_ID), OTHER_LINE],
    ['no id, naming the upgrade', answering(), NO_ID_LINE],
  ])('refuses a hub answering %s, in one line, sending and writing nothing', async (_label, hubStatus, line) => {
    const { contact, calls, lines, files } = planted({ hubStatus, syncMerge });

    const reading = await run(contact);

    expect(reading).toMatchObject({ state: 'contacted', ...ended({ outcome: 'refused', problem: line }) });
    expect(lines).toEqual([line]);
    expect(calls).toEqual(['hubStatus']);
    expect(files()).toEqual(PLANTED);
  });

  it('keeps the one offline line for an unreachable hub, sending and writing nothing', async () => {
    const { contact, calls, lines, files } = planted({ hubStatus: unreachable, syncMerge });

    const reading = await run(contact);

    expect(reading).toMatchObject({ state: 'contacted', ...ended({ outcome: 'unreachable' }) });
    expect(lines).toEqual([OFFLINE_LINE]);
    expect(calls).toEqual(['hubStatus']);
    expect(files()).toEqual(PLANTED);
  });

  it('goes on over the hub the lock requires, reading its status once, the control', async () => {
    const { contact, calls, lines, files } = planted({ hubStatus: answering(HUB_ID), syncMerge });

    await run(contact);

    expect(calls).toEqual([...passes]);
    expect(lines).toEqual([]);
    expect(files()).toEqual([...PLANTED, ...passes.filter((call) => call === 'pulled' || call === 'pushed')].sort());
  });

  it('asks no id where the lock holds rafa alone, over a hub answering none', async () => {
    const { contact, calls, lines } = planted({ hubStatus: answering(), locked: false, syncMerge });

    await run(contact);

    const moves = (made: readonly string[]): readonly string[] => made.filter((call) => call !== 'hubStatus');
    expect(moves(calls)).toEqual(moves(passes));
    expect(lines).toEqual([]);
  });
});

describe('a contact ended at the check', () => {
  it('names the cause hub on a sync() reading, and none for an unreachable hub', async () => {
    const other = await planted({ hubStatus: answering(OTHER_ID) }).contact.sync();
    const offline = await planted({ hubStatus: unreachable }).contact.sync();

    expect(other).toMatchObject({ refusal: { cause: 'hub', line: OTHER_LINE } });
    expect(offline).toMatchObject({ refusal: null });
  });

  it('writes its line once however many runs it makes, each reading the hub again', async () => {
    const { contact, calls, lines, files } = planted({ hubStatus: answering(OTHER_ID) });

    await contact.pushThenPull();
    await contact.pushThenPull();
    await contact.sync();

    expect(lines).toEqual([OTHER_LINE]);
    expect(calls).toEqual(['hubStatus', 'hubStatus', 'hubStatus']);
    expect(files()).toEqual(PLANTED);
  });

  it('refuses a strategy with no hubStatus, which it reads no id off', async () => {
    const { contact, calls, lines } = planted({ hubStatus: 'absent' });

    expect(await contact.pull()).toMatchObject({ pull: { outcome: 'refused' } });
    expect([calls, lines]).toEqual([[], [NO_ID_LINE]]);
  });

  it('writes a status read that failed otherwise as the first direction\'s failure, moving nothing', async () => {
    const { contact, calls, lines } = planted({ hubStatus: () => Promise.reject(named(HUB_TOKEN_ERROR, 'no token')) });

    expect(await contact.pushThenPull()).toMatchObject({ push: SKIPPED, pull: { outcome: 'failed', problem: 'no token' } });
    expect(lines).toEqual(['effort sync: pull over service failed: no token']);
    expect(calls).toEqual(['hubStatus']);
  });
});

describe('hubIdOf', () => {
  it.each([
    ['an id', { hubId: HUB_ID }, HUB_ID],
    ['no field', {}, null],
    ['a null', { hubId: null }, null],
    ['an empty text', { hubId: ' ' }, null],
    ['a number', { hubId: 7 }, null],
    ['no object', 'hubId', null],
    ['null itself', null, null],
  ])('reads %s', (_label, answer, id) => {
    expect(hubIdOf(answer)).toBe(id);
  });
});

describe('checkedHubId', () => {
  it('answers the answer itself for the required hub, and for a project requiring none', () => {
    const right = { hubId: HUB_ID };
    const none = {};

    expect(checkedHubId(right, LOCKED)).toBe(right);
    expect(checkedHubId(none, OPEN)).toBe(none);
  });

  it('refuses with an error a contact reads as the cause hub, naming no address when there is none', () => {
    const refused = (): unknown => checkedHubId({}, { ...LOCKED, url: null });

    expect(refused).toThrow(HubIdRefused);
    expect(refused).toThrow('and the hub answers no id, so it is an older one; nothing was sent or merged. Next step: upgrade the hub, then');
    expect(refusalCauseOf(new HubIdRefused('x'))).toBe('hub');
  });
});

describe('statusOnce', () => {
  it('is null for a strategy with no hubStatus in an open project, and keeps one answer of one that has it', async () => {
    let asked = 0;
    const sync = {
      ...createLocalSync(),
      hubStatus: () => {
        asked += 1;
        return Promise.resolve({ asked });
      },
    };
    const read = statusOnce(sync, OPEN);

    expect(statusOnce(createLocalSync(), OPEN)).toBeNull();
    expect([await read?.(), await read?.(), asked]).toEqual([{ asked: 1 }, { asked: 1 }, 1]);
  });
});

describe('endedAtCheck', () => {
  it('puts the step on the direction that would have run first', () => {
    const step = { outcome: 'refused', problem: 'x' } as const;

    expect(endedAtCheck('pull', step)).toEqual({ push: null, pull: step });
    expect(endedAtCheck('pull-then-push', step)).toEqual({ push: { outcome: 'skipped' }, pull: step });
    expect(endedAtCheck('push-then-pull', step)).toEqual({ push: step, pull: { outcome: 'skipped' } });
  });
});
