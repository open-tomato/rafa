/**
 * Which hub a project's sync reaches: {@link resolveHubAddress}, the one
 * answer `selectProjectSync` (`select.ts`) hands every strategy, so the
 * `effort sync` row of `rafa doctor` and every contact read the same hub.
 *
 * ## Which address wins
 *
 * A checkout is locked when its `rafa.lock` has a `hub` section
 * (`packages/rafa/src/project/lock.ts`). The hubs file is
 * `~/.rafa/hubs.json` (`packages/rafa/src/project/hubs-file.ts`), read
 * under the home the command was given, for the entry of the lock's hub id.
 *
 * | Locked | Entry | `hub.url` set by the person | Address | Secret's name |
 * |---|---|---|---|---|
 * | no | not read | not asked | `hub.url` | `hub.tokenSecret` |
 * | yes | yes | no | the entry's | the entry's |
 * | yes | yes | yes | `hub.url` | the login's there, or else the entry's |
 * | yes | no | yes | `hub.url` | the login's there, or else `hub.tokenSecret` |
 * | yes | no | no | refused, naming `rafa hub login <url>` | |
 *
 * The login there is the hubs file's entry whose address is that `hub.url`,
 * under whatever id (`hubEntryAt`). It comes first since the hub's id is
 * asked with the key: with the entry's, a `hub.url` left on another hub
 * would hand that hub the key of the one the lock names, before the id
 * check refuses it. An address no login was made at may be the required
 * hub reached another way, so there the entry's secret stands.
 *
 * Under a lock the answer carries the lock's hub id as `hubId`, whichever
 * address won, since the address alone does not say which hub answers there.
 *
 * ## Set by the person
 *
 * `hub.url` is the person's when the file that answered it, read off the
 * config's `provenance`, is one of the user scope's two or the project's
 * private `.rafa/config.local.yaml`. Any other file may be tracked, so
 * under a lock its `hub.url` is passed over: it would send a person's key
 * to an address a commit chose. A template's `hub.url` belongs to the file
 * that named the template. The config load refuses `hub.url` in the private
 * file today (`packages/rafa/src/core/config/config-keys.ts`), so only the
 * user scope's files reach this rule through `loadConfig`.
 *
 * ## What is read, and when
 *
 * Only `effort.sync: service` reaches a hub, so for any other strategy
 * neither file is opened and a lock that cannot be read stops nothing. The
 * lock is read from the checkout, never the state root. Nothing is asked of
 * a hub. A lock or a hubs file that cannot be read is a
 * {@link HubAddressError} carrying that file's own sentence, which quotes no
 * address, key or token.
 */
import type { ResolvedConfig } from '@open-tomato/rafa/core/config';
import type { SyncStrategy } from '@open-tomato/rafa/core/config/sections';
import type { HubEntry } from '@open-tomato/rafa/project/hubs-file';
import type { HubLockSection } from '@open-tomato/rafa/project/lock';

import { join } from 'node:path';

import { PRIVATE_CONFIG_FILE } from '@open-tomato/rafa/core/config';
import { hubEntryAt, HubsFileError, readHubsFile } from '@open-tomato/rafa/project/hubs-file';
import { LOCK_FILE, ProjectLockError, readProjectLock } from '@open-tomato/rafa/project/lock';

/** What every refusal opens with. */
const REFUSAL = 'effort sync';

/** The strategy that reaches a hub. */
const HUB_STRATEGY: SyncStrategy = 'service';

/** What {@link resolveHubAddress} reads the address from. */
export interface HubAddressInput {
  /** The checkout's root, which holds `rafa.lock`; never the state root. */
  readonly root: string;
  /** The home, whose `.rafa/` holds the hubs file. */
  readonly home: string;
  /** The config as it resolves for the project. */
  readonly resolved: ResolvedConfig;
}

/** The hub a sync reaches; see the module note for which one wins. */
export interface HubAddress {
  /** The hub's address, or null when an unlocked project names none. */
  readonly url: string | null;
  /** The name the key is stored under in the secret store, never the key; null when nobody has said. */
  readonly tokenSecret: string | null;
  /** The id the lock requires the hub to answer, or null for a project that is not locked. */
  readonly hubId: string | null;
}

/**
 * A locked project whose hub this machine has no address for, or a lock or
 * a hubs file that cannot be read. The message opens with `effort sync: `
 * and is one line.
 */
export class HubAddressError extends Error {
  override readonly name = 'HubAddressError';
}

/** What `read` answers, a refusal of the lock or the hubs file told in that file's own words. */
function reading<Answer>(read: () => Answer): Answer {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof ProjectLockError) && !(error instanceof HubsFileError)) throw error;
    throw new HubAddressError(`${REFUSAL}: ${error.message}`, { cause: error });
  }
}

/** The `hub.url` the person set, or null for one a project's file set, or none; see the module note. */
export function personalHubUrl({ root, resolved }: Pick<HubAddressInput, 'root' | 'resolved'>): string | null {
  const file = resolved.provenance.hubUrl?.file ?? null;
  const personal = [resolved.userPath, resolved.userLocalPath, join(root, PRIVATE_CONFIG_FILE)];
  return file !== null && personal.includes(file)
    ? resolved.config.hubUrl
    : null;
}

/** The address of the hub `lock` names, from the person's `hub.url` and `hubs`, the hubs file; see the module note. */
function lockedAddress(input: HubAddressInput, lock: HubLockSection, hubs: ReadonlyMap<string, HubEntry>): HubAddress {
  const entry = hubs.get(lock.id);
  const personal = personalHubUrl(input);
  const url = personal ?? entry?.url;
  if (url === undefined) {
    throw new HubAddressError(`${REFUSAL}: ${LOCK_FILE} requires the hub ${lock.id}, and this machine has not logged in to it.`
      + ' Next step: rafa hub login <url>');
  }
  const login = personal === null
    ? entry
    : hubEntryAt(hubs, personal) ?? entry;
  const tokenSecret = login === undefined
    ? input.resolved.config.hubTokenSecret
    : login.tokenSecret;
  return Object.freeze({ url, tokenSecret, hubId: lock.id });
}

/**
 * The hub a sync of the project reaches, frozen; see the module note.
 *
 * @throws {HubAddressError} For a locked project with neither an entry in
 *   the hubs file nor a `hub.url` of the person's, and for a lock or a hubs
 *   file that cannot be read.
 */
export function resolveHubAddress(input: HubAddressInput): HubAddress {
  const { config } = input.resolved;
  const lock = config.effortSync === HUB_STRATEGY
    ? reading(() => readProjectLock(input.root))?.hub ?? null
    : null;
  if (lock === null) return Object.freeze({ url: config.hubUrl, tokenSecret: config.hubTokenSecret, hubId: null });
  return lockedAddress(input, lock, reading(() => readHubsFile(input.home)));
}
