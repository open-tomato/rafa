/**
 * The reading of a caller's repository list: which of the hub's served
 * projects GitHub lists the caller a role on, and at which level. The
 * repository-permission adapter (`github.ts`) asks it once the caller is
 * known, and answers the caller by what it found.
 *
 * ## What it asks
 *
 * `GET /user/repos` filtered to the `affiliation`s `owner`,
 * `collaborator` and `organization_member`, {@link REPOSITORIES_PER_PAGE}
 * a page, one page after another. GitHub lists there what the caller
 * holds through ownership, collaboration, a team or an organisation, and
 * never a public repository they hold nothing on. So a public repository
 * opens no project, though `GET /repos/{owner}/{name}` would answer
 * `read` for it; that route is never asked.
 *
 * A reading stops at the page that lists the last served repository
 * still missing, or at a page naming no `rel="next"` in its `Link`
 * header. Nothing else is taken from that header: the next page's path
 * is built here, so no answer of GitHub's picks where a token is sent.
 *
 * ## Roles and levels
 *
 * The highest of a repository's `permissions` flags is the role. One of
 * `TRUSTED_PERMISSIONS` (`admin`, `maintain`, `write`), the ones the
 * board's trust check trusts, is the level `full`; `triage` and `read`
 * are `read`. A repository listed with no flag set gives no level.
 * Names are compared without case, as GitHub compares them, and one
 * repository gives its level to every project kept in it.
 *
 * ## Pages kept for their ETag
 *
 * A reading answers the pages it read, for the caller to hand back on
 * the next one. A page handed back is asked for with its own ETag: a
 * `304` keeps it as it was, and a `200` replaces it alone. Later pages
 * are dropped once the reading stops before them. A page holds its ETag,
 * the levels found on served projects and whether another page follows,
 * never the name of another repository.
 *
 * GitHub's `304` carries no `Link` header, and its ETag covers the body
 * alone, so a `304` cannot say that a page now follows the last one.
 * Only a full last page can gain one with its body unchanged, so such a
 * page is kept with no ETag and is read anew each time.
 *
 * @module
 */
import type { HubLevel } from './port.js';

import { TRUSTED_PERMISSIONS } from '@open-tomato/rafa/store';

/** How many repositories one page asks for, the most GitHub answers. */
export const REPOSITORIES_PER_PAGE = 100;

/** One served project as the reading matches it: its wire id and its repository's `owner/name`. */
export interface ProjectRepository {
  readonly id: string;
  readonly repository: string;
}

/** What one request to GitHub came to: its status, headers and parsed body, or why there is none. */
export type GitHubAnswer =
  | { readonly answered: true; readonly status: number; readonly headers: Headers; readonly body: unknown }
  | { readonly answered: false; readonly detail: string };

/** Sends one GET for `path` to GitHub, with `etag` as `If-None-Match` unless it is null; never rejects. */
export type AskGitHub = (path: string, etag: string | null) => Promise<GitHubAnswer>;

/** One page of the list as it is kept. */
export interface RepositoryPage {
  /** What the page is asked for again with, or null when it has to be read anew. */
  readonly etag: string | null;
  /** The level on each served project the page lists, null where it lists a repository with no role. */
  readonly found: ReadonlyMap<string, HubLevel | null>;
  /** Whether GitHub named a page after this one. */
  readonly more: boolean;
}

/** One reading of the list, or the answer that stopped it. */
export type RepositoryReading =
  | {
    readonly read: true;
    /** The caller's level per served project; a project they hold nothing on is left out. */
    readonly levels: ReadonlyMap<string, HubLevel>;
    /** The pages read, first to last, to hand to the next reading. */
    readonly pages: readonly RepositoryPage[];
  }
  | { readonly read: false; readonly answer: GitHubAnswer };

/**
 * GitHub's `permissions` flags, highest first, with the role each
 * spells; the first one set is the caller's role.
 */
const ROLE_FLAGS: readonly (readonly [string, string])[] = Object.freeze([
  ['admin', 'admin'],
  ['maintain', 'maintain'],
  ['push', 'write'],
  ['triage', 'triage'],
  ['pull', 'read'],
]);

/** The `rel="next"` parameter of a `Link` header whose URLs are taken out. */
const NEXT_RELATION = /;\s*rel="?next"?\s*(?:[;,]|$)/i;

/** Whether `raw` is a JSON object, rather than a list, a scalar or null. */
export function isRecord(raw: unknown): raw is Readonly<Record<string, unknown>> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

/** The path of page `page` of the caller's list. */
export function repositoriesPath(page: number): string {
  return `/user/repos?affiliation=owner,collaborator,organization_member&per_page=${String(REPOSITORIES_PER_PAGE)}&page=${String(page)}`;
}

/** Whether `headers` name a page after this one; the page's URL is never read. */
function hasNextPage(headers: Headers): boolean {
  const relations = (headers.get('link') ?? '').replace(/<[^>]*>/g, '');
  return NEXT_RELATION.test(relations);
}

/** The level GitHub's `permissions` flags give, or null when none is set. */
function levelOf(permissions: unknown): HubLevel | null {
  if (!isRecord(permissions)) return null;

  const role = ROLE_FLAGS.find(([flag]) => permissions[flag] === true)?.[1];
  if (role === undefined) return null;
  return TRUSTED_PERMISSIONS.some((trusted) => trusted === role)
    ? 'full'
    : 'read';
}

/** The level on each of `projects` that the repositories in `rows` give. */
function foundIn(rows: readonly unknown[], projects: readonly ProjectRepository[]): ReadonlyMap<string, HubLevel | null> {
  return new Map(rows.flatMap((row) => {
    const name = isRecord(row)
      ? row['full_name']
      : undefined;
    if (!isRecord(row) || typeof name !== 'string') return [];

    return projects
      .filter(({ repository }) => repository.toLowerCase() === name.toLowerCase())
      .map(({ id }) => [id, levelOf(row['permissions'])] as const);
  }));
}

/** The page `answer` gives, `kept` on a `304` to its own ETag, or null when it is no page. */
function pageOf(answer: GitHubAnswer, kept: RepositoryPage | undefined, projects: readonly ProjectRepository[]): RepositoryPage | null {
  if (!answer.answered) return null;
  if (answer.status === 304 && kept !== undefined && kept.etag !== null) return kept;
  if (answer.status !== 200 || !Array.isArray(answer.body)) return null;

  const more = hasNextPage(answer.headers);
  const mayGainPage = !more && answer.body.length >= REPOSITORIES_PER_PAGE;
  return {
    etag: mayGainPage
      ? null
      : answer.headers.get('etag'),
    found: foundIn(answer.body, projects),
    more,
  };
}

/** The levels in `found`, without the projects that have none. */
function heldIn(found: ReadonlyMap<string, HubLevel | null>): ReadonlyMap<string, HubLevel> {
  return new Map([...found].flatMap(([id, level]) => level === null
    ? []
    : [[id, level] as const]));
}

/**
 * Reads through `ask` which of `projects` the caller's list holds,
 * handing each page of `kept`, an earlier reading's, its own ETag; see
 * the module note. The first answer that is no page stops the reading,
 * and what was read before it is not answered.
 */
export async function readRepositories(
  ask: AskGitHub,
  projects: readonly ProjectRepository[],
  kept: readonly RepositoryPage[] = [],
): Promise<RepositoryReading> {
  let pages: readonly RepositoryPage[] = [];
  let found: ReadonlyMap<string, HubLevel | null> = new Map();
  for (;;) {
    const keptPage = kept[pages.length];
    const answer = await ask(repositoriesPath(pages.length + 1), keptPage?.etag ?? null);
    const page = pageOf(answer, keptPage, projects);
    if (page === null) return { read: false, answer };

    pages = [...pages, page];
    found = new Map([...found, ...page.found]);
    const everyFound = projects.every(({ id }) => found.has(id));
    if (everyFound || !page.more) return { read: true, levels: heldIn(found), pages };
  }
}
