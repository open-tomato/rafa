/**
 * The identity port's contract suite: the cases every {@link HubIdentity}
 * adapter passes, exported as one function a test calls with a name and
 * a factory, so an adapter written outside this package (hub roles,
 * OAuth, SAML) runs exactly the cases the repository-permission one does.
 *
 * ```ts
 * import { identityContract } from './contract.js';
 *
 * // `openOAuthSubject` stands for any adapter's factory.
 * identityContract('oauth', () => openOAuthSubject());
 * ```
 *
 * ## What a factory hands the suite
 *
 * The suite cannot mint a credential for a scheme it does not know, so a
 * factory answers an {@link IdentityContractSubject}: the adapter, and
 * the headers of three callers, one it serves, one it knows and refuses
 * as forbidden, and one it does not recognise, and, for a scheme whose
 * credentials come and go, the hook creating them, and, for a scheme
 * whose callers may hold one project and not another, two project ids
 * and the headers of two such callers. An adapter asking a provider
 * (GitHub) starts a stand-in for it here and stops it in `close`.
 *
 * ## A scheme with no forbidden caller
 *
 * A scheme that serves every credential it knows, as `api-key` serves
 * every key `hub.auth.apiKeys` names, has no caller to refuse as
 * forbidden. It registers with `{ forbids: false }` and its subject
 * names no `forbidden` headers; the forbidden case is then not
 * registered, so the run lists it neither passed nor failed, and the
 * cases mixing callers mix the other two. A subject at odds with its
 * registration, forbidden headers under `forbids: false` or none
 * without it, fails each case naming the mismatch.
 *
 * ## A scheme whose credentials come and go
 *
 * A scheme keeping a list of credentials it creates, pauses and deletes
 * while it runs, as `api-key` does over its key store, hands the suite
 * an {@link IdentityLifecycle} as its subject's `lifecycle` and
 * registers with `{ lifecycle: true }`; the four lifecycle cases are
 * then registered beside the others. The cases are registered before
 * any subject is opened, so the registration says the subject carries
 * the hook, as `forbids` says it names forbidden headers, and a subject
 * at odds with it fails each case naming the mismatch. A paused
 * credential is a forbidden one, so `{ lifecycle: true }` under
 * `{ forbids: false }` is refused when registered.
 *
 * The lifecycle cases hold, each from a fresh subject: a credential
 * created after the subject was opened is served on the next request
 * (created-then-served); a paused one is refused as `forbidden` from the
 * next request on, its message naming the credential's name
 * (paused-then-forbidden); a deleted one is refused as
 * `unauthenticated` with the refusal an unknown credential gets, so it
 * reads as one never created (deleted); and a credential never created
 * is still refused as `unauthenticated` once others are (unknown).
 * Pausing or deleting one credential leaves another served.
 *
 * ## A scheme with partial callers
 *
 * A scheme that answers a level per project, as `github` does from the
 * repository roles and `api-key` from a key's picks, hands the suite an
 * {@link IdentityContractPartial} as its subject's `partial` and
 * registers with `{ partial: true }`, the adapter opened over a hub
 * serving both of its ids. A scheme with no such caller, every
 * credential opening every project, leaves both out, and the
 * per-project cases are not registered. A subject at odds with the
 * registration fails each case naming the mismatch.
 *
 * The identity port answers no HTTP status, so each of these cases hands
 * the answer to the server's own check (`../server-access.ts`), over the
 * route and the URL the request carried and the two ids listed, and
 * reads the status the server would answer. A push and a pull are served
 * to the caller at `full` on the project it holds; refused `403` on the
 * other, and when the request names no project and the first listed one
 * is the other. The caller at `read` is refused `403` on both routes and
 * served on `/v1/status`, with the project it holds alone. A project
 * neither id names gets either caller the `403` line a listed one does,
 * the id aside.
 *
 * ## What it covers
 *
 * The rules `port.ts` lists: a request with no credential or an
 * unrecognised one refused as `unauthenticated`, a known one lacking
 * permission as `forbidden` (under `forbids`), a served one naming a caller and at least
 * one known action, each once. Each request answered from its own
 * credential, whatever was served before and on whichever hub route,
 * its body left unread, two answers to one credential alike in their
 * caller, `may` and what `mayOn` answers, whichever project the request
 * names, and no refusal message repeating the credential.
 * How long a served answer is kept, and what an `unavailable` provider
 * looks like, are the adapter's own and its own suite's.
 *
 * ## Each case's world
 *
 * A fresh subject per case, closed after the case whatever it did.
 */
import type { HubAction, HubIdentity, IdentityAnswer, IdentityRefusalReason, IdentityServed } from './port.js';
import type { GuardedRoute } from '../server-access.js';
import type { HubServedProject } from '../store/port.js';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { DEFAULT_PROJECT_ID } from '../config.js';
import { AccessForbidden, checkAccess } from '../server-access.js';
import { RequestRefused } from '../server-query.js';
import { HubProjectNotServed } from '../store/sqlite.js';

import { HUB_ACTIONS } from './port.js';

/** Request headers by name, as a subject spells a caller's credential. */
export type CredentialHeaders = Readonly<Record<string, string>>;

/** One adapter under the suite, and the callers it knows. */
export interface IdentityContractSubject {
  readonly identity: HubIdentity;
  /** Headers carrying a credential the adapter serves. */
  readonly served: CredentialHeaders;
  /**
   * Headers carrying a credential the adapter knows and refuses as
   * forbidden; left out by a scheme registered with `forbids: false`.
   */
  readonly forbidden?: CredentialHeaders;
  /** Headers carrying a well-formed credential the adapter does not recognise. */
  readonly unrecognised: CredentialHeaders;
  /**
   * Creates, pauses and deletes the scheme's credentials by name; carried
   * by a subject registered with `{ lifecycle: true }`, left out otherwise.
   */
  readonly lifecycle?: IdentityLifecycle;
  /**
   * The callers holding one of two projects; carried by a subject
   * registered with `{ partial: true }`, left out otherwise.
   */
  readonly partial?: IdentityContractPartial;
  /** Stops whatever the subject started; the subject is not used after. */
  readonly close?: () => Promise<void>;
}

/**
 * How the suite changes the credentials a subject's adapter knows, for
 * the lifecycle cases. Every name it passes is lower-case letters,
 * digits and `-`, under 64 characters, and passed to `create` once per
 * subject, so a scheme naming its credentials as strictly as the key
 * store's `KEY_NAME` takes each.
 */
export interface IdentityLifecycle {
  /** Creates a credential named `name`, answering the headers carrying it. */
  readonly create: (name: string) => Promise<CredentialHeaders>;
  /** Pauses the credential named `name`, which `create` made. */
  readonly pause: (name: string) => Promise<void>;
  /** Deletes the credential named `name`, which `create` made. */
  readonly delete: (name: string) => Promise<void>;
}

/**
 * Two projects and the callers holding the first alone, for the
 * per-project cases. Each id is 40 lowercase hex characters, as a
 * request's `project` is, and neither is one repeated `f`, which the
 * suite names as a project no hub lists.
 */
export interface IdentityContractPartial {
  /** The project both callers hold. */
  readonly held: string;
  /** A project neither caller holds anything on. */
  readonly other: string;
  /** Headers of a caller at `full` on `held`. */
  readonly full: CredentialHeaders;
  /** Headers of a caller at `read` on `held`. */
  readonly read: CredentialHeaders;
}

/** Makes one fresh subject per case. */
export type IdentityContractFactory = () => IdentityContractSubject | Promise<IdentityContractSubject>;

/** How one adapter registers with the suite. */
export interface IdentityContractOptions {
  /**
   * Whether the scheme knows a caller it refuses as forbidden, and so
   * whether its subject names `forbidden` headers; true when left out.
   */
  readonly forbids?: boolean;
  /**
   * Whether the subject carries a `lifecycle` hook, and so whether the
   * lifecycle cases are registered; false when left out. Needs `forbids`.
   */
  readonly lifecycle?: boolean;
  /**
   * Whether the subject names `partial` callers, and so whether the
   * per-project cases are registered; false when left out.
   */
  readonly partial?: boolean;
}

/** The host every case's requests are sent to; no case opens a connection. */
const HUB = 'http://hub.test';

/** The path and method of each hub route an identity guards. */
const ROUTES: readonly (readonly [string, string])[] = [
  ['GET', '/v1/status'],
  ['POST', '/v1/effort/push'],
  ['GET', '/v1/effort/pull?since=%7B%7D'],
  ['GET', '/v1/settings/locked'],
];

/** A route the server's access check guards, with how a request for it is written. */
interface AskedRoute extends GuardedRoute {
  readonly method: 'GET' | 'POST';
  readonly path: string;
}

/** A push and a pull, the two routes `read` never opens, as `server.ts` guards them. */
const SYNC_ROUTES: readonly AskedRoute[] = [
  { method: 'POST', path: '/v1/effort/push', action: 'effort.push', namesProject: true, query: ['project'] },
  { method: 'GET', path: '/v1/effort/pull?since=%7B%7D', action: 'effort.pull', namesProject: true, query: ['since', 'project'] },
];

/** `/v1/status`, which names no project, as `server.ts` guards it. */
const STATUS_ROUTE: AskedRoute = { method: 'GET', path: '/v1/status', action: 'status.read', namesProject: false, query: [] };

/** A project no subject's hub lists: 40 `f`s. */
const UNLISTED_PROJECT = 'f'.repeat(40);

/** The body a push case sends, which identifying must leave unread. */
const PUSH_BODY = JSON.stringify({ device: 'contract-device', payload: {} });

/**
 * The shortest piece of a header value held secret. A credential
 * shorter than this is not looked for in a refusal message, so a
 * scheme word (`Bearer`, `token`) a message may name is not mistaken
 * for one.
 */
const SECRET_MIN_LENGTH = 12;

/** A GET request to `path` carrying `headers`. */
function get(path: string, headers: CredentialHeaders = {}): Request {
  return new Request(`${HUB}${path}`, { headers });
}

/** A push carrying `headers` and {@link PUSH_BODY}. */
function push(headers: CredentialHeaders = {}): Request {
  return new Request(`${HUB}/v1/effort/push`, { method: 'POST', headers, body: PUSH_BODY });
}

/** A request for `path` carrying `headers`, naming the project `named` when one is given. */
function requestFor(method: string, path: string, headers: CredentialHeaders, named?: string): Request {
  const url = new URL(path, HUB);
  if (named !== undefined) url.searchParams.set('project', named);
  const body = method === 'POST'
    ? PUSH_BODY
    : null;
  return new Request(url.href, { method, headers, body });
}

/** What the server's access check makes of one served request. */
interface Checked {
  /** `200` when the check lets the request through, else the status it is refused with. */
  readonly status: number;
  /** The `403` line, or null for any other status. */
  readonly line: string | null;
  /** The listed projects the route was let through on, none when refused. */
  readonly held: readonly string[];
}

/** The server's access check of `served` on `route` at `url`, over a hub listing `listed`. */
function checkedOf(served: IdentityServed, route: GuardedRoute, url: URL, listed: readonly string[]): Checked {
  const projects: readonly HubServedProject[] = listed.map((id, index) => ({ id, name: `contract/project-${String(index)}` }));
  try {
    const { held } = checkAccess(served, route, url, projects);
    return { status: 200, line: null, held: (held ?? []).map(({ id }) => id) };
  } catch (error) {
    if (error instanceof AccessForbidden) return { status: 403, line: error.message, held: [] };
    if (error instanceof HubProjectNotServed) return { status: 404, line: null, held: [] };
    if (error instanceof RequestRefused) return { status: error.status, line: null, held: [] };
    throw error;
  }
}

/** The reason `answer` was refused for, or `served`. */
function outcomeOf(answer: IdentityAnswer): IdentityRefusalReason | 'served' {
  return answer.served
    ? 'served'
    : answer.refusal.reason;
}

/**
 * The project ids two answers' `mayOn` are compared over: the one a
 * single-project hub acts on, and the form of a listed one's.
 */
const COMPARED_PROJECTS: readonly string[] = [DEFAULT_PROJECT_ID, '0123456789abcdef0123456789abcdef01234567'];

/**
 * `answer` as two answers are compared: a served one by its caller, its
 * `may` and what its `mayOn` answers on `projectIds`, since two closures
 * are never equal.
 */
function comparableOf(answer: IdentityAnswer, projectIds: readonly string[]): unknown {
  if (!answer.served) return answer;
  return { caller: answer.caller, may: answer.may, mayOn: [...answer.mayOn(projectIds)] };
}

/** The pieces of each header value long enough to be held secret. */
function secretsIn(headers: CredentialHeaders): string[] {
  return Object.values(headers)
    .flatMap((value) => value.split(/[\s;=,]+/))
    .filter((piece) => piece.length >= SECRET_MIN_LENGTH);
}

/** The refusal message of `answer`, failing the case when it was served. */
function messageOf(answer: IdentityAnswer): string {
  if (answer.served) throw new Error('identity contract: expected a refusal and the request was served');
  return answer.refusal.message;
}

/** The names the lifecycle cases create, one per role. */
const NAMES = {
  created: 'contract-created',
  paused: 'contract-paused',
  deleted: 'contract-deleted',
  kept: 'contract-kept',
} as const;

/** Why `subject` is at odds with how it was registered, or null when it is not. */
function mismatchOf(subject: IdentityContractSubject, { forbids, lifecycle, partial }: Required<IdentityContractOptions>): string | null {
  if (forbids && subject.forbidden === undefined) {
    return 'identity contract: the subject names no forbidden headers; register with { forbids: false } or name them';
  }
  if (!forbids && subject.forbidden !== undefined) {
    return 'identity contract: the subject names forbidden headers under { forbids: false }; leave them out or drop the option';
  }
  if (lifecycle && subject.lifecycle === undefined) {
    return 'identity contract: the subject carries no lifecycle hook under { lifecycle: true }; hand it one or drop the option';
  }
  if (!lifecycle && subject.lifecycle !== undefined) {
    return 'identity contract: the subject carries a lifecycle hook; register with { lifecycle: true } or leave it out';
  }
  if (partial && subject.partial === undefined) {
    return 'identity contract: the subject names no partial callers under { partial: true }; name them or drop the option';
  }
  if (!partial && subject.partial !== undefined) {
    return 'identity contract: the subject names partial callers; register with { partial: true } or leave them out';
  }
  return null;
}

/**
 * Registers the per-project cases over the subject `open` answers; see
 * the module note.
 */
function perProjectCases(open: () => IdentityContractSubject): void {
  /** The partial callers, under `partial`, where `open` has held they are named. */
  const partialOf = (): IdentityContractPartial => {
    const partial = open().partial;
    if (partial === undefined) throw new Error('identity contract: no partial callers are open');
    return partial;
  };

  /** The server's answer to `headers` on `route` naming `named`, failing the case when the identity refused it. */
  const ask = async (headers: CredentialHeaders, route: AskedRoute, listed: readonly string[], named?: string): Promise<Checked> => {
    const request = requestFor(route.method, route.path, headers, named);
    const answer = await open().identity.identify(request);
    if (!answer.served) throw new Error(`identity contract: a partial caller was refused: ${answer.refusal.message}`);
    return checkedOf(answer, route, new URL(request.url), listed);
  };

  /** The server's answers to a push then a pull of `headers` naming `named`. */
  const sync = (headers: CredentialHeaders, listed: readonly string[], named?: string): Promise<Checked[]> => Promise.all(
    SYNC_ROUTES.map((route) => ask(headers, route, listed, named)),
  );

  /** The statuses of {@link sync}. */
  const syncStatuses = async (headers: CredentialHeaders, listed: readonly string[], named?: string): Promise<number[]> => (
    await sync(headers, listed, named)
  ).map(({ status }) => status);

  describe('a caller holding one project of two', () => {
    it('serves a caller at full a push and a pull on its project', async () => {
      const { held, other, full } = partialOf();

      expect(await syncStatuses(full, [held, other], held)).toEqual([200, 200]);
      expect(await syncStatuses(full, [other, held], held)).toEqual([200, 200]);
      expect(await syncStatuses(full, [held, other])).toEqual([200, 200]);
    });

    it('refuses a caller at full a push and a pull on the other project with 403', async () => {
      const { held, other, full } = partialOf();

      expect(await syncStatuses(full, [held, other], other)).toEqual([403, 403]);
    });

    it('refuses a caller at full a push and a pull naming no project with 403 when the first listed one is the other', async () => {
      const { held, other, full } = partialOf();

      expect(await syncStatuses(full, [other, held])).toEqual([403, 403]);
    });

    it('refuses a caller at read a push and a pull with 403 and serves it /v1/status', async () => {
      const { held, other, read } = partialOf();
      const listed = [held, other];

      expect(await syncStatuses(read, listed, held)).toEqual([403, 403]);
      expect(await syncStatuses(read, listed)).toEqual([403, 403]);
      expect(await syncStatuses(read, listed, other)).toEqual([403, 403]);
      expect(await ask(read, STATUS_ROUTE, listed)).toEqual({ status: 200, line: null, held: [held] });
    });

    it('tells a caller naming an unknown project the line a listed one gets', async () => {
      const { held, other, full, read } = partialOf();
      for (const headers of [full, read]) {
        const listed = await sync(headers, [held, other], other);
        const unknown = await sync(headers, [held, other], UNLISTED_PROJECT);

        expect(listed.map(({ status }) => status)).toEqual([403, 403]);
        expect(unknown.map(({ status }) => status)).toEqual([403, 403]);
        expect(unknown.map(({ line }) => line?.replaceAll(UNLISTED_PROJECT, other) ?? null)).toEqual(listed.map(({ line }) => line));
      }
    });
  });
}

/**
 * Registers the contract's cases for one adapter, under a `describe`
 * naming it. Call it from a test file, once per adapter.
 *
 * @throws {Error} When `options` asks for `lifecycle` under
 *   `forbids: false`, before registering anything.
 */
export function identityContract(name: string, factory: IdentityContractFactory, options: IdentityContractOptions = {}): void {
  const forbids = options.forbids ?? true;
  const lifecycle = options.lifecycle ?? false;
  const partial = options.partial ?? false;
  if (lifecycle && !forbids) {
    throw new Error('identity contract: { lifecycle: true } needs a forbidden caller, since a paused credential is one; drop { forbids: false }');
  }
  describe(`the identity contract: ${name}`, () => {
    let subject: IdentityContractSubject | undefined;
    const open = (): IdentityContractSubject => {
      if (subject === undefined) throw new Error('identity contract: no subject is open');
      const mismatch = mismatchOf(subject, { forbids, lifecycle, partial });
      if (mismatch !== null) throw new Error(mismatch);
      return subject;
    };
    const identify = (request: Request): Promise<IdentityAnswer> => open().identity.identify(request);
    /** The projects two answers are compared over, the partial callers' two included. */
    const comparedProjects = (): readonly string[] => {
      const callers = open().partial;
      return callers === undefined
        ? COMPARED_PROJECTS
        : [...COMPARED_PROJECTS, callers.held, callers.other];
    };
    /** The forbidden headers, under `forbids`, where `open` has held they are named. */
    const forbiddenOf = (): CredentialHeaders => open().forbidden ?? {};
    /** The lifecycle hook, under `lifecycle`, where `open` has held it is carried. */
    const lifecycleOf = (): IdentityLifecycle => {
      const hook = open().lifecycle;
      if (hook === undefined) throw new Error('identity contract: no lifecycle hook is open');
      return hook;
    };
    /** Creates `keyName` and holds that it is served on the next request. */
    const createServed = async (keyName: string): Promise<CredentialHeaders> => {
      const headers = await lifecycleOf().create(keyName);
      const answer = await identify(get('/v1/status', headers));
      if (!answer.served) throw new Error(`identity contract: the credential created as ${keyName} was refused: ${answer.refusal.message}`);
      return headers;
    };

    beforeEach(async () => {
      subject = await factory();
    });
    afterEach(async () => {
      const closing = subject;
      subject = undefined;
      await closing?.close?.();
    });

    describe('a refused request', () => {
      it('refuses a request carrying no credential as unauthenticated', async () => {
        const answer = await identify(get('/v1/status'));

        expect(outcomeOf(answer)).toBe('unauthenticated');
      });

      it('refuses a credential it does not recognise as unauthenticated', async () => {
        const answer = await identify(get('/v1/status', open().unrecognised));

        expect(outcomeOf(answer)).toBe('unauthenticated');
      });

      if (forbids) {
        it('refuses a known credential lacking permission as forbidden', async () => {
          const answer = await identify(get('/v1/status', forbiddenOf()));

          expect(outcomeOf(answer)).toBe('forbidden');
        });
      }

      it('says why in one line naming no credential the request carried', async () => {
        const { unrecognised } = open();
        const callers: readonly CredentialHeaders[] = forbids
          ? [{}, unrecognised, forbiddenOf()]
          : [{}, unrecognised];
        for (const headers of callers) {
          const message = messageOf(await identify(get('/v1/status', headers)));
          expect(message.trim()).not.toBe('');
          expect(message).not.toContain('\n');
          expect(secretsIn(headers).filter((secret) => message.includes(secret))).toEqual([]);
        }
      });
    });

    describe('a served request', () => {
      it('names a caller and the hub actions it may take, at least one, each once', async () => {
        const answer = await identify(get('/v1/status', open().served));
        if (!answer.served) throw new Error(`identity contract: the served credential was refused: ${answer.refusal.message}`);
        const known: readonly string[] = HUB_ACTIONS;

        expect(answer.caller.id.trim()).not.toBe('');
        expect(answer.caller.provider.trim()).not.toBe('');
        expect(answer.may.length).toBeGreaterThan(0);
        expect(answer.may.filter((action) => !known.includes(action))).toEqual([]);
        expect(new Set<HubAction>(answer.may).size).toBe(answer.may.length);
      });

      it('answers the same caller and actions each time it is asked', async () => {
        const first = await identify(get('/v1/status', open().served));
        const second = await identify(get('/v1/status', open().served));

        expect(first.served).toBe(true);
        expect(comparableOf(second, comparedProjects())).toEqual(comparableOf(first, comparedProjects()));
      });

      it('answers the same for each project on every hub route and method, whichever the request names', async () => {
        const { served, partial: callers } = open();
        const projectIds = comparedProjects();
        const partialHeaders = callers === undefined
          ? []
          : [callers.full, callers.read];
        const credentials = [served, ...partialHeaders];
        // `default` is no root commit, so no request names it.
        const named = [undefined, ...projectIds.filter((id) => id !== DEFAULT_PROJECT_ID)];
        for (const headers of credentials) {
          const answers = await Promise.all(ROUTES.flatMap(([method, path]) => named.map(
            (project) => identify(requestFor(method, path, headers, project)),
          )));

          expect(answers.map(outcomeOf)).toEqual(answers.map(() => 'served'));
          const [first, ...others] = answers.map((answer) => comparableOf(answer, projectIds));
          expect(others).toEqual(others.map(() => first));
        }
      });
    });

    describe('one request, one answer', () => {
      it('answers each request from its own credential, whatever was served before', async () => {
        const { served, unrecognised } = open();
        const callers: readonly (readonly [CredentialHeaders, IdentityRefusalReason | 'served'])[] = [
          [served, 'served'],
          [{}, 'unauthenticated'],
          [served, 'served'],
          [unrecognised, 'unauthenticated'],
          [served, 'served'],
          ...(forbids
            ? [[forbiddenOf(), 'forbidden'], [served, 'served']] as const
            : []),
        ];
        const outcomes: (IdentityRefusalReason | 'served')[] = [];
        for (const [headers] of callers) {
          outcomes.push(outcomeOf(await identify(get('/v1/status', headers))));
        }

        expect(outcomes).toEqual(callers.map(([, outcome]) => outcome));
      });

      it('leaves the request body unread, served or refused', async () => {
        const { served, unrecognised } = open();
        const requests = forbids
          ? [push(served), push(forbiddenOf()), push()]
          : [push(served), push(unrecognised), push()];
        for (const request of requests) await identify(request);

        expect(requests.map((request) => request.bodyUsed)).toEqual([false, false, false]);
        expect(await Promise.all(requests.map((request) => request.text()))).toEqual([PUSH_BODY, PUSH_BODY, PUSH_BODY]);
      });
    });

    if (partial) perProjectCases(open);

    if (lifecycle) {
      describe('a credential that comes and goes', () => {
        it('serves a credential created after the subject was opened, naming a caller and known actions', async () => {
          const headers = await lifecycleOf().create(NAMES.created);
          const answer = await identify(get('/v1/status', headers));
          if (!answer.served) throw new Error(`identity contract: the created credential was refused: ${answer.refusal.message}`);
          const known: readonly string[] = HUB_ACTIONS;

          expect(answer.caller.id.trim()).not.toBe('');
          expect(answer.may.length).toBeGreaterThan(0);
          expect(answer.may.filter((action) => !known.includes(action))).toEqual([]);
          expect(outcomeOf(await identify(push(headers)))).toBe('served');
        });

        it('refuses a paused credential as forbidden from the next request on, in one line naming it', async () => {
          const paused = await createServed(NAMES.paused);
          const kept = await createServed(NAMES.kept);
          await lifecycleOf().pause(NAMES.paused);
          const answer = await identify(get('/v1/status', paused));
          const message = messageOf(answer);

          expect(outcomeOf(answer)).toBe('forbidden');
          expect(outcomeOf(await identify(push(paused)))).toBe('forbidden');
          expect(message).toContain(NAMES.paused);
          expect(message).not.toContain('\n');
          expect(secretsIn(paused).filter((secret) => message.includes(secret))).toEqual([]);
          expect(outcomeOf(await identify(get('/v1/status', kept)))).toBe('served');
        });

        it('refuses a deleted credential as unauthenticated, told what an unknown one is told', async () => {
          const deleted = await createServed(NAMES.deleted);
          const kept = await createServed(NAMES.kept);
          await lifecycleOf().delete(NAMES.deleted);
          const answer = await identify(get('/v1/status', deleted));
          const unknown = await identify(get('/v1/status', open().unrecognised));

          expect(outcomeOf(answer)).toBe('unauthenticated');
          expect(outcomeOf(await identify(push(deleted)))).toBe('unauthenticated');
          expect(answer).toEqual(unknown);
          expect(messageOf(answer)).not.toContain(NAMES.deleted);
          expect(outcomeOf(await identify(get('/v1/status', kept)))).toBe('served');
        });

        it('refuses a credential never created as unauthenticated once others are', async () => {
          const created = await createServed(NAMES.created);
          await createServed(NAMES.paused);
          await lifecycleOf().pause(NAMES.paused);
          const { unrecognised } = open();
          const answer = await identify(get('/v1/status', unrecognised));
          const message = messageOf(answer);
          const outcomes = [
            outcomeOf(answer),
            outcomeOf(await identify(get('/v1/status', created))),
            outcomeOf(await identify(push(unrecognised))),
          ];

          expect(outcomes).toEqual(['unauthenticated', 'served', 'unauthenticated']);
          expect(secretsIn(unrecognised).filter((secret) => message.includes(secret))).toEqual([]);
        });
      });
    }
  });
}
