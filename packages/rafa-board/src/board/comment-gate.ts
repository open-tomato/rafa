/**
 * The comment gate: the comments `./board-comments.ts` read, turned into
 * the entries `rafa issue show --comments` and `rafa pr show --comments`
 * print, one per comment, oldest first. The one place a comment's text
 * is judged before it is printed, so the two commands cannot drift apart
 * on what an outsider's comment is allowed to say
 * (`.rafa/specs/rafa-1635-spec-one-trust-policy.md`).
 *
 * ## The verdicts
 *
 * A comment is SHOWN only when it is not minimized and its author passes
 * `./trust.ts`'s `readBoardTrust`. Its text is then run through
 * `./board-text.ts`'s `filterBoardText`, so a trusted author's hidden
 * text is stripped and a link to an unlisted host held all the same,
 * and the filter's report travels with it for the command's `Held:`
 * line. Every other comment is HELD and printed as one stub line:
 *
 *  - `comment by <login> (minimized: <reason>, <n> chars): held` for a
 *    comment a maintainer minimized, whoever wrote it. The minimized
 *    state is read first and spends no trust lookup: a hidden comment is
 *    held whatever its author could have said. The reason is written in
 *    lower case, since GitHub was seen casing it both ways (`spam`,
 *    `OUTDATED`); a minimized comment with no reason is written
 *    {@link NO_MINIMIZED_REASON}.
 *  - `comment by <login> (not trusted, <n> chars): held` for an author
 *    the trust reading refused: one with no write access, one whose
 *    lookup FAILED, and a deleted account, which GitHub answers as a
 *    null author and no lookup can be made for. A failed lookup is a
 *    stub, never a pass; a lookup that rejects rather than answering is
 *    read as a failed one. The three are told apart in
 *    {@link HeldCommentEntry.reason}, not in the line.
 *
 * `<n>` is the raw body's length in code points, so a reader can tell a
 * one-word comment from a pasted page without reading either. `<login>`
 * is the author's login when it has a GitHub login's shape, {@link
 * DELETED_AUTHOR} for a deleted account, and {@link UNREADABLE_AUTHOR}
 * for anything else, so a login carrying a newline cannot write a line
 * that reads as a shown comment.
 *
 * ## `--show-held`
 *
 * With `showHeld`, each held entry carries its RAW body, unfiltered, and
 * prints it under its stub as quoted data: every line prefixed with
 * {@link QUOTE_PREFIX}, a `\r` read as a line break like `\n`, so no
 * line of it starts where a printed line of rafa's could. It is for a
 * person deciding about a held comment, never for an agent. Without the
 * flag the raw body is carried nowhere: not in `lines`, not in the
 * entry's data.
 *
 * ## The entries
 *
 * Each entry is the data json mode writes and the `lines` text mode
 * writes. A shown entry's lines are a header,
 * `comment by <login>, <createdAt>:`, then the filtered text with each
 * line indented by {@link SHOWN_INDENT}, blank lines kept empty; an empty
 * body writes the header alone. The `Held:` line for a shown entry's
 * filter report is the command's to write, since `rafa issue show`
 * already spells one for the body.
 *
 * ## Reviews
 *
 * A pull request review (`./board-comments.ts`'s `BoardReview`) is gated
 * as a comment is, under the same verdicts, and only its words differ:
 * its lines open `review by <login>` where a comment's open `comment by`,
 * and a shown review's header names its state in lower case,
 * `review by <login> (changes requested), <createdAt>:`. The entry
 * carries the state as GitHub spelled it in {@link
 * CommentEntryBase.state}; a comment's entry has none.
 *
 * ## Lookups
 *
 * One trust reading per distinct login, however many comments it wrote,
 * asked in the order the logins first appear. Nothing here reads
 * configuration, the clock or the network beyond what the caller's
 * {@link BoardTrust} sends.
 */
import type { BoardComment, BoardReview } from './board-comments.js';
import type { BoardTextOptions, BoardTextReport } from './board-text.js';
import type { BoardTrust, TrustReading, TrustSource } from './trust.js';

import { isGitHubLogin, messageOf } from '@open-tomato/rafa/core/config/sections';

import { filterBoardText } from './board-text.js';
import { readBoardTrust } from './trust.js';

/** What a stub calls an author whose account GitHub has deleted: the name GitHub's own page shows. */
export const DELETED_AUTHOR = 'ghost';

/** What a stub calls an author whose login is not a GitHub login's shape. */
export const UNREADABLE_AUTHOR = '(unreadable login)';

/** What a stub writes for a minimized comment GitHub gave no reason for. */
export const NO_MINIMIZED_REASON = 'no reason given';

/** What opens each line of a held comment's raw text under `--show-held`. */
export const QUOTE_PREFIX = '> ';

/** What opens each line of a shown comment's text. */
export const SHOWN_INDENT = '  ';

/** A line break as a terminal would honour it. */
const LINE_BREAK = /\r\n|\r|\n/;

/** What a printed line calls the entry: a comment, or a pull request review. */
export type CommentNoun = 'comment' | 'review';

/** Why a comment was held; see the module note. */
export type HeldReason = 'minimized' | 'no-write-access' | 'lookup-failed' | 'deleted-author';

/** What every entry carries, shown or held. */
interface CommentEntryBase {
  /** The comment's GraphQL node id. */
  readonly id: string;
  /** The author's login as read, or null for a deleted account. */
  readonly author: string | null;
  /** How the account relates to the repository, as read. Not trust. */
  readonly authorAssociation: string;
  /** When it was written, ISO 8601. */
  readonly createdAt: string;
  /** The comment's page on GitHub. */
  readonly url: string;
  /** The raw body's length in code points. */
  readonly length: number;
  /** A review's state as GitHub spelled it, such as `APPROVED`; absent on a comment. */
  readonly state?: string;
  /** What text mode prints for it; see the module note. */
  readonly lines: readonly string[];
}

/** A trusted, unminimized comment, its text filtered. */
export interface ShownCommentEntry extends CommentEntryBase {
  readonly verdict: 'shown';
  /** Which answer trusted the author. */
  readonly trust: TrustSource;
  /** The body after `filterBoardText`. */
  readonly text: string;
  /** What the filter held and stripped from it. */
  readonly held: BoardTextReport;
}

/** A comment printed as one stub line. */
export interface HeldCommentEntry extends CommentEntryBase {
  readonly verdict: 'held';
  /** Why it was held. */
  readonly reason: HeldReason;
  /** The reason it was minimized, as GitHub wrote it, or null when it was not or none was given. */
  readonly minimizedReason: string | null;
  /** The raw, unfiltered body under `showHeld`, or null without it. */
  readonly raw: string | null;
}

/** One printed comment. */
export type CommentEntry = ShownCommentEntry | HeldCommentEntry;

/** What {@link gateBoardComments} reads beside the comments. */
export interface CommentGateOptions {
  /** The trust reading every author is asked through. */
  readonly trust: BoardTrust;
  /** The `trust.linkHosts` lists and template texts a shown comment is filtered with. */
  readonly filter: BoardTextOptions;
  /** `--show-held`: carry and print each held comment's raw text as quoted data. */
  readonly showHeld: boolean;
}

/** The length a stub names: code points, not UTF-16 units. */
function lengthOf(body: string): number {
  return Array.from(body).length;
}

/** The name a printed line calls `author` by; see the module note. */
export function commentAuthorLabel(author: string | null): string {
  if (author === null) return DELETED_AUTHOR;
  return isGitHubLogin(author)
    ? author
    : UNREADABLE_AUTHOR;
}

/** `text` as quoted data: every line, a `\r` breaking one, prefixed with {@link QUOTE_PREFIX}. */
export function quoteHeldText(text: string): string[] {
  return text.split(LINE_BREAK).map((line) => `${QUOTE_PREFIX}${line}`);
}

/** True when `comment` is a pull request review, which carries a state. */
function isReview(comment: BoardComment): comment is BoardReview {
  return 'state' in comment && typeof comment.state === 'string';
}

/** What the lines of `comment` call it. */
function nounOf(comment: BoardComment): CommentNoun {
  return isReview(comment)
    ? 'review'
    : 'comment';
}

/** The stub line of a held comment or review; see the module note. */
export function heldCommentLine(
  author: string | null,
  reason: HeldReason,
  minimizedReason: string | null,
  length: number,
  noun: CommentNoun = 'comment',
): string {
  const why = reason === 'minimized'
    ? `minimized: ${(minimizedReason ?? NO_MINIMIZED_REASON).toLowerCase()}`
    : 'not trusted';
  return `${noun} by ${commentAuthorLabel(author)} (${why}, ${String(length)} chars): held`;
}

/** The header of a shown entry: who wrote it, a review's state, and when. */
function shownHeader(comment: BoardComment): string {
  const state = isReview(comment)
    ? ` (${comment.state.toLowerCase().replaceAll('_', ' ')})`
    : '';
  return `${nounOf(comment)} by ${commentAuthorLabel(comment.author)}${state}, ${comment.createdAt}:`;
}

/** The lines of a shown comment: its header, then its filtered text indented. */
function shownLines(comment: BoardComment, text: string): string[] {
  const header = shownHeader(comment);
  const indent = (line: string): string => line === ''
    ? ''
    : `${SHOWN_INDENT}${line}`;
  const body = text.trim() === ''
    ? []
    : text.replace(/\s+$/, '').split(LINE_BREAK)
      .map(indent);
  return [header, ...body];
}

/** What every entry of `comment` carries. */
function baseOf(comment: BoardComment, lines: readonly string[]): CommentEntryBase {
  return {
    id: comment.id,
    author: comment.author,
    authorAssociation: comment.authorAssociation,
    createdAt: comment.createdAt,
    url: comment.url,
    length: lengthOf(comment.body),
    lines,
    ...isReview(comment)
      ? { state: comment.state }
      : {},
  };
}

/** The held entry of `comment`, with its raw text only under `showHeld`. */
function heldEntry(comment: BoardComment, reason: HeldReason, showHeld: boolean): HeldCommentEntry {
  const stub = heldCommentLine(comment.author, reason, comment.minimizedReason, lengthOf(comment.body), nounOf(comment));
  const lines = showHeld
    ? [stub, ...quoteHeldText(comment.body)]
    : [stub];
  return {
    ...baseOf(comment, lines),
    verdict: 'held',
    reason,
    minimizedReason: comment.minimizedReason,
    raw: showHeld
      ? comment.body
      : null,
  };
}

/** The reading of a lookup that rejected instead of answering: a failed one, never a pass. */
function rejectedLookup(login: string, error: unknown): TrustReading {
  const detail = `the trust lookup rejected: ${messageOf(error)}`;
  return {
    login,
    trusted: false,
    source: null,
    refusal: 'lookup-failed',
    permission: { login, permission: null, roleName: null, detail },
  };
}

/** One trust reading per login, asked once; see the module note. */
function cachedTrust(trust: BoardTrust): (login: string) => Promise<TrustReading> {
  const readings = new Map<string, Promise<TrustReading>>();
  return (login) => {
    const known = readings.get(login);
    if (known !== undefined) return known;
    const reading = readBoardTrust(trust, login).catch((error: unknown) => rejectedLookup(login, error));
    readings.set(login, reading);
    return reading;
  };
}

/** The entry of one comment, over a cached trust reading. */
async function gateOne(
  comment: BoardComment,
  options: CommentGateOptions,
  read: (login: string) => Promise<TrustReading>,
): Promise<CommentEntry> {
  if (comment.isMinimized) return heldEntry(comment, 'minimized', options.showHeld);
  if (comment.author === null) return heldEntry(comment, 'deleted-author', options.showHeld);

  const reading = await read(comment.author);
  if (!reading.trusted || reading.source === null) {
    const reason: HeldReason = reading.refusal === 'no-write-access'
      ? 'no-write-access'
      : 'lookup-failed';
    return heldEntry(comment, reason, options.showHeld);
  }

  const filtered = filterBoardText(comment.body, options.filter);
  return {
    ...baseOf(comment, shownLines(comment, filtered.text)),
    verdict: 'shown',
    trust: reading.source,
    text: filtered.text,
    held: filtered.report,
  };
}

/**
 * The printed entry of each of `comments`, in their order: shown with
 * its text filtered for a trusted author's unminimized comment, a stub
 * for every other, and the quoted raw text under `options.showHeld`.
 * Never rejects on a lookup: one that fails or rejects holds the
 * comment. The module note holds every rule.
 */
export async function gateBoardComments(
  comments: readonly BoardComment[],
  options: CommentGateOptions,
): Promise<readonly CommentEntry[]> {
  const read = cachedTrust(options.trust);
  const entries: CommentEntry[] = [];
  for (const comment of comments) {
    entries.push(await gateOne(comment, options, read));
  }
  return Object.freeze(entries);
}
