/**
 * The comments of one issue or pull request, read off GitHub with the
 * minimized fields, every page of them: the one read `rafa issue show
 * --comments` and `rafa pr show --comments` both print from, through the
 * one comment gate the two commands share.
 *
 * A comment is board text ANYONE can write on a public repository, so
 * this module reads it and judges nothing: it answers each comment's
 * author, association, minimized state and raw body, and the gate decides
 * what of it may be printed. A body read here is untrusted until
 * `./trust.ts`'s `readBoardTrust` has passed its author and
 * `./board-text.ts`'s `filterBoardText` has run over it.
 *
 * ## The read
 *
 * ONE `gh api graphql` query over `issueOrPullRequest(number:)`, which
 * answers an issue or a pull request under the same number, so the two
 * commands share it. Each comment is asked for `id`, `author { login }`,
 * `authorAssociation`, `body`, `isMinimized`, `minimizedReason`,
 * `createdAt` and `url`, {@link COMMENT_PAGE_SIZE} to a page, and the
 * read pages on `pageInfo.endCursor` until `hasNextPage` is false.
 * `{owner}` and `{repo}` are filled by `gh` from the directory its runner
 * runs in, as `./trust.ts` and `./project/facts-query.ts` leave them; the
 * number and the cursor travel as GraphQL variables, never spliced into
 * the query text. {@link boardCommentsArgs} is the argv, and the fake in
 * `./board-comments-fake.ts` reads it back the same way.
 *
 * ## Recorded
 *
 * Read off `gh` 2.103.3 on 2026-12-14, read-only, with this query on
 * public repositories, and only the metadata printed — the bodies were
 * checked for their type and length, never read:
 *
 *   - The answer is `{"data":{"repository":{"issueOrPullRequest":
 *     {"__typename","comments":{"pageInfo","nodes"}}}}}`, each node's keys
 *     in the order the query names them, with no trailing newline.
 *     `__typename` is `Issue` (`cli/cli#380`) or `PullRequest`
 *     (`nodejs/node#1`).
 *   - `id` is an opaque node id (`IC_kwDODKw3uc6EZjhj`, or the older
 *     `MDEyOklzc3VlQ29tbWVudDU4NTQwNDk5OQ==`); `url` is the comment's
 *     page, `https://github.com/<repo>/issues/<n>#issuecomment-<id>` on an
 *     issue and `.../pull/<n>#issuecomment-<id>` on a pull request;
 *     `createdAt` an ISO 8601 instant such as `2024-07-10T19:44:19Z`;
 *     `body` a string.
 *   - A comment nobody minimized answers `isMinimized` false and
 *     `minimizedReason` null. A minimized one answers true and a reason
 *     whose CASE is not fixed: `spam` on `cli/cli#380`, `OUTDATED` on
 *     `nodejs/node#1`. The reason is kept as GitHub wrote it.
 *   - A comment whose author's account was deleted answers `author` null
 *     — not the `ghost` login the web page shows — with
 *     `authorAssociation` `NONE` (three on `microsoft/TypeScript#202`, ten
 *     on `microsoft/vscode#519`).
 *   - A bot's login is the bare app name: `github-actions`, `vercel`,
 *     `cli-triage`, with neither the `app/` prefix `gh pr view --json
 *     author` writes nor the `[bot]` suffix REST writes.
 *   - `authorAssociation` read `COLLABORATOR`, `CONTRIBUTOR`, `MEMBER` and
 *     `NONE`. It says how the account relates to the repository and is
 *     NOT a trust reading: the gate asks `./trust.ts`.
 *   - Pages are 100 comments at most. `microsoft/TypeScript#202` answered
 *     499 comments over five pages, the last `hasNextPage` false with its
 *     `endCursor` still a cursor; a pull request with no comments
 *     (`open-tomato/rafa#1`) answered `nodes` `[]` and `endCursor` null.
 *     An unset `$after` reads the first page.
 *   - A number the repository holds nothing under exits 1, writes
 *     `gh: Could not resolve to an issue or pull request with the number
 *     of <n>.` and a newline to stderr, and writes the GraphQL answer,
 *     `issueOrPullRequest` null beside an `errors` list of one `NOT_FOUND`,
 *     to stdout.
 *
 * ## A refused payload is no comments
 *
 * {@link readBoardComments} never rejects: a read that did not answer,
 * or answered anything but the recorded shape, is a
 * {@link BoardCommentsRefused} naming where it went wrong, and the WHOLE
 * read is refused, not the one comment. A node with a field missing is a
 * comment whose minimized state, or whose author, cannot be told, and a
 * gate handed the rest without it would print a thread with a hole
 * nobody sees. An answer carrying an `errors` list is refused even when
 * `gh` exited 0, since GraphQL answers a partial `data` beside errors.
 * A cursor answered twice is refused rather than read again, so a page
 * that does not move ends the read instead of looping on it.
 *
 * ## Reviews
 *
 * A pull request's reviews are board text too, and `issueOrPullRequest`
 * `comments` answers none of them, so {@link readBoardReviews} is a
 * second read for `rafa pr show --comments`: ONE `gh api graphql` query
 * over `pullRequest(number:)` asking each review for the comment fields
 * and its `state`, paged and refused exactly as the comment read is,
 * every refusal naming `gh api graphql (reviews)`. A review is a
 * {@link BoardReview}, a {@link BoardComment} with its state, so the one
 * comment gate judges it. It reads a review's own body, the text `gh pr
 * view --json reviews` and `gh api .../reviews` answer; the inline
 * comments on a diff line are not read. Recorded off `gh` 2.103.3 on
 * 2026-12-14, metadata only, as above:
 *
 *   - The answer is `{"data":{"repository":{"pullRequest":{"reviews":
 *     {"pageInfo","nodes"}}}}}`, each node's keys in the query's order,
 *     `state` last (`cli/cli#12000`, `nodejs/node#50000`).
 *   - `id` opens `PRR_`; `url` is
 *     `https://github.com/<repo>/pull/<n>#pullrequestreview-<id>`.
 *   - A review left with no text answers `body` `""`: two of the three on
 *     `nodejs/node#50000`, each `APPROVED`. GitHub's schema spells the
 *     state `PENDING`, `COMMENTED`, `APPROVED`, `CHANGES_REQUESTED` or
 *     `DISMISSED`; the read takes any upper-case word and refuses
 *     anything else, so a printed state is never free text.
 *   - A pull request with no reviews answers `nodes` `[]` and `endCursor`
 *     null (`nodejs/node#1`, `open-tomato/rafa#1`).
 *   - An issue's number, or one nothing is held under, exits 1, writes
 *     `gh: Could not resolve to a PullRequest with the number of <n>.`
 *     and answers `pullRequest` null beside one `NOT_FOUND` error.
 */
import type { BoardItemKind } from './trust.js';
import type { GhResult, GhRunner } from '../adapters/tracker/github.js';

import { describeValue, isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';

/** GitHub's largest page for a GraphQL connection, the size every comment page is read at. */
export const COMMENT_PAGE_SIZE = 100;

/** What every refusal's detail names the comment read as. */
const COMMAND = 'gh api graphql (comments)';

/** What every refusal's detail names the review read as. */
const REVIEWS_COMMAND = 'gh api graphql (reviews)';

/** The fields asked of each comment, in the order the answer writes them. */
const COMMENT_FIELDS = 'id author { login } authorAssociation body isMinimized minimizedReason createdAt url';

/** The one query the read sends, a page from `$after` on, or from the start when it is unset. */
export const BOARD_COMMENTS_QUERY: string = 'query($owner: String!, $repo: String!, $number: Int!, $after: String) {'
  + ' repository(owner: $owner, name: $repo) { issueOrPullRequest(number: $number) { __typename'
  + ' ... on Issue { comments(first: ' + String(COMMENT_PAGE_SIZE) + ', after: $after) { ...page } }'
  + ' ... on PullRequest { comments(first: ' + String(COMMENT_PAGE_SIZE) + ', after: $after) { ...page } } } } }'
  + ' fragment page on IssueCommentConnection { pageInfo { hasNextPage endCursor } nodes { ' + COMMENT_FIELDS + ' } }';

/** The one query the review read sends, a page from `$after` on; see the module note. */
export const BOARD_REVIEWS_QUERY: string = 'query($owner: String!, $repo: String!, $number: Int!, $after: String) {'
  + ' repository(owner: $owner, name: $repo) { pullRequest(number: $number) {'
  + ' reviews(first: ' + String(COMMENT_PAGE_SIZE) + ', after: $after) {'
  + ' pageInfo { hasNextPage endCursor } nodes { ' + COMMENT_FIELDS + ' state } } } } }';

/** A review state as GitHub's schema spells one: an upper-case word. */
const REVIEW_STATE = /^[A-Z][A-Z_]*$/;

/** What `__typename` answers, by the kind a refusal and a stub call it. */
const KINDS: Readonly<Record<string, BoardItemKind>> = Object.freeze({
  Issue: 'issue',
  PullRequest: 'pull request',
});

/** One comment as GitHub answered it. Nothing here has been judged. */
export interface BoardComment {
  /** The comment's GraphQL node id. */
  readonly id: string;
  /** The author's login, or null for an account GitHub has deleted. */
  readonly author: string | null;
  /** `MEMBER`, `CONTRIBUTOR`, `NONE` and the like: how the account relates to the repository. Not trust. */
  readonly authorAssociation: string;
  /** The raw body, untrusted and unfiltered. */
  readonly body: string;
  /** True when a maintainer hid the comment. */
  readonly isMinimized: boolean;
  /** Why it was hidden, in the case GitHub wrote it, or null when it was not. */
  readonly minimizedReason: string | null;
  /** When it was written, ISO 8601. */
  readonly createdAt: string;
  /** The comment's page on GitHub. */
  readonly url: string;
}

/** One pull request review as GitHub answered it: a comment with its state. Nothing here has been judged. */
export interface BoardReview extends BoardComment {
  /** `APPROVED`, `CHANGES_REQUESTED`, `COMMENTED` and the like, as GitHub spells it. */
  readonly state: string;
}

/** The comments read, oldest first, and what the number named. */
export interface BoardCommentsRead {
  readonly ok: true;
  /** Whether the number named an issue or a pull request. */
  readonly kind: BoardItemKind;
  /** Every comment, in the order GitHub pages them: oldest first. */
  readonly comments: readonly BoardComment[];
}

/** A read that did not answer the recorded shape; see the module note. */
export interface BoardCommentsRefused {
  readonly ok: false;
  /** What went wrong, naming the read and where. Never empty. */
  readonly detail: string;
}

/** What {@link readBoardComments} answers. */
export type BoardCommentsReading = BoardCommentsRead | BoardCommentsRefused;

/** The reviews read, oldest first. */
export interface BoardReviewsRead {
  readonly ok: true;
  /** Every review, in the order GitHub pages them: oldest first. */
  readonly reviews: readonly BoardReview[];
}

/** What {@link readBoardReviews} answers; a refusal is the comment read's shape. */
export type BoardReviewsReading = BoardReviewsRead | BoardCommentsRefused;

/** What {@link readBoardComments} is made with. */
export interface BoardCommentsOptions {
  /** Runs the `gh api graphql` command each page sends. */
  readonly gh: GhRunner;
}

/** One page as read: its entries and the cursor of the next, or null on the last. */
interface Page<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}

/** One page of comments, with what the number named. */
interface CommentsPage extends Page<BoardComment> {
  readonly kind: BoardItemKind;
}

/** What one paged read sends and how it reads a page, so the comment and review reads share the rest. */
interface PagedRead<P extends Page<unknown>> {
  /** What a refusal names the read as. */
  readonly command: string;
  /** The connection's name in the answer, as a refusal names its fields. */
  readonly connection: string;
  /** The argv of one page. */
  readonly args: (number: number, after: string | null) => readonly string[];
  /** One page out of the parsed answer, or a thrown {@link RefusedPayload}. */
  readonly page: (answer: unknown) => P;
}

/** A mapping of answer keys. */
type Answer = Readonly<Record<string, unknown>>;

/** Thrown inside the read and caught at its edge, so a refusal names where it went wrong. */
class RefusedPayload extends Error {}

function refuse(problem: string): never {
  throw new RefusedPayload(problem);
}

function readMapping(value: unknown, where: string): Answer {
  if (!isMapping(value)) refuse(`${where} is ${describeValue(value)}, expected a mapping`);
  return value;
}

function readText(value: unknown, where: string): string {
  if (typeof value !== 'string' || value === '') refuse(`${where} is ${describeValue(value)}, expected a non-empty string`);
  return value;
}

function readList(value: unknown, where: string): readonly unknown[] {
  if (!Array.isArray(value)) refuse(`${where} is ${describeValue(value)}, expected a list`);
  return value;
}

/** The author's login, or null for a deleted account, which GitHub answers as a null `author`. */
function readAuthor(value: unknown, where: string): string | null {
  if (value === null) return null;
  return readText(readMapping(value, where)['login'], `${where}.login`);
}

/** The minimized state, read so a comment whose state cannot be told is refused, never read as shown. */
function readMinimized(node: Answer, where: string): Pick<BoardComment, 'isMinimized' | 'minimizedReason'> {
  const isMinimized = node['isMinimized'];
  if (typeof isMinimized !== 'boolean') {
    refuse(`${where}.isMinimized is ${describeValue(isMinimized)}, expected true or false`);
  }
  const reason = node['minimizedReason'];
  if (reason !== null && typeof reason !== 'string') {
    refuse(`${where}.minimizedReason is ${describeValue(reason)}, expected a string or null`);
  }
  return { isMinimized, minimizedReason: reason };
}

/** One comment node, or a refusal naming the field that is not the recorded shape. */
function readComment(value: unknown, where: string): BoardComment {
  const node = readMapping(value, where);
  const body = node['body'];
  if (typeof body !== 'string') refuse(`${where}.body is ${describeValue(body)}, expected a string`);
  return {
    id: readText(node['id'], `${where}.id`),
    author: readAuthor(node['author'], `${where}.author`),
    authorAssociation: readText(node['authorAssociation'], `${where}.authorAssociation`),
    body,
    ...readMinimized(node, where),
    createdAt: readText(node['createdAt'], `${where}.createdAt`),
    url: readText(node['url'], `${where}.url`),
  };
}

/** One review node: a comment node with a `state` an upper-case word. */
function readReview(value: unknown, where: string): BoardReview {
  const comment = readComment(value, where);
  const state = readMapping(value, where)['state'];
  if (typeof state !== 'string' || !REVIEW_STATE.test(state)) {
    refuse(`${where}.state is ${describeValue(state)}, expected an upper-case review state`);
  }
  return { ...comment, state };
}

/** `data.repository` of an answer, past the envelope and its errors. */
function readRepository(answer: unknown): Answer {
  const top = readMapping(answer, 'the answer');
  if (top['errors'] !== undefined) refuse(`the answer carries errors: ${JSON.stringify(top['errors'])}`);
  const data = readMapping(top['data'], 'data');
  return readMapping(data['repository'], 'data.repository');
}

/** The entries of a `connection` and the cursor of its next page, or null on the last. */
function readConnection<T>(connection: Answer, name: string, read: (node: unknown, where: string) => T): Page<T> {
  const pageInfo = readMapping(connection['pageInfo'], `${name}.pageInfo`);
  const items = readList(connection['nodes'], `${name}.nodes`)
    .map((node, index) => read(node, `${name}.nodes[${String(index)}]`));
  const more = pageInfo['hasNextPage'];
  if (more === false) return { items, next: null };
  if (more !== true) refuse(`${name}.pageInfo.hasNextPage is ${describeValue(more)}, expected true or false`);
  return { items, next: readText(pageInfo['endCursor'], `${name}.pageInfo.endCursor`) };
}

/** The review page `answer` holds, past the envelope. */
function readReviewsPage(answer: unknown): Page<BoardReview> {
  const pull = readMapping(readRepository(answer)['pullRequest'], 'data.repository.pullRequest');
  return readConnection(readMapping(pull['reviews'], 'pullRequest.reviews'), 'reviews', readReview);
}

/** The page `answer` holds, past the envelope. */
function readCommentsPage(answer: unknown): CommentsPage {
  const repository = readRepository(answer);
  const item = readMapping(repository['issueOrPullRequest'], 'data.repository.issueOrPullRequest');
  const typename = item['__typename'];
  const kind = typeof typename === 'string'
    ? KINDS[typename]
    : undefined;
  if (kind === undefined) refuse(`issueOrPullRequest.__typename is ${describeValue(typename)}, expected Issue or PullRequest`);

  const connection = readMapping(item['comments'], 'issueOrPullRequest.comments');
  return { kind, ...readConnection(connection, 'comments', readComment) };
}

/** What a failed command wrote, for a refusal's detail. Never empty. */
function failureOf(command: string, result: GhResult): string {
  const written = result.stderr.trim() || result.stdout.trim();
  return written === ''
    ? `${command} failed and wrote nothing`
    : `${command} failed: ${written}`;
}

/** Sends one page's argv and reads its answer, or throws a {@link RefusedPayload}. */
async function readPage<P extends Page<unknown>>(gh: GhRunner, read: PagedRead<P>, number: number, after: string | null): Promise<P> {
  const result = await gh(read.args(number, after));
  if (!result.ok) refuse(failureOf(read.command, result));
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout) as unknown;
  } catch (error) {
    refuse(`${read.command} wrote output that is not JSON: ${messageOf(error)}`);
  }
  try {
    return read.page(parsed);
  } catch (error) {
    if (error instanceof RefusedPayload) refuse(`${read.command} answered a payload off the recorded shape: ${error.message}`);
    throw error;
  }
}

/**
 * Every page of `read` for item `number`, oldest first, ending on the
 * page with no next cursor; `last` is that page. Throws a
 * {@link RefusedPayload} for a page off the shape or a cursor answered twice.
 */
async function readEveryPage<P extends Page<unknown>>(
  gh: GhRunner,
  read: PagedRead<P>,
  number: number,
): Promise<{ readonly items: readonly P['items'][number][]; readonly last: P }> {
  const items: P['items'][number][] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const page: P = await readPage(gh, read, number, after);
    items.push(...page.items);
    if (page.next === null) return { items: Object.freeze(items), last: page };
    if (seen.has(page.next)) refuse(`${read.connection}.pageInfo.endCursor ${page.next} was answered twice, so the read would not end`);
    seen.add(page.next);
    after = page.next;
  }
}

/** The answer of `run`, or the refusal it threw. */
async function refusedAt<R>(run: () => Promise<R>): Promise<R | BoardCommentsRefused> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof RefusedPayload) return { ok: false, detail: error.message };
    throw error;
  }
}

/** True when `number` can name an issue or a pull request. */
function isItemNumber(number: number): boolean {
  return Number.isSafeInteger(number) && number >= 1;
}

/**
 * The `gh api graphql` argv reading one page of item `number`'s comments,
 * from `after` on, or from the first when it is null.
 */
export function boardCommentsArgs(number: number, after: string | null): readonly string[] {
  const from = after === null
    ? []
    : ['-f', `after=${after}`];
  return Object.freeze([
    'api',
    'graphql',
    '-F',
    'owner={owner}',
    '-F',
    'repo={repo}',
    '-F',
    `number=${String(number)}`,
    ...from,
    '-f',
    `query=${BOARD_COMMENTS_QUERY}`,
  ]);
}

/** The `gh api graphql` argv reading one page of pull request `number`'s reviews, from `after` on. */
export function boardReviewsArgs(number: number, after: string | null): readonly string[] {
  const from = after === null
    ? []
    : ['-f', `after=${after}`];
  return Object.freeze([
    'api',
    'graphql',
    '-F',
    'owner={owner}',
    '-F',
    'repo={repo}',
    '-F',
    `number=${String(number)}`,
    ...from,
    '-f',
    `query=${BOARD_REVIEWS_QUERY}`,
  ]);
}

/** The comment read, page by page. */
const COMMENTS_READ: PagedRead<CommentsPage> = { command: COMMAND, connection: 'comments', args: boardCommentsArgs, page: readCommentsPage };

/** The review read, page by page. */
const REVIEWS_READ: PagedRead<Page<BoardReview>> = { command: REVIEWS_COMMAND, connection: 'reviews', args: boardReviewsArgs, page: readReviewsPage };

/** The refusal of a number that can name no issue or pull request. */
function notANumber(number: number, what: string): BoardCommentsRefused {
  return { ok: false, detail: `${describeValue(number)} is not an issue or pull request number, so no ${what} was read` };
}

/**
 * Every comment of issue or pull request `number`, oldest first, read
 * over `options.gh` page by page. Never rejects: anything but the
 * recorded shape is a {@link BoardCommentsRefused}. The module note
 * holds the read and what was recorded of it.
 */
export async function readBoardComments(options: BoardCommentsOptions, number: number): Promise<BoardCommentsReading> {
  if (!isItemNumber(number)) return notANumber(number, 'comment');
  return refusedAt(async () => {
    const read = await readEveryPage(options.gh, COMMENTS_READ, number);
    return { ok: true, kind: read.last.kind, comments: read.items };
  });
}

/**
 * Every review of pull request `number`, oldest first, read over
 * `options.gh` page by page. Never rejects: an issue's number and
 * anything but the recorded shape are a {@link BoardCommentsRefused}.
 * The module note's Reviews section holds what was recorded of it.
 */
export async function readBoardReviews(options: BoardCommentsOptions, number: number): Promise<BoardReviewsReading> {
  if (!isItemNumber(number)) return notANumber(number, 'review');
  return refusedAt(async () => {
    const read = await readEveryPage(options.gh, REVIEWS_READ, number);
    return { ok: true, reviews: read.items };
  });
}
