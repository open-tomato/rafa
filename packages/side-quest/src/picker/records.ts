/**
 * What the picker knows of a quest, and the port a host hands its quests
 * over through.
 *
 * A record is written by a person or a team, so each one is checked by hand:
 * a bad one is left out and named, and the others stay offered.
 */
import { readFile } from 'node:fs/promises';

import { isAbsentOr, isAmount, isFields, isText } from '../contract/codec.js';

/** One quest a person can pick. */
export interface QuestRecord {
  /** The quest's id, the only one of its name in a list. */
  readonly id: string;
  /** The name the picker shows. */
  readonly name: string;
  /** The program and its arguments, at least the program. */
  readonly command: readonly string[];
  /** What sort of quest it is. */
  readonly kind: 'game' | 'chore' | 'card';
  /** How long it usually takes, as its author declares it, never learned from plays; left out when unknown. */
  readonly usualMs?: number;
  /** Whether it changes the repository or the system. */
  readonly changes: boolean;
  /** Who offers it. */
  readonly source: 'built-in' | 'team' | 'personal';
}

/** Where a host's quests come from. */
export interface QuestSource {
  /** Reads the quests, in the order to offer them. */
  list(): Promise<readonly QuestRecord[]>;
}

/** A list of records as it was read: the good ones, and what was wrong with the others. */
export interface ParsedRecords {
  /** The records that passed, in the given order. */
  readonly records: readonly QuestRecord[];
  /** One line for each record left out, naming it by its place from 1 up. */
  readonly problems: readonly string[];
}

/** A record, or the line that says what is wrong with it. */
type Checked = { readonly record: QuestRecord } | { readonly problem: string };

function isName(value: unknown): value is string {
  return isText(value) && value !== '';
}

function isCommand(value: unknown): value is readonly string[] {
  return Array.isArray(value) && isName(value[0]) && value.every(isText);
}

function isKind(value: unknown): value is QuestRecord['kind'] {
  return value === 'game' || value === 'chore' || value === 'card';
}

function isLength(value: unknown): value is number {
  return isAmount(value) && value > 0;
}

function isSource(value: unknown): value is QuestRecord['source'] {
  return value === 'built-in' || value === 'team' || value === 'personal';
}

/** Checks one value, and answers a record holding the known fields alone. */
function checkRecord(value: unknown): Checked {
  if (!isFields(value)) return { problem: 'must be an object' };
  const { id, name, command, kind, usualMs, changes, source } = value;
  if (!isName(id)) return { problem: 'id must be a text that is not empty' };
  if (!isName(name)) return { problem: 'name must be a text that is not empty' };
  if (!isCommand(command)) return { problem: 'command must be a list of texts that starts with the program' };
  if (!isKind(kind)) return { problem: 'kind must be game, chore or card' };
  if (!isAbsentOr(usualMs, isLength)) return { problem: 'usualMs must be a number over 0, or left out' };
  if (typeof changes !== 'boolean') return { problem: 'changes must be true or false' };
  if (!isSource(source)) return { problem: 'source must be built-in, team or personal' };
  return {
    record: { id, name, command: [...command], kind, ...(usualMs !== undefined && { usualMs }), changes, source },
  };
}

/** Adds one checked value to the list. The first record of an id keeps it. */
function withChecked(parsed: ParsedRecords, checked: Checked, index: number): ParsedRecords {
  const { records, problems } = parsed;
  const refused = (problem: string): ParsedRecords => ({
    records,
    problems: [...problems, `record ${index + 1}: ${problem}`],
  });
  if ('problem' in checked) return refused(checked.problem);
  const { record } = checked;
  return records.some(({ id }) => id === record.id)
    ? refused(`id ${JSON.stringify(record.id)} is taken by an earlier record`)
    : { records: [...records, record], problems };
}

/**
 * Reads a parsed JSON value as a list of quests, each record on its own.
 *
 * @param value - Anything `JSON.parse` answers.
 * @returns The good records with their known fields alone, and one problem for each of the others.
 */
export function parseQuestRecords(value: unknown): ParsedRecords {
  return Array.isArray(value)
    ? value.map(checkRecord).reduce<ParsedRecords>(withChecked, { records: [], problems: [] })
    : { records: [], problems: ['the quest list must be an array'] };
}

async function readRecords(path: string): Promise<ParsedRecords> {
  try {
    return parseQuestRecords(JSON.parse(await readFile(path, 'utf8')) as unknown);
  } catch (error) {
    const reason = error instanceof Error
      ? error.message
      : String(error);
    return { records: [], problems: [`the quest list cannot be read: ${reason}`] };
  }
}

/**
 * Makes a source that reads its quests from a JSON file, anew at each call.
 * A file that is missing or damaged never stops a wait: it gives an empty list.
 *
 * @param path - The file, holding an array of {@link QuestRecord}.
 * @param report - Told of each problem, after the file's path. Without it, problems are dropped.
 * @returns The source.
 */
export function createFileQuestSource(path: string, report?: (problem: string) => void): QuestSource {
  return {
    async list(): Promise<readonly QuestRecord[]> {
      const { records, problems } = await readRecords(path);
      problems.forEach((problem) => report?.(`${path}: ${problem}`));
      return records;
    },
  };
}
