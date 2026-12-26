/**
 * What the run package says while it works: one function per message, each
 * taking the message's data and answering the typed message to hand to
 * `sayTo`. The words are in `messages.en.ts`.
 *
 * A message's `summary` is the string the json output writes as a `log`
 * record's `message`, which a reader outside this repository matches on.
 * So it is the lines the message draws, joined by a newline, a blank first
 * line included. English is the only language {@link words} is given, so
 * the summary is English in every output language.
 */
import type { Line, Message } from '@open-tomato/rafa/ports';

import { createTranslator, line, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the package's words. */
const words = createTranslator(MESSAGES_EN);

/** The text of `lines`, one row each, as a summary holds it. */
function summaryOf(lines: readonly Line[]): string {
  return lines.map(plainLine).join('\n');
}

/** The run is held between two tasks. It draws a blank line first, to stand apart from the task before it. */
export function loopPaused(data: { readonly session: string }): Message<'loop.paused', { readonly session: string }> {
  const { session } = data;
  const lines = [line(), line(words('loop.paused', { session }))];
  return { name: 'loop.paused', data: { session }, summary: summaryOf(lines), text: () => lines };
}

/** A held run goes on with its next task. */
export function loopResumed(data: { readonly session: string }): Message<'loop.resumed', { readonly session: string }> {
  const { session } = data;
  const lines = [line(words('loop.resumed', { session }))];
  return { name: 'loop.resumed', data: { session }, summary: summaryOf(lines), text: () => lines };
}
