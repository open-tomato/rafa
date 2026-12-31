/**
 * The store's records as values: how a list of them changes, and how one
 * read back from a disk is checked. Pure, and the same for every adapter.
 */
import type { NeedsYouEntry, ParkedQuest, StoredStatus, WatchSpan } from './store.js';
import type { TypedResponse } from '../handlers/dispatch.js';

import { isAmount, isFields, isText, parseMessage } from '../contract/codec.js';

/** A seat started or stopped watching a run. */
export interface WatchMark {
  readonly event: 'started' | 'stopped';
  readonly at: number;
}

/**
 * A copy as a JSON file would give it back, so that what a store answers is
 * what it reads later, whatever the caller changes in the meantime.
 */
export function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The entry's own fields, so that nothing else a host passed is kept. */
function entryFields({ id, run, key, label, reason, state }: NeedsYouEntry): NeedsYouEntry {
  return { id, run, key, label, reason, state };
}

/** The response's own fields, so that nothing else a host passed is kept. */
export function responseFields(response: TypedResponse): TypedResponse {
  const { id, run, quest, type, typeVersion, outcome, summary, data } = response;
  return { id, run, quest, type, typeVersion, outcome, summary, data };
}

/** The parked quest's own fields, so that nothing else a host passed is kept. */
export function parkedFields({ questId, note }: ParkedQuest): ParkedQuest {
  return { questId, ...(note !== undefined && { note }) };
}

/** The entries with one opened: in the place of the entry it replaces, or at the end. */
export function withOpened(entries: readonly NeedsYouEntry[], entry: NeedsYouEntry): readonly NeedsYouEntry[] {
  const opened = entryFields({ ...entry, state: 'open' });
  return entries.some(({ id }) => id === opened.id)
    ? entries.map((kept) => kept.id === opened.id
      ? opened
      : kept)
    : [...entries, opened];
}

/** The entries with one parked. */
export function withParked(entries: readonly NeedsYouEntry[], id: string): readonly NeedsYouEntry[] {
  return entries.map((entry) => entry.id === id
    ? { ...entry, state: 'parked' }
    : entry);
}

/** The entries without one. */
export function withoutEntry(entries: readonly NeedsYouEntry[], id: string): readonly NeedsYouEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

/**
 * Pairs each start with the stop that follows it. A start followed by
 * another start stays open: its process ended without a word, and when is
 * not known.
 */
export function pairWatches(marks: readonly WatchMark[]): readonly WatchSpan[] {
  return marks.reduce<readonly WatchSpan[]>((spans, { event, at }) => {
    if (event === 'started') return [...spans, { from: at }];
    const last = spans.at(-1);
    return last === undefined || last.to !== undefined
      ? spans
      : [...spans.slice(0, -1), { from: last.from, to: at }];
  }, []);
}

/** Reads a value as a status, or `undefined` when it is none. */
export function parseStatus(value: unknown): StoredStatus | undefined {
  if (!isFields(value)) return undefined;
  const { seq, at } = value;
  const message = parseMessage(value.message);
  return isAmount(seq) && isAmount(at) && message !== undefined
    ? { seq, at, message }
    : undefined;
}

/** Reads a value as the start or the stop of a watch, or `undefined` when it is neither. */
export function parseWatchMark(value: unknown): WatchMark | undefined {
  if (!isFields(value)) return undefined;
  const { event, at } = value;
  return (event === 'started' || event === 'stopped') && isAmount(at)
    ? { event, at }
    : undefined;
}

/** Reads a value as a needs-you entry, or `undefined` when it is none. */
export function parseEntry(value: unknown): NeedsYouEntry | undefined {
  if (!isFields(value)) return undefined;
  const { id, run, key, label, reason, state } = value;
  if (!isText(id) || !isText(run) || !isText(key) || !isText(label) || !isText(reason)) return undefined;
  return state === 'open' || state === 'parked'
    ? { id, run, key, label, reason, state }
    : undefined;
}

/** Reads a value as the parked quest, or `undefined` when it is none. */
export function parseParked(value: unknown): ParkedQuest | undefined {
  if (!isFields(value)) return undefined;
  const { questId, note } = value;
  return isText(questId) && (note === undefined || isText(note))
    ? parkedFields({ questId, note })
    : undefined;
}
