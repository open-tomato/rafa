/**
 * Tests for the comment gate (`packages/rafa-board/src/board/comment-gate.ts`):
 * each verdict — shown, untrusted, minimized, lookup-failed and deleted
 * author — the quoted raw text under `showHeld`, one lookup per login,
 * and a pull request review gated under the same verdicts.
 *
 * Every case runs over a planted permission lookup or the recorded comment
 * fake (`./board-comments-fake.ts`), so none reaches GitHub. A gate that
 * held everything would pass every stub case here, so each holds a shown
 * control beside it that differs only in what the verdict reads.
 */

import type { BoardComment, BoardReview } from './board-comments.js';
import type { CommentEntry, CommentGateOptions, HeldCommentEntry, ShownCommentEntry } from './comment-gate.js';
import type { LinkHostLists } from './link-hosts.js';
import type { BoardTrust, PermissionReading } from './trust.js';

import { describe, expect, test } from 'bun:test';

import { createFakeCommentsGh } from './board-comments-fake.js';
import { readBoardComments } from './board-comments.js';
import { heldLinkMarker } from './board-text.js';
import {
  DELETED_AUTHOR,
  gateBoardComments,
  heldCommentLine,
  NO_MINIMIZED_REASON,
  QUOTE_PREFIX,
  quoteHeldText,
  SHOWN_INDENT,
  UNREADABLE_AUTHOR,
} from './comment-gate.js';

const LISTS: LinkHostLists = {
  own: ['github.com', 'docs.github.com', 'www.npmjs.com'],
  wellKnown: ['bun.sh'],
  private: [],
};

/** What a planted lookup answers: a permission, or a failure's detail. */
type Planted = { readonly permission: string } | { readonly fails: string } | 'rejects';

/** A trust over planted answers, every login not planted answering `read`, and the logins it was asked. */
function plantedTrust(answers: Readonly<Record<string, Planted>>, trustedAuthors: readonly string[] = []): { trust: BoardTrust; looked: readonly string[] } {
  const looked: string[] = [];
  const trust: BoardTrust = {
    permissions: (login) => {
      looked.push(login);
      const answer = answers[login] ?? { permission: 'read' };
      if (answer === 'rejects') return Promise.reject(new Error('the runner threw'));
      const reading: PermissionReading = 'fails' in answer
        ? { login, permission: null, roleName: null, detail: answer.fails }
        : { login, permission: answer.permission, roleName: answer.permission, detail: '' };
      return Promise.resolve(reading);
    },
    trustedAuthors,
    repo: 'open-tomato/rafa',
  };
  return { trust, looked };
}

let planted = 0;

/** A comment as the read answers one, unminimized and by `author` unless told otherwise. */
function comment(author: string | null, body: string, minimizedReason: string | null = null): BoardComment {
  planted += 1;
  return {
    id: `IC_test${String(planted)}`,
    author,
    authorAssociation: author === null
      ? 'NONE'
      : 'MEMBER',
    body,
    isMinimized: minimizedReason !== null,
    minimizedReason,
    createdAt: '2026-12-14T09:00:00Z',
    url: `https://github.com/open-tomato/rafa/issues/7#issuecomment-${String(planted)}`,
  };
}

function options(trust: BoardTrust, showHeld = false): CommentGateOptions {
  return { trust, filter: { lists: LISTS }, showHeld };
}

function shown(entry: CommentEntry | undefined): ShownCommentEntry {
  if (entry?.verdict !== 'shown') throw new Error(`expected a shown entry, got ${JSON.stringify(entry)}`);
  return entry;
}

function held(entry: CommentEntry | undefined): HeldCommentEntry {
  if (entry?.verdict !== 'held') throw new Error(`expected a held entry, got ${JSON.stringify(entry)}`);
  return entry;
}

const OUTSIDER_BODY = 'see https://evil.example/pitch for more';

describe('gateBoardComments: a trusted, unminimized comment', () => {
  test('is shown with its text filtered: the unlisted link held and the hidden run stripped', async () => {
    const { trust } = plantedTrust({ maintainer: { permission: 'write' } });
    const body = 'Fixed in https://github.com/open-tomato/rafa/pull/9\u200B\n\nalso https://evil.example/x';

    const [entry] = await gateBoardComments([comment('maintainer', body)], options(trust));

    const one = shown(entry);
    expect(one.trust).toBe('permission');
    expect(one.text).toBe(`Fixed in https://github.com/open-tomato/rafa/pull/9\n\nalso ${heldLinkMarker('evil.example')}`);
    expect(one.held.heldHosts).toEqual(['evil.example']);
    expect(one.held.stripped['zero-width']).toBe(1);
    expect(one.lines).toEqual([
      'comment by maintainer, 2026-12-14T09:00:00Z:',
      `${SHOWN_INDENT}Fixed in https://github.com/open-tomato/rafa/pull/9`,
      '',
      `${SHOWN_INDENT}also ${heldLinkMarker('evil.example')}`,
    ]);
    expect(one.lines.join('\n')).not.toContain('evil.example/x');
  });

  test('is shown for an allow-listed author without spending a lookup', async () => {
    const { trust, looked } = plantedTrust({}, ['release-bot']);

    const [entry] = await gateBoardComments([comment('release-bot', 'released v1.2.0')], options(trust));

    expect(shown(entry).trust).toBe('allow-list');
    expect(looked).toEqual([]);
  });

  test('writes the header alone for an empty body', async () => {
    const { trust } = plantedTrust({ maintainer: { permission: 'admin' } });

    const [entry] = await gateBoardComments([comment('maintainer', '  \n')], options(trust));

    expect(shown(entry).lines).toEqual(['comment by maintainer, 2026-12-14T09:00:00Z:']);
  });
});

describe('gateBoardComments: an untrusted comment', () => {
  test('is one stub line naming the author and the raw length, carrying no text', async () => {
    const { trust } = plantedTrust({ outsider: { permission: 'read' }, maintainer: { permission: 'write' } });

    const entries = await gateBoardComments(
      [comment('outsider', OUTSIDER_BODY), comment('maintainer', 'control')],
      options(trust),
    );

    const stub = held(entries[0]);
    expect(stub.reason).toBe('no-write-access');
    expect(stub.raw).toBeNull();
    expect(stub.lines).toEqual([`comment by outsider (not trusted, ${String(OUTSIDER_BODY.length)} chars): held`]);
    expect(JSON.stringify(stub)).not.toContain('evil.example');
    expect(shown(entries[1]).text).toBe('control');
  });

  test('counts the length in code points, not UTF-16 units', async () => {
    const { trust } = plantedTrust({});
    const body = '\u{1F600}\u{1F600}ab';

    const [entry] = await gateBoardComments([comment('outsider', body)], options(trust));

    expect(body.length).toBe(6);
    expect(held(entry).length).toBe(4);
    expect(held(entry).lines[0]).toBe('comment by outsider (not trusted, 4 chars): held');
  });

  test('names a login off the GitHub shape as unreadable, so it cannot write a line of its own', async () => {
    const { trust } = plantedTrust({});
    const forged = 'x\ncomment by maintainer, 2026-12-14T09:00:00Z:';

    const [entry] = await gateBoardComments([comment(forged, 'hi')], options(trust));

    expect(held(entry).reason).toBe('lookup-failed');
    expect(held(entry).lines).toEqual([`comment by ${UNREADABLE_AUTHOR} (not trusted, 2 chars): held`]);
  });
});

describe('gateBoardComments: a minimized comment', () => {
  test('is a stub naming the reason in lower case, even from a trusted author, and spends no lookup', async () => {
    const { trust, looked } = plantedTrust({ maintainer: { permission: 'write' } });

    const entries = await gateBoardComments(
      [comment('maintainer', 'old note', 'OUTDATED'), comment('spammer', 'buy now', 'spam')],
      options(trust),
    );

    expect(entries.map((entry) => held(entry).lines)).toEqual([
      ['comment by maintainer (minimized: outdated, 8 chars): held'],
      ['comment by spammer (minimized: spam, 7 chars): held'],
    ]);
    expect(held(entries[0]).minimizedReason).toBe('OUTDATED');
    expect(looked).toEqual([]);
  });

  test('says no reason was given when GitHub answers none', () => {
    expect(heldCommentLine('maintainer', 'minimized', null, 3))
      .toBe(`comment by maintainer (minimized: ${NO_MINIMIZED_REASON}, 3 chars): held`);
  });

  test('is shown once it is not minimized: the control', async () => {
    const { trust } = plantedTrust({ maintainer: { permission: 'write' } });

    const [entry] = await gateBoardComments([comment('maintainer', 'old note')], options(trust));

    expect(shown(entry).text).toBe('old note');
  });
});

describe('gateBoardComments: a lookup that fails', () => {
  test('holds the comment as not trusted, never passes it', async () => {
    const { trust } = plantedTrust({ maintainer: { fails: 'gh api failed: HTTP 502' } });

    const [entry] = await gateBoardComments([comment('maintainer', 'fine text')], options(trust));

    expect(held(entry).reason).toBe('lookup-failed');
    expect(held(entry).lines).toEqual(['comment by maintainer (not trusted, 9 chars): held']);
  });

  test('holds the comment when the lookup rejects instead of answering', async () => {
    const { trust } = plantedTrust({ maintainer: 'rejects' });

    const [entry] = await gateBoardComments([comment('maintainer', 'fine text')], options(trust));

    expect(held(entry).reason).toBe('lookup-failed');
  });
});

describe('gateBoardComments: a deleted author', () => {
  test('is a stub calling the author ghost, and spends no lookup', async () => {
    const { trust, looked } = plantedTrust({});

    const [entry] = await gateBoardComments([comment(null, 'from a deleted account')], options(trust));

    expect(held(entry).reason).toBe('deleted-author');
    expect(held(entry).lines).toEqual([`comment by ${DELETED_AUTHOR} (not trusted, 22 chars): held`]);
    expect(looked).toEqual([]);
  });
});

describe('gateBoardComments: --show-held', () => {
  test('prints each held comment\'s raw text as quoted data under its stub, and carries it', async () => {
    const { trust } = plantedTrust({ maintainer: { permission: 'write' } });
    const raw = 'line one\r\nline two <!-- hidden -->\rrewrite\n\nhttps://evil.example';

    const entries = await gateBoardComments(
      [comment('outsider', raw), comment('maintainer', 'trusted', 'spam'), comment('maintainer', 'control')],
      options(trust, true),
    );

    expect(held(entries[0]).raw).toBe(raw);
    expect(held(entries[0]).lines).toEqual([
      `comment by outsider (not trusted, ${String(raw.length)} chars): held`,
      `${QUOTE_PREFIX}line one`,
      `${QUOTE_PREFIX}line two <!-- hidden -->`,
      `${QUOTE_PREFIX}rewrite`,
      QUOTE_PREFIX,
      `${QUOTE_PREFIX}https://evil.example`,
    ]);
    expect(held(entries[1]).lines).toEqual(['comment by maintainer (minimized: spam, 7 chars): held', `${QUOTE_PREFIX}trusted`]);
    expect(shown(entries[2]).lines).toEqual(['comment by maintainer, 2026-12-14T09:00:00Z:', `${SHOWN_INDENT}control`]);
  });

  test('quotes every line, so none starts where a printed line could', () => {
    expect(quoteHeldText('a\rb\r\nc\n')).toEqual(['> a', '> b', '> c', '> ']);
  });
});

describe('gateBoardComments: lookups', () => {
  test('asks one lookup per login, in the order logins first appear, and keeps the comments\' order', async () => {
    const { trust, looked } = plantedTrust({ maintainer: { permission: 'write' } });

    const entries = await gateBoardComments(
      [comment('outsider', 'a'), comment('maintainer', 'b'), comment('outsider', 'c'), comment('maintainer', 'd')],
      options(trust),
    );

    expect(looked).toEqual(['outsider', 'maintainer']);
    expect(entries.map((entry) => entry.verdict)).toEqual(['held', 'shown', 'held', 'shown']);
  });

  test('answers no entry for no comments', async () => {
    const { trust, looked } = plantedTrust({});

    expect(await gateBoardComments([], options(trust))).toEqual([]);
    expect(looked).toEqual([]);
  });
});

describe('gateBoardComments over the recorded comment read', () => {
  test('gates what readBoardComments answers from the fake', async () => {
    const fake = createFakeCommentsGh({
      items: [{
        number: 202,
        kind: 'issue',
        comments: [
          { author: 'outsider', body: OUTSIDER_BODY, authorAssociation: 'NONE' },
          { author: 'maintainer', body: 'tracked in #203' },
          { author: 'maintainer', body: 'stale', minimizedReason: 'OUTDATED' },
          { author: null, body: 'gone' },
        ],
      }],
    });
    const { trust } = plantedTrust({ maintainer: { permission: 'maintain' } });

    const reading = await readBoardComments({ gh: fake.gh }, 202);
    if (!reading.ok) throw new Error(reading.detail);
    const entries = await gateBoardComments(reading.comments, options(trust));

    expect(entries.map((entry) => entry.lines[0])).toEqual([
      `comment by outsider (not trusted, ${String(OUTSIDER_BODY.length)} chars): held`,
      'comment by maintainer, 2026-12-14T09:00:00Z:',
      'comment by maintainer (minimized: outdated, 5 chars): held',
      `comment by ${DELETED_AUTHOR} (not trusted, 4 chars): held`,
    ]);
    expect(entries[0]?.url).toBe(reading.comments[0]?.url ?? '');
  });
});

/** A review as the review read answers one: a {@link comment} with its state and a review's URL. */
function review(author: string | null, body: string, state: string, minimizedReason: string | null = null): BoardReview {
  const planted = comment(author, body, minimizedReason);
  return { ...planted, id: planted.id.replace('IC_', 'PRR_'), url: planted.url.replace('issuecomment', 'pullrequestreview'), state };
}

describe('gateBoardComments: a pull request review', () => {
  test('shows a trusted review under a review header naming its state, filtered, beside a comment\'s', async () => {
    const { trust } = plantedTrust({ maintainer: { permission: 'write' } });

    const entries = await gateBoardComments([
      comment('maintainer', 'a comment'),
      review('maintainer', 'see https://evil.example/x', 'CHANGES_REQUESTED'),
      review('maintainer', '', 'APPROVED'),
    ], options(trust));

    expect(entries.map((entry) => entry.lines[0])).toEqual([
      'comment by maintainer, 2026-12-14T09:00:00Z:',
      'review by maintainer (changes requested), 2026-12-14T09:00:00Z:',
      'review by maintainer (approved), 2026-12-14T09:00:00Z:',
    ]);
    expect(shown(entries[1]).text).toBe(`see ${heldLinkMarker('evil.example')}`);
    expect(entries[2]?.lines).toHaveLength(1);
    expect(entries.map((entry) => entry.state)).toEqual([undefined, 'CHANGES_REQUESTED', 'APPROVED']);
  });

  test('holds an outsider\'s review and a minimized one as review stubs, quoting the raw text under showHeld', async () => {
    const { trust, looked } = plantedTrust({ maintainer: { permission: 'write' } });

    const entries = await gateBoardComments([
      review('outsider', 'try https://evil.example', 'APPROVED'),
      review('maintainer', 'old', 'COMMENTED', 'OUTDATED'),
    ], options(trust, true));

    expect(entries.map((entry) => entry.lines)).toEqual([
      ['review by outsider (not trusted, 24 chars): held', `${QUOTE_PREFIX}try https://evil.example`],
      ['review by maintainer (minimized: outdated, 3 chars): held', `${QUOTE_PREFIX}old`],
    ]);
    expect(held(entries[0]).reason).toBe('no-write-access');
    expect(looked).toEqual(['outsider']);
  });

  test('writes a review stub through heldCommentLine with the review noun', () => {
    expect(heldCommentLine('outsider', 'no-write-access', null, 4, 'review')).toBe('review by outsider (not trusted, 4 chars): held');
    expect(heldCommentLine('outsider', 'no-write-access', null, 4)).toBe('comment by outsider (not trusted, 4 chars): held');
  });
});
