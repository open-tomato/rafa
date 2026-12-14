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
 * whitespace. The port carries no comments, so none is shown. In json
 * mode the terminal result's `data` is an {@link IssueShowResult}: the
 * tracker, the issue, whose `labels` is always there and whose `body` is
 * the filtered one, and the filter's report as `held`, empty or not.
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
 * a config refused, a chain landing nowhere, and a `get` that rejects,
 * such as one for an id no issue holds.
 */
import type { IssueSeams, IssueTrackerData } from './issue-tracker.js';
import type { BoardTextReport } from '../../board/board-text.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { Issue, TrackerKind } from '@open-tomato/rafa/ports';

import { expectOneArgument } from '@open-tomato/rafa/commands/plan/plan-files';

import { boardTextReportIsEmpty, filterBoardText } from '../../board/board-text.js';
import { HIDDEN_SHAPES, readIssueTemplateTexts } from '../../board/hidden-text.js';
import { linkHostListsOf } from '../../board/link-hosts.js';

import { ISSUE_SHOW_DECLARATION } from './declarations.js';
import {
  DEFAULT_ISSUE_SEAMS,
  issueProject,
  issueRef,
  onTracker,
  resolveIssueTracker,
  urlLines,
} from './issue-tracker.js';

/** The usage line a refusal names. */
const USAGE = 'rafa issue show <id>';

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

/** Reads the issue a line names; see the module note. */
export async function showIssue(context: RafaContext, seams: IssueSeams): Promise<IssueShowResult> {
  const id = expectOneArgument(context.args, USAGE);
  const { tracker, data, config } = await resolveIssueTracker(context, seams);
  const issue = await onTracker(tracker, `read issue ${id}`, () => tracker.get(issueRef(tracker, id)));
  const filtered = filterBoardText(issue.body, {
    lists: linkHostListsOf(config),
    templateTexts: await readIssueTemplateTexts(issueProject(context).root),
  });
  return {
    tracker: data,
    issue: { ...issue, body: filtered.text, labels: issue.labels ?? [] },
    held: filtered.report,
  };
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
      for (const line of renderIssue(shown.tracker.kind, shown.issue, shown.held)) context.output.info(line);
    },
  };
  return Object.freeze(command);
}

const command: RafaCommand = createIssueShowCommand();
export default command;
