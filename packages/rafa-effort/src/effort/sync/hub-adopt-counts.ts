/**
 * The rows of a project's effort store that joining a hub shares and the
 * ones it keeps back, counted per table: {@link countAdoptionRows}, which
 * `rafa hub adopt` prints.
 *
 * ## What is counted
 *
 * Every row of every table a push carries, of every origin, wherever the
 * push cursor stands: an adoption sends the store whole (`hub-adopt.ts`).
 * Each row is sorted by `selectPushRows`, as the push sorts it, so a row
 * counted as shared is one the push would send from the store as it stands.
 *
 * The tables come in the order of `ROW_SCOPE`, and one with no rows is left
 * out. The tables no push carries, as `public_refs`, are never counted.
 *
 * ## Counted before an adoption
 *
 * The branches the checkout sees on `origin` are read with the refs the
 * store holds, and not recorded. The pull requests' heads are not asked for.
 * So a row on a branch only a pull request still shows counts as held until
 * the adoption records that head (`record-public-refs.ts`).
 *
 * When git fails, the rows that needed it count as held, and `problem` says
 * why. Their number is then no reading of what an adoption would keep back.
 *
 * ## Writes nothing
 *
 * The store is opened for reading alone, and no migration runs. A store with
 * no file has no rows: it is answered without asking git, and not made.
 */
import type { RecordPublicRefsInput } from './record-public-refs.js';

import { existsSync } from 'node:fs';

import { selectPushRows } from '@open-tomato/rafa/store';
import { ROW_SCOPE } from '@open-tomato/rafa/store/row-scope';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';

/** What {@link countAdoptionRows} reads: a part of what the adoption runs over, so its input serves here too. */
export type AdoptionCountInput = Pick<RecordPublicRefsInput, 'stateRoot' | 'checkout'> & {
  /** The resolved setting that says whether a row is held at all. */
  readonly config: Pick<RecordPublicRefsInput['config'], 'effortSyncRefs'>;
};

/** Some rows, by whether a push may send them. */
export interface RowCounts {
  readonly shared: number;
  readonly held: number;
}

/** The counts of one table. */
export interface TableRowCounts extends RowCounts {
  readonly table: string;
}

/** What {@link countAdoptionRows} answers. */
export interface AdoptionRowCounts {
  /** The tables that hold a row, in the order of `ROW_SCOPE`. */
  readonly tables: readonly TableRowCounts[];
  /** The sums over `tables`. */
  readonly totals: RowCounts;
  /** Why git could not say what is public, the rows that needed it counted as held; null otherwise. */
  readonly problem: string | null;
}

/** The answer for a store that does not exist. */
const NO_ROWS: AdoptionRowCounts = Object.freeze({
  tables: Object.freeze([]),
  totals: Object.freeze({ shared: 0, held: 0 }),
  problem: null,
});

/**
 * Counts the shared and the held rows of the store under
 * `input.stateRoot`, by table and in total; see the module note.
 *
 * Throws what `selectPushRows` throws for a store it will not read, as one
 * whose rows carry no origin yet. A git that fails is the answer's `problem`.
 *
 * @example
 * const { tables, totals } = countAdoptionRows({ stateRoot, checkout, config });
 * // tables: [{ table: 'sessions', shared: 12, held: 3 }], totals: { shared: 12, held: 3 }
 */
export function countAdoptionRows({ stateRoot, checkout, config }: AdoptionCountInput): AdoptionRowCounts {
  const path = sqliteStorePath(stateRoot);
  if (!existsSync(path)) return NO_ROWS;

  // With no cursor every public row is past it, so none is among the released ones.
  const { publicRows, held, problem } = selectPushRows({ path, refs: config.effortSyncRefs, cwd: checkout });
  const tables = Object.keys(ROW_SCOPE)
    .map((table): TableRowCounts => Object.freeze({
      table,
      shared: publicRows[table]?.length ?? 0,
      held: held.filter((row) => row.table === table).length,
    }))
    .filter(({ shared, held: kept }) => shared + kept > 0);

  return Object.freeze({
    tables: Object.freeze(tables),
    totals: Object.freeze({
      shared: tables.reduce((sum, { shared }) => sum + shared, 0),
      held: tables.reduce((sum, { held: kept }) => sum + kept, 0),
    }),
    problem,
  });
}
