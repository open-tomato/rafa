/**
 * How the seat uses its store: one call after another, in the order the
 * seat made them, and the two records a run has, its statuses and its mark.
 */
import type { SeatMessage } from '../contract/events.js';
import type { ReturnInput } from '../return/return-cell.js';
import type { SeatStore } from '../store/store.js';

import { formatClock } from '../return/format.js';
import { renderReturnCell } from '../return/return-cell.js';

/** A call on the seat's store. */
export type StoreCall<T> = (store: SeatStore) => Promise<T>;

/**
 * The seat's store behind one chain of promises. A call starts when the ones
 * made before it are done, so a call never waits for another from within.
 */
export interface OrderedStore extends Pick<SeatStore, 'stateFile'> {
  /** Runs a call in its turn and answers what it answers. A failure is the caller's. */
  ask<T>(call: StoreCall<T>): Promise<T>;
  /** Runs a call in its turn that nobody waits for. A failure goes to `onError`. */
  write(call: StoreCall<unknown>): void;
}

/**
 * Puts a store behind one chain of promises.
 *
 * @param store - The store.
 * @param onError - Told of each failure of {@link OrderedStore.write}. The calls after it still run.
 * @returns The ordered store.
 */
export function createOrderedStore(store: SeatStore, onError: (error: unknown) => void): OrderedStore {
  let last: Promise<unknown> = Promise.resolve();

  const ask = <T>(call: StoreCall<T>): Promise<T> => {
    const answer = last.then(() => call(store));
    last = answer.catch(() => undefined);
    return answer;
  };

  return {
    ask,
    write: (call) => { ask(call).catch(onError); },
    stateFile: (questId) => store.stateFile(questId),
  };
}

/** One status of a run, and whether the person had the main thread on the screen when it came. */
export interface ReportedStatus {
  readonly run: string;
  readonly at: number;
  readonly message: SeatMessage;
  readonly isSeen: boolean;
}

/**
 * Stores a status. One that was seen takes the mark with it, unless there
 * are statuses before it that nobody saw: then the mark stays, and the next
 * return cell shows them.
 */
export async function recordStatus(store: SeatStore, { run, at, message, isSeen }: ReportedStatus): Promise<void> {
  const { seq } = await store.appendStatus(run, at, message);
  if (isSeen && await store.readMark(run) === seq - 1) await store.writeMark(run, seq);
}

/** What the return cell says beside the run's own record. */
export type ReturnFacts = Pick<ReturnInput, 'label' | 'note' | 'pending' | 'waiting'> & { readonly run: string };

/** What the run still needs the person for; the newest entry when it has several. */
async function openReason(store: SeatStore, run: string): Promise<string | undefined> {
  const entries = await store.listEntries();
  return entries.filter((entry) => entry.run === run).at(-1)?.reason;
}

/**
 * Prints the return cell with everything after the mark, then moves the mark
 * to the last status it showed. With no question to name it names the one
 * that nobody answered.
 *
 * @param store - The store itself, inside a call on the {@link OrderedStore}.
 * @param facts - The run, and what the cell says beside its record.
 * @param print - Takes the cell's lines.
 */
export async function showReturnCell(store: SeatStore, { run, ...facts }: ReturnFacts, print: (lines: readonly string[]) => void): Promise<void> {
  const mark = await store.readMark(run);
  const recent = await store.statusesAfter(run, Math.max(0, mark - 1));
  const shownAt = recent.find(({ seq }) => seq === mark)?.at;
  const statuses = recent.filter(({ seq }) => seq > mark);
  // A watch that ended before the last status shown has had its gap stated.
  const spans = (await store.watchSpans(run))
    .filter(({ to }) => to === undefined || shownAt === undefined || to >= shownAt);
  const waiting = facts.waiting ?? await openReason(store, run);
  print(renderReturnCell({ ...facts, ...(waiting !== undefined && { waiting }), statuses, spans, clockText: formatClock }));
  const last = statuses.at(-1);
  if (last !== undefined) await store.writeMark(run, last.seq);
}
