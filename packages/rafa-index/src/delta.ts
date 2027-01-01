/**
 * The delta: a rebuild that copies the serving build and adds the rows
 * the store took since, in place of reading every row again.
 * `rebuildIndex` in `rebuild.ts` runs the steps; this file says when a
 * delta may be made and turns a copy into a build that can be written on.
 * The serving build itself is only ever read.
 *
 * ## What a rebuild makes
 *
 * {@link RebuildMade} names the three endings. A rebuild is `full`, from
 * zero, whenever what it would copy is not what it would write today:
 *
 *   - the caller asked for it;
 *   - no index file is there, or the one there was made before builds had
 *     names, so it holds no mark;
 *   - the serving build's vectors were made under another embedding
 *     record, or one of the two builds holds none;
 *   - its collapse keys were made by another version of the rule;
 *   - its table specs have another digest, a table more or less among
 *     them ({@link madeAs} compares these three);
 *   - a table's highest `seq` is below the build's mark there, so the
 *     store was put in place of the one it read ({@link reachesMarks}).
 *
 * The hub's `postgres` connector holds its builds in schemas and copies
 * them with SQL, and asks {@link madeAs} and {@link reachesMarks} the same
 * questions, so both connectors start from zero for the same reasons.
 *
 * Otherwise only the rows above the marks are read. When one of them is
 * kept the rebuild is a `delta`. When none is, it is `none`: no file is
 * made, nothing is pruned, and the serving build's name is answered. Rows
 * the quote leaves out make no build of their own, since a build that
 * differed by its marks alone would answer every search the same; they
 * are read again until a kept row comes with them.
 *
 * ## The copy
 *
 * A row written keeps its `rowid`, and the rows added take the ones after
 * the last, so a copied row's text and vector are neither written nor
 * embedded again. FTS5 scores by the counts of the whole table, which the
 * added rows go into, so a search scores the hits of a delta as it does
 * those of a build from zero over the same store.
 *
 * What is copied is whatever the index file's name is on, so the copy's
 * own name is compared with the build the marks were read from: another
 * process may have put the name on another build in between.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { LoaderState } from './loader.js';
import type { NamedIndexMeta } from './schema.js';
import type { Database } from 'bun:sqlite';

import { constants, existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';

import { IndexRebuildRefusal } from './build-files.js';
import { sameEmbeddingRecord } from './embedding-record.js';
import { openDatabase } from './loader.js';
import { FTS_TABLE, META_TABLE, readIndexMeta } from './schema.js';

/** What a rebuild did: a build from zero, a copy with the new rows added, or nothing, as no new row was kept. */
export type RebuildMade = 'full' | 'delta' | 'none';

/** What a build from the current options would record, which a build to copy must have recorded too. */
export interface WantedBuild {
  /** The record its vectors would be made under, `null` for a build with none. */
  readonly embedding: EmbeddingRecord | null;
  /** The version of the collapse rule. */
  readonly collapseVersion: number;
  /** The digest of the table specs. */
  readonly specsDigest: string;
}

/** The mark of each table, or the highest `seq` each holds now. */
export type TableMarks = Readonly<Record<string, number>>;

/** Whether two builds' vectors are one space: made under one record, or neither holding any. */
function sameVectors(left: EmbeddingRecord | null, right: EmbeddingRecord | null): boolean {
  return left === null || right === null
    ? left === right
    : sameEmbeddingRecord(left, right);
}

/** Whether `build` was made as a build wanted as `wanted` would be: one embedding record or none in both, one collapse version, one specs digest. */
export function madeAs(build: WantedBuild, wanted: WantedBuild): boolean {
  return sameVectors(build.embedding, wanted.embedding)
    && build.collapseVersion === wanted.collapseVersion
    && build.specsDigest === wanted.specsDigest;
}

/** The metadata of the index file, refusing a file that cannot be read, since a rebuild from zero replaces it unread. */
function servingMeta(indexPath: string, state: LoaderState | undefined): ReturnType<typeof readIndexMeta> {
  const database = openDatabase(indexPath, { readonly: true }, state);
  try {
    return readIndexMeta(database);
  } catch (error) {
    throw new IndexRebuildRefusal(`${indexPath} cannot be read to add rows to a copy of it; a full rebuild makes a build from zero`, { cause: error });
  } finally {
    database.close();
  }
}

/**
 * The metadata of the serving build when a build wanted as `wanted` may
 * copy it, `null` when it must start from zero: no index file, one with no
 * named build, or a build made under another embedding record, collapse
 * version or specs digest. Whether the store still reaches its marks is
 * {@link reachesMarks}'s to say, once the store is read.
 */
export function copyableBuild(indexPath: string, wanted: WantedBuild, state?: LoaderState): NamedIndexMeta | null {
  if (!existsSync(indexPath)) return null;
  const meta = servingMeta(indexPath, state);
  const build = meta?.build ?? null;
  if (meta === null || build === null) return null;
  return madeAs(build, wanted)
    ? { ...meta, build }
    : null;
}

/** Whether every table named in `highest` holds a `seq` at or past the build's mark there; `false` for a table with no mark. */
export function reachesMarks(marks: TableMarks, highest: TableMarks): boolean {
  return Object.entries(highest).every(([table, seq]) => {
    const mark = marks[table];
    return mark !== undefined && seq >= mark;
  });
}

/** Copy the serving build to `parallelPath`, refusing a file already there. */
export async function copyServingBuild(indexPath: string, parallelPath: string): Promise<void> {
  await copyFile(indexPath, parallelPath, constants.COPYFILE_EXCL);
}

/**
 * Take the metadata row off the copy open at `database`, so the new
 * build's can be written, and answer the last `rowid` its rows hold.
 * Refuses a copy of another build than `copied`.
 */
export function openCopy(database: Database, copied: NamedIndexMeta): number {
  const name = readIndexMeta(database)?.build?.name ?? 'an unnamed index';
  if (name !== copied.build.name) {
    throw new IndexRebuildRefusal(`the index was put on ${name} while ${copied.build.name} was being copied; rebuild again`);
  }
  database.run(`DELETE FROM ${META_TABLE}`);
  return database.query<{ readonly last: number | null }, []>(`SELECT max(rowid) AS last FROM ${FTS_TABLE}`).get()?.last ?? 0;
}
