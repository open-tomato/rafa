/**
 * Tests for {@link resolveHubAddress} (`hub-address.ts` beside this file):
 * each row of the rule for which hub address wins, and what is refused.
 *
 * Every case plants a checkout and a home of its own under this file's
 * temporary root, the lock and the hubs file as text spelled here. The
 * tracked project file names a hub of its own in nearly every case
 * ({@link TRACKED_URL}), so an address passed over is one that was there to
 * be taken. Configs are ranked by `resolveConfig` from the layers a load
 * would hand it, so `provenance` is the config's own, but for the project's
 * private file: the config refuses `hub.url` there today, so that case sets
 * the provenance by hand.
 */
import type { HubAddress, HubAddressInput } from './hub-address.js';
import type { ResolvedConfig } from '@open-tomato/rafa/core/config';

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { parseConfigText, resolveConfig } from '@open-tomato/rafa/core/config';
import { HubsFileError } from '@open-tomato/rafa/project/hubs-file';
import { ProjectLockError } from '@open-tomato/rafa/project/lock';
import { afterAll, describe, expect, it } from 'bun:test';

import { HubAddressError, resolveHubAddress } from './hub-address.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-address-')));
let planted = 0;

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

const HUB_ID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const OTHER_ID = '9c8b7a6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

/** The hub the project's tracked file names. */
const TRACKED_URL = 'https://tracked.example.org';
/** The hub a file of the person's names. */
const PERSONAL_URL = 'https://personal.example.org';
/** The hub the hubs file holds under the lock's id. */
const ENTRY_URL = 'https://entry.example.org';

/** A project choosing the hub's strategy and naming no address. */
const SERVICE = 'effort:\n  sync: service\n';
/** The same project naming its own hub and secret. */
const TRACKED = `${SERVICE}hub:\n  url: ${TRACKED_URL}\n  tokenSecret: tracked-secret\n`;
/** A user scope's file naming a hub. */
const PERSONAL = `hub:\n  url: ${PERSONAL_URL}\n`;

/** A lock whose `hub` section names {@link HUB_ID}. */
const LOCKED = JSON.stringify({
  lockfileVersion: 2,
  rafa: '0.62.0',
  hub: { id: HUB_ID, project: 'a'.repeat(40), adoption: 'required' },
});
/** A lock holding `rafa` alone. */
const RAFA_ALONE = '{\n  "lockfileVersion": 1,\n  "rafa": "0.62.0"\n}\n';

/** A hubs file holding one entry, under `id`. */
function hubsFile(id: string): string {
  return JSON.stringify({ [id]: { url: ENTRY_URL, tokenSecret: 'entry-secret', keyName: 'laptop' } });
}

/** A hubs file holding the lock's hub and a login to the hub at `url`, under {@link OTHER_ID}. */
function hubsFileWith(url: string): string {
  return JSON.stringify({
    [HUB_ID]: { url: ENTRY_URL, tokenSecret: 'entry-secret', keyName: 'laptop' },
    [OTHER_ID]: { url, tokenSecret: 'other-secret', keyName: 'laptop' },
  });
}

/** The files of one case; one left out is not there. */
interface Planted {
  readonly project?: string;
  readonly user?: string;
  readonly userLocal?: string;
  readonly lock?: string;
  readonly hubs?: string;
}

/** Writes `text` at `path`, creating its directory. */
function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Plants one case's lock and hubs file, and resolves its config from the same layers a load ranks. */
function plant({ project = TRACKED, user, userLocal, lock, hubs }: Planted): HubAddressInput {
  planted += 1;
  const root = join(tempBase, `${String(planted)}-project`);
  const home = join(tempBase, `${String(planted)}-home`);
  mkdirSync(root);
  mkdirSync(home);
  if (lock !== undefined) write(join(root, 'rafa.lock'), lock);
  if (hubs !== undefined) write(join(home, '.rafa', 'hubs.json'), hubs);
  const layer = (text: string | undefined, path: string): ReturnType<typeof parseConfigText> | null => text === undefined
    ? null
    : parseConfigText(text, path);
  const resolved = resolveConfig({
    local: layer(project, join(root, '.rafa', 'config.yaml')),
    userLocal: layer(userLocal, join(home, '.rafa', 'config.yaml')),
    user: layer(user, join(home, '.rafa', 'rafa.config.ts')),
    hubLocked: () => lock === LOCKED,
  });
  return { root, home, resolved };
}

/** `input` with `hub.url` answered as `url` from `file`, as only a hand-built config can hold it. */
function withUrlFrom(input: HubAddressInput, url: string, file: string): HubAddressInput {
  const { resolved } = input;
  const changed: ResolvedConfig = {
    ...resolved,
    config: { ...resolved.config, hubUrl: url },
    sources: { ...resolved.sources, hubUrl: 'local' },
    provenance: { ...resolved.provenance, hubUrl: { file, entry: 0 } },
  };
  return { ...input, resolved: changed };
}

/** The {@link HubAddressError} resolving `input` throws; fails when it answers or throws another. */
function refusal(input: HubAddressInput): HubAddressError {
  let answered: HubAddress;
  try {
    answered = resolveHubAddress(input);
  } catch (error) {
    if (error instanceof HubAddressError) return error;
    throw error;
  }
  throw new Error(`expected a HubAddressError, and ${String(answered.url)} was answered`);
}

/** The refusal of a locked project whose hub this machine never logged in to. */
const NOT_LOGGED_IN = `effort sync: rafa.lock requires the hub ${HUB_ID}, and this machine has not logged in to it.`
  + ' Next step: rafa hub login <url>';

describe('a project that is not locked', () => {
  it.each([
    ['no lock', undefined],
    ['a lock holding rafa alone', RAFA_ALONE],
  ])('reaches hub.url with hub.tokenSecret under %s, whoever set it, a hubs file beside it unread', (_label, lock) => {
    const tracked = resolveHubAddress(plant({ lock, hubs: 'not json' }));
    const personal = resolveHubAddress(plant({ project: SERVICE, user: PERSONAL, lock, hubs: hubsFile(HUB_ID) }));

    expect(tracked).toEqual({ url: TRACKED_URL, tokenSecret: 'tracked-secret', hubId: null });
    expect(personal).toEqual({ url: PERSONAL_URL, tokenSecret: null, hubId: null });
    expect(Object.isFrozen(tracked)).toBe(true);
  });
});

describe('a locked project with an entry in the hubs file', () => {
  it('reaches the entry\'s address with the entry\'s secret, the project\'s hub.url and hub.tokenSecret passed over', () => {
    const address = resolveHubAddress(plant({ lock: LOCKED, hubs: hubsFile(HUB_ID) }));

    expect(address).toEqual({ url: ENTRY_URL, tokenSecret: 'entry-secret', hubId: HUB_ID });
    expect(Object.isFrozen(address)).toBe(true);
  });

  it('reaches the entry\'s address with no hub.url in any file', () => {
    expect(resolveHubAddress(plant({ project: SERVICE, lock: LOCKED, hubs: hubsFile(HUB_ID) })))
      .toEqual({ url: ENTRY_URL, tokenSecret: 'entry-secret', hubId: HUB_ID });
  });

  it.each([
    ['~/.rafa/rafa.config.ts', { user: PERSONAL }],
    ['~/.rafa/config.yaml', { userLocal: PERSONAL }],
  ])('reaches the hub.url of %s with the entry\'s secret, and still names the lock\'s hub id', (_label, files) => {
    expect(resolveHubAddress(plant({ project: SERVICE, ...files, lock: LOCKED, hubs: hubsFile(HUB_ID) })))
      .toEqual({ url: PERSONAL_URL, tokenSecret: 'entry-secret', hubId: HUB_ID });
  });

  it.each([
    ['as the login spells it', PERSONAL_URL],
    ['with a closing slash the login left out', `${PERSONAL_URL}/`],
  ])('reaches a hub.url at another hub this machine logged in to with that login\'s secret, never the entry\'s, %s', (_label, url) => {
    const input = plant({ project: SERVICE, user: `hub:\n  url: ${url}\n`, lock: LOCKED, hubs: hubsFileWith(PERSONAL_URL) });

    expect(resolveHubAddress(input)).toEqual({ url, tokenSecret: 'other-secret', hubId: HUB_ID });
  });

  it('keeps the entry\'s secret for a hub.url under another path of a hub logged in to, which is another address', () => {
    const input = plant({ project: SERVICE, user: PERSONAL, lock: LOCKED, hubs: hubsFileWith(`${PERSONAL_URL}/rafa`) });

    expect(resolveHubAddress(input).tokenSecret).toBe('entry-secret');
  });

  it('takes the entry over a personal hub.url the project\'s own outranks, since the config answered the project\'s', () => {
    expect(resolveHubAddress(plant({ user: PERSONAL, lock: LOCKED, hubs: hubsFile(HUB_ID) })).url).toBe(ENTRY_URL);
  });

  it('reaches the hub.url of the project\'s private file, and not one a file of another checkout by that name gave', () => {
    const input = plant({ lock: LOCKED, hubs: hubsFile(HUB_ID) });

    expect(resolveHubAddress(withUrlFrom(input, PERSONAL_URL, join(input.root, '.rafa', 'config.local.yaml'))))
      .toEqual({ url: PERSONAL_URL, tokenSecret: 'entry-secret', hubId: HUB_ID });
    expect(resolveHubAddress(withUrlFrom(input, PERSONAL_URL, join(tempBase, 'other', '.rafa', 'config.local.yaml'))).url)
      .toBe(ENTRY_URL);
  });
});

describe('a locked project with no entry in the hubs file', () => {
  it('reaches the person\'s hub.url with the secret hub.tokenSecret names', () => {
    const user = `${PERSONAL}  tokenSecret: personal-secret\n`;

    expect(resolveHubAddress(plant({ project: SERVICE, user, lock: LOCKED })))
      .toEqual({ url: PERSONAL_URL, tokenSecret: 'personal-secret', hubId: HUB_ID });
    expect(resolveHubAddress(plant({ project: SERVICE, user: PERSONAL, lock: LOCKED })).tokenSecret).toBeNull();
  });

  it('reaches a hub.url this machine logged in to with that login\'s secret, over the one hub.tokenSecret names', () => {
    const user = `hub:\n  url: ${ENTRY_URL}\n  tokenSecret: personal-secret\n`;

    expect(resolveHubAddress(plant({ project: SERVICE, user, lock: LOCKED, hubs: hubsFile(OTHER_ID) })))
      .toEqual({ url: ENTRY_URL, tokenSecret: 'entry-secret', hubId: HUB_ID });
  });

  it.each([
    ['no hub.url in any file', { project: SERVICE }],
    ['a hub.url the project set', { project: TRACKED }],
    ['an entry for another hub alone', { project: TRACKED, hubs: hubsFile(OTHER_ID) }],
  ])('is refused with %s, naming rafa hub login', (_label, files) => {
    const { message } = refusal(plant({ ...files, lock: LOCKED }));

    expect(message).toBe(NOT_LOGGED_IN);
  });
});

describe('a file that cannot be read', () => {
  it('refuses a lock in the lock\'s own words, also with hub.url set', () => {
    const error = refusal(plant({ lock: '{"lockfileVersion": 9}', hubs: hubsFile(HUB_ID) }));

    expect(error.message).toBe('effort sync: rafa.lock is in lockfileVersion 9, and this rafa reads 1 and 2: a newer rafa wrote it');
    expect(error.cause).toBeInstanceOf(ProjectLockError);
  });

  it('refuses a hubs file naming its path and none of its content, also with a hub.url of the person\'s', () => {
    const input = plant({ project: SERVICE, user: PERSONAL, lock: LOCKED, hubs: '{ "key": rafa_planted' });
    const error = refusal(input);

    expect(error.message).toBe(`effort sync: ${join(input.home, '.rafa', 'hubs.json')}: the hubs file is not JSON`);
    expect(error.cause).toBeInstanceOf(HubsFileError);
  });

  it.each(['local', 'file', 'git', 'p2p'])('stops nothing under effort.sync: %s, which reaches no hub', (kind) => {
    const project = TRACKED.replace('sync: service', `sync: ${kind}`);

    expect(resolveHubAddress(plant({ project, lock: 'not a lock', hubs: 'not json' })))
      .toEqual({ url: TRACKED_URL, tokenSecret: 'tracked-secret', hubId: null });
  });

  it('lets a fault that is neither file\'s refusal through as it is', () => {
    const input = plant({ lock: LOCKED });

    expect(() => resolveHubAddress({ ...input, root: undefined as unknown as string })).toThrow(TypeError);
  });
});
