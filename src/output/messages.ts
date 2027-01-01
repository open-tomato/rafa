/**
 * What the loop itself says while it works (`src/start.ts`), and what
 * `rafa stretch item --resume` says of the pull request it read
 * (`src/commands/stretch/item-resume.ts`): one function per message, each
 * taking the message's data and answering the typed message to hand to
 * `sayTo`. The words are in `messages.en.ts`, which also holds the words of
 * the help under `help.` keys: those are no messages, have no function here
 * and are read by `src/cli/help.ts` itself.
 *
 * A message's `summary` is the string the json output writes as a `log`
 * record's `message`, which a reader outside this repository matches on.
 * So it is the lines the message draws, joined by a newline, a blank first
 * line included. English is the only language {@link words} is given, so
 * the summary is English in every output language.
 */
import type { Line, Message } from '@open-tomato/rafa/ports';

import { createTranslator, line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from './messages.en.js';

/** Fills one pattern of the words. */
const words = createTranslator(MESSAGES_EN);

/** The message `name` that draws `lines`, its summary being their text, one row each. */
function messageOfLines<const N extends string, D>(name: N, data: D, ...lines: readonly Line[]): Message<N, D> {
  return { name, data, summary: lines.map(plainLine).join('\n'), text: () => lines };
}

/** How much of the plan each task session is handed, and what set it. */
export type PlanInjected = { readonly mode: string; readonly source: string };

/** The run starts, and says how much of the plan its task sessions are handed. */
export function loopPlanInjected(data: PlanInjected): Message<'loop.plan-injected', PlanInjected> {
  const { mode, source } = data;
  return messageOfLines('loop.plan-injected', { mode, source }, line(words('loop.plan-injected', { mode, source })));
}

/** The file name of the plan's tracker. */
export type TrackerData = { readonly tracker: string };

/** The plan had no tracker, and gets one. */
export function loopTrackerCreated(data: TrackerData): Message<'loop.tracker-created', TrackerData> {
  const { tracker } = data;
  return messageOfLines('loop.tracker-created', { tracker }, line(words('loop.tracker-created', { tracker: marked('file', tracker) })));
}

/** The plan's tracker is there, and the run goes on from it. */
export function loopTrackerResumed(data: TrackerData): Message<'loop.tracker-resumed', TrackerData> {
  const { tracker } = data;
  return messageOfLines('loop.tracker-resumed', { tracker }, line(words('loop.tracker-resumed', { tracker: marked('file', tracker) })));
}

/** The run was interrupted while a task ran. It draws a blank line first, to stand apart from the session. */
export function loopInterrupted(): Message<'loop.interrupted', Readonly<Record<string, never>>> {
  return messageOfLines('loop.interrupted', {}, line(), line(words('loop.interrupted')));
}

/** The number of an item's pull request, and the file it was read from. */
export type PullRequestReadData = { readonly number: number; readonly file: string };

/** An item is resumed from the pull request a file names. */
export function stretchPullRequestRead(data: PullRequestReadData): Message<'stretch.pull-request-read', PullRequestReadData> {
  const { number, file } = data;
  return messageOfLines(
    'stretch.pull-request-read',
    { number, file },
    line(words('stretch.pull-request-read', { number, file: marked('file', file) })),
  );
}
