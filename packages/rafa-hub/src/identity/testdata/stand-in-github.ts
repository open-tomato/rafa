/**
 * A stand-in GitHub for the tests: `Bun.serve` on a free port answering
 * the requests the repository-permission adapter (`../github.ts`)
 * sends, `GET /user` and `GET /user/repos`, from a table of tokens held
 * in memory, so no test reaches api.github.com. It answers
 * `GET /repos/{owner}/{name}` as well, which the adapter never asks, so
 * a case can hold what that route would have opened.
 *
 * A token the table lacks is answered `401`. A known token's `/user` is
 * its login. Its `/user/repos` lists the repositories it holds a role on
 * through one of the affiliations the query names, sorted by name, with
 * the `permissions` flags GitHub sets for the role. A repository asked
 * about by name is answered with those flags too, or `404` when the
 * account holds no role on it, as GitHub hides a private repository;
 * a {@link StandInOptions.publicRepositories public one} is answered
 * with `read` to any known token and listed to none for being public.
 *
 * The list is paged by the query's `per_page` and `page`, with a `Link`
 * header naming the next and the last page. `/user` and each page carry
 * an ETag over their body, and answer `304` to an `If-None-Match` naming
 * it, with no `Link` header, as api.github.com did when read on 29 Dec
 * 2026.
 *
 * Every request is recorded, so a case can count what the adapter asked,
 * and {@link StandInGitHub.failWith} makes every request, or the ones a
 * case picks by path, answer one status, as an outage or a rate limit
 * would.
 */

/** A role on a repository, as GitHub's collaborator settings name it. */
export type GitHubRole = 'admin' | 'maintain' | 'write' | 'triage' | 'read';

/** How an account holds a repository, as `/user/repos`'s `affiliation` filter names it. */
export type GitHubAffiliation = 'owner' | 'collaborator' | 'organization_member';

/** What the stand-in knows of one token. */
export interface StandInAccount {
  readonly login: string;
  /** The account's role per `owner/name` it is affiliated with; a repository left out answers `404`. */
  readonly roles: Readonly<Record<string, GitHubRole>>;
  /** How the account holds a repository of `roles`; `collaborator` for one left out. */
  readonly affiliations?: Readonly<Record<string, GitHubAffiliation>>;
  /** A status `/user` answers instead of the login, such as `403` for an app installation's token. */
  readonly userStatus?: number;
}

/** What a stand-in may vary beyond its accounts. */
export interface StandInOptions {
  /** Repositories anyone may read, as `owner/name`, held by no account for being public. */
  readonly publicRepositories?: readonly string[];
  /** The most repositories a page holds, whatever `per_page` asks for; GitHub's 100 when left out. */
  readonly maxPerPage?: number;
  /** The root the `Link` header's URLs open with; the stand-in's own when left out. */
  readonly linkBase?: string;
}

/** What a request is answered with while a failure is set. */
export interface StandInFailure {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** The body sent, as written; `{"message":"stand-in failure"}` when left out. A `304` has none. */
  readonly body?: string;
  /** How long the stand-in waits before answering. */
  readonly delayMs?: number;
}

/** One request the stand-in was sent. */
export interface AskedRequest {
  readonly method: string;
  /** The path and query, as sent. */
  readonly path: string;
  /** The `Authorization` header, or null. */
  readonly authorization: string | null;
  /** The `If-None-Match` header, or null. */
  readonly ifNoneMatch: string | null;
  /** The status it was answered with. */
  readonly status: number;
}

/** A running stand-in. */
export interface StandInGitHub {
  /** The API root to open the adapter with. */
  readonly url: string;
  /** Every request answered so far, oldest first. */
  readonly asked: () => readonly AskedRequest[];
  /** Sets, or with `undefined` removes, what `token` is known as. */
  readonly setAccount: (token: string, account: StandInAccount | undefined) => void;
  /** Answers with `failure` every request, or each one whose path and query `picks` picks, until called with null. */
  readonly failWith: (failure: StandInFailure | null, picks?: (path: string) => boolean) => void;
  /** Stops the server. */
  readonly stop: () => Promise<void>;
}

/** GitHub's `permissions` flags for each role. */
const FLAGS: Readonly<Record<GitHubRole, Readonly<Record<string, boolean>>>> = {
  admin: { admin: true, maintain: true, push: true, triage: true, pull: true },
  maintain: { admin: false, maintain: true, push: true, triage: true, pull: true },
  write: { admin: false, maintain: false, push: true, triage: true, pull: true },
  triage: { admin: false, maintain: false, push: false, triage: true, pull: true },
  read: { admin: false, maintain: false, push: false, triage: false, pull: true },
};

/** A repository's API path: `/repos/{owner}/{name}`. */
const REPO_PATH = /^\/repos\/([^/]+)\/([^/]+)$/;

/** How the adapter writes the token. */
const BEARER = /^Bearer (\S+)$/;

/** How many repositories a page holds when `per_page` is left out, and the most it holds, as GitHub documents. */
const DEFAULT_PER_PAGE = 30;
const MAX_PER_PAGE = 100;

/** The affiliations `/user/repos` lists when the query names none. */
const EVERY_AFFILIATION = 'owner,collaborator,organization_member';

/** A JSON response of `status` holding `body`. */
function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

/** `body` with an ETag over it, or `304` alone when `request` names that ETag. */
function revalidated(request: Request, body: unknown, headers: Readonly<Record<string, string>> = {}): Response {
  const digest = new Bun.CryptoHasher('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  const etag = `W/"${digest}"`;
  return request.headers.get('if-none-match') === etag
    ? new Response(null, { status: 304, headers: { etag } })
    : Response.json(body, { headers: { ...headers, etag } });
}

/** A repository as GitHub answers it to an account holding `role` on it. */
function repositoryBody(fullName: string, role: GitHubRole, isPublic: boolean): Readonly<Record<string, unknown>> {
  return { full_name: fullName, private: !isPublic, permissions: FLAGS[role] };
}

/** The response `failing` asks for. */
async function failed(failing: StandInFailure): Promise<Response> {
  if (failing.delayMs !== undefined) await Bun.sleep(failing.delayMs);
  const body = failing.status === 304
    ? null
    : failing.body ?? JSON.stringify({ message: 'stand-in failure' });
  return new Response(body, {
    status: failing.status,
    headers: { 'content-type': 'application/json', ...failing.headers },
  });
}

/** Starts a stand-in knowing `accounts`, keyed by token. */
export function startStandInGitHub(accounts: Readonly<Record<string, StandInAccount>>, options: StandInOptions = {}): StandInGitHub {
  const known = new Map<string, StandInAccount>(Object.entries(accounts));
  const publicRepositories = options.publicRepositories ?? [];
  const maxPerPage = options.maxPerPage ?? MAX_PER_PAGE;
  let asked: readonly AskedRequest[] = [];
  let failure: { readonly answer: StandInFailure; readonly picks: (path: string) => boolean } | null = null;

  /** One page of the repositories `account` holds, by `url`'s query. */
  const list = (request: Request, url: URL, account: StandInAccount): Response => {
    const affiliations = (url.searchParams.get('affiliation') ?? EVERY_AFFILIATION).split(',');
    const perPage = Math.min(Number(url.searchParams.get('per_page') ?? DEFAULT_PER_PAGE), maxPerPage);
    const page = Number(url.searchParams.get('page') ?? 1);
    const held = Object.entries(account.roles)
      .filter(([fullName]) => affiliations.includes(account.affiliations?.[fullName] ?? 'collaborator'))
      .sort(([one], [other]) => one.localeCompare(other));
    const last = Math.max(1, Math.ceil(held.length / perPage));
    const linkTo = (target: number, relation: string): string => {
      const query = new URLSearchParams(url.searchParams);
      query.set('page', String(target));
      return `<${options.linkBase ?? url.origin}${url.pathname}?${query.toString()}>; rel="${relation}"`;
    };
    const links = page < last
      ? { link: `${linkTo(page + 1, 'next')}, ${linkTo(last, 'last')}` }
      : page > 1
        ? { link: `${linkTo(page - 1, 'prev')}, ${linkTo(1, 'first')}` }
        : undefined;
    const rows = held
      .slice((page - 1) * perPage, page * perPage)
      .map(([fullName, role]) => repositoryBody(fullName, role, publicRepositories.includes(fullName)));
    return revalidated(request, rows, links);
  };

  const answer = (request: Request, url: URL, account: StandInAccount): Response => {
    if (url.pathname === '/user') {
      return account.userStatus === undefined
        ? revalidated(request, { login: account.login, id: 1, type: 'User' })
        : json(account.userStatus, { message: 'Resource not accessible by integration' });
    }
    if (url.pathname === '/user/repos') return list(request, url, account);
    const match = REPO_PATH.exec(url.pathname);
    if (match === null) return json(404, { message: 'Not Found' });

    const fullName = `${decodeURIComponent(match[1] ?? '')}/${decodeURIComponent(match[2] ?? '')}`;
    const isPublic = publicRepositories.includes(fullName);
    const role = account.roles[fullName] ?? (isPublic
      ? 'read'
      : undefined);
    return role === undefined
      ? json(404, { message: 'Not Found' })
      : json(200, repositoryBody(fullName, role, isPublic));
  };

  /** The answer to `request`, by the failure set, then by its token. */
  const respond = async (request: Request, url: URL, path: string, authorization: string | null): Promise<Response> => {
    if (failure !== null && failure.picks(path)) return await failed(failure.answer);

    const token = BEARER.exec(authorization ?? '')?.[1];
    const account = token === undefined
      ? undefined
      : known.get(token);
    return account === undefined
      ? json(401, { message: 'Bad credentials' })
      : answer(request, url, account);
  };

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const url = new URL(request.url);
      const path = `${url.pathname}${url.search}`;
      const authorization = request.headers.get('authorization');
      const response = await respond(request, url, path, authorization);
      asked = [...asked, { method: request.method, path, authorization, ifNoneMatch: request.headers.get('if-none-match'), status: response.status }];
      return response;
    },
  });

  return {
    url: server.url.href.replace(/\/$/, ''),
    asked: () => asked,
    setAccount: (token, account) => {
      if (account === undefined) {
        known.delete(token);
        return;
      }
      known.set(token, account);
    },
    failWith: (next, picks = () => true) => {
      failure = next === null
        ? null
        : { answer: next, picks };
    },
    stop: () => server.stop(true),
  };
}
