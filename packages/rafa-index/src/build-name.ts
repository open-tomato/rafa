/**
 * The name of an index build, `<utc stamp>-<rows>-<fts|short hash>`: when
 * it was made, how many rows it holds, and what embedded them. Both of the
 * hub's connectors name their builds here, so one build reads the same on
 * either engine.
 *
 * - The stamp is the clock to the millisecond in one width, as
 *   `20261229T094530123Z`, so names sort in the order they were made.
 *   {@link stampAfter} keeps that true under a clock that stands still or
 *   goes back.
 * - The rows are written in decimal, with no leading zero.
 * - The last part is {@link NO_VECTORS} for a build with no vectors, else
 *   the {@link shortHash} of its embedding record. It tells two builds
 *   apart to a reader; the record itself is kept inside the build and is
 *   what is compared.
 *
 * A name holds only letters, digits and `-`, so one made here is safe as
 * part of a file name. A name a person hands in is matched against the
 * builds held and never joined into a path, whatever
 * {@link readBuildName} says of it.
 *
 * {@link specsDigest} is what a build records of the table specs it was
 * made from, so a later rebuild can tell that they changed.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { IndexTableSpec } from './rebuild.js';

import { createHash } from 'node:crypto';

/** A build name, or a part of one, that cannot be made or read. */
export class BuildNameRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuildNameRefusal';
  }
}

/** The parts of a build's name, as {@link readBuildName} answers them. */
export interface BuildNameParts {
  /** When the build was made, as `20261229T094530123Z`. */
  readonly stamp: string;
  /** How many rows it holds. */
  readonly rows: number;
  /** {@link NO_VECTORS}, or the short hash of the record its vectors were made under. */
  readonly embedded: string;
}

/** The last part of the name of a build that holds no vectors. */
export const NO_VECTORS = 'fts';

/** The most letters and digits a short hash keeps. */
export const SHORT_HASH_LENGTH = 12;

/** The prefix a hash may carry, which tells no two hashes apart. */
const HASH_PREFIX = /^sha256:/i;

/** A stamp's fields, in one width each. */
const STAMP_PATTERN = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/;

/** A whole name: the stamp, the rows and the last part. */
const NAME_PATTERN = new RegExp(`^(\\d{8}T\\d{9}Z)-(0|[1-9]\\d*)-([a-z0-9]{1,${String(SHORT_HASH_LENGTH)}})$`);

/** The stamp of `time`, `null` when it is no time or its year does not fit four digits. */
function stampOf(time: Date): string | null {
  if (Number.isNaN(time.getTime())) return null;
  const stamp = time.toISOString().replace(/[-:.]/g, '');
  return STAMP_PATTERN.test(stamp)
    ? stamp
    : null;
}

/** The time `stamp` tells, `null` when it is no stamp or names no real time. */
function timeOf(stamp: string): Date | null {
  const time = new Date(stamp.replace(STAMP_PATTERN, '$1-$2-$3T$4:$5:$6.$7Z'));
  return stampOf(time) === stamp
    ? time
    : null;
}

/**
 * The stamp of a build made at `now`, always later than `newest`, the
 * stamp of the newest build held, `null` when none is: the clock, or one
 * millisecond past `newest` when the clock is not later. Refuses a
 * `newest` that is no stamp, and a time a stamp cannot hold.
 */
export function stampAfter(now: Date, newest: string | null): string {
  const last = newest === null
    ? null
    : timeOf(newest);
  if (newest !== null && last === null) {
    throw new BuildNameRefusal(`hub index: ${JSON.stringify(newest)} is no build stamp`);
  }
  const time = last !== null && now.getTime() <= last.getTime()
    ? new Date(last.getTime() + 1)
    : now;
  const stamp = stampOf(time);
  if (stamp === null) {
    throw new BuildNameRefusal('hub index: the clock tells no time a build stamp can hold');
  }
  return stamp;
}

/**
 * The first {@link SHORT_HASH_LENGTH} letters and digits (`a` to `z`, `0`
 * to `9`) of `hash`, lower-cased, a leading `sha256:` left out. Refuses a
 * hash with none, and one that would read as {@link NO_VECTORS}.
 */
export function shortHash(hash: string): string {
  const short = hash
    .replace(HASH_PREFIX, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase()
    .slice(0, SHORT_HASH_LENGTH);
  if (short === '') {
    throw new BuildNameRefusal(`hub index: the embedding record's hash ${JSON.stringify(hash)} holds no letter or digit to name a build by`);
  }
  if (short === NO_VECTORS) {
    throw new BuildNameRefusal(`hub index: the embedding record's hash ${JSON.stringify(hash)} would name its build ${NO_VECTORS}, as one with no vectors`);
  }
  return short;
}

/**
 * The name of a build stamped `stamp` that holds `rows` rows, its vectors
 * made under `record`, `null` for a build with none. Refuses a stamp that
 * is not one {@link stampAfter} answers, a count that is no whole number
 * from 0, and a hash {@link shortHash} refuses.
 */
export function buildName(stamp: string, rows: number, record: EmbeddingRecord | null): string {
  if (timeOf(stamp) === null) {
    throw new BuildNameRefusal(`hub index: ${JSON.stringify(stamp)} is no build stamp`);
  }
  if (!Number.isSafeInteger(rows) || rows < 0) {
    throw new BuildNameRefusal(`hub index: a build cannot hold ${String(rows)} rows`);
  }
  const embedded = record === null
    ? NO_VECTORS
    : shortHash(record.hash);
  return `${stamp}-${String(rows)}-${embedded}`;
}

/** The parts of `name`, frozen. Refuses any text {@link buildName} does not answer. */
export function readBuildName(name: string): BuildNameParts {
  const [, stamp = '', count = '', embedded = ''] = NAME_PATTERN.exec(name) ?? [];
  const rows = Number(count);
  if (timeOf(stamp) === null || !Number.isSafeInteger(rows)) {
    throw new BuildNameRefusal(`hub index: ${JSON.stringify(name)} is no build name (<utc stamp>-<rows>-<${NO_VECTORS} or short hash>)`);
  }
  return Object.freeze({ stamp, rows, embedded });
}

/**
 * The sha256 of `specs`, in hex: another one for any change of a table's
 * name, its columns or their order, its kind, its date column or its skip
 * rule, and for another order of the tables. The order the keys of a spec
 * were written in does not count.
 *
 * A build records the digest and a later release compares it, so a change
 * of the text hashed here rebuilds every index from zero once.
 */
export function specsDigest(specs: readonly IndexTableSpec[]): string {
  const fields = specs.map(({ name, columns, kind, dateColumn, skip }) => [
    name,
    columns,
    kind,
    dateColumn,
    skip === undefined
      ? null
      : [skip.column, skip.value],
  ]);
  return createHash('sha256')
    .update(JSON.stringify(fields))
    .digest('hex');
}
