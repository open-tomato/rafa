/**
 * A strict fake of the comment read `./board-comments.ts` sends, behind a
 * {@link GhRunner}: issues and pull requests held in memory, each answered
 * in the recorded shape that module's note sets out, page by page. No case
 * that uses it spawns a process or reaches GitHub.
 *
 * This module is a test helper that is not itself a test file, as
 * `./project/facts-fake.ts` is: bun runs nothing in it until a
 * `*.test.ts` calls it, and `check-types` reads it.
 *
 * ## The shape
 *
 * {@link renderCommentsPage} writes the answer `gh` 2.103.3 wrote on
 * 2026-12-14: `{"data":{"repository":{"issueOrPullRequest":{...}}}}`,
 * `__typename` `Issue` or `PullRequest`, each node's keys in the query's
 * order, no trailing newline. A deleted author is `author` null with
 * `authorAssociation` `NONE`; a minimized comment carries its reason as
 * planted, since GitHub was seen writing both `spam` and `OUTDATED`. A
 * page holds {@link COMMENT_PAGE_SIZE} comments, the cursor is opaque
 * base64, and an item with no comments answers `endCursor` null.
 * {@link missingItem} is the recorded failure for a number nothing is
 * held under.
 *
 * The review read is answered the same way by {@link renderReviewsPage}:
 * `{"data":{"repository":{"pullRequest":{"reviews":{...}}}}}`, each node
 * the comment node with `state` last, its id opening `PRR_` and its URL
 * `.../pull/<n>#pullrequestreview-<id>`. An issue's number, or one
 * nothing is held under, answers {@link missingPullRequest}.
 *
 * The inline review comment read is answered by
 * {@link renderReviewCommentsAnswer}: ONE JSON array, as `gh` 2.103.3
 * wrote for every page of `--paginate` merged, each object carrying the
 * REST fields the read keeps (`id`, `user`, `author_association`, `body`,
 * `path`, `line`, `pull_request_review_id`, `created_at`, `html_url`),
 * a bot's login with its `[bot]` suffix as planted. A pull request with
 * none answers `[]`; an issue's number, or one nothing is held under,
 * answers {@link missingPullRequestComments}, the recorded 404.
 *
 * ## Strict
 *
 * {@link answerCommentsRead} answers only the argv
 * `boardCommentsArgs`, `boardReviewsArgs` and `boardReviewCommentsArgs`
 * build, the first two with their query text exactly, and answers
 * null for any other argv so a broader fake can hand it the calls it
 * does not know. {@link createFakeCommentsGh} refuses whatever it is
 * handed that is not the read, with `ok` false and a message opening
 * with `fake gh:`, the prefix of every message the fake invents.
 */
import type { BoardItemKind } from './trust.js';
import type { GhResult, GhRunner } from '../adapters/tracker/github.js';

import { BOARD_COMMENTS_QUERY, BOARD_REVIEWS_QUERY, boardReviewCommentsArgs, COMMENT_PAGE_SIZE } from './board-comments.js';

/** The repository the fake answers for when none is given. */
export const FAKE_COMMENTS_REPOSITORY = 'open-tomato/rafa';

/** The instant a planted comment was written at when it names none. */
const DEFAULT_CREATED_AT = '2026-12-14T09:00:00Z';

/** The first REST id a planted comment's URL carries, counted up per comment. */
const FIRST_REST_ID = 5_631_358_000;

/** One comment the fake holds. */
export interface FakeBoardComment {
  /** The author's login, or null for an account GitHub has deleted. */
  readonly author: string | null;
  readonly body: string;
  /** `MEMBER` when left out, and `NONE` for a deleted author, as recorded. */
  readonly authorAssociation?: string;
  /** The reason it was minimized, as GitHub cases it, or null when it was not. Null when left out. */
  readonly minimizedReason?: string | null;
  /** ISO 8601. {@link DEFAULT_CREATED_AT} when left out. */
  readonly createdAt?: string;
}

/** One pull request review the fake holds. */
export interface FakeBoardReview extends FakeBoardComment {
  /** As GitHub spells it. `COMMENTED` when left out. */
  readonly state?: string;
}

/** One inline review comment the fake holds. */
export interface FakeBoardReviewComment extends FakeBoardComment {
  /** The diff's file. `src/index.ts` when left out. */
  readonly path?: string;
  /** The diff line, or null for an outdated comment. `1` when left out. */
  readonly line?: number | null;
  /** The REST id of the review it belongs to. Required, as a caller groups by it. */
  readonly reviewId: number | null;
}

/** One issue or pull request the fake holds. */
export interface FakeCommentedItem {
  readonly number: number;
  readonly kind: BoardItemKind;
  readonly comments: readonly FakeBoardComment[];
  /** A pull request's reviews, oldest first. None when left out; an issue's are never read. */
  readonly reviews?: readonly FakeBoardReview[];
  /** A pull request's inline review comments, oldest first. None when left out. */
  readonly reviewComments?: readonly FakeBoardReviewComment[];
}

/** What the fake is made with. */
export interface FakeCommentsGhOptions {
  readonly repository?: string;
  readonly items: readonly FakeCommentedItem[];
}

/** The fake, and what it recorded. */
export interface FakeCommentsGh {
  readonly gh: GhRunner;
  /** Every argv handed over, in order, refused ones included. */
  calls(): readonly (readonly string[])[];
}

/** The cursor after the comment at `index`: opaque base64, as GitHub's reads. */
export function commentCursor(index: number): string {
  return btoa(`cursor:v2:${String(index)}`);
}

/** The index a cursor of {@link commentCursor} was made from, or null for another string. */
function indexOfCursor(cursor: string): number | null {
  let decoded: string;
  try {
    decoded = atob(cursor);
  } catch {
    return null;
  }
  const match = /^cursor:v2:(\d+)$/.exec(decoded);
  return match === null
    ? null
    : Number(match[1]);
}

/** One comment node, keys in the order the query names them. */
function renderNode(comment: FakeBoardComment, item: FakeCommentedItem, index: number, repo: string): Record<string, unknown> {
  const restId = FIRST_REST_ID + index;
  const path = item.kind === 'issue'
    ? 'issues'
    : 'pull';
  const reason = comment.minimizedReason ?? null;
  return {
    id: `IC_kwDOfake${String(item.number)}x${String(index)}`,
    author: comment.author === null
      ? null
      : { login: comment.author },
    authorAssociation: comment.authorAssociation ?? (comment.author === null
      ? 'NONE'
      : 'MEMBER'),
    body: comment.body,
    isMinimized: reason !== null,
    minimizedReason: reason,
    createdAt: comment.createdAt ?? DEFAULT_CREATED_AT,
    url: `https://github.com/${repo}/${path}/${String(item.number)}#issuecomment-${String(restId)}`,
  };
}

/** One review node: the comment node with a review's id and URL, and `state` last. */
function renderReviewNode(review: FakeBoardReview, item: FakeCommentedItem, index: number, repo: string): Record<string, unknown> {
  const restId = FIRST_REST_ID + index;
  return {
    ...renderNode(review, item, index, repo),
    id: `PRR_kwDOfake${String(item.number)}x${String(index)}`,
    url: `https://github.com/${repo}/pull/${String(item.number)}#pullrequestreview-${String(restId)}`,
    state: review.state ?? 'COMMENTED',
  };
}

/** The `pageInfo` of a page ending before `end` of `total`. */
function pageInfoOf(end: number, total: number): Record<string, unknown> {
  return {
    hasNextPage: end < total,
    endCursor: end === 0
      ? null
      : commentCursor(end - 1),
  };
}

/**
 * The page of pull request `item`'s reviews that starts at `start`, as
 * `gh api graphql` writes it: the recorded envelope, no trailing newline.
 */
export function renderReviewsPage(item: FakeCommentedItem, start: number, repo: string = FAKE_COMMENTS_REPOSITORY): string {
  const reviews = item.reviews ?? [];
  const end = Math.min(start + COMMENT_PAGE_SIZE, reviews.length);
  const nodes = reviews.slice(start, end).map((review, offset) => renderReviewNode(review, item, start + offset, repo));
  return JSON.stringify({
    data: { repository: { pullRequest: { reviews: { pageInfo: pageInfoOf(end, reviews.length), nodes } } } },
  });
}

/**
 * The page of `item`'s comments that starts at `start`, as `gh api
 * graphql` writes it: the recorded envelope, no trailing newline.
 */
export function renderCommentsPage(item: FakeCommentedItem, start: number, repo: string = FAKE_COMMENTS_REPOSITORY): string {
  const end = Math.min(start + COMMENT_PAGE_SIZE, item.comments.length);
  const nodes = item.comments.slice(start, end).map((comment, offset) => renderNode(comment, item, start + offset, repo));
  const endCursor = end === 0
    ? null
    : commentCursor(end - 1);
  return JSON.stringify({
    data: {
      repository: {
        issueOrPullRequest: {
          __typename: item.kind === 'issue'
            ? 'Issue'
            : 'PullRequest',
          comments: { pageInfo: { hasNextPage: end < item.comments.length, endCursor }, nodes },
        },
      },
    },
  });
}

/** One REST inline comment object, the fields the read keeps in the order GitHub writes them. */
function renderReviewCommentNode(comment: FakeBoardReviewComment, item: FakeCommentedItem, index: number, repo: string): Record<string, unknown> {
  const restId = FIRST_REST_ID + index;
  return {
    pull_request_review_id: comment.reviewId,
    id: restId,
    path: comment.path ?? 'src/index.ts',
    user: comment.author === null
      ? null
      : { login: comment.author },
    body: comment.body,
    created_at: comment.createdAt ?? DEFAULT_CREATED_AT,
    html_url: `https://github.com/${repo}/pull/${String(item.number)}#discussion_r${String(restId)}`,
    line: comment.line === undefined
      ? 1
      : comment.line,
    author_association: comment.authorAssociation ?? (comment.author === null
      ? 'NONE'
      : 'MEMBER'),
  };
}

/**
 * Every inline review comment of pull request `item` as `gh api
 * .../pulls/<n>/comments --paginate` writes them: one array, no trailing newline.
 */
export function renderReviewCommentsAnswer(item: FakeCommentedItem, repo: string = FAKE_COMMENTS_REPOSITORY): string {
  const comments = item.reviewComments ?? [];
  return JSON.stringify(comments.map((comment, index) => renderReviewCommentNode(comment, item, index, repo)));
}

/** The recorded failure of the inline review comment read for a number that names no pull request. */
export function missingPullRequestComments(): GhResult {
  const body = {
    message: 'Not Found',
    documentation_url: 'https://docs.github.com/rest/pulls/comments#list-review-comments-on-a-pull-request',
    status: '404',
  };
  return { ok: false, stdout: JSON.stringify(body), stderr: 'gh: Not Found (HTTP 404)\n' };
}

/** The answer to the inline review comment read when `args` is it, or null when it is not. */
function answerReviewCommentsRead(args: readonly string[], items: readonly FakeCommentedItem[], repo: string): GhResult | null {
  const match = /^repos\/\{owner\}\/\{repo\}\/pulls\/(\d+)\/comments$/.exec(args[1] ?? '');
  if (match === null) return null;
  const number = Number(match[1]);
  const expected = boardReviewCommentsArgs(number);
  if (args.length !== expected.length || args.some((arg, index) => arg !== expected[index])) return null;
  const item = items.find((held) => held.number === number && held.kind === 'pull request');
  if (item === undefined) return missingPullRequestComments();
  return { ok: true, stdout: renderReviewCommentsAnswer(item, repo), stderr: '' };
}

/** The recorded failure of the review read for a number that names no pull request. */
export function missingPullRequest(number: number): GhResult {
  const message = `Could not resolve to a PullRequest with the number of ${String(number)}.`;
  const body = {
    data: { repository: { pullRequest: null } },
    errors: [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'], locations: [{ line: 1, column: 114 }], message }],
  };
  return { ok: false, stdout: JSON.stringify(body), stderr: `gh: ${message}\n` };
}

/** The recorded failure for a number the repository holds nothing under. */
export function missingItem(number: number): GhResult {
  const message = `Could not resolve to an issue or pull request with the number of ${String(number)}.`;
  const body = {
    data: { repository: { issueOrPullRequest: null } },
    errors: [{
      type: 'NOT_FOUND',
      path: ['repository', 'issueOrPullRequest'],
      locations: [{ line: 1, column: 114 }],
      message,
    }],
  };
  return { ok: false, stdout: JSON.stringify(body), stderr: `gh: ${message}\n` };
}

function refused(message: string): GhResult {
  return { ok: false, stdout: '', stderr: `fake gh: ${message}\n` };
}

/** The `-f`/`-F` fields of a `gh api graphql` argv, by flag and name, or null for another argv. */
function fieldsOf(args: readonly string[]): ReadonlyMap<string, string> | null {
  if (args[0] !== 'api' || args[1] !== 'graphql' || args.length % 2 !== 0) return null;
  const fields = new Map<string, string>();
  for (let index = 2; index < args.length; index += 2) {
    const flag = args[index] ?? '';
    const field = args[index + 1] ?? '';
    const equals = field.indexOf('=');
    if ((flag !== '-f' && flag !== '-F') || equals < 1) return null;
    fields.set(`${flag} ${field.slice(0, equals)}`, field.slice(equals + 1));
  }
  return fields;
}

/** Which read, its number and its cursor out of `fields`, or null when they are neither read's fields. */
function readOf(fields: ReadonlyMap<string, string>): { reviews: boolean; number: number; after: string | null } | null {
  const known = ['-F owner', '-F repo', '-F number', '-f query', '-f after'];
  if ([...fields.keys()].some((key) => !known.includes(key))) return null;
  const query = fields.get('-f query');
  if (query !== BOARD_COMMENTS_QUERY && query !== BOARD_REVIEWS_QUERY) return null;
  if (fields.get('-F owner') !== '{owner}' || fields.get('-F repo') !== '{repo}') return null;
  const number = Number(fields.get('-F number'));
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { reviews: query === BOARD_REVIEWS_QUERY, number, after: fields.get('-f after') ?? null };
}

/** The answer to the review read of `read.number` over `items`. */
function answerReviewsRead(
  read: { number: number; after: string | null },
  items: readonly FakeCommentedItem[],
  repo: string,
): GhResult {
  const item = items.find((held) => held.number === read.number && held.kind === 'pull request');
  if (item === undefined) return missingPullRequest(read.number);
  if (read.after === null) return { ok: true, stdout: renderReviewsPage(item, 0, repo), stderr: '' };
  const index = indexOfCursor(read.after);
  if (index === null || index >= (item.reviews ?? []).length) return refused(`no review page after cursor ${read.after}`);
  return { ok: true, stdout: renderReviewsPage(item, index + 1, repo), stderr: '' };
}

/**
 * The answer to `args` when it is the comment read, the review read or
 * the inline review comment read, over `items`, or null when it is none
 * of them, so a broader fake can answer it otherwise.
 */
export function answerCommentsRead(
  args: readonly string[],
  items: readonly FakeCommentedItem[],
  repo: string = FAKE_COMMENTS_REPOSITORY,
): GhResult | null {
  const inline = answerReviewCommentsRead(args, items, repo);
  if (inline !== null) return inline;
  const fields = fieldsOf(args);
  const read = fields === null
    ? null
    : readOf(fields);
  if (read === null) return null;
  if (read.reviews) return answerReviewsRead(read, items, repo);

  const item = items.find((held) => held.number === read.number);
  if (item === undefined) return missingItem(read.number);
  if (read.after === null) return { ok: true, stdout: renderCommentsPage(item, 0, repo), stderr: '' };

  const index = indexOfCursor(read.after);
  if (index === null || index >= item.comments.length) return refused(`no comment page after cursor ${read.after}`);
  return { ok: true, stdout: renderCommentsPage(item, index + 1, repo), stderr: '' };
}

/** A runner answering the comment, review and inline review comment reads over `options.items` and refusing anything else. */
export function createFakeCommentsGh(options: FakeCommentsGhOptions): FakeCommentsGh {
  const repo = options.repository ?? FAKE_COMMENTS_REPOSITORY;
  const calls: (readonly string[])[] = [];
  const gh: GhRunner = (args) => {
    calls.push([...args]);
    const answer = answerCommentsRead(args, options.items, repo)
      ?? refused(`not the comment, review or inline review comment read: gh ${args.join(' ').slice(0, COMMENT_PAGE_SIZE)}`);
    return Promise.resolve(answer);
  };
  return { gh, calls: () => calls.slice() };
}
