/**
 * The repository-permission identity adapter: the hub's default
 * {@link HubIdentity}. It reads the caller's GitHub token from the
 * request, asks GitHub who holds it and which repositories they hold,
 * and serves them a level on each served project kept in one of those
 * (`github-repositories.ts`): `full` for `admin`, `maintain` and
 * `write`, `read` for `triage` and `read`.
 *
 * ## The readable set
 *
 * The adapter is opened with the served projects, each with its
 * `owner/name` (`hub.projects`, or the one `default` project of
 * `hub.repository`). The ones whose repository GitHub lists for the
 * caller, through ownership, collaboration, a team or an organisation,
 * are the readable set, and the answer's `mayOn` tells them from the
 * rest. A caller whose set is empty is refused as `forbidden`, such as
 * one whose only link to a served project is that its repository is
 * public. The set does not depend on the project a request names:
 * nothing but its credential is read, and the server checks the request
 * against the set (`server-access.ts`).
 *
 * ## What it asks GitHub
 *
 * Both with the caller's token and nothing else of the request:
 *
 *   1. `GET /user`, for the login the caller is named by. A `401` means
 *      GitHub does not know the token (`unauthenticated`); a `403` that
 *      is not a rate limit means a token GitHub knows that names no
 *      user, such as an app installation's (`forbidden`).
 *   2. `GET /user/repos`, a page at a time, for the readable set. A
 *      `401` and a `403` read as they do above.
 *
 * A request GitHub did not answer, answered with a rate limit (`429`,
 * or a `403` carrying `x-ratelimit-remaining: 0` or `retry-after`), a
 * `5xx` or any status not named above, a `304` to a request that sent no
 * ETag, or a body that is not the JSON asked for, is `unavailable`,
 * whichever page it was. So is one that took longer than `timeoutMs`.
 * None of them is an answer about the caller.
 *
 * ## The cache
 *
 * A served answer is kept for `cacheForMs` (`hub.auth.cacheFor`), so a
 * device pulling and pushing does not spend GitHub's rate limit on each
 * request; within that time a token whose role GitHub has since
 * withdrawn is still served, which is the trade `hub.auth.cacheFor`
 * names. `null` (`false` in the config) keeps nothing and asks GitHub on
 * every request.
 *
 * Past that time the answer serves nobody, and is kept
 * {@link REVALIDATE_FOR_MS} more for its ETags: the login and each page
 * are asked for again with their own, and GitHub does not count a `304`
 * against the rate limit. The entry is dropped after that, on its next
 * lookup or when another answer is kept.
 *
 * A refusal is never kept, so a caller granted a role, or a GitHub back
 * from an outage, is served at once. A caller refused as `forbidden` or
 * `unauthenticated` loses the entry kept for them; an `unavailable`
 * leaves it, to be asked about again. A project missing from a served
 * set is kept with the set, so a role granted there opens it once
 * `cacheForMs` has passed.
 *
 * The cache is keyed by the token's SHA-256, never the token.
 *
 * ## What it never does
 *
 * It never reads the request's body, never sends the token anywhere
 * but `apiBase`, and never writes the token, or anything GitHub
 * answered in a body but the login, into a refusal. A refusal's message
 * names no repository, since it reaches a caller who proved no right to
 * know which ones the hub serves; the repositories looked for are in its
 * `logDetail`.
 */
import type { AskGitHub, GitHubAnswer, ProjectRepository, RepositoryPage } from './github-repositories.js';
import type { HubIdentity, IdentityAnswer, IdentityRefusalReason } from './port.js';

import { isRecord, readRepositories } from './github-repositories.js';
import { servedAnswer } from './port.js';

/** GitHub's public API, the `apiBase` the hub is opened with outside tests. */
export const GITHUB_API = 'https://api.github.com';

/** The provider a served caller is named under. */
export const GITHUB_PROVIDER = 'github';

/** How long one request to GitHub may take when `timeoutMs` is left out. */
export const DEFAULT_GITHUB_TIMEOUT_MS = 10_000;

/** How long past `cacheForMs` an answer is kept for its ETags: 24 hours. */
export const REVALIDATE_FOR_MS = 86_400_000;

/** The API version the adapter asks GitHub to answer in. */
const GITHUB_API_VERSION = '2022-11-28';

/** The user agent GitHub requires of every request. */
const USER_AGENT = 'rafa-hub';

/** How a credential is written in `Authorization`: `Bearer` or GitHub's `token`, either case. */
const CREDENTIAL = /^(?:bearer|token) +(\S+)$/i;

/** What {@link openGitHubIdentity} is opened with. */
export interface GitHubIdentityOptions {
  /** The projects the hub serves, at least one, each with the `owner/name` whose roles open it. */
  readonly projects: readonly ProjectRepository[];
  /** `hub.auth.cacheFor` in milliseconds, or null to ask GitHub on every request. */
  readonly cacheForMs: number | null;
  /** GitHub's API root, {@link GITHUB_API} in production and a stand-in's URL in tests. */
  readonly apiBase: string;
  /** How long one request to GitHub may take; {@link DEFAULT_GITHUB_TIMEOUT_MS} when left out. */
  readonly timeoutMs?: number;
  /** The clock the cache reads, in epoch milliseconds; `Date.now` when left out. */
  readonly now?: () => number;
}

/** Who holds a token, as `GET /user` answered it, and the ETag to ask again with. */
interface KnownUser {
  readonly login: string;
  readonly etag: string | null;
}

/** One token's answers from GitHub, as they are asked for again. */
interface Lookup {
  readonly user: KnownUser;
  readonly pages: readonly RepositoryPage[];
}

/** What asking GitHub about a token came to: the answer, and the lookup behind a served one. */
interface LookedUp {
  readonly answer: IdentityAnswer;
  readonly lookup?: Lookup;
}

/** A served answer kept in the cache, with the lookup behind it and when it stops being served. */
interface Kept extends Lookup {
  readonly answer: IdentityAnswer;
  readonly expiresAt: number;
}

/** The token `request` carries in `Authorization`, or `undefined`. */
function tokenOf(request: Request): string | undefined {
  return CREDENTIAL.exec(request.headers.get('authorization') ?? '')?.[1];
}

/** The cache key of `token`: its SHA-256, so the cache holds no token. */
function keyOf(token: string): string {
  return new Bun.CryptoHasher('sha256')
    .update(token)
    .digest('hex');
}

/** `text` on one line, whatever it held. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Whether a `403` or `429` from GitHub is its rate limit rather than a refusal. */
function isRateLimited(status: number, headers: Headers): boolean {
  if (status === 429) return true;

  return status === 403
    && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'));
}

/** The body `text` holds: its JSON, null when it is empty, `undefined` when it is no JSON. */
function jsonOf(text: string): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The user `asked` names, `kept` on a `304` to its own ETag, or null when it names none. */
function userOf(asked: GitHubAnswer, kept: KnownUser | undefined): KnownUser | null {
  if (!asked.answered) return null;
  if (asked.status === 304 && kept !== undefined && kept.etag !== null) return kept;
  if (asked.status !== 200 || !isRecord(asked.body)) return null;

  const login = asked.body['login'];
  return typeof login === 'string' && login.trim() !== ''
    ? { login, etag: asked.headers.get('etag') }
    : null;
}

/**
 * Opens the repository-permission adapter over `options`. The answer
 * cache lives as long as the adapter, one per hub process.
 *
 * @throws {Error} When `options.projects` is empty.
 */
export function openGitHubIdentity(options: GitHubIdentityOptions): HubIdentity {
  const { projects, cacheForMs } = options;
  if (projects.length === 0) throw new Error('openGitHubIdentity needs at least one project.');

  const apiBase = options.apiBase.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_GITHUB_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const lookedFor = `looked for ${[...new Set(projects.map(({ repository }) => repository))].join(', ')}`;
  const kept = new Map<string, Kept>();

  /** A refusal for `reason` saying `message`, the repositories looked for in the log alone. */
  const refused = (reason: IdentityRefusalReason, message: string): IdentityAnswer => ({
    served: false,
    refusal: { reason, message: oneLine(message), logDetail: lookedFor },
  });

  const unavailable = (detail: string): IdentityAnswer => refused(
    'unavailable',
    `GitHub did not answer the permission check: ${detail}; try again.`,
  );

  /** Asks GitHub with `token`, never rejecting. */
  const askingWith = (token: string): AskGitHub => async (path, etag) => {
    try {
      const response = await fetch(`${apiBase}${path}`, {
        headers: {
          'accept': 'application/vnd.github+json',
          'authorization': `Bearer ${token}`,
          'user-agent': USER_AGENT,
          'x-github-api-version': GITHUB_API_VERSION,
          ...etag === null
            ? {}
            : { 'if-none-match': etag },
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { answered: true, status: response.status, headers: response.headers, body: jsonOf(await response.text()) };
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return {
        answered: false,
        detail: timedOut
          ? `no answer within ${String(timeoutMs)}ms`
          : 'it could not be reached',
      };
    }
  };

  /** What an answer of GitHub's that is not the one asked for means, `forbidden` said of a refusal. */
  const failureOf = (asked: GitHubAnswer, forbidden: string): IdentityAnswer => {
    if (!asked.answered) return unavailable(asked.detail);
    const status = `HTTP ${String(asked.status)}`;
    if (isRateLimited(asked.status, asked.headers)) return unavailable(`its rate limit refused it (${status})`);
    if (asked.status === 401) return refused('unauthenticated', 'GitHub did not accept the token; send one for a login with a role on a project this hub serves.');
    if (asked.status === 403) return refused('forbidden', forbidden);
    return unavailable(asked.status === 200
      ? `${status} with a body that is not the one asked for`
      : status);
  };

  /** Asks GitHub who holds `token` and what they hold, by the ETags of `before` where it is given. */
  const lookUp = async (token: string, before: Lookup | undefined): Promise<LookedUp> => {
    const ask = askingWith(token);
    const asked = await ask('/user', before?.user.etag ?? null);
    const user = userOf(asked, before?.user);
    if (user === null) return { answer: failureOf(asked, 'GitHub refused this token a user lookup (HTTP 403); send a user\'s token.') };

    const { login } = user;
    const reading = await readRepositories(ask, projects, before?.pages);
    if (!reading.read) return { answer: failureOf(reading.answer, `GitHub refused ${login} the list of their repositories (HTTP 403).`) };

    const { levels, pages } = reading;
    if (levels.size === 0) {
      return { answer: refused('forbidden', `${login} is no owner, collaborator or member on a repository this hub serves; a public repository opens nothing.`) };
    }
    return { answer: servedAnswer({ id: login, provider: GITHUB_PROVIDER }, null, levels), lookup: { user, pages } };
  };

  /** Whether `entry` is past the time its ETags are kept for. */
  const isStale = (entry: Kept): boolean => entry.expiresAt + REVALIDATE_FOR_MS <= now();

  /** The entry kept for `key`, dropping it once it is stale. */
  const recall = (key: string): Kept | undefined => {
    const entry = kept.get(key);
    if (entry === undefined || !isStale(entry)) return entry;

    kept.delete(key);
    return undefined;
  };

  /** Keeps a served answer for `key`, drops the entry of a refused caller, and leaves it on `unavailable`. */
  const keep = (key: string, { answer, lookup }: LookedUp): void => {
    if (!answer.served) {
      if (answer.refusal.reason !== 'unavailable') kept.delete(key);
      return;
    }
    if (cacheForMs === null || lookup === undefined) return;

    for (const [other, entry] of kept) {
      if (isStale(entry)) kept.delete(other);
    }
    kept.set(key, { ...lookup, answer, expiresAt: now() + cacheForMs });
  };

  const identify = async (request: Request): Promise<IdentityAnswer> => {
    const token = tokenOf(request);
    if (token === undefined) {
      return refused('unauthenticated', 'Send a GitHub token for a login with a role on a project this hub serves as Authorization: Bearer.');
    }
    const key = keyOf(token);
    const entry = recall(key);
    if (entry !== undefined && now() < entry.expiresAt) return entry.answer;

    const lookedUp = await lookUp(token, entry);
    keep(key, lookedUp);
    return lookedUp.answer;
  };

  return { identify };
}
