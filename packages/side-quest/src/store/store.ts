/**
 * What the seat keeps between two waits, and the port it keeps it through.
 *
 * A record is about a run or a quest, never about a person: none says who
 * looked, answered or came back, or when. The two times held, a status's
 * `at` and a {@link WatchSpan}, are about the run and the seat's process.
 */
import type { SeatMessage } from '../contract/events.js';
import type { TypedResponse } from '../handlers/dispatch.js';

/** A status of a run, as the store keeps it. */
export interface StoredStatus {
  /** Its place in the run's record, from 1 up. */
  readonly seq: number;
  /** When the seat received it. */
  readonly at: number;
  /** What the host reported. */
  readonly message: SeatMessage;
}

/** A time in which a seat's process watched a run. */
export interface WatchSpan {
  /** When the watching started. */
  readonly from: number;
  /** When it stopped; left out while it goes on, or when the process ended without saying so. */
  readonly to?: number;
}

/** Something a run needs the person for. */
export interface NeedsYouEntry {
  /** The run and the key, as `${run}:${key}`. */
  readonly id: string;
  /** The run that asks. */
  readonly run: string;
  /** The question's name within the run. */
  readonly key: string;
  /** The host's label of the wait. */
  readonly label: string;
  /** What the person is needed for. */
  readonly reason: string;
  /** `parked` once the host went on without an answer. */
  readonly state: 'open' | 'parked';
}

/** The quest to go back to at the next wait. */
export interface ParkedQuest {
  /** The quest's id. */
  readonly questId: string;
  /** The person's own line for the return cell; left out when there is none. */
  readonly note?: string;
}

/**
 * The seat's records, in whatever store the host picks.
 *
 * Calls take effect in the order they are made, whether or not the earlier
 * ones were waited for. A promise rejects when the store itself fails; a
 * record that is missing or damaged reads as empty.
 */
export interface SeatStore {
  /** Adds a status to a run's record and answers it with its number. */
  appendStatus(run: string, at: number, message: SeatMessage): Promise<StoredStatus>;
  /** Reads the statuses of a run whose number is over `seq`, in order. */
  statusesAfter(run: string, seq: number): Promise<readonly StoredStatus[]>;
  /** Reads the number of the last status shown, 0 when there is none. */
  readMark(run: string): Promise<number>;
  /** Writes the number of the last status shown. */
  writeMark(run: string, seq: number): Promise<void>;
  /** Records that a seat started to watch a run. */
  watchStarted(run: string, at: number): Promise<void>;
  /** Records that a seat stopped watching a run. Ignored when no watch is open. */
  watchStopped(run: string, at: number): Promise<void>;
  /** Reads when a run was watched, in order. */
  watchSpans(run: string): Promise<readonly WatchSpan[]>;
  /** Deletes a run's statuses, mark and watch spans, and nothing else. */
  forgetRun(run: string): Promise<void>;
  /** Adds an entry as `open`. One with the same id is replaced and keeps its place. */
  openEntry(entry: NeedsYouEntry): Promise<void>;
  /** Marks an entry as `parked`. An unknown id is ignored. */
  parkEntry(id: string): Promise<void>;
  /** Deletes an entry. An unknown id is ignored. */
  deleteEntry(id: string): Promise<void>;
  /** Reads the entries, the oldest first. */
  listEntries(): Promise<readonly NeedsYouEntry[]>;
  /** Adds a quest's response to the log. The seat never reads it back. */
  appendResponse(response: TypedResponse): Promise<void>;
  /** Reads the parked quest, `undefined` when there is none. */
  readParked(): Promise<ParkedQuest | undefined>;
  /** Writes the parked quest, or clears it. */
  writeParked(parked: ParkedQuest | undefined): Promise<void>;
  /**
   * The path of a quest's state file, the same at every call. Its folder
   * exists, so the quest can write at once; the file is the quest's to make,
   * and the seat never reads it.
   */
  stateFile(questId: string): string;
  /** Whether a quest's state file exists. */
  hasState(questId: string): Promise<boolean>;
  /** Deletes a quest's state file. Its path stays writable. */
  dropState(questId: string): Promise<void>;
}

/** The part of the port that belongs to one run. */
export type RunRecords = Pick<
  SeatStore,
  'appendStatus' | 'forgetRun' | 'readMark' | 'statusesAfter' | 'watchSpans' | 'watchStarted' | 'watchStopped' | 'writeMark'
>;

/** The part of the port that tells of a quest's own state file. */
export type StateFiles = Pick<SeatStore, 'dropState' | 'hasState' | 'stateFile'>;
