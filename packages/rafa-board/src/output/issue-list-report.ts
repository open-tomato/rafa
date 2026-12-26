/**
 * The report of `rafa issue list`: the lines a person reads for what the
 * command answered, one function over its three listings.
 *
 * The rows come from `issue-list-rows.ts`, which answers strings. A title
 * may hold a line break, and a `Line` is one row in which `line` folds a
 * break to a space, so each row is split on `\n` first and every piece is
 * a line of its own.
 *
 * `../commands/issue/list.ts` takes this report, so only types are read
 * from it here: a value would close a cycle.
 */
import type { BoardIssueState } from '../board/roadmap-board.js';
import type { MemberBlockers } from '../board/roadmap-epic-rows.js';
import type { UpstreamIssueListResult } from '../commands/issue/list-upstream.js';
import type { IssueListResult, RoadmapListResult } from '../commands/issue/list.js';
import type { TableStyle } from '../commands/issue/roadmap-table.js';
import type { ReportView } from '@open-tomato/rafa/core/command';
import type { Line } from '@open-tomato/rafa/ports';

import { line } from '@open-tomato/rafa/core/output';

import { renderBugList, renderIssueList, renderRoadmapList, renderUpstreamList } from './issue-list-rows.js';

/** What `rafa issue list` answers with: the tracker's issues, the Roadmap's rows or an upstream's issues. */
export type IssueListAnswer = IssueListResult | RoadmapListResult | UpstreamIssueListResult;

/** What the words of a listing need beside its result; `kind` names which listing it is. */
export type IssueListFacts =
  | {
    /** The tracker's issues, or an upstream's. */
    readonly kind: 'issues';
    /** The template a bug's title is read back with, which lists the issues in a bug's columns; null for the plain rows. */
    readonly bugTemplate: string | null;
    /** The upstream the issues were read from, `owner/name`, which the head names; null for the project's own tracker. */
    readonly upstream: string | null;
  }
  | {
    /** The Roadmap's rows. */
    readonly kind: 'roadmap';
    /** `--full`: each epic's members under it. */
    readonly full: boolean;
    /** `--labels` and `--texts`. */
    readonly style: TableStyle;
    /** Each issue's state on the board listing, for the blockers of a member. */
    readonly states: ReadonlyMap<number, BoardIssueState>;
    /** A member's blockers as the relationships port read them; left out when the reading has none. */
    readonly memberBlockers?: MemberBlockers;
  };

/** The rows of a listing as strings, one of which may hold a line break. */
function rowsOf(result: IssueListAnswer, { facts, width }: ReportView<IssueListFacts>): readonly string[] {
  if (facts.kind === 'roadmap' && 'roadmap' in result) {
    return renderRoadmapList(result, width, facts.full, facts.style, facts.states, facts.memberBlockers);
  }
  if (facts.kind === 'issues' && 'issues' in result) {
    const { issues, tracker } = result;
    const rows = facts.bugTemplate === null
      ? renderIssueList(tracker.kind, issues)
      : renderBugList(tracker.kind, issues, facts.bugTemplate);
    return facts.upstream === null
      ? rows
      : renderUpstreamList(rows, facts.upstream);
  }
  throw new Error(`The facts of an issue list are of kind "${facts.kind}", and its result is the other listing's`);
}

/**
 * The lines text mode prints for what `rafa issue list` answered, top to
 * bottom. Only the Roadmap's table is fitted to `view.width`.
 *
 * @param result - What the command answered.
 * @param view - The width to draw in, and the facts of the same listing.
 * @returns One line per printed row, a row holding a line break as several.
 * @throws When `view.facts` are those of the other kind of listing.
 */
export function issueListReport(result: IssueListAnswer, view: ReportView<IssueListFacts>): readonly Line[] {
  return rowsOf(result, view)
    .flatMap((row) => row.split('\n'))
    .map((row) => line(row));
}
