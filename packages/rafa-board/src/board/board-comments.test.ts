/**
 * Tests for the comment read (`packages/rafa-board/src/board/board-comments.ts`):
 * a minimized comment, a deleted author, a refused payload, paging, and
 * the recorded failure for a number nothing is held under; the review
 * read beside it; and the inline review comment read, with a null line
 * and a two-page `--paginate` answer.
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

import {
  commentCursor,
  createFakeCommentsGh,
  renderCommentsPage,
  renderReviewCommentsAnswer,
  renderReviewsPage,
} from './board-comments-fake.js';
import {
  BOARD_COMMENTS_QUERY,
  BOARD_REVIEWS_QUERY,
  boardCommentsArgs,
  boardReviewCommentsArgs,
  boardReviewsArgs,
  COMMENT_PAGE_SIZE,
  readBoardComments,
  readBoardReviewComments,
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

/** A pull request with three inline comments over two reviews, one on a line the diff no longer holds. */
const INLINE: FakeCommentedItem = {
  number: 63,
  kind: 'pull request',
  comments: [],
  reviewComments: [
    { author: 'github-advanced-security[bot]', body: 'first', authorAssociation: 'NONE', path: 'src/a.ts', line: 350, reviewId: 6342539242 },
    { author: 'github-advanced-security[bot]', body: 'outdated', authorAssociation: 'NONE', path: 'src/a.ts', line: null, reviewId: 6342539242 },
    { author: null, body: 'from a deleted account', path: 'src/b.ts', line: 7, reviewId: 6342539300 },
  ],
};

/** The objects of {@link INLINE}'s answer, so a case can split or break them. */
function inlineNodes(): Record<string, unknown>[] {
  return JSON.parse(renderReviewCommentsAnswer(INLINE)) as Record<string, unknown>[];
}

describe('readBoardReviewComments', () => {
  test('reads each inline comment with its path, line, review id and author, sending one --paginate call', async () => {
    const fake = createFakeCommentsGh({ items: [INLINE] });

    const reading = await readBoardReviewComments({ gh: fake.gh }, 63);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.comments.map((comment) => [comment.author, comment.path, comment.line, comment.reviewId, comment.body])).toEqual([
      ['github-advanced-security[bot]', 'src/a.ts', 350, 6342539242, 'first'],
      ['github-advanced-security[bot]', 'src/a.ts', null, 6342539242, 'outdated'],
      [null, 'src/b.ts', 7, 6342539300, 'from a deleted account'],
    ]);
    expect(reading.comments[0]).toMatchObject({
      id: '5631358000',
      authorAssociation: 'NONE',
      isMinimized: false,
      minimizedReason: null,
      createdAt: '2026-12-14T09:00:00Z',
      url: 'https://github.com/open-tomato/rafa/pull/63#discussion_r5631358000',
    });
    expect(fake.calls()).toEqual([boardReviewCommentsArgs(63)]);
  });

  test('keeps a null line as null, where the same comment with a number reads the number', async () => {
    const outdated = [{ ...inlineNodes()[0], line: null }];
    const control = [{ ...inlineNodes()[0], line: 12 }];

    const read = await readBoardReviewComments({ gh: answering(JSON.stringify(outdated)) }, 63);
    const controlRead = await readBoardReviewComments({ gh: answering(JSON.stringify(control)) }, 63);

    expect(read.ok
      ? read.comments.map((comment) => comment.line)
      : read.detail).toEqual([null]);
    expect(controlRead.ok
      ? controlRead.comments.map((comment) => comment.line)
      : controlRead.detail).toEqual([12]);
  });

  test('reads a two-page --paginate answer written back to back, pages joined in order', async () => {
    const nodes = inlineNodes();
    const twoPages = JSON.stringify(nodes.slice(0, 2)) + JSON.stringify(nodes.slice(2));
    expect(() => JSON.parse(twoPages) as unknown).toThrow();

    const reading = await readBoardReviewComments({ gh: answering(twoPages) }, 63);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.comments.map((comment) => comment.body)).toEqual(['first', 'outdated', 'from a deleted account']);
  });

  test('reads the two pages gh 2.103.3 merges into one array the same, and pages with a newline between', async () => {
    const nodes = inlineNodes();
    const merged = JSON.stringify(nodes);
    const spaced = `${JSON.stringify(nodes.slice(0, 2))}\n${JSON.stringify(nodes.slice(2))}\n`;

    const fromMerged = await readBoardReviewComments({ gh: answering(merged) }, 63);
    const fromSpaced = await readBoardReviewComments({ gh: answering(spaced) }, 63);

    expect(fromSpaced).toEqual(fromMerged);
    expect(fromMerged.ok
      ? fromMerged.comments
      : fromMerged.detail).toHaveLength(3);
  });

  test('keeps brackets inside a body as text when splitting pages', async () => {
    const node = { ...inlineNodes()[0], body: 'see ][ and "[{" and \\"]' };
    const twoPages = JSON.stringify([node]) + JSON.stringify([node]);

    const reading = await readBoardReviewComments({ gh: answering(twoPages) }, 63);

    if (!reading.ok) throw new Error(reading.detail);
    expect(reading.comments.map((comment) => comment.body)).toEqual([node.body, node.body]);
  });

  test('refuses a failed read with what gh wrote, naming its own command', async () => {
    const fake = createFakeCommentsGh({ items: [ONE_COMMENT, INLINE] });

    const issue = await readBoardReviewComments({ gh: fake.gh }, 7);
    const missing = await readBoardReviewComments({ gh: fake.gh }, 999);

    const detail = 'gh api pulls/comments failed: gh: Not Found (HTTP 404)';
    expect(issue).toEqual({ ok: false, detail });
    expect(missing).toEqual({ ok: false, detail });
    expect(fake.calls()).toEqual([boardReviewCommentsArgs(7), boardReviewCommentsArgs(999)]);
  });

  test('refuses a number that names nothing before sending a call', async () => {
    const fake = createFakeCommentsGh({ items: [INLINE] });

    const reading = await readBoardReviewComments({ gh: fake.gh }, -1);

    expect(reading.ok).toBe(false);
    expect(fake.calls()).toEqual([]);
  });

  test('refuses a comment with no path, where the same answer with one reads', async () => {
    const control = inlineNodes();
    const broken = inlineNodes();
    delete broken[1]?.['path'];

    const read = await readBoardReviewComments({ gh: answering(JSON.stringify(control)) }, 63);
    const refused = await readBoardReviewComments({ gh: answering(JSON.stringify(broken)) }, 63);

    expect(read.ok).toBe(true);
    expect(refused).toEqual({
      ok: false,
      detail: 'gh api pulls/comments answered a payload off the recorded shape: [1].path is undefined, expected a non-empty string',
    });
  });

  test('refuses a line that is not a positive integer, a review id that is text, and an object where a list belongs', async () => {
    const badLine = [{ ...inlineNodes()[0], line: '350' }];
    const badReview = [{ ...inlineNodes()[0], pull_request_review_id: 'PRR_x' }];

    const answers = await Promise.all([
      JSON.stringify(badLine),
      JSON.stringify(badReview),
      JSON.stringify({ message: 'Not Found' }),
      '[]{}',
    ].map((stdout) => readBoardReviewComments({ gh: answering(stdout) }, 63)));

    expect(answers.map((reading) => reading.ok
      ? 'read'
      : reading.detail.replace('gh api pulls/comments answered a payload off the recorded shape: ', ''))).toEqual([
      '[0].line is "350", expected a positive integer',
      '[0].pull_request_review_id is "PRR_x", expected a positive integer',
      'page 1 is a mapping, expected a list',
      'page 2 is a mapping, expected a list',
    ]);
  });

  test('refuses output that is not a run of lists, and reads an empty list as no comments', async () => {
    const answers = await Promise.all(['<html>', '[{"id":1}', '', '[]'].map((stdout) => readBoardReviewComments({ gh: answering(stdout) }, 63)));

    expect(answers.map((reading) => reading.ok)).toEqual([false, false, false, true]);
    expect(answers[3]).toEqual({ ok: true, comments: [] });
  });
});

describe('boardReviewCommentsArgs', () => {
  test('reads every page of the pull request\'s inline comments in one call, the repository left to gh', () => {
    expect(boardReviewCommentsArgs(41)).toEqual(['api', 'repos/{owner}/{repo}/pulls/41/comments', '--paginate']);
  });
});
