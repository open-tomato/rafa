/**
 * The refs seen public: recording branch names with the tips they were
 * seen at into the table `public_refs`, and reading them back.
 *
 * ## What the table holds
 *
 * Migration `push-scope` creates `public_refs`, one row per ref and tip:
 *
 * | Column | Field | Holds |
 * | --- | --- | --- |
 * | `ref` | `ref` | the branch name, without its `origin/` |
 * | `tip_oid` | `tipOid` | the commit the branch pointed at |
 * | `first_seen_at` | `seenAt` | when the pair was first recorded, ISO 8601 |
 * | `source` | `source` | who saw it |
 *
 * It is SQLite-only, outside the port's row map, and `local` in
 * `MERGE_RULES`, so it never leaves the machine.
 *
 * ## Append only
 *
 * The primary key is `ref` with `tip_oid`. A branch seen at a new tip
 * adds a row beside the old one, so a force-pushed branch keeps the
 * commits it published before. A pair the table already holds adds no
 * row and keeps its first time and source, whoever sees it again.
 * Nothing here updates or deletes a row: a branch deleted on `origin`
 * was public once, and stays so.
 *
 * ## What is refused, and at which level
 *
 * A row says a branch may be pushed, so a value that names no branch or
 * no commit is never stored. A REF is refused alone, and the rest of the
 * write is stored: one bad name among a provider's answers does not hold
 * back the others, and a ref left out only leaves its rows held. Each is
 * answered in {@link PublicRefsWriteResult.rejected}, by its index in the
 * write's `refs`:
 *
 *   - a `ref` that is not text, is blank, or holds a lone UTF-16
 *     surrogate, which would be stored as another name (`sqlite.ts`).
 *   - a `ref` of `HEAD`, which is no branch: it is what a detached
 *     checkout records and what `refs/remotes/origin/HEAD` is called.
 *     The match is exact.
 *   - a `tipOid` that is not a full object id: 40 lower-case hex
 *     digits, or 64 in a SHA-256 repository.
 *
 * The WHOLE write is refused, by a throw that stores nothing, for a
 * `source` that is blank or no text and a `seenAt` that is no valid
 * date, since every row of the write would carry it.
 *
 * ## The handle and the transaction
 *
 * Both functions take the open handle and open no store: a caller passes
 * the one `withSqliteStore` (`sqlite.ts`) gave it. A write lands whole or
 * not at all. Inside a caller's transaction it is a savepoint of it, and
 * commits or rolls back with it.
 *
 * ## A store without the table
 *
 * A store an older runtime left has no `public_refs`.
 * {@link readPublicRefs} answers none for it and creates nothing.
 * {@link appendPublicRefs} throws there, with SQLite's own `no such
 * table: public_refs`, once it has a ref to store.
 */
import type { Database } from 'bun:sqlite';

import { describeValue, textProblem } from './findings.js';

/** The name git gives a checkout's own position, which is no branch. */
export const HEAD_REF = 'HEAD';

/** A full object id, SHA-1 or SHA-256, as git prints one. */
export const OBJECT_ID: RegExp = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** One ref at one tip. */
export interface PublicRef {
  /** The branch name, without its `origin/`. */
  readonly ref: string;
  /** The full object id of the commit the branch pointed at. */
  readonly tipOid: string;
}

/** One write: the refs one source saw at one time. */
export interface PublicRefsWrite {
  readonly refs: readonly PublicRef[];
  /** When they were seen. */
  readonly seenAt: Date;
  /** Who saw them, such as `origin` or `provider`; any non-blank text. */
  readonly source: string;
}

/** One ref that was not written, and why. */
export interface PublicRefRejection {
  /** The ref's index in the write's `refs`. */
  readonly index: number;
  /** The field at fault. */
  readonly field: keyof PublicRef;
  /** One sentence for an operator to read, naming the ref by its place in the write. */
  readonly text: string;
}

/** What one write did. */
export interface PublicRefsWriteResult {
  /** Rows written. */
  readonly appended: number;
  /** Pairs the table already held, on disk or earlier in the write. */
  readonly skipped: number;
  /**
   * Refs refused, in list order. With these, `appended + skipped +
   * rejected.length` is the length of the write's `refs`.
   */
  readonly rejected: readonly PublicRefRejection[];
}

/** The insert; a pair the table holds is absorbed, and keeps its row. */
const INSERT_PUBLIC_REF = `
  INSERT INTO public_refs (ref, tip_oid, first_seen_at, source)
  VALUES (?, ?, ?, ?)
  ON CONFLICT (ref, tip_oid) DO NOTHING
`;

/** Why `ref` names no branch, worded to follow the field's path, or null when it can. */
function refProblem(ref: unknown): string | null {
  if (typeof ref !== 'string') return `is ${describeValue(ref)}, not a string`;
  if (ref === HEAD_REF) return 'is HEAD, which names no branch';
  return textProblem(ref);
}

/** Why `tipOid` names no commit, worded to follow the field's path, or null when it can. */
function tipProblem(tipOid: unknown): string | null {
  return typeof tipOid === 'string' && OBJECT_ID.test(tipOid)
    ? null
    : `is ${describeValue(tipOid)}, not a full object id`;
}

/** Why one ref cannot be written, or null when it can. */
function rejectionOf({ ref, tipOid }: PublicRef, index: number): PublicRefRejection | null {
  const problems: readonly (readonly [keyof PublicRef, string | null])[] = [
    ['ref', refProblem(ref)],
    ['tipOid', tipProblem(tipOid)],
  ];
  const found = problems.find(([, problem]) => problem !== null);
  if (found === undefined) return null;

  const [field, problem] = found;
  return { index, field, text: `public refs[${String(index)}].${field} ${String(problem)}; not written` };
}

/** Throws when the write's source or time could be on no row. */
function checkWrite({ source, seenAt }: PublicRefsWrite): void {
  const problem = source === null
    ? 'is missing'
    : textProblem(source);
  if (problem !== null) throw new Error(`effort store: public refs write's source ${problem}; nothing written`);
  if (Number.isNaN(seenAt.getTime())) {
    throw new Error('effort store: public refs write\'s seenAt is not a valid date; nothing written');
  }
}

/**
 * Appends the write's refs to the store `db` holds, each with the
 * write's time and source, and answers what it did. A pair the table
 * already holds keeps its first time and source and adds no row.
 *
 * A ref naming no branch or no commit is left out and answered in
 * `rejected`, and the others are written. Throws, writing nothing, when
 * the source is blank or the time is no valid date, and throws SQLite's
 * own error for a store without the table. See the module note.
 */
export function appendPublicRefs(db: Database, write: PublicRefsWrite): PublicRefsWriteResult {
  checkWrite(write);
  const rejections = write.refs.map(rejectionOf);
  const stored = write.refs.filter((_ref, index) => rejections[index] === null);
  const rejected = rejections.filter((rejection) => rejection !== null);
  if (stored.length === 0) return { appended: 0, skipped: 0, rejected };

  const seenAt = write.seenAt.toISOString();
  const insert = db.query<unknown, [string, string, string, string]>(INSERT_PUBLIC_REF);
  const insertAll = db.transaction(() => stored.reduce(
    (added, { ref, tipOid }) => added + insert.run(ref, tipOid, seenAt, write.source).changes,
    0,
  ));
  const appended = insertAll.immediate();
  return { appended, skipped: stored.length - appended, rejected };
}

/** Whether `db` holds the table `public_refs`. */
function hasPublicRefsTable(db: Database): boolean {
  return db.query<{ n: number }, []>(
    'SELECT count(*) AS n FROM sqlite_master WHERE type = \'table\' AND name = \'public_refs\'',
  ).get()?.n === 1;
}

/**
 * Every ref the store `db` holds as seen public with each tip it was
 * seen at, by name and then by tip: a name seen at two tips is two
 * entries. Answers none for a store without the table and for one with
 * it empty, and writes nothing either way.
 */
export function readPublicRefs(db: Database): readonly PublicRef[] {
  if (!hasPublicRefsTable(db)) return [];
  return db.query<{ ref: string; tip_oid: string }, []>(
    'SELECT ref, tip_oid FROM public_refs ORDER BY ref, tip_oid',
  )
    .all()
    .map((row) => ({ ref: row.ref, tipOid: row.tip_oid }));
}
