/**
 * The report of `rafa issue list`: the lines a person reads for what the
 * command answered, one function over its three listings.
 *
 * An issue's id and its title are marked, so an output that draws can
 * colour them; the words are those of `issue-list-rows.ts` to the letter.
 * The rows of a tracker's issues, or of an upstream's, come already marked
 * from `issue-list-parts.ts`.
 *
 * ## The Roadmap's rows
 *
 * The Roadmap and epic tables answer strings, so the marks are found in
 * them ({@link readRow}). A row that opens with `#<n>` and a column gap, `n`
 * being an issue of the result, and ends in that issue's title, whole or
 * cut to a `…`, has both marked. Where the table printed no title, only the
 * id is. Any other row is left as it is: a heading, a legend, a member's
 * blockers, or a row that cannot be read.
 *
 * ## A line break
 *
 * A title may hold a line break, and a `Line` is one row in which `line`
 * folds a break to a space. So each row is marked whole, then split on
 * `\n`, and every piece is a line of its own.
 *
 * `../commands/issue/list.ts` takes this report, so only types are read
 * from it here: a value would close a cycle.
 */
import type { RowParts } from './issue-list-parts.js';
import type { BoardIssueState } from '../board/roadmap-board.js';
import type { MemberBlockers } from '../board/roadmap-epic-rows.js';
import type { UpstreamIssueListResult } from '../commands/issue/list-upstream.js';
import type { IssueListResult, RoadmapListResult } from '../commands/issue/list.js';
import type { TableStyle } from '../commands/issue/roadmap-table.js';
import type { ReportView } from '@open-tomato/rafa/core/command';
import type { IssueType, Line } from '@open-tomato/rafa/ports';

import { line, marked } from '@open-tomato/rafa/core/output';

import { COLUMN_GAP, EMPTY_CELL } from '../commands/issue/roadmap-table.js';

import { bugParts, idPart, issueParts, upstreamParts } from './issue-list-parts.js';
import { renderRoadmapList } from './issue-list-rows.js';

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

/** An issue a Roadmap's tables print a row for. */
interface ListedIssue {
  readonly number: number;
  /** What the title column holds before it is cut; empty when the table prints {@link EMPTY_CELL}. */
  readonly title: string;
  /** Null for a line whose issue the board did not answer. */
  readonly type: IssueType | null;
}

/** What ends a title the table cut. */
const ELLIPSIS = '…';

/** The start of an issue's row: the padding, then its number, up to the gap after the column. */
const ROW_START = new RegExp(`^( *)#(\\d+)${COLUMN_GAP}`);

/** Every issue the Roadmap's tables can print a row for: the spec lines, the epics and their members. */
function listedIssues({ rows, epics }: RoadmapListResult): readonly ListedIssue[] {
  const specs = rows.map(({ line: { issue: number, why }, issue }): ListedIssue => issue === null
    ? { number, title: why, type: null }
    : { number, title: issue.title, type: issue.type });
  const grouped = (epics?.groups ?? [])
    .flatMap((group) => group.rows)
    .flatMap(({ epic, line: { why } }): readonly ListedIssue[] => [
      { number: epic.number, title: epic.title || why, type: 'epic' },
      ...epic.members,
    ]);
  return [...specs, ...grouped];
}

/** What `row` ends in when its last cell holds `title`, whole or cut, or null when it holds neither. */
function titleShown(row: string, title: string): string | null {
  const isLastCell = (text: string): boolean => row.endsWith(`${COLUMN_GAP}${text}`);
  if (isLastCell(title)) return title;
  if (!row.endsWith(ELLIPSIS)) return null;
  const cuts = Array.from({ length: title.length }, (_, dropped) => `${title.slice(0, title.length - dropped)}${ELLIPSIS}`);
  return cuts.find(isLastCell) ?? null;
}

/** A row of the Roadmap's tables with its id and title marked, or as it is when it cannot be read; see the module note. */
function readRow(row: string, issues: readonly ListedIssue[]): RowParts {
  const [start, pad = '', digits] = ROW_START.exec(row) ?? [];
  if (start === undefined) return [{ text: row }];

  for (const { number, title, type } of issues.filter((issue) => String(issue.number) === digits)) {
    const shown = titleShown(row, title === ''
      ? EMPTY_CELL
      : title);
    if (shown === null) continue;
    const id = `#${number}`;
    const titleAt = row.length - shown.length;
    return [
      { text: pad },
      idPart(id, type),
      { text: row.slice(pad.length + id.length, titleAt) },
      title === ''
        ? { text: shown }
        : marked('title', shown),
    ];
  }
  return [{ text: row }];
}

/** The rows of a listing, any of which may hold a line break. */
function rowsOf(result: IssueListAnswer, { facts, width }: ReportView<IssueListFacts>): readonly RowParts[] {
  if (facts.kind === 'roadmap' && 'roadmap' in result) {
    const issues = listedIssues(result);
    return renderRoadmapList(result, width, facts.full, facts.style, facts.states, facts.memberBlockers)
      .map((row) => readRow(row, issues));
  }
  if (facts.kind === 'issues' && 'issues' in result) {
    const { issues, tracker } = result;
    const rows = facts.bugTemplate === null
      ? issueParts(tracker.kind, issues)
      : bugParts(tracker.kind, issues, facts.bugTemplate);
    return facts.upstream === null
      ? rows
      : upstreamParts(rows, facts.upstream);
  }
  throw new Error(`The facts of an issue list are of kind "${facts.kind}", and its result is the other listing's`);
}

/** `row` cut at each line break into the lines it prints as, each piece keeping the mark of its part. */
function linesOf(row: RowParts): readonly Line[] {
  const pieces = row.flatMap((part) => part.text.split('\n').map((text, index) => ({ part: { ...part, text }, opens: index > 0 })));
  const starts = [0, ...pieces.flatMap(({ opens }, index) => opens
    ? [index]
    : [])];
  return starts.map((start, index) => line(pieces
    .slice(start, starts[index + 1])
    .map(({ part }) => part)
    .filter(({ text }) => text !== '')));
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
  return rowsOf(result, view).flatMap(linesOf);
}
