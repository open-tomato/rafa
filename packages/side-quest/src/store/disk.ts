/**
 * Files as the store uses them. Everything here is synchronous, so a read
 * and the write that follows it are one step for every other call of the
 * process: two statuses appended without waiting never get one number.
 *
 * A file that is missing, or that does not hold what it should, reads as
 * empty. Any other fault, such as a folder that may not be read, throws.
 */
import type { StateFiles } from './store.js';

import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The folder of the empty id. No encoded id is this, since a `%` there always has two more characters after it. */
const EMPTY_ID_FOLDER = '%';

const NEWLINE = '\n';
const NEWLINE_BYTE = NEWLINE.charCodeAt(0);

/**
 * The folder name of a run or a quest. An id comes from outside, so it
 * never names a folder as it is: the name holds no separator and no dot,
 * and no two ids give the same one. A disk that takes `A` and `a` for one
 * name, as macOS does by default, still joins two ids that differ in case alone.
 */
export function folderName(id: string): string {
  return id === ''
    ? EMPTY_ID_FOLDER
    : encodeURIComponent(id).replaceAll('.', '%2E');
}

/** Reads a file's text, empty when there is no file. */
export function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Not JSON: a damaged record reads as empty, which no parser takes for a value.
    return undefined;
  }
}

/** Reads a file of one JSON value, `undefined` when it holds none. */
export function readJson(path: string): unknown {
  return parseJson(readText(path));
}

/** Reads a file of one JSON value a line, leaving out the lines the parser refuses. */
export function readLines<T>(path: string, parse: (value: unknown) => T | undefined): readonly T[] {
  return readText(path)
    .split(NEWLINE)
    .map((line) => parse(parseJson(line)))
    .filter((value) => value !== undefined);
}

/** Whether an open file ends inside a line, as a write that was cut off leaves it. */
function endsInsideLine(file: number): boolean {
  const { size } = fstatSync(file);
  if (size === 0) return false;
  const last = new Uint8Array(1);
  readSync(file, last, 0, 1, size - 1);
  return last[0] !== NEWLINE_BYTE;
}

/** Adds one JSON value to a file as a line of its own, making the file and its folder. */
export function appendLine(path: string, value: unknown): void {
  const line = JSON.stringify(value) + NEWLINE;
  mkdirSync(dirname(path), { recursive: true });
  const file = openSync(path, 'a+');
  try {
    writeFileSync(file, endsInsideLine(file)
      ? NEWLINE + line
      : line);
  } finally {
    closeSync(file);
  }
}

/** Writes a whole file under a temporary name and renames it, so that no reader meets half of it. */
export function writeWhole(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * The state files of quests, each in its quest's folder.
 *
 * @param questsDir - Gives the folder that holds the quests' folders.
 */
export function createStateFiles(questsDir: () => string): StateFiles {
  const pathOf = (questId: string): string => join(questsDir(), folderName(questId), 'state');

  return {
    stateFile(questId: string): string {
      const path = pathOf(questId);
      mkdirSync(dirname(path), { recursive: true });
      return path;
    },
    async hasState(questId: string): Promise<boolean> {
      return existsSync(pathOf(questId));
    },
    async dropState(questId: string): Promise<void> {
      rmSync(pathOf(questId), { force: true });
    },
  };
}
