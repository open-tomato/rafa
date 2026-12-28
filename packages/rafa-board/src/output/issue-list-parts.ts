/**
 * The rows of `rafa issue list` whose columns are laid out here, as the
 * parts each is made of: the plain list, the list of bugs, and either of
 * them read from an upstream.
 *
 * A row's id is an `issue` mark and its title a `title` mark. The spaces
 * that pad a column stay outside the marks. `issue-list-rows.ts` joins the
 * parts of a row into a string, and `issue-list-report.ts` draws them with
 * their marks, so the two never disagree on the words.
 *
 * A value read from a tracker is put in a part as it is, so a title may
 * hold a line break. Core's `line` would fold it, so no row is made one here.
 */
import type { Translate } from '@open-tomato/rafa/core/output';
import type { Issue, IssueType, LinePart, TrackerKind } from '@open-tomato/rafa/ports';

import { parseTitle } from '@open-tomato/rafa/bugs/title';
import { createTranslator, marked } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** One row of a listing, left to right. Any part may hold a line break. */
export type RowParts = readonly LinePart[];

/** Fills one pattern of the package's words, as parts. */
export const words: Translate<typeof MESSAGES_EN> = createTranslator(MESSAGES_EN);

/** What every row under the head opens with. */
const INDENT = '  ';

/** What stands between two columns. */
const GAP = '  ';

/** The cell of a column a bug's title did not fill. */
export const EMPTY_CELL = '-';

/** The words heading the columns of a list of bugs. */
const BUG_HEADER = ['#', 'state', 'module', 'action', 'summary'] as const;

/** The words of `row`, its marks dropped and its line breaks kept. */
export function rowText(row: RowParts): string {
  return row.map((part) => part.text).join('');
}

/** An issue's id as a part, `id` being the words that print. Its tone follows the issue's type. */
export function idPart(id: string, type: IssueType | null): LinePart {
  const tone = type === 'bug' || type === 'epic'
    ? type
    : 'issue';
  return { text: id, mark: 'issue', tone };
}

/** The widest of `texts`, in characters. */
function widest(texts: readonly string[]): number {
  return Math.max(...texts.map((text) => text.length));
}

/** A row's id, padded on the left to `width`, and what stands before the next column. */
function idCell({ ref, type }: Issue, width: number): RowParts {
  const { externalId } = ref;
  return [
    { text: `${INDENT}${' '.repeat(Math.max(0, width - externalId.length))}` },
    idPart(externalId, type),
    { text: GAP },
  ];
}

/** The head of a tracker's listing. */
function trackerRow(kind: TrackerKind): RowParts {
  return words('issues.tracker', { tracker: kind });
}

/** The row an empty listing has in place of its issues. */
export function noneRow(): RowParts {
  return words('issues.none');
}

/** The plain list: the tracker, then each issue's id, state, type and title. */
export function issueParts(kind: TrackerKind, issues: readonly Issue[]): readonly RowParts[] {
  if (issues.length === 0) return [trackerRow(kind), noneRow()];

  const idWidth = widest(issues.map((issue) => issue.ref.externalId));
  const stateWidth = widest(issues.map((issue) => issue.state));
  const typeWidth = widest(issues.map((issue) => issue.type));
  const rows = issues.map((issue) => [
    ...idCell(issue, idWidth),
    { text: `${issue.state.padEnd(stateWidth)}${GAP}${issue.type.padEnd(typeWidth)}${GAP}` },
    marked('title', issue.title),
  ]);
  return [trackerRow(kind), ...rows];
}

/** What a bug's row prints after its id: its state, then its title read back through `template`. */
function bugCells(issue: Issue, template: string): readonly [state: string, module: string, action: string, summary: string] {
  const read = parseTitle(template, issue.title);
  return [
    issue.state,
    read?.module ?? EMPTY_CELL,
    read?.action ?? EMPTY_CELL,
    read?.summary ?? issue.title,
  ];
}

/** The list of bugs: the tracker, the columns' heads, then a row per bug, whose summary is what is marked as its title. */
export function bugParts(kind: TrackerKind, issues: readonly Issue[], template: string): readonly RowParts[] {
  if (issues.length === 0) return [trackerRow(kind), noneRow()];

  const [idHead, stateHead, moduleHead, actionHead, summaryHead] = BUG_HEADER;
  const bugs = issues.map((issue) => ({ issue, cells: bugCells(issue, template) }));
  const idWidth = widest([idHead, ...issues.map((issue) => issue.ref.externalId)]);
  const stateWidth = widest([stateHead, ...bugs.map(({ cells }) => cells[0])]);
  const moduleWidth = widest([moduleHead, ...bugs.map(({ cells }) => cells[1])]);
  const actionWidth = widest([actionHead, ...bugs.map(({ cells }) => cells[2])]);
  const middle = (state: string, module: string, action: string): string => [
    state.padEnd(stateWidth),
    module.padEnd(moduleWidth),
    action.padEnd(actionWidth),
    '',
  ].join(GAP);

  const header = `${INDENT}${idHead.padStart(idWidth)}${GAP}${middle(stateHead, moduleHead, actionHead)}${summaryHead}`;
  const rows = bugs.map(({ issue, cells: [state, module, action, summary] }) => [
    ...idCell(issue, idWidth),
    { text: middle(state, module, action) },
    marked('title', summary),
  ]);
  return [trackerRow(kind), [{ text: header }], ...rows];
}

/** `listed` with its head naming the upstream the issues were read from. */
export function upstreamParts(listed: readonly RowParts[], upstream: string): readonly RowParts[] {
  const [head = [], ...rows] = listed;
  return [words('issues.upstream', { head: rowText(head), upstream }), ...rows];
}
