/**
 * The review readings of the pit stop (#1734), read beside the ones in
 * `pit-readings.ts` once an item has merged. This file holds two. The
 * review notes are every `- Design note for review:` and `- Out of lane:`
 * bullet of the plan's close-out notes, each under the
 * `Close-out notes — <subject>` title of the task it was written under.
 * Stretch 118's #1712 sat in such a bullet while every printed reading was
 * green, and only a hand read of the tracker found it. The lane check
 * lists the files the merged pull request changed that the spec's Lane
 * does not name; stretch 118 checked that by hand with
 * `git diff --name-only` at every pit stop. The readings decide nothing;
 * the pit-stop skill does.
 *
 * ## How the tracker is read
 *
 * - **A bullet** is a line whose first non-blank characters are `- `,
 *   other than a checklist line (`- [ ]`, `- [x]`). Its label is its text
 *   up to the first `: `, or the whole text less a closing `:` when it
 *   has no `: `. The label is matched exactly against
 *   {@link REVIEW_LABELS}, so `Out of lane, unchanged`,
 *   `Out of lane / Stale docs` and `Stale docs (out of lane)` are other
 *   labels and are not read.
 * - **A bullet's text** is the rest of its line after the label, then
 *   each line that continues it, every line trimmed and the lines joined
 *   with single spaces. It ends at the next bullet (a nested one too), at
 *   the next `**…**` paragraph opener, at the next heading, at the next
 *   checklist line, and at the first line after a blank one that is not
 *   indented past the bullet's `-`. That last end keeps a paragraph that
 *   follows the list, such as a "Test plan" line, out of the note; a line
 *   indented under the bullet after a blank line still belongs to it.
 * - **A bullet's subject** is the `<subject>` of the nearest
 *   `**Close-out notes — <subject>**` opener above it under the same
 *   checklist line. A checklist line or a heading clears it, so a note
 *   is never filed under an earlier task's title. A review bullet with no
 *   such opener above it (a task whose notes open with
 *   `**Close-out (#n)**`, say) is still read, with a null subject.
 *
 * ## When it is not read
 *
 * A tracker file that is not there reads `<path> is missing`, never as no
 * notes: an item resumed from another checkout has no tracker to read,
 * and that is not a plan without notes. Any other failed read is not read
 * with its message.
 *
 * ## How the spec's Lane is read
 *
 * - **The section** is the `## Lane` heading's body, to the next heading
 *   of level 1 or 2 or the next `**Updated …**` opener. A heading or an
 *   opener inside a fenced code block is not one.
 * - **An Updated block** runs from a line that opens with `**Updated` to
 *   the next such line or the next heading of level 1 or 2. The newest
 *   block, the last in the file since they are appended, that holds a
 *   `### Lane` heading wins: that heading's body, to the next heading of
 *   level 1 to 3 or the block's end, replaces the section whole, as rule
 *   10 of the stretch rules reads it. A block with no `### Lane` changes
 *   nothing. Such a block is read even in a spec with no `## Lane`.
 * - **A Lane line** is an entry of the body: a list item with the lines
 *   that continue it, or a paragraph, each ended by a blank line or the
 *   next item; fenced lines are no entry. Its paths are its backticked
 *   tokens that hold a `/` or end in a file extension (`.ts`, `.md`) and
 *   hold no whitespace, a leading `./` dropped. A token with whitespace is
 *   a command, not a path. A config key such as `ci.waitTimeout` ends in
 *   what reads as an extension, so it counts as a path; it equals no
 *   changed file, so it admits none.
 * - **A path admits a changed file** when it holds `*`, `?` or `[` and
 *   `Bun.Glob` matches the file (`*` stays inside one folder, so
 *   `tag*.ts` admits `tag-list.ts` and not `src/tag-list.ts`); otherwise
 *   when it equals the file, or when the file sits under it as a folder,
 *   with or without the closing `/`. A bare file name (`item-checks.ts`
 *   beside `src/commands/stretch/item.ts`) is not resolved against
 *   another token's folder, so it admits only a file of that name at the
 *   root.
 * - **A Lane line it could not match** is one with no path token, such as
 *   "The help snapshot of `stretch item`.": the reading names it with its
 *   line and leaves the file it meant to the engineer, who decides.
 *
 * A spec with neither section reads {@link NO_LANE_SECTION}, never an
 * empty lane that would put every changed file outside it; a spec file
 * that is not there reads `<path> is missing`.
 */
import type { Reading } from './pit-readings.js';

import { messageOf } from '@open-tomato/rafa/core/config/sections';

/** The bullet labels the review notes read, matched exactly. */
export const REVIEW_LABELS = ['Design note for review', 'Out of lane'] as const;

/** One of {@link REVIEW_LABELS}. */
export type ReviewLabel = (typeof REVIEW_LABELS)[number];

/** One review bullet of the close-out notes. */
export interface ReviewNote {
  readonly label: ReviewLabel;
  /** The `<subject>` of its task's `Close-out notes — <subject>` title; null when its task has none. */
  readonly subject: string | null;
  /** The bullet's text after its label, its lines trimmed and joined with single spaces. */
  readonly text: string;
  /** The 1-based line of the bullet's `-` in the tracker, so the note can be read in place. */
  readonly line: number;
}

/** The review notes of one tracker, in the order they stand in it. */
export interface ReviewNotes {
  /** The tracker read. */
  readonly path: string;
  readonly notes: readonly ReviewNote[];
}

/** A bullet line: its indent, then the text after `- `. A checklist line is not one. */
const BULLET = /^(\s*)- (?!\[[ xX]\])(.*)$/;

/** A checklist line, the line a task stands on. */
const CHECKLIST = /^\s*- \[[ xX]\]/;

/** A Markdown heading. */
const HEADING = /^\s*#{1,6}\s/;

/** The title of a task's close-out notes; group 1 is its subject. */
const CLOSE_OUT_TITLE = /^\s*\*\*Close-out notes — (.+?)\*\*/;

/** The separator that ends a bullet's label. */
const LABEL_END = ': ';

/** The bullet still being read: its label, subject, first line, indent and lines so far. */
interface OpenBullet {
  readonly label: string;
  readonly subject: string | null;
  readonly line: number;
  readonly indent: number;
  readonly parts: readonly string[];
  /** Whether a blank line has been passed since its last line. */
  readonly afterBlank: boolean;
}

/** The label and the text after it of a bullet's text. */
function splitLabel(text: string): { label: string; rest: string } {
  const end = text.indexOf(LABEL_END);
  if (end >= 0) return { label: text.slice(0, end), rest: text.slice(end + LABEL_END.length) };
  return text.endsWith(':')
    ? { label: text.slice(0, -1), rest: '' }
    : { label: text, rest: '' };
}

function isReviewLabel(label: string): label is ReviewLabel {
  return (REVIEW_LABELS as readonly string[]).includes(label);
}

/** The note `bullet` closes into, or null for a bullet of another label. */
function noteOf(bullet: OpenBullet): ReviewNote | null {
  if (!isReviewLabel(bullet.label)) return null;
  const text = bullet.parts.filter((part) => part !== '').join(' ');
  return { label: bullet.label, subject: bullet.subject, text, line: bullet.line };
}

/** Whether `raw`, a line that is no bullet, checklist line, heading or opener, continues `bullet`. */
function continues(bullet: OpenBullet, raw: string): boolean {
  if (!bullet.afterBlank) return true;
  const indent = raw.length - raw.trimStart().length;
  return indent > bullet.indent;
}

/** Whether `raw` ends any bullet above it and opens no text of its own: a checklist line, heading or opener. */
function isBoundary(raw: string): boolean {
  return CHECKLIST.test(raw) || HEADING.test(raw) || raw.trimStart().startsWith('**');
}

/**
 * Every `Design note for review` and `Out of lane` bullet of the tracker
 * text `text`, in order, each under its task's close-out title; see the
 * module note for what a bullet, its text and its subject are.
 */
export function reviewNotesOf(text: string): ReviewNote[] {
  const notes: ReviewNote[] = [];
  let subject: string | null = null;
  let open: OpenBullet | null = null;
  const close = (): void => {
    const note = open === null
      ? null
      : noteOf(open);
    if (note !== null) notes.push(note);
    open = null;
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    const bullet = BULLET.exec(raw);
    if (bullet !== null) {
      close();
      const { label, rest } = splitLabel((bullet[2] ?? '').trim());
      open = { label, subject, line: index + 1, indent: (bullet[1] ?? '').length, parts: [rest], afterBlank: false };
      return;
    }
    if (isBoundary(raw)) {
      close();
      if (CHECKLIST.test(raw) || HEADING.test(raw)) subject = null;
      subject = CLOSE_OUT_TITLE.exec(raw)?.[1]?.trim() ?? subject;
      return;
    }
    if (open === null) return;
    if (raw.trim() === '') {
      open = { ...open, afterBlank: true };
      return;
    }
    if (!continues(open, raw)) {
      close();
      return;
    }
    open = { ...open, parts: [...open.parts, raw.trim()], afterBlank: false };
  });
  close();
  return notes;
}

/** Why a reading is not read when its file, the tracker or the spec, is not there. */
export function missingTrackerReason(path: string): string {
  return `${path} is missing`;
}

/**
 * The review notes of the tracker at `path`: {@link reviewNotesOf} over its
 * text, or not read with {@link missingTrackerReason} when the file is not
 * there and with the error's message for any other failed read. Never throws.
 */
export async function readReviewNotes(path: string): Promise<Reading<ReviewNotes>> {
  const text = await readText(path);
  return text.ok
    ? { ok: true, value: { path, notes: reviewNotesOf(text.value) } }
    : text;
}

/** The text of the file at `path`, or not read with `<path> is missing` or the failed read's message. Never throws. */
async function readText(path: string): Promise<Reading<string>> {
  try {
    const file = Bun.file(path);
    if (!(await file.exists())) return { ok: false, reason: missingTrackerReason(path) };
    return { ok: true, value: await file.text() };
  } catch (error) {
    return { ok: false, reason: messageOf(error) };
  }
}

/** The heading a group of notes is printed under: its title, or a stand-in for a task with none. */
function subjectLine(subject: string | null): string {
  return subject === null
    ? '   (no close-out title)'
    : `   Close-out notes — ${subject}`;
}

/** One note's line, `     <label> (line <n>): <text>`. */
function noteLine(note: ReviewNote): string {
  return `     ${note.label} (line ${String(note.line)}): ${note.text}`;
}

/**
 * The lines `rafa stretch item` prints for the review notes:
 * `Review notes: none.` for a tracker with none,
 * `Review notes: not read, <reason>.` for one not read (so
 * `Review notes: not read, <path> is missing.` for a missing file), and
 * otherwise a count line naming the tracker, then each run of notes under
 * one subject headed by its title and printed one line a note.
 */
export function renderReviewNotes(reading: Reading<ReviewNotes>): string[] {
  if (!reading.ok) return [`Review notes: not read, ${reading.reason}.`];
  const { path, notes } = reading.value;
  if (notes.length === 0) return ['Review notes: none.'];
  const lines = [`Review notes: ${String(notes.length)}, in ${path}.`];
  notes.forEach((note, index) => {
    const previous = notes[index - 1];
    if (previous === undefined || previous.subject !== note.subject) lines.push(subjectLine(note.subject));
    lines.push(noteLine(note));
  });
  return lines;
}

/** Why the lane is not read for a spec with no `## Lane` section and no Updated block's `### Lane`. */
export const NO_LANE_SECTION = 'the spec has no "Lane" section';

/** How a Lane path admits a changed file: by {@link laneAdmits}'s rules. */
export type LanePathKind = 'file' | 'folder' | 'glob';

/** One path token of the Lane. */
export interface LanePath {
  /** The token as written, a leading `./` dropped. */
  readonly token: string;
  readonly kind: LanePathKind;
  /** The 1-based line of the Lane line it stands in. */
  readonly line: number;
}

/** A Lane line that names no path, so the check could not match it. */
export interface LaneLine {
  /** Its first line, 1-based. */
  readonly line: number;
  /** Its lines trimmed and joined with single spaces. */
  readonly text: string;
}

/** The Lane a spec's changed files are held to. */
export interface Lane {
  /** The 1-based line of the heading read: the `## Lane`, or the winning block's `### Lane`. */
  readonly line: number;
  /** The text between the `**` of the Updated opener whose `### Lane` won; null when the `## Lane` was read. */
  readonly updated: string | null;
  readonly paths: readonly LanePath[];
  readonly unmatched: readonly LaneLine[];
}

/** The lane check of one merged item. */
export interface LaneCheck {
  /** The spec read. */
  readonly specPath: string;
  readonly lane: Lane;
  /** The changed files, as given. */
  readonly changed: readonly string[];
  /** The changed files no Lane path admits, in their given order. */
  readonly outside: readonly string[];
}

/** A Markdown heading: group 1 its hashes, group 2 its title. */
const HEADING_LEVEL = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** The opener of an Updated block; group 1 is the text between its `**`. */
const UPDATED_OPENER = /^\s*\*\*(Updated\b.*?)\*\*/;

/** A fence line of a fenced code block. */
const FENCE = /^\s*(```|~~~)/;

/** The start of a list item. */
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** A backticked token; group 1 is its text. */
const BACKTICKED = /`([^`\n]+)`/g;

/** A file extension closing a token. */
const EXTENSION = /\.[A-Za-z0-9]+$/;

/** A character that makes a token a glob. */
const GLOB_CHAR = /[*?[]/;

/** One line of the spec as the Lane reader sees it. */
interface SpecLine {
  readonly raw: string;
  /** Inside a fenced code block, its fence lines included. */
  readonly fenced: boolean;
  /** Its heading level, 0 for no heading. */
  readonly level: number;
  /** Its heading title, '' for no heading. */
  readonly title: string;
  /** The text of its Updated opener, null for none. */
  readonly updated: string | null;
}

/** The spec's lines, each marked fenced or not and read as a heading or an Updated opener outside a fence. */
function specLines(text: string): SpecLine[] {
  let inFence = false;
  return text.split(/\r?\n/).map((raw) => {
    if (FENCE.test(raw)) {
      inFence = !inFence;
      return { raw, fenced: true, level: 0, title: '', updated: null };
    }
    if (inFence) return { raw, fenced: true, level: 0, title: '', updated: null };
    const heading = HEADING_LEVEL.exec(raw);
    return {
      raw,
      fenced: false,
      level: heading?.[1]?.length ?? 0,
      title: heading?.[2] ?? '',
      updated: UPDATED_OPENER.exec(raw)?.[1]?.trim() ?? null,
    };
  });
}

/** The index of the first line from `from` that `ends` holds for, or the line count. */
function endOf(lines: readonly SpecLine[], from: number, ends: (line: SpecLine) => boolean): number {
  const index = lines.findIndex((line, at) => at >= from && ends(line));
  return index < 0
    ? lines.length
    : index;
}

/** Whether `line` is a heading of level 1 to `level`. */
function headingUpTo(line: SpecLine, level: number): boolean {
  return line.level > 0 && line.level <= level;
}

/** The body of the newest Updated block's `### Lane`: its heading's index and the end of its body; null for none. */
function updatedLane(lines: readonly SpecLine[]): { heading: number; end: number; updated: string } | null {
  let found: { heading: number; end: number; updated: string } | null = null;
  lines.forEach((line, opener) => {
    if (line.updated === null) return;
    const blockEnd = endOf(lines, opener + 1, (next) => next.updated !== null || headingUpTo(next, 2));
    const heading = lines.findIndex((next, at) => at > opener && at < blockEnd && next.level === 3 && next.title === 'Lane');
    if (heading < 0) return;
    const end = Math.min(blockEnd, endOf(lines, heading + 1, (next) => headingUpTo(next, 3)));
    found = { heading, end, updated: line.updated };
  });
  return found;
}

/** The token as a Lane path, or null for a token that is no path. */
function lanePathOf(raw: string, line: number): LanePath | null {
  if (/\s/.test(raw) || !(raw.includes('/') || EXTENSION.test(raw))) return null;
  const token = raw.replace(/^\.\//, '');
  if (GLOB_CHAR.test(token)) return { token, kind: 'glob', line };
  return token.endsWith('/')
    ? { token, kind: 'folder', line }
    : { token, kind: 'file', line };
}

/** The entries of a Lane body, each its first line's 1-based number and its lines trimmed and joined. */
function laneEntries(lines: readonly SpecLine[], start: number, end: number): LaneLine[] {
  const entries: LaneLine[] = [];
  let open: { line: number; parts: string[] } | null = null;
  const close = (): void => {
    if (open !== null) entries.push({ line: open.line, text: open.parts.join(' ') });
    open = null;
  };
  lines.slice(start, end).forEach((line, offset) => {
    const text = line.raw.trim();
    if (line.fenced || text === '') {
      close();
      return;
    }
    if (open === null || LIST_ITEM.test(line.raw)) {
      close();
      open = { line: start + offset + 1, parts: [text] };
      return;
    }
    open = { ...open, parts: [...open.parts, text] };
  });
  close();
  return entries;
}

/** The Lane read off the entries of a body: their paths, and the entries that name none. */
function laneOfEntries(entries: readonly LaneLine[], line: number, updated: string | null): Lane {
  const paths: LanePath[] = [];
  const unmatched: LaneLine[] = [];
  entries.forEach((entry) => {
    const found = [...entry.text.matchAll(BACKTICKED)]
      .map((match) => lanePathOf(match[1] ?? '', entry.line))
      .filter((path): path is LanePath => path !== null);
    if (found.length === 0) unmatched.push(entry);
    paths.push(...found);
  });
  return { line, updated, paths, unmatched };
}

/**
 * The Lane of the spec text `text`: the `### Lane` of its newest Updated
 * block that holds one, else its `## Lane` section; null for a spec with
 * neither. See the module note for the rules.
 */
export function laneOf(text: string): Lane | null {
  const lines = specLines(text);
  const updated = updatedLane(lines);
  if (updated !== null) {
    return laneOfEntries(laneEntries(lines, updated.heading + 1, updated.end), updated.heading + 1, updated.updated);
  }
  const heading = lines.findIndex((line) => line.level === 2 && line.title === 'Lane');
  if (heading < 0) return null;
  const end = endOf(lines, heading + 1, (line) => headingUpTo(line, 2) || line.updated !== null);
  return laneOfEntries(laneEntries(lines, heading + 1, end), heading + 1, null);
}

/**
 * Whether the Lane path `path` admits the changed file `file`: a glob by
 * `Bun.Glob`, a folder when the file sits under it, and a file when it is
 * the same path or a folder the file sits under. A leading `./` of the
 * file is dropped.
 */
export function laneAdmits(path: LanePath, file: string): boolean {
  const changed = file.replace(/^\.\//, '');
  if (path.kind === 'glob') return new Bun.Glob(path.token).match(changed);
  if (path.kind === 'folder') return changed.startsWith(path.token);
  return changed === path.token || changed.startsWith(`${path.token}/`);
}

/** The files of `changed` no path of `lane` admits, in their given order. */
export function outsideLane(lane: Lane, changed: readonly string[]): string[] {
  return changed.filter((file) => !lane.paths.some((path) => laneAdmits(path, file)));
}

/**
 * The lane check of the spec text `text`, read from `specPath`, against
 * the changed files `changed`: not read with {@link NO_LANE_SECTION} for a
 * spec with no Lane, never an empty lane.
 */
export function laneCheckOf(specPath: string, text: string, changed: readonly string[]): Reading<LaneCheck> {
  const lane = laneOf(text);
  if (lane === null) return { ok: false, reason: NO_LANE_SECTION };
  return { ok: true, value: { specPath, lane, changed, outside: outsideLane(lane, changed) } };
}

/**
 * The lane check of the spec at `specPath` against the changed files
 * `changed`: {@link laneCheckOf} over its text, or not read with
 * `<path> is missing` when the file is not there and with the error's
 * message for any other failed read. Never throws.
 */
export async function readLaneCheck(specPath: string, changed: readonly string[]): Promise<Reading<LaneCheck>> {
  const text = await readText(specPath);
  return text.ok
    ? laneCheckOf(specPath, text.value, changed)
    : text;
}

/**
 * The lines `rafa stretch item` prints for the lane check:
 * `Lane: not read, <reason>.` for one not read (so
 * `Lane: not read, the spec has no "Lane" section.` for a spec without
 * one), and otherwise `Outside the lane: <n>.` with each file outside it
 * on a line of its own, then, when an Updated block's `### Lane` was
 * read, the block that won, then, when any Lane line names no path, a
 * count of them and each with its line.
 */
export function renderLaneCheck(reading: Reading<LaneCheck>): string[] {
  if (!reading.ok) return [`Lane: not read, ${reading.reason}.`];
  const { lane, outside } = reading.value;
  const lines = [`Outside the lane: ${String(outside.length)}.`, ...outside.map((file) => `   ${file}`)];
  if (lane.updated !== null) lines.push(`   Lane read from "${lane.updated}", line ${String(lane.line)}.`);
  if (lane.unmatched.length > 0) {
    lines.push(`   Lane lines it could not match: ${String(lane.unmatched.length)}.`);
    lines.push(...lane.unmatched.map((entry) => `     line ${String(entry.line)}: ${entry.text}`));
  }
  return lines;
}
