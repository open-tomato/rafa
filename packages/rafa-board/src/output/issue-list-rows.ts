/**
 * The rows `rafa issue list` writes in text mode: one function per listing,
 * each answering the lines as strings with no newline at their end.
 *
 * The words of the heads and of an empty list are in `messages.en.ts`. A
 * title, a module, a state and every other value read from a tracker is
 * put in a row as it is, outside the catalogue, so a line break or a brace
 * in a title is not touched. The column words of a table stay with the
 * table: the bugs' here, the Roadmap's in its two modules
 * (`../commands/issue/roadmap-table.ts`, `roadmap-epic-table.ts`).
 *
 * `../commands/issue/list.ts` calls these functions and exports them again,
 * so only types are read from it here: a value would close a cycle.
 */
import type { BoardIssueState } from '../board/roadmap-board.js';
import type { MemberBlockers } from '../board/roadmap-epic-rows.js';
import type { RoadmapListResult } from '../commands/issue/list.js';
import type { TableStyle } from '../commands/issue/roadmap-table.js';
import type { Issue, LinePart, TrackerKind } from '@open-tomato/rafa/ports';

import { parseTitle } from '@open-tomato/rafa/bugs/title';
import { createTranslator, line, plainLine } from '@open-tomato/rafa/core/output';

import { renderEpicTable } from '../commands/issue/roadmap-epic-table.js';
import { renderRoadmapTable } from '../commands/issue/roadmap-table.js';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words, as parts. */
const words = createTranslator(MESSAGES_EN);

/** The plain text of the parts {@link words} answers. */
function textOf(parts: readonly LinePart[]): string {
  return plainLine(line(parts));
}

/** The lines text mode writes for a list; `list.ts` says what each holds. */
export function renderIssueList(kind: TrackerKind, issues: readonly Issue[]): string[] {
  const head = textOf(words('issues.tracker', { tracker: kind }));
  if (issues.length === 0) return [head, textOf(words('issues.none'))];

  const widest = (column: (issue: Issue) => string): number => Math.max(...issues.map((issue) => column(issue).length));
  const idWidth = widest((issue) => issue.ref.externalId);
  const stateWidth = widest((issue) => issue.state);
  const typeWidth = widest((issue) => issue.type);
  const rows = issues.map((issue) => [
    issue.ref.externalId.padStart(idWidth),
    issue.state.padEnd(stateWidth),
    issue.type.padEnd(typeWidth),
    issue.title,
  ].join('  '));
  return [head, ...rows.map((row) => `  ${row}`)];
}

/** The cell of a column a bug's title did not fill. */
export const EMPTY_CELL = '-';

/** The words heading the columns of a list of bugs. */
const BUG_HEADER = ['#', 'state', 'module', 'action', 'summary'] as const;

/** A bug's row: its id, its state, then its title read back through `template`. */
function bugCells(issue: Issue, template: string): readonly string[] {
  const read = parseTitle(template, issue.title);
  return [
    issue.ref.externalId,
    issue.state,
    read?.module ?? EMPTY_CELL,
    read?.action ?? EMPTY_CELL,
    read?.summary ?? issue.title,
  ];
}

/**
 * The lines text mode writes for a list of bugs: the tracker, a header,
 * then a row per bug with its id, state, module, action and summary, the
 * last three read back from its title through `template`
 * (`packages/rafa/src/bugs/title.ts`). A part a title lacks is
 * {@link EMPTY_CELL}, and a title the template cannot hold is printed whole as its summary,
 * so a bug filed before the template still lists. Each column is as wide
 * as its widest cell, the id padded to the right as the plain list pads
 * it and the last column not padded.
 */
export function renderBugList(kind: TrackerKind, issues: readonly Issue[], template: string): string[] {
  const head = textOf(words('issues.tracker', { tracker: kind }));
  if (issues.length === 0) return [head, textOf(words('issues.none'))];

  const table = [BUG_HEADER, ...issues.map((issue) => bugCells(issue, template))];
  const widths = BUG_HEADER.map((_, column) => Math.max(...table.map((cells) => (cells[column] ?? '').length)));
  const last = BUG_HEADER.length - 1;
  const rows = table.map((cells) => cells.map((cell, column) => {
    if (column === 0) return cell.padStart(widths[column] ?? 0);
    return column === last
      ? cell
      : cell.padEnd(widths[column] ?? 0);
  }).join('  '));
  return [head, ...rows.map((row) => `  ${row}`)];
}

/**
 * The lines text mode writes for a roadmap listing, the table fitted to
 * `width`, each epic's members under it when `full` is set; `list.ts`
 * says what each table holds.
 */
export function renderRoadmapList(
  listed: Pick<RoadmapListResult, 'roadmap' | 'rows' | 'epics'>,
  width?: number,
  full = false,
  style?: TableStyle,
  states?: ReadonlyMap<number, BoardIssueState>,
  memberBlockers?: MemberBlockers,
): string[] {
  if (listed.epics !== undefined) {
    const rows = { ...listed.epics, roadmap: listed.roadmap, specs: listed.rows, states };
    return renderEpicTable(memberBlockers === undefined
      ? rows
      : { ...rows, memberBlockers }, width, full, style);
  }
  const head = textOf(words('issues.roadmap', { number: listed.roadmap }));
  if (listed.rows.length === 0) return [head, textOf(words('issues.none'))];
  return [head, ...renderRoadmapTable(listed.rows, width, style)];
}

/**
 * The lines text mode writes for an upstream listing: the list's, its
 * head naming the upstream, `Tracker: github on <upstream>`.
 */
export function renderUpstreamList(lines: readonly string[], upstream: string): string[] {
  const [head = '', ...rows] = lines;
  return [textOf(words('issues.upstream', { head, upstream })), ...rows];
}
