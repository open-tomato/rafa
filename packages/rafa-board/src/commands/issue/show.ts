/**
 * `rafa issue show <id>`: one issue on the tracker the chain lands on,
 * as its `get` answers it.
 *
 * ## What is read
 *
 * The line first: exactly one argument, the id. Then the tracker, through
 * the chain (`issue-tracker.ts`), and its `get` for the ref the id names
 * there. The id is the adapter's to check, and on a degraded chain it
 * names an issue on the tracker fallen back to; the module note of
 * `issue-tracker.ts` says why.
 *
 * ## What it writes
 *
 * In text mode, {@link renderIssue}'s lines: the tracker, the id, the URL
 * when the tracker gives one, the title, state, type and module, the
 * priority, `needs-triage` while the port holds none, the project and
 * the blocking issues when there are any, then the label lines, then
 * the `Held:` line when the filter held or stripped anything, then a
 * blank line and the body line by line when it holds more than
 * whitespace. The port carries no comments, so they are shown only under
 * `--comments` (below). In json mode the terminal result's `data` is an
 * {@link IssueShowResult}: the tracker, the issue, whose `labels` is
 * always there and whose `body` is the filtered one, the filter's report
 * as `held`, empty or not, and under `--comments` the `comments`.
 *
 * ## Comments
 *
 * `--comments` reads the issue's comments with
 * `board/board-comments.ts`'s `readBoardComments` over the same `gh`
 * runner the tracker was made with, and hands them to
 * `board/comment-gate.ts`'s `gateBoardComments`, the trust read through
 * `ghBoardTrust` over `trust.authors` and the body's own filter options.
 * A comment is printed only when it is not minimized and its author
 * passes the trust reading, its text filtered; every other one is its
 * gate's stub line. `--show-held` hands the gate `showHeld`, so each
 * held comment's raw text follows its stub with every line prefixed
 * `> `; it is refused, exit code 1, without `--comments`.
 *
 * Text mode writes, after the body, a blank line and `Comments:` with
 * their count, or `none`, then a blank line and each entry's lines,
 * oldest first; a shown comment whose filter held anything is followed
 * by its {@link heldLine} indented as its text is. Json mode gives each
 * entry as the gate answered it, as `comments`.
 *
 * Only the `github` tracker carries comments here. The `local` tracker
 * holds none, so `--comments` on it reads nothing, writes
 * `Comments: none` and gives an empty `comments`. Any other kind is
 * refused with exit code 1, and so is a comment read the comment module
 * refused: a thread printed with a hole in it would read as whole.
 * Neither switch starts a session.
 *
 * ## The body is filtered
 *
 * What `show` prints is read by people and by agents alike, so the body
 * goes through the read-time filter, `board/board-text.ts`'s
 * `filterBoardText`, in both modes before it is written: every hidden
 * shape stripped and every link to a host on no `trust.linkHosts` list
 * replaced with its held marker. The lists are the ones the config the
 * chain was resolved from holds, and the HTML comments found verbatim in
 * the project's `.github/ISSUE_TEMPLATE/` files are kept. The port
 * carries no author, so no author gate runs first: every body is
 * filtered, whoever wrote it. The title and the labels are printed as
 * read.
 *
 * When the report is not empty, text mode writes one line after the
 * label lines, {@link heldLine}'s: `Held: ` and then, joined by `; `,
 * `hosts ` with each held host joined by `, ` when any link was held,
 * and `stripped ` with each shape the scan found and its count, such as
 * `zero-width 3`, joined by `, `, when any was. An empty report writes
 * no line, so a body with nothing to hold prints as it did before the
 * filter.
 *
 * ## Labels
 *
 * They come from the issue `get` answers, so reading them costs no call
 * beyond the one read: the `github` adapter keeps the labels of its one
 * `gh issue view`. Three lines, each `none` when it holds no label:
 * `Labels:` every label in the tracker's order, `Stage:` the `spec:*`
 * and `rafa:*` ones, and `Epic:` the `epic:*` ones, each written whole
 * and joined by `, `. A tracker holding no labels, such as `local`,
 * answers none, so its issue shows three `none` lines and json mode an
 * empty `labels`. They follow the lines written before them, so a
 * reader of those lines reads the same text up to them.
 *
 * ## Refusals
 *
 * Exit code 1, as `issue-tracker.ts` words them: no id or more than one,
 * a switch typed with a value, `--show-held` without `--comments`, a
 * config refused, a chain landing nowhere, and a `get` that rejects,
 * such as one for an id no issue holds.
 */
import type { IssueSeams, IssueTrackerData } from './issue-tracker.js';
import type { BoardTextOptions, BoardTextReport } from '../../board/board-text.js';
import type { CommentEntry } from '../../board/comment-gate.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { RafaConfig } from '@open-tomato/rafa/core/config';
import type { Issue, Tracker, TrackerKind } from '@open-tomato/rafa/ports';

import { expectOneArgument, readSwitch } from '@open-tomato/rafa/commands/plan/plan-files';
import { CommandExit } from '@open-tomato/rafa/core/command';
import { createGitRunner } from '@open-tomato/rafa/core/git';

import { createGhRunner } from '../../adapters/tracker/github.js';
import { readBoardComments } from '../../board/board-comments.js';
import { boardTextReportIsEmpty, filterBoardText } from '../../board/board-text.js';
import { gateBoardComments, SHOWN_INDENT } from '../../board/comment-gate.js';
import { HIDDEN_SHAPES, readIssueTemplateTexts } from '../../board/hidden-text.js';
import { linkHostListsOf } from '../../board/link-hosts.js';
import { boardRepoLabel } from '../../board/plan-spec.js';
import { ghBoardTrust } from '../../board/trust.js';

import { ISSUE_SHOW_DECLARATION } from './declarations.js';
import {
  DEFAULT_ISSUE_SEAMS,
  issueProject,
  issueRef,
  lineRefusal,
  onTracker,
  resolveIssueTracker,
  urlLines,
} from './issue-tracker.js';

/** The usage line a refusal names. */
const USAGE = 'rafa issue show <id>';

/** The switch that reads the issue's comments through the comment gate. */
export const COMMENTS_FLAG = 'comments';

/** The switch that quotes each held comment's raw text; refused without {@link COMMENTS_FLAG}. */
export const SHOW_HELD_FLAG = 'show-held';

/** What a switch typed with a value is told. */
const SWITCH_HINT = `Type it bare: ${USAGE} [--${COMMENTS_FLAG} [--${SHOW_HELD_FLAG}]]`;

/** What the `Comments:` line writes for an issue with none, or a tracker holding none. */
const NO_COMMENTS = 'none';

/** What text mode writes for a priority the port holds none of. */
const NO_PRIORITY = 'needs-triage';

/** What a label line writes when it holds no label. */
const NO_LABELS = 'none';

/** The prefixes of the labels the `Stage:` line holds. */
const STAGE_PREFIXES: readonly string[] = ['spec:', 'rafa:'];

/** The prefix of the labels the `Epic:` line holds. */
const EPIC_PREFIX = 'epic:';

/** An issue as `show` gives it: its labels always there, empty for none. */
export type ShownIssue = Issue & { readonly labels: readonly string[] };

/** What json mode gives as the terminal result's `data`. */
export interface IssueShowResult {
  readonly tracker: IssueTrackerData;
  /** The issue, its body as the read-time filter answers it. */
  readonly issue: ShownIssue;
  /** What the filter held and stripped from the body; see the module note. */
  readonly held: BoardTextReport;
  /** Under `--comments` only: each comment's gated entry, oldest first, empty on `local`. */
  readonly comments?: readonly CommentEntry[];
}

/** One label line: its name, then `labels` joined, or `none`. */
function labelLine(name: string, labels: readonly string[]): string {
  return `${name}: ${labels.length === 0
    ? NO_LABELS
    : labels.join(', ')}`;
}

/** The `Labels:`, `Stage:` and `Epic:` lines of `labels`; see the module note. */
export function labelLines(labels: readonly string[]): string[] {
  return [
    labelLine('Labels', labels),
    labelLine('Stage', labels.filter((label) => STAGE_PREFIXES.some((prefix) => label.startsWith(prefix)))),
    labelLine('Epic', labels.filter((label) => label.startsWith(EPIC_PREFIX))),
  ];
}

/**
 * The `Held:` line for `report`, or no line for an empty one; see the
 * module note.
 */
export function heldLine(report: BoardTextReport): string[] {
  if (boardTextReportIsEmpty(report)) {
    return [];
  }
  const stripped = HIDDEN_SHAPES
    .filter((shape) => report.stripped[shape] > 0)
    .map((shape) => `${shape} ${report.stripped[shape]}`);
  const parts = [
    ...report.heldHosts.length === 0
      ? []
      : [`hosts ${report.heldHosts.join(', ')}`],
    ...stripped.length === 0
      ? []
      : [`stripped ${stripped.join(', ')}`],
  ];
  return [`Held: ${parts.join('; ')}`];
}

/**
 * The lines text mode writes for an issue, with the `Held:` line of
 * `held` when one is given; see the module note.
 */
export function renderIssue(kind: TrackerKind, issue: Issue, held?: BoardTextReport): string[] {
  const project = issue.project === null
    ? []
    : [`Project: ${issue.project}`];
  const blockedBy = issue.blockedBy.length === 0
    ? []
    : [`Blocked by: ${issue.blockedBy.join(', ')}`];
  const body = issue.body.trim() === ''
    ? []
    : ['', ...issue.body.replace(/\n+$/, '').split('\n')];
  return [
    `Tracker: ${kind}`,
    `Issue: ${issue.ref.externalId}`,
    ...urlLines(issue.ref),
    `Title: ${issue.title}`,
    `State: ${issue.state}`,
    `Type: ${issue.type}`,
    `Module: ${issue.module}`,
    `Priority: ${issue.priority ?? NO_PRIORITY}`,
    ...project,
    ...blockedBy,
    ...labelLines(issue.labels ?? []),
    ...held === undefined
      ? []
      : heldLine(held),
    ...body,
  ];
}

/** What a line asks of `show` beyond the id: the two comment switches; see the module note. */
export interface IssueShowLine {
  readonly id: string;
  /** `--comments`: read the issue's comments through the comment gate. */
  readonly comments: boolean;
  /** `--show-held`: quote each held comment's raw text under its stub. */
  readonly showHeld: boolean;
}

/**
 * The line `show` was handed: one id and the two switches, refusing
 * `--show-held` without `--comments` with exit code 1; see the module
 * note.
 */
export function readIssueShowLine(context: Pick<RafaContext, 'args' | 'flags'>): IssueShowLine {
  const id = expectOneArgument(context.args, USAGE);
  const comments = readSwitch(COMMENTS_FLAG, context.flags[COMMENTS_FLAG], SWITCH_HINT);
  const showHeld = readSwitch(SHOW_HELD_FLAG, context.flags[SHOW_HELD_FLAG], SWITCH_HINT);
  if (showHeld && !comments) {
    throw lineRefusal(`--${SHOW_HELD_FLAG} quotes held comments, so it needs --${COMMENTS_FLAG}`, USAGE);
  }
  return { id, comments, showHeld };
}

/**
 * The gated comments of issue `id` on `tracker`: none on `local`, which
 * holds no comments, the comment read and the gate on `github`, and a
 * refusal with exit code 1 on any other kind or for a read the comment
 * module refused; see the module note.
 */
async function readIssueComments(
  context: RafaContext,
  seams: IssueSeams,
  request: { readonly tracker: Tracker; readonly config: RafaConfig; readonly id: string; readonly line: IssueShowLine },
  filter: BoardTextOptions,
): Promise<readonly CommentEntry[]> {
  const { tracker, config, id, line } = request;
  if (tracker.kind === 'local') return [];
  if (tracker.kind !== 'github') {
    throw new CommandExit(1, `❌ --${COMMENTS_FLAG} reads GitHub comments, and the chain landed on the ${tracker.kind} tracker`);
  }
  const root = issueProject(context).root;
  const gh = seams.gh ?? createGhRunner({ cwd: root });
  const reading = await readBoardComments({ gh }, Number(id));
  if (!reading.ok) throw new CommandExit(1, `❌ Could not read the comments of github issue ${id}: ${reading.detail}`);
  const trust = ghBoardTrust({
    gh,
    trustedAuthors: config.trustAuthors,
    repo: boardRepoLabel(seams.git ?? createGitRunner(root)),
  });
  return gateBoardComments(reading.comments, { trust, filter, showHeld: line.showHeld });
}

/** Reads the issue a line names; see the module note. */
export async function showIssue(context: RafaContext, seams: IssueSeams): Promise<IssueShowResult> {
  const line = readIssueShowLine(context);
  const { id } = line;
  const { tracker, data, config } = await resolveIssueTracker(context, seams);
  const issue = await onTracker(tracker, `read issue ${id}`, () => tracker.get(issueRef(tracker, id)));
  const filter: BoardTextOptions = {
    lists: linkHostListsOf(config),
    templateTexts: await readIssueTemplateTexts(issueProject(context).root),
  };
  const filtered = filterBoardText(issue.body, filter);
  const shown: IssueShowResult = {
    tracker: data,
    issue: { ...issue, body: filtered.text, labels: issue.labels ?? [] },
    held: filtered.report,
  };
  return line.comments
    ? { ...shown, comments: await readIssueComments(context, seams, { tracker, config, id, line }, filter) }
    : shown;
}

/**
 * The lines text mode writes after the body for `comments`: a blank
 * line, `Comments:` with their count or `none`, then each entry after a
 * blank line, a shown one followed by its indented `Held:` line when its
 * filter held anything; see the module note.
 */
export function renderComments(comments: readonly CommentEntry[]): string[] {
  const entries = comments.flatMap((entry) => [
    '',
    ...entry.lines,
    ...entry.verdict === 'shown'
      ? heldLine(entry.held).map((held) => `${SHOWN_INDENT}${held}`)
      : [],
  ]);
  return ['', `Comments: ${comments.length === 0
    ? NO_COMMENTS
    : String(comments.length)}`, ...entries];
}

/** The command, resolving the chain with `seams`; see the module note. */
export function createIssueShowCommand(seams: IssueSeams = DEFAULT_ISSUE_SEAMS): RafaCommand {
  const command: RafaCommand = {
    ...ISSUE_SHOW_DECLARATION,
    run: async (context) => {
      const shown = await showIssue(context, seams);
      if (context.outputMode === 'json') {
        context.output.result(shown);
        return;
      }
      const comments = shown.comments === undefined
        ? []
        : renderComments(shown.comments);
      for (const line of [...renderIssue(shown.tracker.kind, shown.issue, shown.held), ...comments]) context.output.info(line);
    },
  };
  return Object.freeze(command);
}

const command: RafaCommand = createIssueShowCommand();
export default command;
