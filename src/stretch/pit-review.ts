/**
 * The review readings of the pit stop (#1734), read beside the ones in
 * `pit-readings.ts` once an item has merged. This file holds the review
 * notes: every `- Design note for review:` and `- Out of lane:` bullet of
 * the plan's close-out notes, each under the `Close-out notes — <subject>`
 * title of the task it was written under. Stretch 118's #1712 sat in such
 * a bullet while every printed reading was green, and only a hand read of
 * the tracker found it. The reading decides nothing; the pit-stop skill
 * does.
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

/** Why the review notes are not read when the tracker is not there. */
export function missingTrackerReason(path: string): string {
  return `${path} is missing`;
}

/**
 * The review notes of the tracker at `path`: {@link reviewNotesOf} over its
 * text, or not read with {@link missingTrackerReason} when the file is not
 * there and with the error's message for any other failed read. Never throws.
 */
export async function readReviewNotes(path: string): Promise<Reading<ReviewNotes>> {
  try {
    const file = Bun.file(path);
    if (!(await file.exists())) return { ok: false, reason: missingTrackerReason(path) };
    return { ok: true, value: { path, notes: reviewNotesOf(await file.text()) } };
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
