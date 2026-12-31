/**
 * How one entry of a record of moves reads: whether its old name is still
 * `valid`, is met with a warning (`warn`), or is refused (`refuse`).
 *
 * | Record | Condition | Stage |
 * |---|---|---|
 * | rafa's | a pin is set and the entry's `validTo` is after it | `valid` |
 * | rafa's | otherwise | `warn` below `expires`, `refuse` from it, by the installed rafa version |
 * | a project's | the project has a version | `warn` below `expires`, `refuse` from it, by that version |
 * | a project's | the project has no version | the entry's own `stage`, else `warn` |
 *
 * The pin is `writtenFor`, the rafa version the project was written for. It
 * is read against rafa's record alone, and it wins past the expiry too: the
 * warning about an old pin is `rafa doctor`'s, not this reading's.
 *
 * An entry's own `stage` decides in one case, a project with no version,
 * where nothing says that `expires` was reached. Anywhere else it has no
 * effect, in rafa's record included.
 *
 * `dangerous.movesWarnOnly` turns every `refuse` into `warn`, the one
 * written by hand included.
 *
 * Versions order by semver precedence, so a prerelease of the expiry,
 * `1.0.0-rc.1`, is below it and still reads `warn`.
 *
 * {@link moveStage} reads what it is given and nothing else. The version of
 * a project comes from `./project-version.ts`.
 */
import type { MoveEntry, MoveStage } from '@open-tomato/rafa/core/config';
import type { SemanticVersion } from '@open-tomato/rafa/project/semantic-version';

import { compareVersions, parseSemanticVersion } from '@open-tomato/rafa/project/semantic-version';

/** How an entry reads: its old name is still valid, or one of the two stages. */
export type MoveReading = 'valid' | MoveStage;

/** What an entry of rafa's own record is read against. */
export interface RafaMoveContext {
  readonly record: 'rafa';
  /** The installed rafa version. */
  readonly version: string;
  /** The project's `writtenFor`, or null when it sets none. */
  readonly pin: string | null;
  /** `dangerous.movesWarnOnly`. */
  readonly warnOnly: boolean;
}

/** What an entry of a project's record is read against. The pin says nothing of it. */
export interface ProjectMoveContext {
  readonly record: 'project';
  /** The project's own version, or null when it has none. */
  readonly version: string | null;
  /** `dangerous.movesWarnOnly`. */
  readonly warnOnly: boolean;
}

/** Whose record an entry is in, with what that record is read against. */
export type MoveContext = RafaMoveContext | ProjectMoveContext;

/** `raw` parsed. Throws naming `what` when it is no version, which no reader of these values lets through. */
function versionOf(raw: string, what: string): SemanticVersion {
  const parsed = parseSemanticVersion(raw);
  if (parsed === null) throw new Error(`${what} is "${raw}", which is no version`);
  return parsed;
}

/** `warn` while `version` is below the entry's `expires`, `refuse` from it. */
function stageAt(entry: MoveEntry, version: string): MoveStage {
  const reached = compareVersions(
    versionOf(version, 'the version a move is read at'),
    versionOf(entry.expires, `expires of the move of ${entry.old}`),
  ) >= 0;
  return reached
    ? 'refuse'
    : 'warn';
}

/** True when the project was written for a rafa in which the old name was still valid. */
function validAtPin(entry: MoveEntry, pin: string): boolean {
  return compareVersions(
    versionOf(entry.validTo, `validTo of the move of ${entry.old}`),
    versionOf(pin, 'writtenFor'),
  ) > 0;
}

/** The reading of `entry` before `dangerous.movesWarnOnly` is applied. */
function readingOf(entry: MoveEntry, context: MoveContext): MoveReading {
  if (context.record === 'project') {
    return context.version === null
      ? entry.stage ?? 'warn'
      : stageAt(entry, context.version);
  }
  return context.pin !== null && validAtPin(entry, context.pin)
    ? 'valid'
    : stageAt(entry, context.version);
}

/**
 * How `entry` reads in `context`; see the table of the module note. Throws
 * when a version it compares is none: the config and record readers refuse
 * such a value, so one here is a fault of the caller.
 */
export function moveStage(entry: MoveEntry, context: MoveContext): MoveReading {
  const reading = readingOf(entry, context);
  return reading === 'refuse' && context.warnOnly
    ? 'warn'
    : reading;
}
