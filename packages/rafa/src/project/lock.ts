/**
 * `rafa.lock`, the tracked record of which rafa a project was last
 * brought to (#714) and of the hub its clones must be adopted by (#1493).
 *
 * It sits at the root of the checkout, beside `package.json`, rather than
 * under `.rafa/`: many projects ignore `.rafa/` in git, and the lock is
 * meant to be tracked. It is JSON that rafa writes and nobody edits.
 *
 * ## The sections
 *
 * | Section | Holds |
 * |---|---|
 * | `rafa` | the rafa version, a string |
 * | `hub` | the hub's id, the project's id and `adoption: "required"` ({@link HubLockSection}) |
 * | `project` | the settings the hub reads, by dotted key, with their digest ({@link ProjectLockSection}) |
 *
 * `lockfileVersion` is the format. A lock holding `rafa` alone is written
 * in format 1, the bytes rafa wrote before the other two sections existed.
 * The first `hub` or `project` section makes it format 2, which an older
 * rafa refuses instead of dropping the sections it does not know. A lock
 * may hold `hub` or `project` and no `rafa`: each writer writes its own
 * section and never makes up another's.
 *
 * ## A write takes one section
 *
 * {@link withLockSection} replaces the text of that one value, or adds the
 * section, and leaves every other byte where it was, the other sections'
 * spacing and key order included. A `JSON.parse` / `JSON.stringify` round
 * trip would not. The exception is a lock that ends up holding `rafa`
 * alone, which is written whole.
 *
 * ## What is refused
 *
 * A format this rafa does not read, a section it does not know, a section
 * twice and a section of the wrong shape are each a {@link ProjectLockError}
 * naming the file, on a write as on a read, and a refused write changes
 * nothing. The refusal of a `hub` or `project` section never repeats a
 * value it holds. The digest's shape is checked here, and never whether it
 * matches `keys`.
 *
 * This file imports nothing from `../core/config/`, so a config section
 * file can read the lock without closing an import cycle.
 */
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseSemanticVersion } from './semantic-version.js';

/** The lock's file name, at the root of the checkout. */
export const LOCK_FILE = 'rafa.lock';

/** The format of a lock holding `rafa` alone. */
export const LOCKFILE_VERSION = 1;

/** The format of a lock holding a `hub` or a `project` section. */
export const SECTIONED_LOCKFILE_VERSION = 2;

/** The `hub` section: every clone's store must be adopted by this hub. */
export interface HubLockSection {
  /** The hub's id, the UUID it answers as `hubId` on `/v1/status`. */
  readonly id: string;
  /** The project's id on the hub: the sha of the repository's root commit. */
  readonly project: string;
  /** What the lock asks of a clone. */
  readonly adoption: 'required';
}

/** The `project` section: the settings the hub reads, flattened. */
export interface ProjectLockSection {
  /** The digest of `keys`, as `sha256:` and 64 hex digits. */
  readonly digest: string;
  /** Each setting's value, by its dotted key. */
  readonly keys: Readonly<Record<string, unknown>>;
}

/** What each section holds, by its name in the file. */
export interface LockSections {
  readonly rafa: string;
  readonly hub: HubLockSection;
  readonly project: ProjectLockSection;
}

/** The name of a section. */
export type LockSectionName = keyof LockSections;

/** What a lock records; a section it does not hold is null. */
export interface ProjectLock {
  /** The format the file is written in. */
  readonly lockfileVersion: number;
  /** The rafa version the project was last brought to. */
  readonly rafa: string | null;
  /** The hub the lock requires adoption by. A lock without it requires none. */
  readonly hub: HubLockSection | null;
  /** The settings the hub reads. */
  readonly project: ProjectLockSection | null;
}

/** A lock that is there and cannot be read as one. */
export class ProjectLockError extends Error {
  override readonly name = 'ProjectLockError';
}

/** The sections, in the order they are written. */
const SECTION_NAMES: readonly LockSectionName[] = ['rafa', 'hub', 'project'];

/** Every top-level key a lock may hold, in the order they are written. */
const LOCK_KEYS: readonly string[] = ['lockfileVersion', ...SECTION_NAMES];

const HUB_KEYS: readonly string[] = ['id', 'project', 'adoption'];
const PROJECT_KEYS: readonly string[] = ['digest', 'keys'];

/** A hub's id as every rafa file spells it: a UUID in lower case. */
export const HUB_ID: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A project's id as the lock spells it: the sha of a root commit, in lower case. */
export const ROOT_COMMIT: RegExp = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** The lock's path under `root`. */
export function lockPath(root: string): string {
  return join(root, LOCK_FILE);
}

/** A whole lock in `format` holding one section, as text. */
function lockText(format: number, section: LockSectionName, value: unknown): string {
  return `${JSON.stringify({ lockfileVersion: format, [section]: value }, null, 2)}\n`;
}

/** The text a lock recording `version` and nothing else is written as. */
export function projectLockText(version: string): string {
  return lockText(LOCKFILE_VERSION, 'rafa', version);
}

/** True when `path` is a link, whether or not it resolves. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function refuse(problem: string): never {
  throw new ProjectLockError(`${LOCK_FILE} ${problem}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One top-level member of the lock's text: its key, and where its value starts and ends. */
interface LockMember {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

/** The first index at or after `at` that holds no JSON whitespace. */
function afterSpace(text: string, at: number): number {
  let index = at;
  while (' \t\n\r'.includes(text.charAt(index)) && index < text.length) index += 1;
  return index;
}

/** The index after the string that opens at `at`. */
function afterString(text: string, at: number): number {
  let index = at + 1;
  while (text.charAt(index) !== '"') {
    index += text.charAt(index) === '\\'
      ? 2
      : 1;
  }
  return index + 1;
}

/** The index after the value that opens at `at`. */
function afterValue(text: string, at: number): number {
  let depth = 0;
  let index = at;
  while (index < text.length) {
    const char = text.charAt(index);
    if (depth === 0 && index > at && ', \t\n\r}'.includes(char)) return index;
    if (char === '"') {
      index = afterString(text, index);
    } else {
      if (char === '{' || char === '[') depth += 1;
      if (char === '}' || char === ']') depth -= 1;
      index += 1;
    }
  }
  return index;
}

/**
 * The top-level members of `text`, in the file's order, a key given twice
 * listed twice. `text` must already have parsed as a JSON object: the walk
 * checks nothing.
 */
function membersOf(text: string): readonly LockMember[] {
  const members: LockMember[] = [];
  let index = afterSpace(text, text.indexOf('{') + 1);
  while (text.charAt(index) === '"') {
    const keyEnd = afterString(text, index);
    const key = JSON.parse(text.slice(index, keyEnd)) as string;
    const start = afterSpace(text, afterSpace(text, keyEnd) + 1);
    const end = afterValue(text, start);
    members.push({ key, start, end });
    const next = afterSpace(text, end);
    index = text.charAt(next) === ','
      ? afterSpace(text, next + 1)
      : next;
  }
  return members;
}

/** The fields of a section, or a refusal when it is no object or holds a key it should not. */
function fieldsOf(section: LockSectionName, value: unknown, known: readonly string[]): Record<string, unknown> {
  if (!isObject(value)) refuse(`has a misshapen ${section} section: it is no JSON object`);
  const unknown = Object.keys(value).find((key) => !known.includes(key));
  if (unknown !== undefined) refuse(`has a misshapen ${section} section: it holds the key ${JSON.stringify(unknown)}`);
  return value;
}

/** `value` as a string of `shape`, or a refusal saying what the field should be. */
function shaped(section: LockSectionName, field: string, value: unknown, shape: RegExp, wanted: string): string {
  if (typeof value !== 'string' || !shape.test(value)) {
    refuse(`has a misshapen ${section} section: its ${field} is not ${wanted}`);
  }
  return value;
}

/** The `rafa` section; `alone` when the lock holds no other, which makes it required. */
function rafaOf(value: unknown, alone: boolean): string | null {
  if (value === undefined && !alone) return null;
  if (typeof value !== 'string' || parseSemanticVersion(value) === null) {
    refuse(`names rafa ${JSON.stringify(value)}, which is no version`);
  }
  return value;
}

/** The `hub` section, or null when the lock holds none. */
function hubOf(value: unknown): HubLockSection | null {
  if (value === undefined) return null;
  const fields = fieldsOf('hub', value, HUB_KEYS);
  const id = shaped('hub', 'id', fields['id'], HUB_ID, 'a UUID');
  const project = shaped('hub', 'project', fields['project'], ROOT_COMMIT, 'a root commit sha');
  if (fields['adoption'] !== 'required') refuse('has a misshapen hub section: its adoption is not "required"');
  return { id, project, adoption: 'required' };
}

/** The `project` section, or null when the lock holds none. */
function projectOf(value: unknown): ProjectLockSection | null {
  if (value === undefined) return null;
  const fields = fieldsOf('project', value, PROJECT_KEYS);
  const digest = shaped('project', 'digest', fields['digest'], DIGEST, 'sha256: and 64 hex digits');
  const keys = fields['keys'];
  if (!isObject(keys)) refuse('has a misshapen project section: its keys is no JSON object');
  return { digest, keys };
}

/** The refusal of a top-level key that `format` does not hold, or that is there twice. */
function refuseStrayKeys(keys: readonly string[], format: number): void {
  const unknown = keys.find((key) => !LOCK_KEYS.includes(key));
  if (unknown !== undefined) refuse(`holds a section this rafa does not know: ${JSON.stringify(unknown)}`);
  const twice = keys.find((key, index) => keys.indexOf(key) !== index);
  if (twice !== undefined) refuse(`holds ${twice} twice`);
  if (format === SECTIONED_LOCKFILE_VERSION) return;
  const early = keys.find((key) => key === 'hub' || key === 'project');
  if (early !== undefined) {
    refuse(`holds a ${early} section in lockfileVersion ${String(format)}, which holds rafa alone`);
  }
}

/**
 * `text` read as a lock, so a lock held anywhere but on disk (a git blob)
 * is read by the same rules as the file.
 *
 * @throws ProjectLockError, naming `rafa.lock`, for text that is not JSON
 * or that the module note lists as refused.
 */
export function parseProjectLock(text: string): ProjectLock {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    refuse('is not JSON');
  }
  if (!isObject(value)) refuse('holds no JSON object');
  const format = value['lockfileVersion'];
  if (format !== LOCKFILE_VERSION && format !== SECTIONED_LOCKFILE_VERSION) {
    refuse(`is in lockfileVersion ${String(format)}, and this rafa reads ${String(LOCKFILE_VERSION)}`
      + ` and ${String(SECTIONED_LOCKFILE_VERSION)}: a newer rafa wrote it`);
  }
  refuseStrayKeys(membersOf(text).map((member) => member.key), format);
  const hub = hubOf(value['hub']);
  const project = projectOf(value['project']);
  return { lockfileVersion: format, rafa: rafaOf(value['rafa'], hub === null && project === null), hub, project };
}

/** The text of the lock under `root`, or null when there is none. */
function readLockText(root: string): string | null {
  const path = lockPath(root);
  if (!existsSync(path)) {
    if (isLink(path)) refuse('is a link to nothing');
    return null;
  }
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const said = error instanceof Error
      ? error.message
      : String(error);
    refuse(`could not be read: ${said}`);
  }
}

/**
 * The lock under `root`, or null when there is none.
 *
 * @throws ProjectLockError for a lock that cannot be read, is a link to
 * nothing, or that {@link parseProjectLock} refuses.
 */
export function readProjectLock(root: string): ProjectLock | null {
  const text = readLockText(root);
  return text === null
    ? null
    : parseProjectLock(text);
}

/** `text` with the value of `member` replaced. */
function replaceValue(text: string, member: LockMember, value: string): string {
  return `${text.slice(0, member.start)}${value}${text.slice(member.end)}`;
}

/** `text` with `section` set to `value`: in place when it holds one, else after the sections written before it. */
function setMember(text: string, section: LockSectionName, value: unknown): string {
  const members = membersOf(text);
  const written = JSON.stringify(value, null, 2).replaceAll('\n', '\n  ');
  const there = members.find((member) => member.key === section);
  if (there !== undefined) return replaceValue(text, there, written);
  const rank = LOCK_KEYS.indexOf(section);
  const end = Math.max(...members
    .filter((member) => LOCK_KEYS.indexOf(member.key) < rank)
    .map((member) => member.end));
  return `${text.slice(0, end)},\n  ${JSON.stringify(section)}: ${written}${text.slice(end)}`;
}

/** `text` with its format set to {@link SECTIONED_LOCKFILE_VERSION}. */
function sectioned(text: string): string {
  const format = membersOf(text).find((member) => member.key === 'lockfileVersion');
  return format === undefined
    ? text
    : replaceValue(text, format, String(SECTIONED_LOCKFILE_VERSION));
}

/**
 * The lock `text` with `section` set to `value` and every byte of the
 * other sections kept; `text` is null for a project with no lock. The
 * module note says which format it comes out in.
 *
 * @throws ProjectLockError when `text` does not read as a lock, or when
 * `value` would leave one that does not.
 */
export function withLockSection<Name extends LockSectionName>(
  text: string | null,
  section: Name,
  value: LockSections[Name],
): string {
  const lock = text === null
    ? null
    : parseProjectLock(text);
  const rafaAlone = section === 'rafa' && (lock?.hub ?? null) === null && (lock?.project ?? null) === null;
  let next: string;
  if (rafaAlone) next = lockText(LOCKFILE_VERSION, section, value);
  else if (text === null) next = lockText(SECTIONED_LOCKFILE_VERSION, section, value);
  else next = sectioned(setMember(text, section, value));
  parseProjectLock(next);
  return next;
}

/**
 * Writes one section of the lock under `root`, creating the lock when
 * there is none; see {@link withLockSection}.
 *
 * @throws ProjectLockError, with nothing written, for a lock there that
 * does not read as one or a `value` of the wrong shape.
 */
export function writeLockSection<Name extends LockSectionName>(
  root: string,
  section: Name,
  value: LockSections[Name],
): void {
  writeLockSections(root, { [section]: value });
}

/**
 * Writes every section `sections` names into the lock under `root` in one
 * write, so a reader never finds a lock with one of them and not the
 * other; see {@link withLockSection}.
 *
 * @throws ProjectLockError, with nothing written, for a lock there that
 * does not read as one or a value of the wrong shape.
 */
export function writeLockSections(root: string, sections: Readonly<Partial<LockSections>>): void {
  let text = readLockText(root);
  for (const name of SECTION_NAMES) {
    const value = sections[name];
    if (value !== undefined) text = withLockSection(text, name, value);
  }
  if (text !== null) writeFileSync(lockPath(root), text, 'utf8');
}

/** Writes the `rafa` section of the lock under `root`, recording `version`; see {@link writeLockSection}. */
export function writeProjectLock(root: string, version: string): void {
  writeLockSection(root, 'rafa', version);
}
