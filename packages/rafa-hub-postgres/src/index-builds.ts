/**
 * The named builds a project holds, and what is done with a finished one:
 * {@link recordBuild} names it, {@link swapTo} makes it the serving build,
 * {@link heldBuilds} lists it, for a caller outside a rebuild through
 * {@link listProjectBuilds}, {@link rollbackProjectIndex} goes back to
 * it and {@link pruneBuilds} deletes it. `index-build.ts` makes and fills
 * one. Nothing here writes to a build's schema: a named build holds the
 * rows it was made with until it is deleted.
 *
 * ## A name and a schema
 *
 * A build has two. Its schema, `index_<project>_<build>`
 * ({@link buildSchemaName}), is `<project>`, the project's id lower-cased,
 * and `<build>`, a random tail of {@link BUILD_ID_LENGTH} hex digits, so
 * a 40-character project id still makes a name within Postgres's 63. Its
 * name, `<utc stamp>-<rows>-<fts|short hash>`, is `buildName` of
 * `rafa-index`, which the `sqlite` connector names its builds by too, and
 * is the key of its row in `hub_index_builds` (`schema.ts`) beside the
 * schema and what the build was made from. A name a person hands in is
 * matched against the builds held and never joined into a schema name.
 *
 * A stamp is always later than the newest build's held
 * ({@link nextBuildStamp}), so names are one each and sort as they were
 * made, under a clock that stands still too.
 *
 * ## The serving build and the swap
 *
 * The project's schema holds the pointer, `hub_index_serving`: one row
 * naming the serving build, none before the first rebuild. A rebuild and
 * a rollback each run in one transaction, which locks the pointer table
 * `IN EXCLUSIVE MODE` and repoints it. Nothing of either is seen before
 * that transaction commits, so one that fails anywhere, or whose process
 * dies, leaves the pointer, the serving build and every build held as
 * they were.
 *
 * A reader reads the pointer with {@link servingBuild}, which locks the
 * row `FOR SHARE`, and so the table `IN ROW SHARE MODE`, and queries the
 * build in the same transaction. The swap's `EXCLUSIVE` lock waits for
 * every reader holding the old pointer, and a reader arriving once it
 * waits queues behind it, then reads the pointer the swap committed, so
 * a search is answered from one build whole and no build is dropped under
 * a reader. The transaction must be read-write: Postgres refuses `FOR
 * SHARE` in a read-only one.
 *
 * The swap takes a table lock because a row lock does not queue: a
 * reader's `FOR SHARE` joins the others holding the row ahead of a
 * waiting `FOR UPDATE`, so readers that keep overlapping hold a swap off
 * for as long as they do (measured, `index-rebuild-live.test.ts`).
 *
 * Two changes of the build that serves one project, rebuilds or
 * rollbacks, from this hub or another on the same database, run one after
 * the other: each opens its transaction with {@link lockBuildChanges},
 * `LOCK TABLE hub_index_serving IN SHARE ROW EXCLUSIVE MODE`, which
 * conflicts with itself and not with a reader's `FOR SHARE`, so readers
 * go on meanwhile. A `LOCK` takes no snapshot, so the later one's
 * snapshot is taken once the earlier has committed, and it reads the
 * earlier one's swap and its builds.
 *
 * ## What is deleted
 *
 * The swap leaves a named build that served before as it is. It drops one
 * alone: a serving schema with no row in `hub_index_builds`, an unnamed
 * index made before builds had names, which nothing could go back to. The
 * rebuild then prunes in the same transaction, deleting the oldest builds
 * past the count to keep, each by its row and its schema.
 *
 * ## Rollback refusals
 *
 * Refused with `rafa-index`'s `IndexRebuildRefusal`, nothing changed: a
 * name no build held has, listing those held; a build whose vectors were
 * made under another embedding record than the project's store metadata
 * holds, naming both, whether or not vector search is on; and a build
 * with no vectors while vector search is on, which it would leave with
 * nothing to answer from. The build that already serves is answered
 * without a swap.
 *
 * Nothing here is exported from the package's entry: it takes the
 * Drizzle database, which the leak rule keeps inside the connector.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { ProjectSchema } from './hub-projects.js';
import type { HubDatabase, HubTransaction } from './hub-tables.js';
import type { IndexBuildsResult, IndexBuildSummary } from '@open-tomato/rafa-hub-port';

import { buildName, IndexRebuildRefusal, readBuildName, stampAfter } from '@open-tomato/rafa-index';
import { eq, sql } from 'drizzle-orm';

import { describeEmbeddingRecord, embeddingRecordOf, readEmbeddingRecord, sameEmbeddingRecord } from './embedding-record.js';
import { inProjectSchema } from './hub-tables.js';
import { SCHEMA_NAME } from './migrator.js';
import { hubIndexBuilds, hubIndexServing } from './schema.js';

/** The opening of every build schema's name. */
export const BUILD_SCHEMA_PREFIX = 'index_';

/** The hex digits of a build schema's random tail. */
export const BUILD_ID_LENGTH = 12;

/** The build a project's searches read: its schema and stamp. */
export interface ServingBuild {
  /** The build's schema, `index_<project>_<build>`. */
  readonly schema: string;
  /** The stamp its rebuild recorded. */
  readonly stamp: string;
}

/** A finished build to be named: where it is, and what it was made from. */
export interface FinishedBuild {
  /** The build's schema. */
  readonly schema: string;
  /** The stamp its name opens with, as {@link nextBuildStamp} answers it. */
  readonly stamp: string;
  /** When it was made, the clock's ISO time. */
  readonly madeAt: string;
  /** The quoted rows it holds. */
  readonly rows: number;
  /** The highest `seq` it read of each quotable row table, rows it left out included, 0 for an empty one. */
  readonly marks: Readonly<Record<string, number>>;
  /** The record its vectors were made under, `null` for a build with none. */
  readonly embedding: EmbeddingRecord | null;
  /** The version of the collapse rule its keys were made by. */
  readonly collapseVersion: number;
  /** The digest of the table specs it was made by. */
  readonly specsDigest: string;
}

/** A named build the project holds. */
export interface HeldBuild extends FinishedBuild {
  /** Its name, `<utc stamp>-<rows>-<fts|short hash>`. */
  readonly name: string;
}

/** What a rollback is handed. */
export interface RollbackOptions {
  /** The connector's Drizzle database, the rollback's transaction taken on it. */
  readonly db: HubDatabase;
  /** The project's schema, migrated by the store. */
  readonly place: ProjectSchema;
  /** The name of the build to serve, as a person handed it in. */
  readonly build: string;
  /** Whether the project's vector search is on, which a build with no vectors cannot answer. */
  readonly vector: boolean;
}

/** What a rollback that was not refused answers: the build serving after it. */
export interface Rollback {
  /** The build's name. */
  readonly build: string;
  /** The build's schema. */
  readonly schema: string;
  /** Whether the pointer was changed; `false` when the build already served. */
  readonly swapped: boolean;
}

/** A name quoted as an SQL identifier. */
export function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** The build schema of `project` for `build`, refused when it is no name the connector quotes safely. */
export function buildSchemaName(project: string, build: string): string {
  const name = `${BUILD_SCHEMA_PREFIX}${project.toLowerCase()}_${build}`;
  if (!SCHEMA_NAME.test(name)) {
    throw new TypeError(`hub postgres: project ${project} with build ${build} makes "${name}", which is no schema name (lower case letters, digits and _, at most 63)`);
  }
  return name;
}

/** A build schema read back from the project's tables, refused unless it is one a rebuild names. */
function checkedBuild(schema: string): string {
  if (!SCHEMA_NAME.test(schema) || !schema.startsWith(BUILD_SCHEMA_PREFIX)) {
    throw new Error(`hub postgres: the build "${schema}" is no build schema name`);
  }
  return schema;
}

/** Drops the build schema `schema` with everything in it. */
async function dropBuildSchema(tx: HubTransaction, schema: string): Promise<void> {
  await tx.execute(sql.raw(`DROP SCHEMA IF EXISTS ${quoted(checkedBuild(schema))} CASCADE`));
}

/** Makes `tx` wait for any other rebuild or rollback of the project, readers going on; its first query, see the module note. */
export async function lockBuildChanges(tx: HubTransaction): Promise<void> {
  await tx.execute(sql`LOCK TABLE ${hubIndexServing} IN SHARE ROW EXCLUSIVE MODE`);
}

/** The named builds the project holds, oldest first; `tx` runs in the project's schema, as in every function here. */
export async function heldBuilds(tx: HubTransaction): Promise<readonly HeldBuild[]> {
  // A name opens with its stamp, in one width, so names sort as they were made, byte by byte.
  const rows = await tx
    .select()
    .from(hubIndexBuilds)
    .orderBy(sql`${hubIndexBuilds.name} COLLATE "C"`);
  return Object.freeze(rows.map((row): HeldBuild => Object.freeze({
    name: row.name,
    schema: checkedBuild(row.buildSchema),
    stamp: readBuildName(row.name).stamp,
    madeAt: row.madeAt,
    rows: row.rows,
    marks: Object.freeze(JSON.parse(row.marks) as Record<string, number>),
    embedding: embeddingRecordOf(`the build ${row.name}`, {
      model: row.embeddingModel,
      hash: row.embeddingHash,
      dimension: row.embeddingDimension,
      precision: row.embeddingPrecision,
    }),
    collapseVersion: row.collapseVersion,
    specsDigest: row.specsDigest,
  })));
}

/** The stamp of a build made at `now`: the clock, or one millisecond past the newest build held when the clock is not later. */
export async function nextBuildStamp(tx: HubTransaction, now: Date): Promise<string> {
  return stampAfter(now, (await heldBuilds(tx)).at(-1)?.stamp ?? null);
}

/** Names the finished build `build` and writes its row, answering the name. */
export async function recordBuild(tx: HubTransaction, build: FinishedBuild): Promise<string> {
  const { embedding } = build;
  const name = buildName(build.stamp, build.rows, embedding);
  await tx.insert(hubIndexBuilds).values({
    name,
    buildSchema: build.schema,
    madeAt: build.madeAt,
    rows: build.rows,
    marks: JSON.stringify(build.marks),
    embeddingModel: embedding?.model ?? null,
    embeddingHash: embedding?.hash ?? null,
    embeddingDimension: embedding?.dimension ?? null,
    embeddingPrecision: embedding?.precision ?? null,
    collapseVersion: build.collapseVersion,
    specsDigest: build.specsDigest,
  });
  return name;
}

/** The name of the build at the schema `schema`, `null` for an unnamed index. A build the caller holds locked with {@link servingBuild} keeps it. */
export async function buildNameOf(tx: HubTransaction, schema: string): Promise<string | null> {
  const [row] = await tx
    .select({ name: hubIndexBuilds.name })
    .from(hubIndexBuilds)
    .where(eq(hubIndexBuilds.buildSchema, schema));
  return row?.name ?? null;
}

/** The schema the pointer names, `null` before the first rebuild, read with no lock: for a caller holding that of {@link lockBuildChanges}, or reading one snapshot. */
export async function servingSchema(tx: HubTransaction): Promise<string | null> {
  const [row] = await tx
    .select({ schema: hubIndexServing.buildSchema })
    .from(hubIndexServing)
    .where(eq(hubIndexServing.id, 1));
  return row?.schema ?? null;
}

/**
 * Repoints the project at the named build `build` with the pointer locked
 * against readers, and drops the index it served before when that one has
 * no name; see the module note.
 */
export async function swapTo(tx: HubTransaction, build: Pick<HeldBuild, 'madeAt' | 'schema' | 'stamp'>): Promise<void> {
  // A table lock, since later readers queue behind it; see the module note.
  await tx.execute(sql`LOCK TABLE ${hubIndexServing} IN EXCLUSIVE MODE`);
  const before = await servingSchema(tx);
  const pointer = { buildSchema: build.schema, stamp: build.stamp, builtAt: build.madeAt };
  await tx
    .insert(hubIndexServing)
    .values({ id: 1, ...pointer })
    .onConflictDoUpdate({ target: hubIndexServing.id, set: pointer });
  if (before !== null && await buildNameOf(tx, before) === null) await dropBuildSchema(tx, before);
}

/**
 * Deletes the oldest named builds past `keep`, each its row and its
 * schema, answering their names, oldest first. `keep` counts every named
 * build, the serving one included, and `null` keeps them all. The serving
 * build is never deleted: when it is among the oldest, the next oldest
 * goes in its place. `tx` holds the lock of {@link lockBuildChanges}.
 */
export async function pruneBuilds(tx: HubTransaction, keep: number | null): Promise<readonly string[]> {
  if (keep === null) return Object.freeze([]);
  const builds = await heldBuilds(tx);
  const past = builds.length - keep;
  if (past <= 0) return Object.freeze([]);
  const serving = await servingSchema(tx);
  const pruned = builds
    .filter((build) => build.schema !== serving)
    .slice(0, past);
  for (const { name, schema } of pruned) {
    await tx.delete(hubIndexBuilds).where(eq(hubIndexBuilds.name, name));
    await dropBuildSchema(tx, schema);
  }
  return Object.freeze(pruned.map(({ name }) => name));
}

/**
 * The build the project's searches read, `null` before its first
 * rebuild, its pointer row locked `FOR SHARE` until `tx` ends so no swap
 * drops it under the caller. `tx` runs in the project's schema
 * (`inProjectSchema`) and must be read-write; see the module note.
 */
export async function servingBuild(tx: HubTransaction): Promise<ServingBuild | null> {
  const [row] = await tx
    .select({ schema: hubIndexServing.buildSchema, stamp: hubIndexServing.stamp })
    .from(hubIndexServing)
    .where(eq(hubIndexServing.id, 1))
    .for('share');
  return row === undefined
    ? null
    : Object.freeze({ schema: checkedBuild(row.schema), stamp: row.stamp });
}

/**
 * The named builds the project holds, oldest first, as the port's frozen
 * records. The builds and the pointer are read in one snapshot, with no
 * lock, so a listing waits for no rebuild and never tells of a swap by
 * halves.
 */
export async function listProjectBuilds(db: HubDatabase, place: ProjectSchema): Promise<IndexBuildsResult> {
  return inProjectSchema(db, place.schema, async (tx) => {
    const serving = await servingSchema(tx);
    const builds = (await heldBuilds(tx)).map(({ embedding, madeAt, name, rows, schema }): IndexBuildSummary => Object.freeze({
      name,
      madeAt,
      rows,
      embedding,
      serving: schema === serving,
    }));
    return Object.freeze({ builds: Object.freeze(builds) });
  }, { isolationLevel: 'repeatable read' });
}

/** Refuses a build whose vectors the project's searches could not read; see the module note. */
function checkRollback(build: HeldBuild, project: string, stored: EmbeddingRecord | null, vector: boolean): void {
  const { embedding, name } = build;
  if (embedding === null) {
    if (vector) {
      throw new IndexRebuildRefusal(`the build ${name} holds no vectors, and vector search is on for project ${project}; choose a build that holds them`);
    }
    return;
  }
  if (stored !== null && sameEmbeddingRecord(stored, embedding)) return;
  const held = stored === null
    ? 'none'
    : `(${describeEmbeddingRecord(stored)})`;
  throw new IndexRebuildRefusal(
    `the build ${name} was made under the embedding record (${describeEmbeddingRecord(embedding)}), `
    + `and project ${project}'s store metadata records ${held}; vectors of two records are no one space`,
  );
}

/**
 * Makes the held build named `build` the serving one, in one transaction
 * that waits for any rebuild or other rollback of the project. Answers
 * without a swap when that build already serves. Rejects with nothing
 * changed on a refusal, see the module note, or any failure.
 */
export async function rollbackProjectIndex(options: RollbackOptions): Promise<Rollback> {
  const { build: name, db, place, vector } = options;
  return inProjectSchema(db, place.schema, async (tx) => {
    await lockBuildChanges(tx);
    const builds = await heldBuilds(tx);
    const build = builds.find((held) => held.name === name);
    if (build === undefined) {
      const names = builds.length === 0
        ? 'none'
        : builds.map((held) => held.name).join(', ');
      throw new IndexRebuildRefusal(`no build ${JSON.stringify(name)} is held for project ${place.id}; the builds held are: ${names}`);
    }
    const swapped = await servingSchema(tx) !== build.schema;
    if (swapped) {
      checkRollback(build, place.id, await readEmbeddingRecord(tx), vector);
      await swapTo(tx, build);
    }
    return Object.freeze({ build: build.name, schema: build.schema, swapped });
  });
}
