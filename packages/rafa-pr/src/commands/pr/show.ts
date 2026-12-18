/**
 * `rafa pr show [<n>] [--body] [--comments] [--show-held]`: one pull
 * request in detail — its title, its author, the branch it is from into
 * the branch it is into, whether it merges, every check with its state
 * and its link, the last triage made on it, under `--body` its body and
 * under `--comments` its comments, both through the comment gate.
 *
 * ## The reads, and the two that are allowed to fail
 *
 * The line first, then the config and the provider through
 * `openPrContext`, then the pull request through `pickPullRequest` — one
 * `gh pr list --head` where the branch names it, none where `<n>` does —
 * as `pr-context.ts` orders them, so a line with a stray word spawns no
 * `gh`. Then three reads of its own:
 *
 *   - `get`, which answers the DETAIL — `mergeable` and
 *     `mergeStateStatus` are on no summary — and whose failure refuses
 *     the command. Everything printed hangs off it, so there is nothing
 *     to show without it. A repository with no such pull request is
 *     `null` rather than a throw (the port's rule), and that is a
 *     refusal of the line, naming the number.
 *   - `checks`, and
 *   - `comments`, which are DEGRADED rather than fatal. Each is its own
 *     `gh` invocation, and an outage, an expired token or a rate limit
 *     fails it while the detail is already in hand. A report that
 *     refused outright over the triage comment would hide the mergeable
 *     state that was read fine. So each answers a problem instead, and
 *     the problem is printed IN ITS OWN SECTION, where the reader is
 *     looking for what it replaced. `pr current` warns instead, because
 *     it has one line and no section to put it in.
 *
 * The distinction the sections keep is the one `pr current` keeps for
 * the verdict: `checks none` is a pull request GitHub ran nothing for,
 * and `checks could not be read` is a question that could not be asked.
 * Rendering both as an absence would make a conflicting pull request —
 * which schedules no run at all, `packages/rafa-pr/src/pr/checks.ts` — look like an
 * outage.
 *
 * ## The rendering is one pure function
 *
 * {@link renderShow} takes what was read and answers the whole report,
 * problems included, so every shape is driven by calling it rather than
 * by provoking a provider into each one. Nothing is written through
 * `output.warn`: a detail report that put half its findings in warnings
 * would read in two places at once, and `show.test.ts` would have to
 * assert over stream interleaving to know what a reader sees.
 *
 * The parts of a line are joined the way `pr current` joins them
 * ({@link SEPARATOR}, imported from it), one subject's two readings
 * being read by one person. Check rows are `formatRows`
 * (`packages/rafa-pr/src/pr/checks.ts`), the one row format the wrap-up gate and a repair
 * prompt already print, so a check reads the same wherever it is shown.
 *
 * ## What it closes, read twice
 *
 * The `closes` line sets two readings of one question side by side. The
 * provider's, `detail.closes`, is the issues GitHub links the pull
 * request to and closes on merge — the body's keywords and, by its
 * documentation, issues linked by hand from the Development panel. The
 * body's, {@link PrShowReading.bodyCloses}, is what `closedIssuesIn`
 * (`packages/rafa-board/src/board/roadmap.ts`) reads out of the body's own words, the
 * reading `rafa pr merge` and the roadmap walk act on. Each issue is
 * written once, in the provider's order and then the body's, and
 * marked where the two disagree:
 *
 *   - {@link NOT_IN_BODY}, an issue the provider links that the body
 *     does not name, so a reader of the body alone would not know the
 *     merge closes it;
 *   - {@link KEYWORD_ONLY}, an issue the body names by keyword that the
 *     provider does not link, so the merge may not close it.
 *
 * `closedIssuesIn` reads a bare `#<n>`, which is an issue of the pull
 * request's own repository; a linked issue of another repository is
 * written `owner/name#<n>` and marked {@link OTHER_REPOSITORY} instead,
 * since the body reading cannot say whether the body names it. The pull
 * request's own repository is read from its URL; where the URL does not
 * name one, every linked issue is taken as the repository's own.
 *
 * ## Comments
 *
 * `--comments` adds a fourth section, read AFTER the three above and
 * apart from the triage section, which keeps its own read through the
 * provider's `comments`: the triage reader weighs one marker comment's
 * author itself (`./triage-trust.ts`), and folding it into the gate
 * would change what `pr triage` and `pr show` agree the last triage is.
 * The comments are read with `board/board-comments.ts`'s
 * `readBoardComments` over a `gh` runner ({@link PrShowSeams.gh}, one
 * spawning `gh` at the project root when left out) and handed to
 * `board/comment-gate.ts`'s `gateBoardComments`, the one gate `rafa
 * issue show --comments` prints through: trust read with `ghBoardTrust`
 * over `trust.authors` and the repository the pull request's URL names,
 * and each shown comment filtered with the `trust.linkHosts` lists and
 * the project's issue template texts. A comment is printed only when it
 * is not minimized and its author is trusted; every other one is its
 * gate's stub line, and `--show-held` quotes each held comment's raw
 * text under its stub with every line prefixed `> `.
 *
 * The pull request's reviews are read beside them with
 * `readBoardReviews`, since `issueOrPullRequest` comments answer none,
 * and gated in the SAME gate call as the comments, so a login that wrote
 * both is looked up once. They are a fifth section after the comments,
 * each entry a review's lines (`review by <login> ...`, a shown one's
 * header naming its state).
 *
 * The inline comments a review left on a diff line are a third read,
 * `readBoardReviewComments` (one `gh api .../pulls/<n>/comments
 * --paginate`), gated in that SAME call after the reviews. Each prints
 * under the review it belongs to, after the review's own lines, every
 * line indented by `SHOWN_INDENT` and its first opening with where it
 * sits, `<path>:<line>`, or `<path>:outdated` ({@link OUTDATED}) where
 * the diff no longer holds its line, then the gate's line: `src/a.ts:12
 * — comment by <login>, <createdAt>:` for a shown one, the `held` stub
 * for any other. A comment names its review by the REST id
 * (`pull_request_review_id`), which a read review carries as the end of
 * its URL, `#pullrequestreview-<id>`. A comment whose review is not
 * among those read — none named, or the review read refused — is never
 * dropped: it prints in a trailing group at the end of the reviews
 * section, `inline comments of no read review <count>` ({@link
 * ORPHAN_GROUP}), in the same shape.
 *
 * Each section opens `comments <count>` or `comments none` (`reviews
 * <count>`, `reviews none`), then each entry after a blank line, oldest
 * first, a shown one followed by its `Held:` line (`rafa issue show`'s
 * `heldLine`) indented as its text is when its filter held anything. A
 * read the comment module refused is DEGRADED as the checks are:
 * `comments could not be read — <detail>` (`reviews could not be read`),
 * which names the gap rather than printing a thread with a hole in it,
 * and each of the three reads degrades alone: a refused inline read is
 * one last line of the reviews section, `inline comments could not be
 * read — <detail>`, the comments and reviews printed above it. Json mode
 * adds `comments`, `reviews` and `reviewComments`, each entry as the
 * gate answered it (an inline one with its `path`, `line` and
 * `reviewId`) or null, and `commentsProblem`, `reviewsProblem` and
 * `reviewCommentsProblem`, under `--comments` only, so a line without it
 * gives the same fields it always did. Neither switch starts a session.
 *
 * ## The body
 *
 * `--body` adds a section between the head and the checks: the pull
 * request's body, gated as a comment is, since its author is whoever
 * opened the pull request. The body is handed to `gateBoardComments` as
 * one more entry, its author `detail.author.login`, never minimized, in
 * the SAME call as the comments and reviews when `--comments` is typed
 * too, so the author's trust is asked once. A trusted author's body is
 * printed under `body by <login>:`, its text filtered with
 * `filterBoardText` — every hidden shape stripped, every link to an
 * unlisted host held — and followed by its indented `Held:` line when
 * the filter held anything. Any other author's body is the one stub line
 * `body by <login> (not trusted, <n> chars): held`, and `--show-held`
 * quotes its raw text under the stub, every line prefixed `> `. The
 * lines are the gate's own with `comment by` read as `body by`, and the
 * shown header names no time, since the detail carries none for the
 * body: the entry's `createdAt` is the pull request's `updatedAt`.
 *
 * A body holding nothing but whitespace is the one line `body none`,
 * gated not at all and asking no trust. Json mode adds `body` under
 * `--body` only: the gated entry, or null for an empty body.
 *
 * ## Refusals
 *
 * `pr-context.ts`'s — exit 2 for a provider that is not `gh`, exit 1 for
 * a word that is no pull request number, a second word, a config that
 * cannot be used, a branch that cannot be read, a detached HEAD and a
 * branch with no open pull request — and one of its own: exit 1 for a
 * number the repository has no pull request under, and a switch typed
 * with a value or `--show-held` with neither `--comments` nor `--body`,
 * both read before the number so neither reaches the provider. A checks read and a
 * comments read that failed are not refusals; see above.
 */
import type { LastTriage } from './last-triage.js';
import type { PrContext, PrSeams } from './pr-context.js';
import type { ChecksReading, ClosingIssue, PullRequestDetail } from '../../pr/index.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';
import type { BoardComment, BoardReviewComment } from '@open-tomato/rafa-board/board/board-comments';
import type { CommentEntry } from '@open-tomato/rafa-board/board/comment-gate';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { closedIssuesIn, createGhRunner, ghBoardTrust } from '@open-tomato/rafa-board';
import { readBoardComments, readBoardReviewComments, readBoardReviews } from '@open-tomato/rafa-board/board/board-comments';
import { commentAuthorLabel, gateBoardComments, SHOWN_INDENT } from '@open-tomato/rafa-board/board/comment-gate';
import { readIssueTemplateTexts } from '@open-tomato/rafa-board/board/hidden-text';
import { heldLine } from '@open-tomato/rafa-board/commands/issue/show';

import { formatRows } from '../../pr/index.js';

import { SEPARATOR } from './current.js';
import { PR_SHOW_DECLARATION } from './declarations.js';
import { readLastTriage } from './last-triage.js';
import {
  DEFAULT_PR_SEAMS,
  lineRefusal,
  onProvider,
  openPrContext,
  pickPullRequest,
  PR_USAGE,
  readBooleanFlag,
  readPullArgument,
} from './pr-context.js';
import { repoLabel } from './triage-trust.js';

/** The usage line this action's refusals name. */
const USAGE = PR_USAGE.show;

/** What a line under a section is indented by, as `formatRows` indents a check row. */
const INDENT = '   ';

/** How many characters of a commit sha a line names it by. */
const SHORT_SHA = 7;

/** The mark on a linked issue the body does not name; see the module note. */
export const NOT_IN_BODY = 'not named by the body';

/** The mark on an issue the body names by keyword that the provider does not link. */
export const KEYWORD_ONLY = 'keyword only, not linked';

/** The mark on a linked issue of another repository, which the body reading cannot place. */
export const OTHER_REPOSITORY = 'another repository';

/** The switch that reads the pull request's comments through the comment gate. */
export const COMMENTS_FLAG = 'comments';

/** The switch that prints the pull request's body through the comment gate. */
export const BODY_FLAG = 'body';

/** The switch that quotes each held text's raw words; refused without {@link COMMENTS_FLAG} or {@link BODY_FLAG}. */
export const SHOW_HELD_FLAG = 'show-held';

/** What the gate's first line of an entry opens with. */
const COMMENT_NOUN = 'comment by ';

/** What the body section's first line opens with in its place. */
const BODY_NOUN = 'body by ';

/** What an inline comment's location names in place of the line the diff no longer holds. */
export const OUTDATED = 'outdated';

/** The heading of the group of inline comments whose review was not read, before their count. */
export const ORPHAN_GROUP = 'inline comments of no read review';

/** The REST id a review's URL ends in, the id an inline comment names its review by. */
const REVIEW_URL_ID = /#pullrequestreview-(\d+)$/u;

/** The `owner/name` a GitHub pull request URL is under. */
const PULL_URL_REPOSITORY = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+\/?$/u;

/** Everything the report is rendered from: what was read, and what could not be. */
export interface PrShowReading {
  /** The pull request in full, which the report hangs off. */
  readonly detail: PullRequestDetail;
  /**
   * The issues the body closes by GitHub's keywords, read by
   * `closedIssuesIn` from `detail.body`, in the order written; see the
   * module note.
   */
  readonly bodyCloses: readonly number[];
  /** Its checks, or null when the provider could not be asked. */
  readonly checks: ChecksReading | null;
  /** What the checks read said when it failed, and null when it did not. */
  readonly checksProblem: string | null;
  /** The last triage comment, or null when there is none or none could be read. */
  readonly triage: LastTriage | null;
  /** What the comments read said when it failed, and null when it did not. */
  readonly triageProblem: string | null;
  /** Under `--body` only: the body's gated entry, or null for a body holding nothing but whitespace. */
  readonly body?: CommentEntry | null;
  /** Under `--comments` only: each comment's gated entry, oldest first, or null when they could not be read. */
  readonly comments?: readonly CommentEntry[] | null;
  /** Under `--comments` only: what the comment read said when it was refused, and null when it was not. */
  readonly commentsProblem?: string | null;
  /** Under `--comments` only: each review's gated entry, oldest first, or null when they could not be read. */
  readonly reviews?: readonly CommentEntry[] | null;
  /** Under `--comments` only: what the review read said when it was refused, and null when it was not. */
  readonly reviewsProblem?: string | null;
  /** Under `--comments` only: each inline review comment's gated entry, oldest first, or null when they could not be read. */
  readonly reviewComments?: readonly ReviewCommentEntry[] | null;
  /** Under `--comments` only: what the inline comment read said when it was refused, and null when it was not. */
  readonly reviewCommentsProblem?: string | null;
}

/** Where an inline review comment sits and the review it belongs to, as `readBoardReviewComments` read them. */
export type InlinePlace = Pick<BoardReviewComment, 'path' | 'line' | 'reviewId'>;

/** One inline review comment's gated entry, with where it sits and the REST id of its review; see the module note. */
export type ReviewCommentEntry = CommentEntry & InlinePlace;

/** How `pr show` reaches the provider, the branch and the comment read; see the module note. */
export interface PrShowSeams extends PrSeams {
  /** What the comment read and its trust lookups run `gh` through. A runner spawning `gh` at the project root when left out. */
  readonly gh?: GhRunner;
}

/** What json mode gives as the terminal result's `data`. */
export interface PrShowResult extends PrShowReading {
  /** The report text mode writes. */
  readonly text: string;
}

/** The `#n title` line, carrying the number alone when the title is blank. */
function headLine(detail: PullRequestDetail): string {
  const title = detail.title.trim();
  return title === ''
    ? `#${detail.number}`
    : `#${detail.number} ${title}`;
}

/** The author, marked as a bot where it is one: `dependabot[bot]` is. */
function authorWord(detail: PullRequestDetail): string {
  return detail.author.isBot
    ? `${detail.author.login} (bot)`
    : detail.author.login;
}

/** Whether it merges, with GitHub's own merge state beside it. */
function mergeWord(detail: PullRequestDetail): string {
  const status = detail.mergeStateStatus.trim();
  return status === ''
    ? detail.mergeable
    : `${detail.mergeable} (${status})`;
}

/** The state, the author, the branches and the mergeability, on one line. */
function factsLine(detail: PullRequestDetail): string {
  return [
    detail.state,
    authorWord(detail),
    `${detail.headRefName} → ${detail.baseRefName}`,
    mergeWord(detail),
  ].join(SEPARATOR);
}

/** The `owner/name` the pull request is under, or null when its URL names none. */
function repositoryOf(detail: PullRequestDetail): string | null {
  return PULL_URL_REPOSITORY.exec(detail.url.trim())?.[1] ?? null;
}

/** One linked issue, with its mark where the body reading disagrees. */
function linkedWord(issue: ClosingIssue, own: string | null, named: ReadonlySet<number>): string {
  if (own !== null && issue.repository !== own) {
    return `${issue.repository}#${issue.number} (${OTHER_REPOSITORY})`;
  }
  return named.has(issue.number)
    ? `#${issue.number}`
    : `#${issue.number} (${NOT_IN_BODY})`;
}

/** The `closes` line: every issue either reading names, marked where they disagree. */
function closesLine(reading: PrShowReading): string {
  const own = repositoryOf(reading.detail);
  const named = new Set(reading.bodyCloses);
  const linked = new Set(reading.detail.closes
    .filter((issue) => own === null || issue.repository === own)
    .map((issue) => issue.number));
  const words = [
    ...reading.detail.closes.map((issue) => linkedWord(issue, own, named)),
    ...[...named]
      .filter((number) => !linked.has(number))
      .map((number) => `#${number} (${KEYWORD_ONLY})`),
  ];
  return words.length === 0
    ? 'closes none'
    : `closes ${words.join(', ')}`;
}

/** The checks section: the verdict, then one line per check, or what kept it from being read. */
function checksLines(reading: PrShowReading): readonly string[] {
  if (reading.checks === null) {
    return [`checks could not be read${SEPARATOR}${reading.checksProblem ?? 'the provider gave no reason'}`];
  }
  return [`checks ${reading.checks.verdict}`, formatRows(reading.checks.rows)];
}

/** `simple` or `not simple`, and nothing when the block did not say. */
function simpleWord(simple: boolean | null): string | null {
  if (simple === null) return null;
  return simple
    ? 'simple'
    : 'not simple';
}

/** How many resolve attempts have been spent, and nothing when none have. */
function attemptWord(attempts: number | null): string | null {
  if (attempts === null || attempts === 0) return null;
  return attempts === 1
    ? 'after 1 attempt'
    : `after ${attempts} attempts`;
}

/** When it was assessed, falling back to when the comment last moved. */
function whenWord(at: string | null, updatedAt: string): string {
  return at === null
    ? `commented ${updatedAt}`
    : `assessed ${at}`;
}

/** Which head it was made against, and whether the pull request is still on it. */
function headWord(head: string | null, headRefOid: string): string | null {
  if (head === null) return null;
  if (head === headRefOid) return 'against this head';
  return `against head ${head.slice(0, SHORT_SHA)}, where the head is now ${headRefOid.slice(0, SHORT_SHA)}`;
}

/** The triage section for a comment that was found: its line, its link, and what did not read. */
function foundTriageLines(triage: LastTriage, headRefOid: string): readonly string[] {
  const block = triage.block;
  const words = [
    `triage ${block?.class ?? 'unreadable'}`,
    simpleWord(block?.simple ?? null),
    attemptWord(block?.attempts ?? null),
    whenWord(block?.at ?? null, triage.updatedAt),
    headWord(block?.head ?? null, headRefOid),
  ].filter((word): word is string => word !== null);
  return [
    words.join(SEPARATOR),
    `${INDENT}${triage.url}${SEPARATOR}by ${triage.author}`,
    ...triage.problems.map((problem) => `${INDENT}${problem}`),
  ];
}

/** The triage section: the last triage, what kept it from being read, or that there is none. */
function triageLines(reading: PrShowReading): readonly string[] {
  if (reading.triageProblem !== null) {
    return [`triage could not be read${SEPARATOR}${reading.triageProblem}`];
  }
  if (reading.triage === null) {
    return [`triage none${SEPARATOR}run rafa pr triage to assess this pull request`];
  }
  return foundTriageLines(reading.triage, reading.detail.headRefOid);
}

/** What a gated section is called: the comments, or the reviews. */
export type GatedSection = 'comments' | 'reviews';

/** The lines of one gated entry: its own, then a shown one's `Held:` line when its filter held anything. */
function entryLines(entry: CommentEntry): readonly string[] {
  return [
    ...entry.lines,
    ...entry.verdict === 'shown'
      ? heldLine(entry.held).map((held) => `${SHOWN_INDENT}${held}`)
      : [],
  ];
}

/**
 * The comments section, or under `section` the reviews section: its
 * count or `none`, then each entry after a blank line with a shown
 * one's `Held:` line, or what kept them from being read; see the module note.
 */
export function commentsLines(
  comments: readonly CommentEntry[] | null,
  problem: string | null,
  section: GatedSection = 'comments',
): readonly string[] {
  if (comments === null) {
    const read = section === 'comments'
      ? 'comment'
      : 'review';
    return [`${section} could not be read${SEPARATOR}${problem ?? `the ${read} read gave no reason`}`];
  }
  const entries = comments.flatMap((entry) => ['', ...entryLines(entry)]);
  return [`${section} ${comments.length === 0
    ? 'none'
    : String(comments.length)}`, ...entries];
}

/** Where an inline comment sits: `<path>:<line>`, or `<path>:outdated` where the diff no longer holds its line. */
export function inlineLocation(comment: Pick<ReviewCommentEntry, 'path' | 'line'>): string {
  return `${comment.path}:${comment.line === null
    ? OUTDATED
    : String(comment.line)}`;
}

/** The lines of one inline comment, indented under its review, its first line opening with where it sits. */
function inlineLines(comment: ReviewCommentEntry): readonly string[] {
  return entryLines(comment).map((line, index) => {
    if (index === 0) return `${SHOWN_INDENT}${inlineLocation(comment)}${SEPARATOR}${line}`;
    return line === ''
      ? ''
      : `${SHOWN_INDENT}${line}`;
  });
}

/** The REST id a review's URL ends in (`#pullrequestreview-<id>`), which an inline comment names its review by, or null. */
function reviewRestId(review: CommentEntry): number | null {
  const id = REVIEW_URL_ID.exec(review.url.trim())?.[1];
  return id === undefined
    ? null
    : Number(id);
}

/**
 * The reviews section: {@link commentsLines}' with each review's inline
 * comments under it, those of no review read in a trailing group, and
 * a refused inline read named at its end; see the module note.
 */
export function reviewsLines(
  reviews: readonly CommentEntry[] | null,
  problem: string | null,
  inline: readonly ReviewCommentEntry[] | null = [],
  inlineProblem: string | null = null,
): readonly string[] {
  const ids = new Set((reviews ?? []).map(reviewRestId).filter((id): id is number => id !== null));
  const placed = (inline ?? []).filter((comment) => comment.reviewId !== null && ids.has(comment.reviewId));
  const unplaced = (inline ?? []).filter((comment) => !placed.includes(comment));
  const head = reviews === null
    ? commentsLines(null, problem, 'reviews')
    : [
      `reviews ${reviews.length === 0
        ? 'none'
        : String(reviews.length)}`,
      ...reviews.flatMap((review) => {
        const id = reviewRestId(review);
        const own = placed.filter((comment) => id !== null && comment.reviewId === id);
        return ['', ...entryLines(review), ...own.flatMap(inlineLines)];
      }),
    ];
  const orphans = unplaced.length === 0
    ? []
    : ['', `${ORPHAN_GROUP} ${String(unplaced.length)}`, ...unplaced.flatMap(inlineLines)];
  const refused = inline === null
    ? ['', `inline comments could not be read${SEPARATOR}${inlineProblem ?? 'the inline comment read gave no reason'}`]
    : [];
  return [...head, ...orphans, ...refused];
}

/**
 * The body section: `body none` for an empty body, else the gated
 * entry's lines, a shown one followed by its `Held:` line when its
 * filter held anything; see the module note.
 */
export function bodyLines(body: CommentEntry | null): readonly string[] {
  if (body === null) return ['body none'];
  const held = body.verdict === 'shown'
    ? heldLine(body.held).map((line) => `${SHOWN_INDENT}${line}`)
    : [];
  return [...body.lines, ...held];
}

/**
 * The whole report for a reading: the pull request, its body when the
 * reading carries it, its checks, its last triage and, when the reading
 * carries them, its comments and reviews, one section each, blank line
 * between. Pure and total; see the module note.
 */
export function renderShow(reading: PrShowReading): string {
  const url = reading.detail.url.trim();
  const head = [
    headLine(reading.detail),
    factsLine(reading.detail),
    ...url === ''
      ? []
      : [url],
    closesLine(reading),
  ];
  return [
    head.join('\n'),
    ...reading.body === undefined
      ? []
      : [bodyLines(reading.body).join('\n')],
    checksLines(reading).join('\n'),
    triageLines(reading).join('\n'),
    ...reading.comments === undefined
      ? []
      : [commentsLines(reading.comments, reading.commentsProblem ?? null).join('\n')],
    ...reading.reviews === undefined
      ? []
      : [reviewsLines(
        reading.reviews,
        reading.reviewsProblem ?? null,
        reading.reviewComments === undefined
          ? []
          : reading.reviewComments,
        reading.reviewCommentsProblem ?? null,
      ).join('\n')],
  ].join('\n\n');
}

/** What a degradable read answered, or what the provider said when it failed. */
interface Probe<T> {
  readonly value: T | null;
  readonly problem: string | null;
}

/** Runs a read that is allowed to fail, answering what the provider said when it does. */
async function probe<T>(call: () => Promise<T>): Promise<Probe<T>> {
  try {
    return { value: await call(), problem: null };
  } catch (error) {
    return { value: null, problem: messageOf(error) };
  }
}

/** What a line asks of `show` beyond the number: the body and comment switches; see the module note. */
export interface PrShowSwitches {
  /** `--body`: print the body through the comment gate. */
  readonly body: boolean;
  /** `--comments`: read the comments through the comment gate. */
  readonly comments: boolean;
  /** `--show-held`: quote each held text's raw words under its stub. */
  readonly showHeld: boolean;
}

/** The three switches, refusing `--show-held` with neither `--comments` nor `--body` with exit code 1; see the module note. */
export function readShowSwitches(flags: RafaContext['flags']): PrShowSwitches {
  const body = readBooleanFlag(flags, BODY_FLAG, USAGE);
  const comments = readBooleanFlag(flags, COMMENTS_FLAG, USAGE);
  const showHeld = readBooleanFlag(flags, SHOW_HELD_FLAG, USAGE);
  if (showHeld && !comments && !body) {
    throw lineRefusal(
      `--${SHOW_HELD_FLAG} quotes held comments and bodies, so it needs --${COMMENTS_FLAG} or --${BODY_FLAG}`,
      USAGE,
    );
  }
  return { body, comments, showHeld };
}

/** The body of `detail` as the gate reads a comment, or null when it holds nothing but whitespace. */
function bodyComment(detail: PullRequestDetail): BoardComment | null {
  if (detail.body.trim() === '') return null;
  return {
    id: `pull-request-${detail.number}-body`,
    author: detail.author.login,
    authorAssociation: '',
    body: detail.body,
    isMinimized: false,
    minimizedReason: null,
    createdAt: detail.updatedAt,
    url: detail.url,
  };
}

/** The gate's entry for the body, its lines read as the body's: `body by` where the gate wrote `comment by`. */
function asBodyEntry(entry: CommentEntry): CommentEntry {
  const [first = '', ...rest] = entry.lines;
  const opening = entry.verdict === 'shown'
    ? `${BODY_NOUN}${commentAuthorLabel(entry.author)}:`
    : first.replace(COMMENT_NOUN, BODY_NOUN);
  return { ...entry, lines: [opening, ...rest] };
}

/** What the gated reads answer: the body under `--body`, the comments, reviews and inline comments under `--comments`. */
type GatedReading = Pick<
  PrShowReading,
  'body' | 'comments' | 'commentsProblem' | 'reviews' | 'reviewsProblem' | 'reviewComments' | 'reviewCommentsProblem'
>;

/** What one of the `--comments` reads answered: its texts, or null and why it was refused. */
interface ReadPart<T extends BoardComment> {
  readonly read: readonly T[] | null;
  readonly problem: string | null;
}

/** The three `--comments` reads of pull request `number`, each refused alone; see the module note. */
async function readCommentParts(gh: GhRunner, number: number): Promise<{
  readonly comments: ReadPart<BoardComment>;
  readonly reviews: ReadPart<BoardComment>;
  readonly inline: ReadPart<BoardReviewComment>;
}> {
  const comments = await readBoardComments({ gh }, number);
  const reviews = await readBoardReviews({ gh }, number);
  const inline = await readBoardReviewComments({ gh }, number);
  return {
    comments: comments.ok
      ? { read: comments.comments, problem: null }
      : { read: null, problem: comments.detail },
    reviews: reviews.ok
      ? { read: reviews.reviews, problem: null }
      : { read: null, problem: reviews.detail },
    inline: inline.ok
      ? { read: inline.comments, problem: null }
      : { read: null, problem: inline.detail },
  };
}

/** The gate's entries for `inline`, each with where its comment sits and the review it belongs to. */
function withPlaces(entries: readonly CommentEntry[], inline: readonly BoardReviewComment[]): readonly ReviewCommentEntry[] {
  return entries.map((entry, index) => {
    const comment = inline[index];
    return {
      ...entry,
      path: comment?.path ?? '',
      line: comment?.line ?? null,
      reviewId: comment?.reviewId ?? null,
    };
  });
}

/**
 * The body, comments, reviews and inline review comments of pull
 * request `detail` the switches ask for, gated in one call, or what
 * refused each read; see the module note.
 */
async function readGated(
  pr: PrContext,
  seams: PrShowSeams,
  detail: PullRequestDetail,
  switches: PrShowSwitches,
): Promise<GatedReading> {
  if (!switches.body && !switches.comments) return {};
  const root = pr.project.root;
  const gh = seams.gh ?? createGhRunner({ cwd: root });
  const body = switches.body
    ? bodyComment(detail)
    : null;
  const parts = switches.comments
    ? await readCommentParts(gh, detail.number)
    : null;
  const commentsRead = parts?.comments.read ?? [];
  const reviewsRead = parts?.reviews.read ?? [];
  const inlineRead = parts?.inline.read ?? [];
  const read = [
    ...body === null
      ? []
      : [body],
    ...commentsRead,
    ...reviewsRead,
    ...inlineRead,
  ];
  const trust = ghBoardTrust({ gh, trustedAuthors: pr.trustedAuthors, repo: repoLabel(detail.url, null) });
  const filter = { lists: pr.linkHosts, templateTexts: await readIssueTemplateTexts(root) };
  const entries = read.length === 0
    ? []
    : await gateBoardComments(read, { trust, filter, showHeld: switches.showHeld });
  const offset = body === null
    ? 0
    : 1;
  const reviewsFrom = offset + commentsRead.length;
  const inlineFrom = reviewsFrom + reviewsRead.length;
  const bodyEntry = body === null || entries[0] === undefined
    ? null
    : asBodyEntry(entries[0]);
  return {
    ...switches.body
      ? { body: bodyEntry }
      : {},
    ...parts === null
      ? {}
      : {
        comments: parts.comments.read === null
          ? null
          : entries.slice(offset, reviewsFrom),
        commentsProblem: parts.comments.problem,
        reviews: parts.reviews.read === null
          ? null
          : entries.slice(reviewsFrom, inlineFrom),
        reviewsProblem: parts.reviews.problem,
        reviewComments: parts.inline.read === null
          ? null
          : withPlaces(entries.slice(inlineFrom), inlineRead),
        reviewCommentsProblem: parts.inline.problem,
      },
  };
}

/** Reads one pull request, its checks, its last triage and, asked, its body and its comments; see the module note. */
export async function readShow(context: RafaContext, seams: PrShowSeams): Promise<PrShowResult> {
  const switches = readShowSwitches(context.flags);
  const asked = readPullArgument(context.args, USAGE);
  const pr = await openPrContext(context, seams);
  const pick = await pickPullRequest(pr, asked, USAGE);
  const detail = await onProvider(`read pull request #${pick.number}`, () => pr.pulls.get(pick.number));
  if (detail === null) {
    throw lineRefusal(`No pull request #${pick.number} in the repository at ${pr.project.root}`, USAGE);
  }
  const checks = await probe(() => pr.pulls.checks(pick.number));
  const comments = await probe(() => pr.pulls.comments(pick.number));
  const reading: PrShowReading = {
    detail,
    bodyCloses: closedIssuesIn(detail.body),
    checks: checks.value,
    checksProblem: checks.problem,
    triage: comments.value === null
      ? null
      : readLastTriage(comments.value),
    triageProblem: comments.problem,
    ...await readGated(pr, seams, detail, switches),
  };
  return { ...reading, text: renderShow(reading) };
}

/** The command, reaching the provider and the branch through `seams`; see the module note. */
export function createPrShowCommand(seams: PrShowSeams = DEFAULT_PR_SEAMS): RafaCommand {
  const command: RafaCommand = {
    ...PR_SHOW_DECLARATION,
    run: async (context) => {
      const shown = await readShow(context, seams);
      if (context.outputMode === 'json') {
        context.output.result(shown);
        return;
      }
      context.output.info(shown.text);
    },
  };
  return Object.freeze(command);
}

const command: RafaCommand = createPrShowCommand();
export default command;
