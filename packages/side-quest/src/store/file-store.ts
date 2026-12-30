/**
 * The seat's records as files in one folder, which any program can read:
 *
 * ```
 * <dir>/quests/<quest id>/state        the quest's own; the seat never reads it
 * <dir>/runs/<run>/statuses.ndjson     statuses, each with its number
 * <dir>/runs/<run>/mark                the number of the last status shown
 * <dir>/runs/<run>/watch.ndjson        when a seat started and stopped watching
 * <dir>/needs-you.json                 open and parked entries
 * <dir>/responses.ndjson               typed responses
 * <dir>/parked.json                    the parked quest and the person's note
 * ```
 *
 * A run and a quest are encoded in the folder name ({@link folderName}).
 * Nothing is kept in memory, so a second store on the folder goes on where
 * the first one stopped. No lock is taken: two processes that write the
 * record of one run at the same moment can give two statuses one number.
 */
import type { NeedsYouEntry, ParkedQuest, RunRecords, SeatStore, StoredStatus, WatchSpan } from './store.js';
import type { SeatMessage } from '../contract/events.js';
import type { TypedResponse } from '../handlers/dispatch.js';

import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { appendLine, createStateFiles, folderName, readJson, readLines, readText, writeWhole } from './disk.js';
import { jsonCopy, pairWatches, parkedFields, parseEntry, parseParked, parseStatus, parseWatchMark, responseFields, withOpened, withoutEntry, withParked } from './records.js';

type Entries = Pick<SeatStore, 'deleteEntry' | 'listEntries' | 'openEntry' | 'parkEntry'>;

function writeJson(path: string, value: unknown): void {
  writeWhole(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** Reads a mark's text, 0 when it is not the number of a status. */
function parseMark(text: string): number {
  const seq = Number(text);
  return Number.isSafeInteger(seq) && seq > 0
    ? seq
    : 0;
}

function createRunFiles(runsDir: string): RunRecords {
  const fileOf = (run: string, name: string): string => join(runsDir, folderName(run), name);
  const readStatuses = (run: string): readonly StoredStatus[] => readLines(fileOf(run, 'statuses.ndjson'), parseStatus);

  return {
    async appendStatus(run: string, at: number, message: SeatMessage): Promise<StoredStatus> {
      const seq = (readStatuses(run).at(-1)?.seq ?? 0) + 1;
      const status = jsonCopy({ seq, at, message });
      appendLine(fileOf(run, 'statuses.ndjson'), status);
      return status;
    },
    async statusesAfter(run: string, seq: number): Promise<readonly StoredStatus[]> {
      return readStatuses(run).filter((status) => status.seq > seq);
    },
    async readMark(run: string): Promise<number> {
      return parseMark(readText(fileOf(run, 'mark')));
    },
    async writeMark(run: string, seq: number): Promise<void> {
      writeWhole(fileOf(run, 'mark'), `${seq}\n`);
    },
    async watchStarted(run: string, at: number): Promise<void> {
      appendLine(fileOf(run, 'watch.ndjson'), { event: 'started', at });
    },
    async watchStopped(run: string, at: number): Promise<void> {
      appendLine(fileOf(run, 'watch.ndjson'), { event: 'stopped', at });
    },
    async watchSpans(run: string): Promise<readonly WatchSpan[]> {
      return pairWatches(readLines(fileOf(run, 'watch.ndjson'), parseWatchMark));
    },
    async forgetRun(run: string): Promise<void> {
      rmSync(join(runsDir, folderName(run)), { recursive: true, force: true });
    },
  };
}

function createEntryFile(path: string): Entries {
  const read = (): readonly NeedsYouEntry[] => {
    const value = readJson(path);
    return Array.isArray(value)
      ? value.map(parseEntry).filter((entry) => entry !== undefined)
      : [];
  };

  return {
    async openEntry(entry: NeedsYouEntry): Promise<void> {
      writeJson(path, withOpened(read(), entry));
    },
    async parkEntry(id: string): Promise<void> {
      writeJson(path, withParked(read(), id));
    },
    async deleteEntry(id: string): Promise<void> {
      writeJson(path, withoutEntry(read(), id));
    },
    async listEntries(): Promise<readonly NeedsYouEntry[]> {
      return read();
    },
  };
}

/**
 * Makes a store that keeps its records as files.
 *
 * @param dir - The folder to keep them in. It is made at the first write.
 * @returns The store.
 */
export function createFileStore(dir: string): SeatStore {
  const parkedFile = join(dir, 'parked.json');

  return {
    ...createRunFiles(join(dir, 'runs')),
    ...createEntryFile(join(dir, 'needs-you.json')),
    ...createStateFiles(() => join(dir, 'quests')),
    async appendResponse(response: TypedResponse): Promise<void> {
      appendLine(join(dir, 'responses.ndjson'), responseFields(response));
    },
    async readParked(): Promise<ParkedQuest | undefined> {
      return parseParked(readJson(parkedFile));
    },
    async writeParked(parked: ParkedQuest | undefined): Promise<void> {
      if (parked === undefined) rmSync(parkedFile, { force: true });
      else writeJson(parkedFile, parkedFields(parked));
    },
  };
}
