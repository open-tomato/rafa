/**
 * One entry of a record of moves, and the reader of a whole record.
 *
 * A move is a rename of a file, a folder or a config key, stated once as
 * one {@link MoveEntry}. rafa's own record and a project's `moves` list
 * share this format, so both go through {@link moveEntries}. The reader
 * sits here and not in `config-sections.ts`, which is at the size cap of
 * `context/source.md`.
 *
 * ## The interval of an old name
 *
 * The old name was valid from `validFrom` up to, not including, `validTo`,
 * the first version with the new name. So two entries whose intervals only
 * touch are one name used twice in turn, and both are kept. Two entries of
 * one kind and one old name whose intervals overlap would give one version
 * two answers, so the later of the two in the list is refused.
 *
 * Versions are read with `parseSemanticVersion` and ordered with
 * `compareVersions`, so `0.9.0` is lower than `0.10.0`.
 *
 * ## The rules of `expires`
 *
 * The old name is refused from `expires` on. Refusing a name breaks a
 * project still using it, and a break belongs to a major version, so
 * `expires` is `X.0.0` with X of 1 or more, with no prerelease and no build
 * tail. It is not lower than `validTo`: a name cannot be refused before the
 * new one exists.
 *
 * ## What the reader answers
 *
 * Unlike `listOf`, {@link moveEntries} answers its usable entries beside
 * the problems of the others, one problem per unusable entry, which names
 * the entry by its index and every fault it has. Whether a record with a
 * problem is refused whole is the caller's rule: the config loader refuses
 * a file on any problem. An overlap is held against the entries kept so
 * far, never against a refused one.
 *
 * An entry's names are kept as written. For the overlap alone, two paths
 * are compared normalised, so `./name` and `name/` are `name`; two config
 * keys are compared as written. The rest is as in every reader
 * (`config-sections.ts`): nothing is coerced, a null `stage` says nothing,
 * and a key an entry does not read is retained as a {@link ConfigExtra}.
 */
import type {
  ConfigExtra,
  Mapping,
  Reader,
  Reading,
  ValueAt,
} from './config-sections.js';
import type { SemanticVersion } from '../../project/semantic-version.js';

import { posix } from 'node:path';

import { compareVersions, parseSemanticVersion } from '../../project/semantic-version.js';

import {
  below,
  describeValue,
  isMapping,
  oneOf,
  refused,
  refusedWith,
  text,
} from './config-sections.js';

/** What a move can rename: a file or folder, or a key of the config. */
export const MOVE_KINDS = ['path', 'config-key'] as const;

/** One of the two kinds of move. */
export type MoveKind = (typeof MOVE_KINDS)[number];

/** What a check does on meeting an old name. */
export const MOVE_STAGES = ['warn', 'refuse'] as const;

/** One of the two stages of a move. */
export type MoveStage = (typeof MOVE_STAGES)[number];

/** One rename, as a record of moves states it; see the module note. */
export interface MoveEntry {
  /** The name before the move, as written. */
  readonly old: string;
  /** The name after it, as written. */
  readonly new: string;
  /** What was renamed. */
  readonly kind: MoveKind;
  /** The first version the old name was valid in. */
  readonly validFrom: string;
  /** The first version with the new name, where the old one stopped being valid. */
  readonly validTo: string;
  /** Who answers for the move. */
  readonly owner: string;
  /** The major version the old name is refused from. */
  readonly expires: string;
  /** The stage written by hand, or null when the entry names none. */
  readonly stage: MoveStage | null;
}

/** A version as written, and as its numbers. */
interface ReadVersion {
  readonly written: string;
  readonly parsed: SemanticVersion;
}

/** A usable entry, with what the overlap check compares. */
interface UsableMove {
  readonly entry: MoveEntry;
  readonly from: SemanticVersion;
  readonly to: SemanticVersion;
}

/** The keys an entry reads. */
const MOVE_KEYS: readonly string[] = ['old', 'new', 'kind', 'validFrom', 'validTo', 'owner', 'expires', 'stage'];

/** Reads a name or an owner. */
const entryText = text('a non-empty string');

/** Reads `kind`. */
const moveKind = oneOf(MOVE_KINDS);

/** Reads `stage`. */
const moveStage = oneOf(MOVE_STAGES);

/** Reads a string `accepts` takes the parsed version of. */
function versionThat(accepts: (version: SemanticVersion) => boolean, expected: string): Reader<ReadVersion> {
  return (raw, at) => {
    const parsed = typeof raw === 'string'
      ? parseSemanticVersion(raw)
      : null;
    return typeof raw !== 'string' || parsed === null || !accepts(parsed)
      ? refused(at, raw, expected)
      : { value: { written: raw, parsed }, problems: [], extras: [] };
  };
}

/** Reads `validFrom` and `validTo`. */
const anyVersion = versionThat(() => true, 'a version such as 1.2.0');

/** Reads `expires`; see "The rules of `expires`". */
const majorVersion = versionThat(
  (version) => version.major >= 1
    && version.minor === 0
    && version.patch === 0
    && version.prerelease === ''
    && version.build === '',
  'a major version, X.0.0 with X of 1 or more',
);

/** Reads the key `name` of `raw`, which an entry must carry. */
function required<T>(raw: Mapping, name: string, read: Reader<T>): Reading<T> {
  const value = raw[name];
  return value === undefined
    ? refusedWith([`${name} is missing`])
    : read(value, { label: name, key: name });
}

/** Reads the optional `stage` of `raw`; null when it is absent or null. */
function stageOf(raw: Mapping): Reading<MoveStage | null> {
  return raw['stage'] === undefined || raw['stage'] === null
    ? { value: null, problems: [], extras: [] }
    : moveStage(raw['stage'], { label: 'stage', key: 'stage' });
}

/** The faults of `validFrom` and `expires` against `validTo`, for those that were read. */
function orderFaults(
  from: ReadVersion | undefined,
  to: ReadVersion | undefined,
  expires: ReadVersion | undefined,
): readonly string[] {
  if (to === undefined) return [];
  const limit = `validTo, ${describeValue(to.written)}`;
  const faults: string[] = [];
  if (from !== undefined && compareVersions(from.parsed, to.parsed) >= 0) {
    faults.push(`validFrom is ${describeValue(from.written)}, expected a version lower than ${limit}`);
  }
  if (expires !== undefined && compareVersions(expires.parsed, to.parsed) < 0) {
    faults.push(`expires is ${describeValue(expires.written)}, expected a version not lower than ${limit}`);
  }
  return faults;
}

/** Reads one entry on its own; a problem here is a fault, with no label. */
function readMove(raw: unknown): Reading<UsableMove> {
  if (!isMapping(raw)) return refusedWith([`it is ${describeValue(raw)}, expected a mapping`]);

  const old = required(raw, 'old', entryText);
  const renamed = required(raw, 'new', entryText);
  const kind = required(raw, 'kind', moveKind);
  const from = required(raw, 'validFrom', anyVersion);
  const to = required(raw, 'validTo', anyVersion);
  const owner = required(raw, 'owner', entryText);
  const expires = required(raw, 'expires', majorVersion);
  const stage = stageOf(raw);

  const faults = [
    ...[old, renamed, kind, from, to, owner, expires, stage].flatMap((reading) => reading.problems),
    ...orderFaults(from.value, to.value, expires.value),
  ];
  if (
    faults.length > 0
    || old.value === undefined
    || renamed.value === undefined
    || kind.value === undefined
    || from.value === undefined
    || to.value === undefined
    || owner.value === undefined
    || expires.value === undefined
    || stage.value === undefined
  ) return refusedWith(faults);

  const entry: MoveEntry = Object.freeze({
    old: old.value,
    new: renamed.value,
    kind: kind.value,
    validFrom: from.value.written,
    validTo: to.value.written,
    owner: owner.value,
    expires: expires.value.written,
    stage: stage.value,
  });
  return { value: { entry, from: from.value.parsed, to: to.value.parsed }, problems: [], extras: [] };
}

/** The old name of `entry` as the overlap check compares it. */
function comparedName(entry: MoveEntry): string {
  return entry.kind === 'path'
    ? posix.normalize(entry.old).replace(/\/$/, '')
    : entry.old;
}

/** True when both moves rename one name of one kind over intervals that share a version. */
function overlaps(left: UsableMove, right: UsableMove): boolean {
  return left.entry.kind === right.entry.kind
    && comparedName(left.entry) === comparedName(right.entry)
    && compareVersions(left.from, right.to) < 0
    && compareVersions(right.from, left.to) < 0;
}

/** The interval of `entry`, as a problem spells it. */
function intervalOf(entry: MoveEntry): string {
  return `valid from ${entry.validFrom} to ${entry.validTo}`;
}

/** The keys of `raw` an entry does not read, retained under `at`. */
function extrasOf(raw: unknown, at: ValueAt): readonly ConfigExtra[] {
  if (!isMapping(raw)) return [];
  return Object.entries(raw)
    .filter(([name]) => !MOVE_KEYS.includes(name))
    .map(([name, value]) => ({ key: below(at, `.${name}`).key, value }));
}

/**
 * Reads a record of moves: the usable entries in the record's order,
 * frozen, and one problem per unusable entry, named by its index. The
 * value is undefined only when `raw` is no list. See the module note.
 */
export const moveEntries: Reader<readonly MoveEntry[]> = (raw, at) => {
  if (!Array.isArray(raw)) return refused(at, raw, 'a list of moves');

  const kept = new Map<number, UsableMove>();
  const problems: string[] = [];
  const extras: ConfigExtra[] = [];
  const items: readonly unknown[] = raw;
  for (const [index, item] of items.entries()) {
    const itemAt = below(at, `[${String(index)}]`);
    extras.push(...extrasOf(item, itemAt));

    const reading = readMove(item);
    const move = reading.value;
    if (move === undefined) {
      problems.push(`${itemAt.label} cannot be used: ${reading.problems.join('; ')}`);
      continue;
    }
    const clash = [...kept].find(([, earlier]) => overlaps(earlier, move));
    if (clash === undefined) {
      kept.set(index, move);
      continue;
    }
    const [earlierIndex, earlier] = clash;
    problems.push(`${itemAt.label} cannot be used: old is ${describeValue(move.entry.old)}, ${intervalOf(move.entry)}, which overlaps ${at.key}[${String(earlierIndex)}], ${intervalOf(earlier.entry)}`);
  }
  return {
    value: Object.freeze([...kept.values()].map((move) => move.entry)),
    problems,
    extras,
  };
};
