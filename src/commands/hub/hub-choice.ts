/**
 * Which hub a `rafa hub` command that takes no address asks, and the
 * secret store name of the key it asks with: {@link chooseHub}, over
 * what the caller has read. It reads no file and asks nothing.
 *
 * ## In a locked checkout
 *
 * The hub is the one `rafa.lock` names, reached as a sync reaches it
 * (`packages/rafa-effort/src/effort/sync/hub-address.ts`): at the
 * `hub.url` the person set, or else at the address in the hub's entry in
 * the hubs file.
 *
 * ## Without the lock
 *
 * `hub.url` says which, from any config file. With none, the one hub this
 * machine knows is taken, and several are refused rather than one of them
 * guessed. Two entries at one address are one hub that was set up anew,
 * and the later entry is taken.
 *
 * ## The key
 *
 * The one a login at that very address kept, so no key goes to another
 * address than its own while this machine knows better. Without such a
 * login it is the key of the hub the lock names, and then the one
 * `hub.tokenSecret` names.
 *
 * An address is compared and answered with no query, fragment or closing
 * slash, so a refusal shows nothing a query may hold.
 */
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { HubEntry } from '@open-tomato/rafa/project/hubs-file';
import type { HubLockSection } from '@open-tomato/rafa/project/lock';

/** What {@link chooseHub} chooses from. */
export interface HubChoiceInput {
  /** The lock's `hub` section, or null for a project that is not locked. */
  readonly locked: HubLockSection | null;
  /** The hubs this machine logged in to, by id (`readHubsFile`). */
  readonly hubs: ReadonlyMap<string, HubEntry>;
  /** The `hub.url` the person set, never a project's file (`personalHubUrl`). */
  readonly personalUrl: string | null;
  /** The resolved `hub` keys. */
  readonly config: Pick<RafaConfig, 'hubUrl' | 'hubTokenSecret'>;
}

/** The hub to ask. */
export interface HubChoice {
  /** Its address, with no query and no closing slash. */
  readonly url: string;
  /** The secret store name of the key, never the key. */
  readonly tokenSecret: string;
  /** The key's name on the hub, or null when this machine does not know it. */
  readonly keyName: string | null;
}

/** No hub to ask, or no saying which; the message is one line and holds no key. */
export class HubChoiceError extends Error {
  override readonly name = 'HubChoiceError';
}

/** `url`, an `http` or `https` URL, as an entry of the hubs file spells it. */
export function plainAddress(url: string): string {
  const { origin, pathname } = new URL(url);
  return `${origin}${pathname.replace(/\/+$/, '')}`;
}

/** The hub at `url`, with the key the module note says; `known` is the hubs file by address. */
function hubAt(url: string, known: ReadonlyMap<string, HubEntry>, { locked, hubs, config }: HubChoiceInput): HubChoice {
  const address = plainAddress(url);
  const entry = known.get(address) ?? (locked === null
    ? undefined
    : hubs.get(locked.id));
  const tokenSecret = entry?.tokenSecret ?? config.hubTokenSecret;
  if (tokenSecret === null) {
    throw new HubChoiceError(`this machine has no key for the hub at ${address}. Next step: rafa hub login ${address}`);
  }
  return { url: address, tokenSecret, keyName: entry?.keyName ?? null };
}

/** The one hub of `known`, by address, when nothing says which. */
function onlyHub(known: ReadonlyMap<string, HubEntry>): HubEntry {
  const [only, ...others] = known.values();
  if (only === undefined) throw new HubChoiceError('this machine has not logged in to a hub. Next step: rafa hub login <url>');
  if (others.length > 0) {
    throw new HubChoiceError(`this machine knows several hubs and no hub.url says which one this project syncs with: ${[...known.keys()].join(', ')}.`
      + ' Next step: set hub.url to one of them in ~/.rafa/config.yaml, and take it out again once rafa.lock is written');
  }
  return only;
}

/**
 * The hub to ask; see the module note.
 *
 * @throws {HubChoiceError} For a hub this machine has no address or no key
 *   for, and for several known hubs with no `hub.url`.
 */
export function chooseHub(input: HubChoiceInput): HubChoice {
  const { locked, hubs, personalUrl, config } = input;
  const known = new Map([...hubs.values()].map((entry) => [plainAddress(entry.url), entry]));
  if (locked === null) return hubAt(config.hubUrl ?? onlyHub(known).url, known, input);
  const url = personalUrl ?? hubs.get(locked.id)?.url;
  if (url === undefined) {
    throw new HubChoiceError(`rafa.lock names the hub ${locked.id}, and this machine has not logged in to it.`
      + ' Next step: rafa hub login <url>, or take the hub section out of rafa.lock to move the project to another hub');
  }
  return hubAt(url, known, input);
}
