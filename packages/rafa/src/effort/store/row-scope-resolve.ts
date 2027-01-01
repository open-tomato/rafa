/**
 * Which rows of the store a push may carry: each row, named by its table
 * and local `seq`, answered as public or held, by the entry its table has
 * in `ROW_SCOPE` (`row-scope.ts`) and the refs seen public.
 *
 * The caller says what is public: the branch names with their tips, read
 * from `public_refs` (`public-refs.ts`) and from `origin`
 * (`origin-refs.ts`). This module decides nothing about a ref. It writes
 * nothing, and lists no held row anywhere.
 *
 * ## When in doubt, hold
 *
 * A row is public only when its entry leads to something public. Each of
 * these is held with no ref:
 *
 *   - a row of a table with no `ROW_SCOPE` entry, and a row the store
 *     does not hold. A table that is `always` or `never` is the
 *     exception: its rows are answered without being read.
 *   - a session whose branch map is empty, missing or no object, and one
 *     whose stored JSON does not parse.
 *   - a row whose session, or whose superseded reading, the store lacks.
 *   - a commit no public tip reaches, and every commit when git failed.
 *     A public tip is held then too, since the reading answers nothing.
 *   - a row naming commits in a JSON column when one of them is held,
 *     when the JSON does not parse or is no list of objects each with a
 *     sha, and whenever git failed. With git read, a row naming no commit
 *     is public.
 *
 * `HEAD` is never public, and neither is a blank name: an entry of the
 * caller's refs under either is dropped, its tip with it.
 *
 * ## The ref of a held row
 *
 * It is the first branch, in the order of the session's map, that is not
 * public. A row that follows a session has that session's ref. `HEAD` is
 * answered as itself. No other held row has a ref, nor has a public one.
 *
 * ## What it reads
 *
 * Rows are read in sets, a table at a time, so the number of queries
 * grows with the tables asked about and not with the rows. A session is
 * read and parsed once, however many rows and tables lead to it. A
 * supersede among the rows costs one scan of the table its reading is in.
 *
 * Git is asked once, and only when the rows hold one of a table whose
 * entry is `commit` or `commits`.
 *
 * The queries run in no transaction of their own: a caller that needs
 * them to see one state of the store opens it around the call.
 */
import type { ReachableCommitsReading } from './origin-refs.js';
import type { PublicRef } from './public-refs.js';
import type { BranchesScope, CommitScope, CommitsScope, ReadingScope, RowScope, SessionScope } from './row-scope.js';
import type { Database, SQLQueryBindings } from 'bun:sqlite';

import { MERGE_RULES } from './merge-rules.js';
import { readReachableCommits } from './origin-refs.js';
import { HEAD_REF } from './public-refs.js';
import { quoted } from './rebuild-aside.js';
import { readingKey, REPOSITORY_FACTS } from './repository-facts.js';
import { ROW_SCOPE } from './row-scope.js';

/** One row of a merged table, by its place in this store. */
export interface RowAddress {
  readonly table: string;
  /** The row's local `seq`. */
  readonly seq: number;
}

/** Whether a row may be pushed. */
export interface RowStanding {
  /** Whether the row stays in this store. */
  readonly held: boolean;
  /** The first ref that holds the row; null for a public row and for one no ref was found for. */
  readonly ref: string | null;
}

/** One row with its standing. */
export type ResolvedRow = RowAddress & RowStanding;

/** What is public, and the clone the commits are looked up in. */
export interface PublicScope {
  /** The branches seen public, each with a tip; a branch may have several. */
  readonly refs: readonly PublicRef[];
  /** A folder of the repository the commits belong to. */
  readonly cwd: string;
}

/** What {@link resolveRowScopes} answers. */
export interface RowScopeReading {
  /** One entry per row asked about, in the order asked. */
  readonly rows: readonly ResolvedRow[];
  /** Why git could not say which commits are public, every row that is one or names them held; null otherwise. */
  readonly problem: string | null;
}

/** How the commits reachable from a list of tips are read; {@link readReachableCommits} by default. */
export type ReachableCommitsReader = (cwd: string, tips: readonly string[]) => ReachableCommitsReading;

/** The standings of some rows of one table, by `seq`; a row left out is held with no ref. */
type Standings = ReadonlyMap<number, RowStanding>;

/** A row as a query here answers it, its `seq` among the columns. */
type StoredRow = Readonly<Record<string, SQLQueryBindings>> & { readonly seq: number };

const PUBLIC: RowStanding = { held: false, ref: null };
const HELD: RowStanding = { held: true, ref: null };

/** The commits of a call that asked about none, for which git is not run. */
const NOT_ASKED: ReachableCommitsReading = { commits: new Set(), problem: null };

/** The table a {@link SessionScope} row's session is in, and the column naming it there. */
const SESSIONS = 'sessions';
const SESSION_KEY = 'session_id';

/** Limits a query to the `seq` values of one bound JSON array. */
const SEQ_IN_SET = 'seq IN (SELECT value FROM json_each(?))';

/** `columns` of the rows of `table` with one of `seqs`, each with its `seq`. */
function readRows(db: Database, table: string, columns: readonly string[], seqs: readonly number[]): StoredRow[] {
  const named = ['seq', ...columns].map(quoted).join(', ');
  return db
    .query<StoredRow, [string]>(`SELECT ${named} FROM ${quoted(table)} WHERE ${SEQ_IN_SET}`)
    .all(JSON.stringify(seqs));
}

/** The keys of the object under `field` of the JSON object `text`, none when either is no object. */
function namesIn(text: unknown, field: string): readonly string[] {
  if (typeof text !== 'string') return [];
  try {
    const row = JSON.parse(text) as Readonly<Record<string, unknown>> | null;
    const names = row?.[field];
    return typeof names === 'object' && names !== null && !Array.isArray(names)
      ? Object.keys(names)
      : [];
  } catch {
    // A row that does not parse names no branch, which holds it.
    return [];
  }
}

/** The text under `field` of each object of the JSON array `text`; null when it is no such array. */
function shasIn(text: unknown, field: string): readonly string[] | null {
  if (typeof text !== 'string') return null;
  try {
    const entries = JSON.parse(text) as unknown;
    if (!Array.isArray(entries)) return null;
    const shas = entries.map((entry: Readonly<Record<string, unknown>> | null) => entry?.[field]);
    return shas.every((sha) => typeof sha === 'string')
      ? shas
      : null;
  } catch {
    // Null holds the row: which commits it names is unknown.
    return null;
  }
}

/** The standing of a row recorded on `branches`: public when there is one and all are in `publicNames`. */
function standingOn(branches: readonly string[], publicNames: ReadonlySet<string>): RowStanding {
  const holding = branches.filter((branch) => !publicNames.has(branch));
  if (branches.length > 0 && holding.length === 0) return PUBLIC;
  return { held: true, ref: holding.find((branch) => branch.trim() !== '') ?? null };
}

/** The `seq` of the session each row of `table` names, by the row's own; a row whose session is missing is left out. */
function sessionLinks(db: Database, table: string, scope: SessionScope, seqs: readonly number[]): ReadonlyMap<number, number> {
  const rows = db
    .query<{ seq: number; target: number }, [string]>(
      `SELECT child.seq AS seq, session.seq AS target FROM ${quoted(table)} AS child`
      + ` JOIN ${SESSIONS} AS session ON session.${SESSION_KEY} = child.${quoted(scope.column)}`
      + ` WHERE child.${SEQ_IN_SET}`,
    )
    .all(JSON.stringify(seqs));
  return new Map(rows.map(({ seq, target }) => [seq, target]));
}

/** The `seq` of every reading of `table`, by its key; none for a table that holds no readings. */
function readingSeqs(db: Database, table: string): ReadonlyMap<string, number> {
  const rule = MERGE_RULES[table];
  if (!Object.hasOwn(REPOSITORY_FACTS, table) || rule?.scope !== 'merged') return new Map();
  const named = ['seq', ...rule.identity].map(quoted).join(', ');
  const rows = db.query<StoredRow, []>(`SELECT ${named} FROM ${quoted(table)}`).all();
  return new Map(rows.map((row) => [readingKey(table, row), row.seq]));
}

/** Groups `rows` by table: each table's `seq` values, once each. */
function seqsByTable(rows: readonly RowAddress[]): ReadonlyMap<string, ReadonlySet<number>> {
  const groups = new Map<string, Set<number>>();
  for (const { table, seq } of rows) {
    const seqs = groups.get(table) ?? new Set();
    groups.set(table, seqs.add(seq));
  }
  return groups;
}

/** What one call judges its rows by. */
interface Judging {
  readonly db: Database;
  /** The names a branch is public under. */
  readonly names: ReadonlySet<string>;
  /** The commits a public tip reaches; empty when no row asked about needs them. */
  readonly commits: ReadonlySet<string>;
  /** Whether git failed, which leaves `commits` empty and unknown. */
  readonly gitFailed: boolean;
  /** The rows judged by their branches so far, by table, since several tables lead to one session. */
  readonly judged: Map<string, Map<number, RowStanding>>;
}

/** The `ROW_SCOPE` entry of `table`, undefined when it has none. */
function scopeOf(table: string): RowScope | undefined {
  return Object.hasOwn(ROW_SCOPE, table)
    ? ROW_SCOPE[table]
    : undefined;
}

/** Rows that name their branches themselves, each read once a call. */
function branchStandings(judging: Judging, table: string, { column, field }: BranchesScope, seqs: readonly number[]): Standings {
  const judged = judging.judged.get(table) ?? new Map<number, RowStanding>();
  judging.judged.set(table, judged);
  const unread = seqs.filter((seq) => !judged.has(seq));
  if (unread.length === 0) return judged;
  for (const row of readRows(judging.db, table, [column], unread)) {
    judged.set(row.seq, standingOn(namesIn(row[column], field), judging.names));
  }
  return judged;
}

/** Rows that are commits, public when a public tip reaches them. */
function commitStandings({ db, commits }: Judging, table: string, { column }: CommitScope, seqs: readonly number[]): Standings {
  return new Map(readRows(db, table, [column], seqs).map((row) => [
    row.seq,
    commits.has(String(row[column]))
      ? PUBLIC
      : HELD,
  ]));
}

/** Rows naming commits in a JSON column, public when a public tip reaches each one; all held when git failed. */
function namedCommitsStandings(
  { db, commits, gitFailed }: Judging,
  table: string,
  { column, field }: CommitsScope,
  seqs: readonly number[],
): Standings {
  if (gitFailed) return new Map();
  return new Map(readRows(db, table, [column], seqs).map((row) => [
    row.seq,
    shasIn(row[column], field)?.every((sha) => commits.has(sha)) === true
      ? PUBLIC
      : HELD,
  ]));
}

/** Rows that follow the session they name. */
function sessionStandings(judging: Judging, table: string, scope: SessionScope, seqs: readonly number[]): Standings {
  const links = sessionLinks(judging.db, table, scope, seqs);
  const sessions = standingsOf(judging, SESSIONS, [...new Set(links.values())]);
  return new Map([...links].map(([seq, target]) => [seq, sessions.get(target) ?? HELD]));
}

/** Rows that follow the reading they name, in whichever table it is. */
function readingStandings(judging: Judging, table: string, scope: ReadingScope, seqs: readonly number[]): Standings {
  const rows = readRows(judging.db, table, [scope.tableColumn, scope.keyColumn], seqs);
  const readingTables = [...new Set(rows.map((row) => String(row[scope.tableColumn])))];
  return new Map(readingTables.flatMap((readingTable) => {
    const seqByKey = readingSeqs(judging.db, readingTable);
    const links = rows
      .filter((row) => row[scope.tableColumn] === readingTable)
      .flatMap((row) => {
        const target = seqByKey.get(String(row[scope.keyColumn]));
        return target === undefined
          ? []
          : [{ seq: row.seq, target }];
      });
    const readings = standingsOf(judging, readingTable, links.map(({ target }) => target));
    return links.map(({ seq, target }) => [seq, readings.get(target) ?? HELD] as const);
  }));
}

/** The standings of the rows of `table` with one of `seqs`, by the table's `ROW_SCOPE` entry. */
function standingsOf(judging: Judging, table: string, seqs: readonly number[]): Standings {
  const scope = scopeOf(table);
  switch (scope?.by) {
    case 'branches': return branchStandings(judging, table, scope, seqs);
    case 'commit': return commitStandings(judging, table, scope, seqs);
    case 'commits': return namedCommitsStandings(judging, table, scope, seqs);
    case 'session': return sessionStandings(judging, table, scope, seqs);
    case 'reading': return readingStandings(judging, table, scope, seqs);
    case 'always': return new Map(seqs.map((seq) => [seq, PUBLIC]));
    default: return new Map();
  }
}

/** Whether the rows of `table` are commits or name them, so git has to be asked. */
function needsCommits(table: string): boolean {
  const by = scopeOf(table)?.by;
  return by === 'commit' || by === 'commits';
}

/**
 * Whether each of `rows` of the store `db` holds may be pushed, given
 * what `scope` says is public: one answer per row, in the order asked,
 * with the first ref that holds it. When git could not be read every
 * row that is a commit or names them is held, and `problem` says why.
 *
 * Throws SQLite's own error for a table that has an entry and that the
 * store lacks. See the module note for what is held and what is read.
 */
export function resolveRowScopes(
  db: Database,
  rows: readonly RowAddress[],
  scope: PublicScope,
  readCommits: ReachableCommitsReader = readReachableCommits,
): RowScopeReading {
  const refs = scope.refs.filter(({ ref }) => ref !== HEAD_REF && ref.trim() !== '');
  const { commits, problem } = rows.some(({ table }) => needsCommits(table))
    ? readCommits(scope.cwd, refs.map(({ tipOid }) => tipOid))
    : NOT_ASKED;
  const judging: Judging = {
    db,
    names: new Set(refs.map(({ ref }) => ref)),
    commits,
    gitFailed: problem !== null,
    judged: new Map(),
  };

  const byTable = new Map([...seqsByTable(rows)]
    .map(([table, seqs]) => [table, standingsOf(judging, table, [...seqs])]));
  return {
    rows: rows.map(({ table, seq }) => ({ table, seq, ...byTable.get(table)?.get(seq) ?? HELD })),
    problem,
  };
}
