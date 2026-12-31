/**
 * The seat's records in memory, gone with the process: for tests, and for a
 * host that has no folder to keep them in.
 *
 * State files are the exception. A quest is another program and can only
 * write to a disk, so they are in a temporary folder, made when the first
 * one is asked for and left to the system to clear.
 */
import type { WatchMark } from './records.js';
import type { NeedsYouEntry, ParkedQuest, RunRecords, SeatStore, StoredStatus, WatchSpan } from './store.js';
import type { SeatMessage } from '../contract/events.js';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createStateFiles } from './disk.js';
import { jsonCopy, pairWatches, parkedFields, withOpened, withoutEntry, withParked } from './records.js';

/** What is known of one run. */
interface RunRecord {
  readonly statuses: readonly StoredStatus[];
  readonly mark: number;
  readonly watches: readonly WatchMark[];
}

const NEW_RUN: RunRecord = { statuses: [], mark: 0, watches: [] };

function createRunMemory(): RunRecords {
  let runs: ReadonlyMap<string, RunRecord> = new Map();

  const recordOf = (run: string): RunRecord => runs.get(run) ?? NEW_RUN;
  const update = (run: string, change: Partial<RunRecord>): void => {
    runs = new Map([...runs, [run, { ...recordOf(run), ...change }]]);
  };
  const addWatch = (run: string, mark: WatchMark): void => update(run, { watches: [...recordOf(run).watches, mark] });

  return {
    async appendStatus(run: string, at: number, message: SeatMessage): Promise<StoredStatus> {
      const { statuses } = recordOf(run);
      const status = jsonCopy({ seq: statuses.length + 1, at, message });
      update(run, { statuses: [...statuses, status] });
      return status;
    },
    async statusesAfter(run: string, seq: number): Promise<readonly StoredStatus[]> {
      return recordOf(run).statuses.filter((status) => status.seq > seq);
    },
    async readMark(run: string): Promise<number> {
      return recordOf(run).mark;
    },
    async writeMark(run: string, seq: number): Promise<void> {
      update(run, { mark: seq });
    },
    async watchStarted(run: string, at: number): Promise<void> {
      addWatch(run, { event: 'started', at });
    },
    async watchStopped(run: string, at: number): Promise<void> {
      addWatch(run, { event: 'stopped', at });
    },
    async watchSpans(run: string): Promise<readonly WatchSpan[]> {
      return pairWatches(recordOf(run).watches);
    },
    async forgetRun(run: string): Promise<void> {
      runs = new Map([...runs].filter(([kept]) => kept !== run));
    },
  };
}

/**
 * Makes a store that keeps its records in memory.
 *
 * @returns The store, empty.
 */
export function createMemoryStore(): SeatStore {
  let entries: readonly NeedsYouEntry[] = [];
  let parkedQuest: ParkedQuest | undefined;
  let questsDir: string | undefined;

  return {
    ...createRunMemory(),
    ...createStateFiles(() => questsDir ??= mkdtempSync(join(tmpdir(), 'side-quest-'))),
    async openEntry(entry: NeedsYouEntry): Promise<void> {
      entries = withOpened(entries, entry);
    },
    async parkEntry(id: string): Promise<void> {
      entries = withParked(entries, id);
    },
    async deleteEntry(id: string): Promise<void> {
      entries = withoutEntry(entries, id);
    },
    async listEntries(): Promise<readonly NeedsYouEntry[]> {
      return entries;
    },
    async appendResponse(): Promise<void> {
      // The port reads no response back, so there is nothing to keep one for.
    },
    async readParked(): Promise<ParkedQuest | undefined> {
      return parkedQuest;
    },
    async writeParked(parked: ParkedQuest | undefined): Promise<void> {
      parkedQuest = parked && parkedFields(parked);
    },
  };
}
