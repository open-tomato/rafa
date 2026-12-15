/**
 * Tests for the comment read (`packages/rafa-board/src/board/board-comments.ts`):
 * a minimized comment, a deleted author, a refused payload, paging, and
 * the recorded failure for a number nothing is held under; and the
 * review read beside it.
 *
 * Every case runs over the recorded fake (`./board-comments-fake.ts`) or
 * a runner answering one planted payload, so none reaches GitHub. A read
 * that refused everything would satisfy every refusal here, so each
 * refused payload sits beside a control that differs only in the field
 * the refusal reads and that is READ.
 */

import type { FakeCommentedItem } from './board-comments-fake.js';
import type { GhResult, GhRunner } from '../adapters/tracker/github.js';

import { describe, expect, test } from 'bun:test';

import { commentCursor, createFakeCommentsGh, renderCommentsPage, renderReviewsPage } from './board-comments-fake.js';
import {
  BOARD_COMMENTS_QUERY,
  BOARD_REVIEWS_QUERY,
  boardCommentsArgs,
  boardReviewsArgs,
  COMMENT_PAGE_SIZE,
  readBoardComments,
  readBoardReviews,
} from './board-comments.js';

/** A runner answering every call with `stdout`, exit 0. */
function answering(stdout: string): GhRunner {
  return () => Promise.resolve<GhResult>({ ok: true, stdout, stderr: '' });
}

/** One planted issue's first page, parsed, so a case can break one field of it. */
function pageOf(item: FakeCommentedItem): { data: { repository: { issueOrPullRequest: { comments: { nodes: Record<string, unknown>[] } } } } } {
  return JSON.parse(renderCommentsPage(item, 0)) as ReturnType<typeof pageOf>;
}

const ONE_COMMENT: FakeCommentedItem = {
  number: 7,
  kind: 'issue',
  comments: [{ author: 'octocat', body: 'looks good' }],
};

describe('readBoardComments', () => {
  test('reads a minimized comment with its reason as GitHub cased it, beside one that is shown', async () => {
    const fake = createFakeCommentsGh({
      items: [{
        number: 12,
        kind: 'issue',
        comments: [
          { author: 'octocat', body: 'shown' },
          { author: 'spammer', body: 'buy now', authorAssociation: 'NONE', minimizedReason: 'spam' },
          { author: 'maintainer', body: 'old note', minimizedReason: 'OUTDATED' },
        ],
      }],
    });

    const reading = await readBoardComments({ gh: fake.gh }, 12);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.kind).toBe('issue');
    expect(reading.comments.map((comment) => [comment.author, comment.isMinimized, comment.minimizedReason])).toEqual([
      ['octocat', false, null],
      ['spammer', true, 'spam'],
      ['maintainer', true, 'OUTDATED'],
    ]);
    expect(reading.comments[1]?.authorAssociation).toBe('NONE');
    expect(reading.comments[1]?.body).toBe('buy now');
  });

  test('reads a deleted author as a null author, not as a login', async () => {
    const fake = createFakeCommentsGh({
      items: [{
        number: 3,
        kind: 'pull request',
        comments: [{ author: null, body: 'from a deleted account' }, { author: 'octocat', body: 'control' }],
      }],
    });

    const reading = await readBoardComments({ gh: fake.gh }, 3);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.kind).toBe('pull request');
    expect(reading.comments.map((comment) => [comment.author, comment.authorAssociation])).toEqual([
      [null, 'NONE'],
      ['octocat', 'MEMBER'],
    ]);
    expect(reading.comments[0]?.url).toMatch(/^https:\/\/github\.com\/open-tomato\/rafa\/pull\/3#issuecomment-\d+$/);
  });

  test('refuses a payload whose comment has no minimized state, and reads the same payload with it', async () => {
    const control = pageOf(ONE_COMMENT);
    const broken = pageOf(ONE_COMMENT);
    delete broken.data.repository.issueOrPullRequest.comments.nodes[0]?.['isMinimized'];

    const read = await readBoardComments({ gh: answering(JSON.stringify(control)) }, 7);
    const refused = await readBoardComments({ gh: answering(JSON.stringify(broken)) }, 7);

    expect(read.ok).toBe(true);
    expect(refused).toEqual({
      ok: false,
      detail: 'gh api graphql (comments) answered a payload off the recorded shape: '
        + 'comments.nodes[0].isMinimized is undefined, expected true or false',
    });
  });

  test('refuses an author that is a mapping with no login, where null reads as deleted', async () => {
    const broken = pageOf(ONE_COMMENT);
    const node = broken.data.repository.issueOrPullRequest.comments.nodes[0];
    if (node === undefined) throw new Error('the planted page holds no comment');
    node['author'] = {};

    const reading = await readBoardComments({ gh: answering(JSON.stringify(broken)) }, 7);

    expect(reading.ok).toBe(false);
    expect(reading.ok
      ? ''
      : reading.detail).toContain('comments.nodes[0].author.login is undefined');
  });

  test('refuses an answer carrying errors even when gh exited 0', async () => {
    const withErrors = { ...pageOf(ONE_COMMENT), errors: [{ type: 'RATE_LIMITED', message: 'slow down' }] };

    const reading = await readBoardComments({ gh: answering(JSON.stringify(withErrors)) }, 7);

    expect(reading.ok).toBe(false);
    expect(reading.ok
      ? ''
      : reading.detail).toContain('the answer carries errors');
  });

  test('refuses output that is not JSON', async () => {
    const reading = await readBoardComments({ gh: answering('<html>') }, 7);

    expect(reading.ok).toBe(false);
    expect(reading.ok
      ? ''
      : reading.detail).toStartWith('gh api graphql (comments) wrote output that is not JSON');
  });

  test('refuses a number nothing is held under with what gh wrote, sending one read', async () => {
    const fake = createFakeCommentsGh({ items: [ONE_COMMENT] });

    const reading = await readBoardComments({ gh: fake.gh }, 999);

    expect(reading).toEqual({
      ok: false,
      detail: 'gh api graphql (comments) failed: gh: Could not resolve to an issue or pull request with the number of 999.',
    });
    expect(fake.calls()).toHaveLength(1);
  });

  test('refuses a number that cannot name an item without sending anything', async () => {
    const fake = createFakeCommentsGh({ items: [ONE_COMMENT] });

    const reading = await readBoardComments({ gh: fake.gh }, 0);

    expect(reading.ok).toBe(false);
    expect(fake.calls()).toEqual([]);
  });

  test('pages until hasNextPage is false, the second page from the first page\'s cursor', async () => {
    const total = COMMENT_PAGE_SIZE + 2;
    const comments = Array.from({ length: total }, (_, index) => ({ author: 'octocat', body: `comment ${String(index)}` }));
    const fake = createFakeCommentsGh({ items: [{ number: 40, kind: 'issue', comments }] });

    const reading = await readBoardComments({ gh: fake.gh }, 40);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.comments.map((comment) => comment.body)).toEqual(comments.map((comment) => comment.body));
    expect(fake.calls()).toEqual([
      boardCommentsArgs(40, null),
      boardCommentsArgs(40, commentCursor(COMMENT_PAGE_SIZE - 1)),
    ]);
  });

  test('reads an item with no comments in one call', async () => {
    const fake = createFakeCommentsGh({ items: [{ number: 1, kind: 'pull request', comments: [] }] });

    const reading = await readBoardComments({ gh: fake.gh }, 1);

    expect(reading).toEqual({ ok: true, kind: 'pull request', comments: [] });
    expect(fake.calls()).toHaveLength(1);
  });

  test('refuses a cursor answered twice rather than reading it again', async () => {
    const stuck = JSON.stringify({
      data: {
        repository: {
          issueOrPullRequest: {
            __typename: 'Issue',
            comments: { pageInfo: { hasNextPage: true, endCursor: 'Y3Vyc29y' }, nodes: [] },
          },
        },
      },
    });
    let sent = 0;
    const gh: GhRunner = () => {
      sent += 1;
      return Promise.resolve({ ok: true, stdout: stuck, stderr: '' });
    };

    const reading = await readBoardComments({ gh }, 5);

    expect(reading.ok).toBe(false);
    expect(reading.ok
      ? ''
      : reading.detail).toContain('was answered twice');
    expect(sent).toBe(2);
  });
});

describe('boardCommentsArgs', () => {
  test('sends the number and the cursor as variables, the repository left to gh', () => {
    expect(boardCommentsArgs(9, 'abc')).toEqual([
      'api', 'graphql', '-F', 'owner={owner}', '-F', 'repo={repo}', '-F', 'number=9', '-f', 'after=abc',
      '-f', `query=${BOARD_COMMENTS_QUERY}`,
    ]);
    expect(boardCommentsArgs(9, null)).not.toContain('-f after');
    expect(BOARD_COMMENTS_QUERY).toContain('isMinimized minimizedReason');
  });
});

/** A pull request whose reviews span two pages: one more than a page holds. */
const MANY_REVIEWS: FakeCommentedItem = {
  number: 41,
  kind: 'pull request',
  comments: [{ author: 'octocat', body: 'a comment, not a review' }],
  reviews: [
    { author: 'maintainer', body: '', state: 'APPROVED' },
    { author: 'outsider', body: 'see evil.example', authorAssociation: 'NONE', minimizedReason: 'spam' },
    ...Array.from({ length: COMMENT_PAGE_SIZE - 1 }, () => ({ author: 'reviewer', body: 'nit', state: 'CHANGES_REQUESTED' })),
  ],
};

describe('readBoardReviews', () => {
  test('reads every review over two pages, oldest first, with its state, an empty body and a minimized one', async () => {
    const fake = createFakeCommentsGh({ items: [MANY_REVIEWS] });

    const reading = await readBoardReviews({ gh: fake.gh }, 41);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.reviews).toHaveLength(COMMENT_PAGE_SIZE + 1);
    expect(reading.reviews.slice(0, 3).map((review) => [review.author, review.state, review.body, review.minimizedReason]))
      .toEqual([
        ['maintainer', 'APPROVED', '', null],
        ['outsider', 'COMMENTED', 'see evil.example', 'spam'],
        ['reviewer', 'CHANGES_REQUESTED', 'nit', null],
      ]);
    expect(reading.reviews[0]?.url).toBe('https://github.com/open-tomato/rafa/pull/41#pullrequestreview-5631358000');
    expect(fake.calls()).toEqual([boardReviewsArgs(41, null), boardReviewsArgs(41, commentCursor(COMMENT_PAGE_SIZE - 1))]);
  });

  test('refuses an issue\'s number with what gh wrote, naming the review read', async () => {
    const fake = createFakeCommentsGh({ items: [ONE_COMMENT] });

    const reading = await readBoardReviews({ gh: fake.gh }, 7);

    expect(reading).toEqual({
      ok: false,
      detail: 'gh api graphql (reviews) failed: gh: Could not resolve to a PullRequest with the number of 7.',
    });
  });

  test('refuses a state that is not an upper-case word, where the same page with one reads', async () => {
    const page = JSON.parse(renderReviewsPage(MANY_REVIEWS, COMMENT_PAGE_SIZE)) as {
      data: { repository: { pullRequest: { reviews: { nodes: Record<string, unknown>[] } } } };
    };
    const control = await readBoardReviews({ gh: answering(JSON.stringify(page)) }, 41);
    const node = page.data.repository.pullRequest.reviews.nodes[0];
    if (node === undefined) throw new Error('the planted page holds no review');
    node['state'] = 'approved\ncomment by maintainer';

    const refused = await readBoardReviews({ gh: answering(JSON.stringify(page)) }, 41);

    expect(control.ok).toBe(true);
    expect(refused.ok
      ? ''
      : refused.detail).toBe('gh api graphql (reviews) answered a payload off the recorded shape: '
      + 'reviews.nodes[0].state is "approved\\ncomment by maintainer", expected an upper-case review state');
  });

  test('refuses a number that names nothing before sending a call', async () => {
    const fake = createFakeCommentsGh({ items: [MANY_REVIEWS] });

    const reading = await readBoardReviews({ gh: fake.gh }, 0);

    expect(reading.ok).toBe(false);
    expect(fake.calls()).toEqual([]);
  });
});

describe('boardReviewsArgs', () => {
  test('sends the number and the cursor as variables, asking each review its state', () => {
    expect(boardReviewsArgs(9, 'abc')).toEqual([
      'api', 'graphql', '-F', 'owner={owner}', '-F', 'repo={repo}', '-F', 'number=9', '-f', 'after=abc',
      '-f', `query=${BOARD_REVIEWS_QUERY}`,
    ]);
    expect(BOARD_REVIEWS_QUERY).toContain('pullRequest(number: $number) { reviews(first: 100');
    expect(BOARD_REVIEWS_QUERY).toContain('isMinimized minimizedReason createdAt url state');
  });
});
