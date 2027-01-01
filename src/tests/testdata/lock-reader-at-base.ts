/**
 * A fixture: the reader of `rafa.lock` as it stood before the lock had
 * sections, copied from `packages/rafa-release/src/project/lock.ts` at
 * commit `76b3962a`. It stands for an older rafa meeting a lock a newer
 * one wrote, so it is never brought up to date with the reader in core.
 *
 * The code is the base's, byte for byte, but for two things: the module
 * note is this one, and `parseSemanticVersion` is read from core, where
 * it moved to.
 */
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { parseSemanticVersion } from '@open-tomato/rafa/project/semantic-version';

/** The lock's file name, at the project root. */
export const LOCK_FILE = 'rafa.lock';

/** The format this rafa reads and writes. */
export const LOCKFILE_VERSION = 1;

/** What a lock records. */
export interface ProjectLock {
  /** The format the file is written in. */
  readonly lockfileVersion: number;
  /** The rafa version the project was last brought to. */
  readonly rafa: string;
}

/** A lock that is there and cannot be read as one. */
export class ProjectLockError extends Error {
  override readonly name = 'ProjectLockError';
}

/** The lock's path under `root`. */
export function lockPath(root: string): string {
  return join(root, LOCK_FILE);
}

/** The text a lock recording `version` is written as. */
export function projectLockText(version: string): string {
  const lock: ProjectLock = { lockfileVersion: LOCKFILE_VERSION, rafa: version };
  return `${JSON.stringify(lock, null, 2)}\n`;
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

/** `value` as a lock, or a refusal naming what is wrong with it. */
function lockOf(value: unknown): ProjectLock {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) refuse('holds no JSON object');
  const record = value as Record<string, unknown>;
  const format = record['lockfileVersion'];
  if (format !== LOCKFILE_VERSION) {
    refuse(`is in lockfileVersion ${String(format)}, and this rafa reads ${String(LOCKFILE_VERSION)}: a newer rafa wrote it`);
  }
  const rafa = record['rafa'];
  if (typeof rafa !== 'string' || parseSemanticVersion(rafa) === null) {
    refuse(`names rafa ${JSON.stringify(rafa)}, which is no version`);
  }
  return { lockfileVersion: LOCKFILE_VERSION, rafa };
}

/**
 * The lock under `root`, or null when there is none.
 *
 * @throws ProjectLockError for a lock that cannot be read, is a link to
 * nothing, is not JSON, is in another format, or names no version.
 */
export function readProjectLock(root: string): ProjectLock | null {
  const path = lockPath(root);
  if (!existsSync(path)) {
    if (isLink(path)) refuse('is a link to nothing');
    return null;
  }
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    refuse(`could not be read: ${messageOf(error)}`);
  }
  return parseProjectLock(text);
}

/**
 * `text` read as a lock, so a lock held anywhere but on disk (a git blob)
 * is read by the same rules as the file.
 *
 * @throws ProjectLockError, naming `rafa.lock`, for text that is not JSON,
 * is in another format, or names no version.
 */
export function parseProjectLock(text: string): ProjectLock {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    refuse('is not JSON');
  }
  return lockOf(value);
}

/** Writes the lock recording `version` under `root`, replacing any there. */
export function writeProjectLock(root: string, version: string): void {
  writeFileSync(lockPath(root), projectLockText(version), 'utf8');
}
