/**
 * A stand-in identity adapter: the port over a table of bearer tokens
 * held in memory, written for the tests so the contract suite runs
 * against an adapter asking nothing outside the process. A token the
 * table grants actions is served, one it grants none is forbidden, and
 * anything else, a missing or malformed `Authorization` header
 * included, is unauthenticated. It is the port's rules and no more.
 *
 * A grant holds either actions, taken on every project alike, or a level
 * per project, nothing on a project it leaves out.
 *
 * Its contract subject carries a lifecycle hook over its own table: a
 * created token is granted every action under its name, a paused one
 * is granted none and so forbidden, and a deleted one is dropped from
 * the table, so it is refused as a token never created is. The table is
 * read afresh on every request and replaced, never changed, by a hook.
 */
import type { CredentialHeaders, IdentityContractSubject, IdentityLifecycle } from '../contract.js';
import type { HubAction, HubIdentity, HubLevel, IdentityAnswer, IdentityServed } from '../port.js';

import { HUB_ACTIONS, servedAnswer } from '../port.js';

/** A grant of the same actions on every project. */
interface MemoryActionsGrant {
  readonly id: string;
  /** Empty for a caller the stand-in knows and refuses as forbidden. */
  readonly may: readonly HubAction[];
  readonly levels?: undefined;
}

/** A grant of a level per project. */
interface MemoryLevelsGrant {
  readonly id: string;
  /** The level held on each project id; empty for a caller refused as forbidden. */
  readonly levels: Readonly<Record<string, HubLevel>>;
  readonly may?: undefined;
}

/** What the stand-in knows of one token: its caller and what it may do. */
export type MemoryGrant = MemoryActionsGrant | MemoryLevelsGrant;

/** The provider name the stand-in answers with. */
export const MEMORY_PROVIDER = 'memory';

/** The token the contract subject serves, with every action. */
const SERVED_TOKEN = 'memory-served-token-0001';

/** The token the contract subject knows and grants nothing. */
const FORBIDDEN_TOKEN = 'memory-forbidden-token-0002';

/** A well-formed token the contract subject has never heard of. */
const UNRECOGNISED_TOKEN = 'memory-unknown-token-0003';

/** How a bearer credential is written in `Authorization`. */
const BEARER = /^Bearer (\S+)$/;

/** The bearer token `request` carries, or `undefined`. */
function tokenOf(request: Request): string | undefined {
  return BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
}

/** A `mayOn` answering `may` on every project, whichever is asked. */
export function mayOnEvery(may: readonly HubAction[]): IdentityServed['mayOn'] {
  return (projectIds) => new Map(projectIds.map((id) => [id, may]));
}

/** What a caller holding `grant` is served. */
function servedBy(grant: MemoryGrant): IdentityServed {
  const caller = { id: grant.id, provider: MEMORY_PROVIDER };
  return grant.levels === undefined
    ? { served: true, caller, may: grant.may, mayOn: mayOnEvery(grant.may) }
    : servedAnswer(caller, null, new Map(Object.entries(grant.levels)));
}

/** Opens a stand-in over `grants`, keyed by token. */
export function openMemoryIdentity(grants: Readonly<Record<string, MemoryGrant>>): HubIdentity {
  const identify = (request: Request): Promise<IdentityAnswer> => {
    const token = tokenOf(request);
    const grant = token === undefined
      ? undefined
      : grants[token];
    if (grant === undefined) {
      return Promise.resolve({ served: false, refusal: { reason: 'unauthenticated', message: 'Send a bearer token the hub knows.' } });
    }
    const answer = servedBy(grant);
    if (answer.may.length === 0) {
      return Promise.resolve({ served: false, refusal: { reason: 'forbidden', message: `${grant.id} may not sync with this hub.` } });
    }
    return Promise.resolve(answer);
  };
  return { identify };
}

/** `Authorization` headers carrying `token`. */
function bearer(token: string): CredentialHeaders {
  return { authorization: `Bearer ${token}` };
}

/** The token the lifecycle hook creates for `name`. */
function createdToken(name: string): string {
  return `memory-created-${name}-token`;
}

/**
 * A contract subject over a fresh stand-in knowing one served and one
 * forbidden caller, with a lifecycle hook adding, pausing and dropping
 * tokens in its table.
 */
export function memoryIdentitySubject(): IdentityContractSubject {
  let grants: Readonly<Record<string, MemoryGrant>> = {
    [SERVED_TOKEN]: { id: 'served-caller', may: HUB_ACTIONS },
    [FORBIDDEN_TOKEN]: { id: 'forbidden-caller', may: [] },
  };
  const identity: HubIdentity = { identify: (request) => openMemoryIdentity(grants).identify(request) };
  const lifecycle: IdentityLifecycle = {
    create: (name) => {
      grants = { ...grants, [createdToken(name)]: { id: name, may: HUB_ACTIONS } };
      return Promise.resolve(bearer(createdToken(name)));
    },
    pause: (name) => {
      grants = { ...grants, [createdToken(name)]: { id: name, may: [] } };
      return Promise.resolve();
    },
    delete: (name) => {
      grants = Object.fromEntries(Object.entries(grants).filter(([token]) => token !== createdToken(name)));
      return Promise.resolve();
    },
  };
  return {
    identity,
    served: bearer(SERVED_TOKEN),
    forbidden: bearer(FORBIDDEN_TOKEN),
    unrecognised: bearer(UNRECOGNISED_TOKEN),
    lifecycle,
  };
}
