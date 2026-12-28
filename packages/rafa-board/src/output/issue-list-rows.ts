/**
 * The rows `rafa issue list` writes in text mode: one function per listing,
 * each answering the lines as strings with no newline at their end.
 *
 * The words of the heads and of an empty list are in `messages.en.ts`. A
 * title, a module, a state and every other value read from a tracker is
 * put in a row as it is, outside the catalogue, so a line break or a brace
 * in a title is not touched. The rows themselves are laid out in
 * `issue-list-parts.ts`, which also says what each part is, and joined into
 * strings here. The Roadmap's two tables answer strings of their own
 * (`../commands/issue/roadmap-table.ts`, `roadmap-epic-table.ts`).
 *
 * `../commands/issue/list.ts` calls these functions and exports them again,
 * so only types are read from it here: a value would close a cycle.
 */
import type { BoardIssueState } from '../board/roadmap-board.js';
import type { MemberBlockers } from '../board/roadmap-epic-rows.js';
import type { RoadmapListResult } from '../commands/issue/list.js';
import type { TableStyle } from '../commands/issue/roadmap-table.js';
import type { Issue, TrackerKind } from '@open-tomato/rafa/ports';

import { renderEpicTable } from '../commands/issue/roadmap-epic-table.js';
import { renderRoadmapTable } from '../commands/issue/roadmap-table.js';

import { bugParts, issueParts, noneRow, rowText, upstreamParts, words } from './issue-list-parts.js';

export { EMPTY_CELL } from './issue-list-parts.js';

/** The lines text mode writes for a list; `list.ts` says what each holds. */
export function renderIssueList(kind: TrackerKind, issues: readonly Issue[]): string[] {
  return issueParts(kind, issues).map(rowText);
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
  return bugParts(kind, issues, template).map(rowText);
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
  const head = rowText(words('issues.roadmap', { number: listed.roadmap }));
  if (listed.rows.length === 0) return [head, rowText(noneRow())];
  return [head, ...renderRoadmapTable(listed.rows, width, style)];
}

/**
 * The lines text mode writes for an upstream listing: the list's, its
 * head naming the upstream, `Tracker: github on <upstream>`.
 */
export function renderUpstreamList(lines: readonly string[], upstream: string): string[] {
  return upstreamParts(lines.map((text) => [{ text }]), upstream).map(rowText);
}
