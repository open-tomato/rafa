/**
 * The connector's delta: a rebuild that copies the serving build and adds
 * the rows the project took since, in place of reading and embedding
 * every row again. `index-build.ts` runs the steps; this file says when a
 * delta may be made ({@link copyableServing}), reads whether the links
 * changed ({@link linksDiffer}) and copies a table ({@link copyRows}).
 * The serving build is only ever read.
 *
 * ## What starts from zero
 *
 * The triggers are the `sqlite` connector's, and the two questions asked
 * of a build's record are `rafa-index`'s own, `madeAs` and `reachesMarks`:
 *
 *   - the request asked for it with `full`;
 *   - no build serves, or the one serving is an unnamed index, with no
 *     row in `hub_index_builds` and so no mark;
 *   - the serving build's vectors were made under another embedding
 *     record, or one of the two builds holds none;
 *   - its collapse keys were made by another version of the rule;
 *   - its table specs have another digest, as when the project's schema
 *     holds a quotable table more or less;
 *   - a table's highest `seq` is below the build's mark there.
 *
 * A re-embed's build starts from zero whatever serves, since it is made
 * to replace every vector.
 *
 * Otherwise the rows above each table's own mark are read. When one of
 * them is quoted, or the links differ, the rebuild makes a delta. When
 * neither is so it makes nothing, and the serving build is answered.
 *
 * ## The links
 *
 * `ref_links` carries no `seq` a mark could be read from, so a build
 * copies it whole from the project's schema, a delta too, and a delta
 * compares it whole with the serving build's copy: whether each holds the
 * table, then its columns by name, type and order, then its rows as a
 * multiset, each row read as text so that a column of a type with no
 * equality can stand among them.
 *
 * ## The indexes
 *
 * Only rows are copied, vectors among them. The BM25 and HNSW indexes of
 * a delta are made over the whole table once every row is in it, as those
 * of a build from zero are, so a full-text search counts the words of
 * every row and scores its hits as over a build from zero.
 *
 * ## The transaction
 *
 * Everything here runs in the rebuild's transaction, under the lock of
 * `lockBuildChanges`: no rollback repoints the project and no prune drops
 * the serving build between the reading of its marks and the copy.
 *
 * Nothing here is exported from the package's entry: it takes a Drizzle
 * transaction, which the leak rule keeps inside the connector.
 */
import type { HubTransaction } from './hub-tables.js';
import type { HeldBuild } from './index-builds.js';
import type { TableMarks, WantedBuild } from '@open-tomato/rafa-index';

import { IndexRebuildRefusal, madeAs, reachesMarks } from '@open-tomato/rafa-index';
import { sql } from 'drizzle-orm';

import { heldBuilds, quoted, servingSchema } from './index-builds.js';

/** What the refusal of a failed copy ends with: every later delta would copy the same fault, and only a build from zero is rid of it. */
export const COPY_REMEDY = 'if the build copied is at fault, a full rebuild makes one from zero';

/** A table to copy, by its name in both schemas. */
export interface TableCopy {
  /** The build copied. */
  readonly from: HeldBuild;
  /** The schema of the build copied to, which holds the table empty. */
  readonly to: string;
  /** The table. */
  readonly table: string;
  /** The columns of its rows, which both hold. */
  readonly columns: readonly string[];
}

/**
 * The serving build when a build wanted as `wanted` may copy it, `null`
 * when it must start from zero; `highest` is the highest `seq` each
 * quotable table holds now. See the module note.
 */
export async function copyableServing(tx: HubTransaction, wanted: WantedBuild, highest: TableMarks): Promise<HeldBuild | null> {
  const schema = await servingSchema(tx);
  const serving = (await heldBuilds(tx)).find((build) => build.schema === schema);
  if (serving === undefined) return null;
  return madeAs(serving, wanted) && reachesMarks(serving.marks, highest)
    ? serving
    : null;
}

/** The columns of `schema`'s `table` in order, each by its name and type; none for a table that is not there. */
async function columnsOf(tx: HubTransaction, schema: string, table: string): Promise<readonly string[]> {
  const rows = await tx.execute<{ held: string }>(sql`SELECT quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod) AS held
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schema} AND c.relname = ${table} AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`);
  return rows.map(({ held }) => String(held));
}

/** Whether `project`'s and `build`'s `table` of links differ, one holding it and the other not included. */
export async function linksDiffer(tx: HubTransaction, project: string, build: string, table: string): Promise<boolean> {
  const [now, copied] = [await columnsOf(tx, project, table), await columnsOf(tx, build, table)];
  if (now.join(', ') !== copied.join(', ')) return true;
  if (now.length === 0) return false;
  const rowsOf = (schema: string): string => `SELECT whole_row::text FROM ${quoted(schema)}.${quoted(table)} AS whole_row`;
  const [read] = await tx.execute<{ differ: boolean }>(sql.raw(`SELECT EXISTS (
    (${rowsOf(project)} EXCEPT ALL ${rowsOf(build)}) UNION ALL (${rowsOf(build)} EXCEPT ALL ${rowsOf(project)})) AS differ`));
  return read?.differ === true;
}

/** Copies every row of one table of the serving build, its vector with it, refusing a build that cannot be read. */
export async function copyRows(tx: HubTransaction, { columns, from, table, to }: TableCopy): Promise<void> {
  const named = columns.map(quoted).join(', ');
  try {
    await tx.execute(sql.raw(`INSERT INTO ${quoted(to)}.${quoted(table)} (${named}) SELECT ${named} FROM ${quoted(from.schema)}.${quoted(table)}`));
  } catch (error) {
    throw new IndexRebuildRefusal(`the ${table} of the build ${from.name} could not be copied; ${COPY_REMEDY}`, { cause: error });
  }
}
