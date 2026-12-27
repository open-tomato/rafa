/**
 * The rows a push may carry: a store's rows past a push cursor and the
 * rows `push_held` (`push-held.ts`) lists, each sorted into public, held
 * or released.
 *
 * {@link selectPushRows} decides and writes nothing. The push that asked
 * cuts the rows to a page, sends them, and only once they were taken
 * lists the rows held and removes the rows sent (`updatePushHeld`).
 *
 * ## One snapshot
 *
 * The list, the rows, the public refs and what each row leads to are read
 * in one read transaction, so a collect or a merge running beside a push
 * cannot leave a row resolved against another state of the store than it
 * was read from. Git is run inside it, when a row needs it.
 *
 * ## The three answers
 *
 * | Field | Holds |
 * | --- | --- |
 * | `publicRows` | the public rows past the cursor |
 * | `releasedRows` | the public rows at or below the cursor, which `push_held` listed |
 * | `held` | every other row read, with the first ref that holds it |
 *
 * A row both listed and past the cursor is answered once, by the cursor:
 * it is in `publicRows` or `held`, never in `releasedRows`. That is every
 * listed row of a store whose cursor starts over, and those of a push
 * that stopped between its list and its cursor. `listed` tells such a row
 * apart, so it too leaves the list once it was sent.
 *
 * A listed row its table no longer holds is in `gone`, to be removed from
 * the list. A listed row of a table this rafa does not merge is in none
 * of these but `listed`: another rafa listed it, and only that one can
 * resolve it.
 *
 * ## What is public
 *
 * Under `tracked`, a row is public when `resolveRowScopes`
 * (`row-scope-resolve.ts`) says so of the refs `public_refs` holds
 * together with the branches the clone sees on `origin` at that moment.
 * The latter are read and not recorded, so a branch pushed just before
 * goes out with the next push.
 *
 * A git that fails shares nothing: its refs, or its commits, are left out
 * and `problem` says why. The rows on a ref `public_refs` holds are
 * public without git; a commit, or a row naming its commits, never is.
 *
 * Under `all` every row is public, and neither git nor `public_refs` is
 * read.
 *
 * ## The cursor
 *
 * `cursor` is the one `exportWirePayload` (`wire.ts`) answers for the
 * same cursor: past every row read, the held ones included, and never
 * moved by a listed row. It is right for a push that sends every public
 * row; one that cuts its page works out its own.
 *
 * ## A store an older runtime left
 *
 * The store is opened read-only and never brought forward. One without
 * `push_held` lists no row, and one without `public_refs` holds none.
 */
import type { HeldRow, PushHeldOrigin } from './push-held.js';
import type { ResolvedRow, RowAddress } from './row-scope-resolve.js';
import type { WireCursor, WireRow } from './wire.js';
import type { SyncRefsMode } from '../../core/config/sections.js';
import type { Database } from 'bun:sqlite';

import { MERGE_RULES } from './merge-rules.js';
import { readOriginRefs } from './origin-refs.js';
import { readPublicRefs } from './public-refs.js';
import { readPushHeld } from './push-held.js';
import { resolveRowScopes } from './row-scope-resolve.js';
import { readWirePayload, readWireStore } from './wire.js';

/** What {@link selectPushRows} reads. */
export interface PushSelectionOptions {
  /** The store file, only ever read. */
  readonly path: string;
  /** Where the last push stopped; every row is past it when absent. */
  readonly cursor?: WireCursor;
  /** The resolved `effort.syncRefs`: `tracked` holds what no public ref leads to, `all` holds nothing. */
  readonly refs: SyncRefsMode;
  /** A folder of the repository the store's rows were recorded in, where git is run. */
  readonly cwd: string;
}

/** Whole rows by merged table, each table the store holds with its rows in `seq` order. */
export type PushRows = Readonly<Record<string, readonly WireRow[]>>;

/** What a push has to send, to hold back and to forget; see the module note. */
export interface PushSelection {
  /** The store's migration log, in apply order, as a payload carries it. */
  readonly migrations: readonly string[];
  /** The cursor past every row read, the held ones included. */
  readonly cursor: WireCursor;
  /** The public rows past the cursor. */
  readonly publicRows: PushRows;
  /** The public rows at or below the cursor, held back by an earlier push. */
  readonly releasedRows: PushRows;
  /** The held rows, past the cursor or listed already, by table and then by `seq`. */
  readonly held: readonly HeldRow[];
  /** Every row `push_held` lists, as the `seq`s of each table. */
  readonly listed: ReadonlyMap<string, ReadonlySet<number>>;
  /** The listed rows their table no longer holds. */
  readonly gone: readonly RowAddress[];
  /** Why git could not say what is public, with the rows that needed it held; null otherwise. */
  readonly problem: string | null;
}

/** One row read, with its place in the store. */
interface Candidate extends RowAddress {
  readonly row: WireRow;
}

/** What {@link resolve} answers: a row it leaves out of `standings` is held. */
interface Resolution {
  readonly standings: readonly Pick<ResolvedRow, 'held' | 'ref'>[];
  readonly problem: string | null;
}

const NO_SEQS: ReadonlySet<number> = new Set();

/** Whether `table` is one a push carries. */
function isMerged(table: string): boolean {
  return Object.hasOwn(MERGE_RULES, table) && MERGE_RULES[table]?.scope === 'merged';
}

/** The `seq`s of `rows` by table, tables in the order they first come. */
function seqsByTable(rows: readonly RowAddress[]): ReadonlyMap<string, ReadonlySet<number>> {
  const groups = new Map<string, Set<number>>();
  for (const { table, seq } of rows) groups.set(table, (groups.get(table) ?? new Set()).add(seq));
  return groups;
}

/** The origin pair of `row`, null when it has none. */
function originOf(row: WireRow): PushHeldOrigin | null {
  const { origin_store: store, origin_seq: seq } = row;
  return typeof store === 'string' && typeof seq === 'number'
    ? { store, seq }
    : null;
}

/** Whether each of `rows` is public, in their order; see the module note. */
function resolve(db: Database, rows: readonly RowAddress[], { refs: mode, cwd }: PushSelectionOptions): Resolution {
  if (mode === 'all') return { standings: rows.map(() => ({ held: false, ref: null })), problem: null };
  if (rows.length === 0) return { standings: [], problem: null };

  const origin = readOriginRefs(cwd);
  const reading = resolveRowScopes(db, rows, { refs: [...readPublicRefs(db), ...origin.refs], cwd });
  return { standings: reading.rows, problem: origin.problem ?? reading.problem };
}

/** Sorts the rows of one snapshot, read over `db`. */
function selectRows(db: Database, options: PushSelectionOptions): PushSelection {
  const { path, cursor: since = {} } = options;
  const listed = seqsByTable(readPushHeld(db));
  const resolvable = [...listed].filter(([table]) => isMerged(table));
  const { migrations, tables, cursor } = readWirePayload(db, {
    path,
    cursor: since,
    include: Object.fromEntries(resolvable.map(([table, seqs]) => [table, [...seqs]])),
  });

  const names = Object.keys(tables);
  const candidates = Object.entries(tables)
    .flatMap(([table, rows]) => rows.map((row): Candidate => ({ table, seq: Number(row.seq), row })));
  const { standings, problem } = resolve(db, candidates, options);

  const isPast = ({ table, seq }: RowAddress): boolean => seq > (since[table] ?? 0);
  const shared = candidates.filter((_candidate, index) => standings[index]?.held === false);
  const rowsWhere = (wanted: (candidate: Candidate) => boolean): PushRows => Object.freeze(Object.fromEntries(
    names.map((name) => [name, Object.freeze(shared.filter((candidate) => candidate.table === name && wanted(candidate)).map(({ row }) => row))]),
  ));
  const present = seqsByTable(candidates);

  return Object.freeze({
    migrations,
    cursor,
    publicRows: rowsWhere(isPast),
    releasedRows: rowsWhere((candidate) => !isPast(candidate)),
    held: candidates.flatMap(({ table, seq, row }, index) => (standings[index]?.held === false
      ? []
      : [{ table, seq, origin: originOf(row), ref: standings[index]?.ref ?? null }])),
    listed,
    gone: resolvable.flatMap(([table, seqs]) => [...seqs]
      .filter((seq) => !(present.get(table) ?? NO_SEQS).has(seq))
      .map((seq) => ({ table, seq }))),
    problem,
  });
}

/**
 * The rows of the store at `options.path` that a push from
 * `options.cursor` may send, those it has to hold back with the ref that
 * holds each, and those `push_held` listed that may go now. Writes
 * nothing, to the store or the repository.
 *
 * A git that fails throws nothing: it leaves rows held, with the reason
 * in `problem`. Throws what `exportWirePayload` throws, a
 * `WireExportRefusal` for a store it will not read and a
 * `WireFormatError` for a cursor it cannot. See the module note.
 */
export function selectPushRows(options: PushSelectionOptions): PushSelection {
  return readWireStore(options.path, (db) => selectRows(db, options));
}
