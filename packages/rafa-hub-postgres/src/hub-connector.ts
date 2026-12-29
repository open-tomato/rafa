/**
 * The connector the hub names `postgres`: {@link connectPostgresHub}
 * opens the connection on the URL the named environment variable holds
 * (`connection.ts`, which refuses an unset or empty variable and a
 * database missing `pg_search` or `pgvector`) and the store over it
 * (`hub-store.ts`).
 *
 * ## The index half
 *
 * The index beside the store measures its capabilities at open
 * (`index-capabilities.ts`): `fts` true, `graph` when the first served
 * project's schema holds `ref_links`, `vector` only with `pgvector`
 * loaded, an embedder given and no served project's vectors held back
 * (below), and `projection` `false`. The store's `contract()` answers
 * the same three beside `projection`.
 *
 * When the first served project has no serving build at open, or one of
 * the old shape, made before a build held a row's kind and date
 * (`isOldBuild` in `index-build.ts`), the open builds one from its rows
 * with one rebuild, as the `sqlite` connector builds such an index file,
 * so a search or a walk answers from the start. Any other build already
 * serving is left to the re-embed job alone (below). Another project's
 * first build is its first `rebuild`, and a search over its build of the
 * old shape is refused, naming the rebuild, until one.
 *
 * `rebuild` builds the project's index as a named build, a schema of its
 * own, and swaps it in (`index-build.ts`). It copies the serving build and
 * adds the rows pushed since, makes no build when nothing was added, and
 * starts from zero when the request says `full` or the serving build
 * cannot be copied (`index-delta.ts`). The builds before it are kept,
 * the oldest past the context's `keepBuilds` deleted after each build,
 * the open's and the re-embed job's included (`index-builds.ts`). It
 * embeds with the embedder only while the project's vector answer is
 * `true`, so a build without one holds full text alone and answers
 * `vector: false` with its why.
 *
 * `builds` lists the named builds the project holds and which one serves,
 * waiting for no rebuild. `rollback` makes one of them serve again
 * (`rollbackProjectIndex`, which says what it refuses), under the
 * project's own vector answer. Each `search` answers the name of the build
 * it read, in the transaction that read it.
 *
 * ## The embedding record
 *
 * An embedder is given with the embedding record its vectors are made
 * under (`embedding-record.ts`): its `model`, `hash`, `dimension` and
 * `precision`. The open refuses, before it connects, an embedder with no
 * record, a record with no embedder, and a record whose dimension is not
 * the embedder's. Each build that embeds, the open's first build
 * included, claims the record in the project's store metadata: the first
 * writes it, and one under another record than the stored one is refused
 * naming both, with nothing changed; a project's record is replaced by
 * its re-embed alone (below). The record's precision chooses the build's
 * `halfvec` or `vector` column. `search` reads the project's serving
 * build (`index-search.ts`) under the project's own vector answer: an
 * `fts` search answers, and a `vector` or `hybrid` one is refused naming
 * `fts` and the why while that answer is `false`. `links` walks the serving
 * build's copy of `ref_links` (`index-links.ts`). Once the store is
 * closed, which closes the client both halves share, each refuses naming
 * the close.
 *
 * ## Vectors that cannot serve
 *
 * With an embedder and `pgvector` loaded, the open reads every served
 * project whose schema is there: the first's always, and another's only
 * once a push or a request has made it, which the open then brings
 * through the migrations as a push would, so a schema it cannot ready
 * refuses the open. A project needs a re-embed (`reembed-job.ts`) when
 * its store metadata holds a record other than the configured one, or
 * when its serving build holds no vectors, as a build made while the hub
 * had no embedder holds none. Each such project's vector answer opens
 * `false`, its why naming the configured record and the stored one or
 * the build without vectors, and the open starts one re-embed job for
 * it beside the connector once the open is done: the job builds a new
 * build from the rows' text while the serving build answers `fts`, then
 * swaps it in and writes the configured record in one commit, and the
 * project's vector answer is measured again with nothing held back.
 * The connector's own `vector`, which `capabilities()` and `contract()`
 * answer, is `false` while any project's is, its why the first held
 * project's in listed order, and turns `true` once every job swapped.
 * `contract().embedding` answers the configured record's `model`, `hash`
 * and `dimension` while `vector` is `true`, and `null` while it is
 * `false`. A failed job leaves its project's answer `false`, its why
 * naming the failure. `onReembed` is handed each job's outcome once the
 * answers read it; a throw from it is left unhandled. A `rebuild` of a
 * project asked while its job runs waits for that job to settle, and so
 * does a `rollback`, which is then held to the record and the vector
 * answer the job left.
 * `close()` marks the connector closed, which every job reads before its
 * next embed batch and before its swap and rolls its build back on, then
 * closes the client and waits for every job to settle.
 *
 * The leak rule holds here: what {@link connectPostgresHub} takes and
 * answers are the port's types and plain values.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { ProjectSchema, SchemaLayout } from './hub-projects.js';
import type { HubDatabase } from './hub-tables.js';
import type { CapabilityReadings, MeasuredIndex } from './index-capabilities.js';
import type { ReembedOutcome } from './reembed-job.js';
import type {
  HubConnector,
  HubContract,
  HubIndex,
  HubStoreContext,
  IndexBuildsRequest,
  IndexLinksRequest,
  IndexRebuildRequest,
  IndexRollbackRequest,
  IndexRollbackResult,
  IndexSearchRequest,
} from '@open-tomato/rafa-hub-port';
import type { IndexEmbedder } from '@open-tomato/rafa-index';
import type { SQL } from 'bun';

import { drizzle } from 'drizzle-orm/bun-sql';

import { openPostgresConnection } from './connection.js';
import { checkEmbeddingRecord } from './embedding-record.js';
import { schemaLayout } from './hub-projects.js';
import { openPostgresHubStoreParts } from './hub-store.js';
import { inProjectSchema } from './hub-tables.js';
import { isOldBuild, rebuildProjectIndex } from './index-build.js';
import { listProjectBuilds, rollbackProjectIndex, servingBuild } from './index-builds.js';
import { holdsRefLinksTable, measureCapabilities } from './index-capabilities.js';
import { walkProjectLinks } from './index-links.js';
import { searchProjectIndex } from './index-search.js';
import { reembedFailedWhy, reembeddingWhy, reembedNeedOf, runReembedJob } from './reembed-job.js';

/** What the connector is opened with, beside the port's context. */
export interface PostgresHubOptions {
  /** The name of the variable holding the URL: `hub.store.postgres.urlVariable`. */
  readonly urlVariable: string;
  /** The environment to read it from; `process.env` when left out. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The prefix of every project's schema name; `rafa_hub` when left out. */
  readonly schemaPrefix?: string;
  /** The embedder a rebuild and a vector search embed with; without one `vector` is `false`. */
  readonly embedder?: IndexEmbedder;
  /** The embedding record the embedder's vectors are made under: required with an embedder, refused without one. */
  readonly embeddingRecord?: EmbeddingRecord;
  /** Handed the re-embed job's outcome once it settles, when the open started one. */
  readonly onReembed?: (outcome: ReembedOutcome) => void;
}

/** The refusal of a call once the connector is closed. */
function closedIndex(): Error {
  return new Error('hub index: the index is closed');
}

/** What the index half is built over: the database, the store's schema lookup, the clock, what is measured now, the re-embed jobs and whether it is closed. */
interface IndexHalf {
  readonly db: HubDatabase;
  readonly placeOf: (project: string | undefined) => Promise<ProjectSchema>;
  readonly now: () => Date;
  /** What is measured now: the project's own vector answer for its id, the connector's for none. */
  readonly measured: (project?: string) => MeasuredIndex;
  readonly embedder: IndexEmbedder | undefined;
  readonly record: EmbeddingRecord | undefined;
  /** The context's count of builds to keep of each project; every one when `null` or left out. */
  readonly keepBuilds: number | null | undefined;
  /** Settles once the project's re-embed job has, at once when the open started none for it; never rejects. */
  readonly reembedded: (project: string) => Promise<unknown>;
  readonly isClosed: () => boolean;
}

/** Builds and swaps in the index of the project at `place` when none is serving it, or one of the old shape is. */
async function buildMissingIndex(half: IndexHalf, place: ProjectSchema): Promise<void> {
  const { db, keepBuilds, now } = half;
  const serves = await inProjectSchema(db, place.schema, async (tx) => {
    const serving = await servingBuild(tx);
    return serving !== null && !await isOldBuild(tx, serving.schema);
  });
  if (serves) return;
  await rebuildProjectIndex({ db, place, request: { project: place.id }, now, keepBuilds, ...embeddingOf(half, place) });
}

/** What a build of `place` embeds with: the embedder and its record while its `vector` is `true`, else neither and why it is off. */
function embeddingOf(half: IndexHalf, place: ProjectSchema): { readonly embedder?: IndexEmbedder; readonly record?: EmbeddingRecord; readonly vectorOff?: string } {
  const { embedder, record } = half;
  const { vector } = half.measured(place.id);
  if (vector.vector && embedder !== undefined) return { embedder, record };
  return vector.why === null
    ? {}
    : { vectorOff: vector.why };
}

/** The embedder and its record, checked as one pair before anything connects; see the module note. */
function checkedEmbedding(options: PostgresHubOptions): Pick<IndexHalf, 'embedder' | 'record'> {
  const { embedder, embeddingRecord } = options;
  if (embedder === undefined) {
    if (embeddingRecord !== undefined) {
      throw new TypeError('hub postgres: an embedding record is given with no embedder; give the embedder its vectors are made by, or neither');
    }
    return { embedder: undefined, record: undefined };
  }
  return { embedder, record: checkEmbeddingRecord(embeddingRecord, embedder) };
}

/** The index of the connector: a rebuild and a rollback that swap a build in, the listing of builds, and a search and a walk of the serving one. */
function connectorIndex(half: IndexHalf): HubIndex {
  const { db, embedder, isClosed, keepBuilds, measured, now, placeOf, reembedded } = half;
  /** The place of a project whose serving build is to change, once its re-embed has settled. */
  const settledPlaceOf = async (project: string | undefined): Promise<ProjectSchema> => {
    if (isClosed()) throw closedIndex();
    const place = await placeOf(project);
    await reembedded(place.id);
    if (isClosed()) throw closedIndex();
    return place;
  };
  return Object.freeze({
    builds: async (request: IndexBuildsRequest = {}) => {
      if (isClosed()) throw closedIndex();
      return listProjectBuilds(db, await placeOf(request.project));
    },
    rebuild: async (request: IndexRebuildRequest) => {
      const place = await settledPlaceOf(request.project);
      return (await rebuildProjectIndex({ db, place, request, now, keepBuilds, ...embeddingOf(half, place) })).result;
    },
    rollback: async (request: IndexRollbackRequest): Promise<IndexRollbackResult> => {
      const place = await settledPlaceOf(request.project);
      const { vector } = measured(place.id).vector;
      const { build, swapped } = await rollbackProjectIndex({ db, place, build: request.build, vector });
      return Object.freeze({ build, swapped });
    },
    search: async (request: IndexSearchRequest) => {
      if (isClosed()) throw closedIndex();
      const place = await placeOf(request.project);
      const { vector } = measured(place.id);
      return searchProjectIndex({ db, place, request, vector, embedder });
    },
    links: async (request: IndexLinksRequest) => {
      if (isClosed()) throw closedIndex();
      const place = await placeOf(request.project);
      return walkProjectLinks({ db, place, request });
    },
    capabilities: () => measured().capabilities,
  });
}

/** The held whys once `project`'s re-embed settled with `outcome`: its own dropped once it swapped, its failure once it failed, unchanged once closed. */
function heldAfter(held: Readonly<Record<string, string>>, project: string, outcome: ReembedOutcome): Readonly<Record<string, string>> {
  if (outcome.state === 'closed') return held;
  const others = Object.entries(held).filter(([id]) => id !== project);
  return Object.freeze(Object.fromEntries(outcome.state === 'failed'
    ? [...others, [project, reembedFailedWhy(outcome.record, outcome.error)]]
    : others));
}

/** The record's three fields `/v1/status` answers while `vector` is `true`, else `null`. */
function servedEmbedding(vector: boolean, record: EmbeddingRecord | undefined): HubContract['embedding'] {
  if (!vector || record === undefined) return null;
  const { model, hash, dimension } = record;
  return Object.freeze({ model, hash, dimension });
}

/** Whether `schema` is there, read from `pg_namespace`, so the open makes no schema a push has not. */
async function schemaExists(client: SQL, schema: string): Promise<boolean> {
  const rows = await client.unsafe<{ found: number }[]>('SELECT 1 AS found FROM pg_namespace WHERE nspname = $1', [schema]);
  return rows.length > 0;
}

/** One served project the open re-embeds: its schema, the record stored there, and why its vectors are held off meanwhile. */
interface ProjectReembed {
  readonly place: ProjectSchema;
  readonly stored: EmbeddingRecord | null;
  readonly why: string;
}

/**
 * Every served project the open re-embeds under `record`, in listed
 * order: the first's always read, every other's only when its schema is
 * there, made ready as a push makes it. Reads nothing while vectors could
 * not serve.
 */
async function projectsToReembed(open: OpenReadings, measured: MeasuredIndex, record: EmbeddingRecord | undefined): Promise<readonly ProjectReembed[]> {
  if (!measured.vector.vector || record === undefined) return [];
  const { client, db, first, layout, placeOf } = open;
  const found: ProjectReembed[] = [];
  for (const listed of layout.all) {
    const isFirst = listed.schema === first.schema;
    if (!isFirst && !await schemaExists(client, listed.schema)) continue;
    const place = isFirst
      ? first
      : await placeOf(listed.id);
    const need = await reembedNeedOf(db, place, record);
    if (need !== null) found.push(Object.freeze({ place, stored: need.stored, why: reembeddingWhy(need.stored, record) }));
  }
  return Object.freeze(found);
}

/** What the open reads every served project through. */
interface OpenReadings {
  readonly client: SQL;
  readonly db: HubDatabase;
  readonly first: ProjectSchema;
  readonly layout: SchemaLayout;
  readonly placeOf: (project: string | undefined) => Promise<ProjectSchema>;
}

/**
 * Opens the `postgres` connector's store and index over `context`,
 * measuring the index's capabilities once the first project's schema is
 * ready, then building that project's index when none serves it or an old one does, and
 * starting a re-embed job beside it for every served project whose
 * stored embedding record is not the configured one or whose serving
 * build holds no vectors. Rejects before it connects when the embedder
 * and its record are no pair, and, with nothing left open, when the
 * variable, the database's extensions, a served project's schema or the
 * first build is refused.
 */
export async function connectPostgresHub(
  context: HubStoreContext,
  options: PostgresHubOptions,
): ReturnType<HubConnector> {
  const { urlVariable, env, schemaPrefix } = options;
  const { embedder, record } = checkedEmbedding(options);
  const { keepBuilds } = context;
  const { client, extensions } = await openPostgresConnection({ urlVariable, env });
  const { store, placeOf } = await openPostgresHubStoreParts(context, { client, schemaPrefix });
  const db = drizzle({ client });
  const layout = schemaLayout(context.projects ?? [], schemaPrefix);
  let closed = false;
  let readings: CapabilityReadings = { extensions, embedder: embedder !== undefined, refLinks: false };
  /** Why each project's vectors are held off, by its id; the connector's `vector` is off while any is. */
  let held: Readonly<Record<string, string>> = {};
  let jobs: Readonly<Record<string, Promise<ReembedOutcome>>> = {};
  const firstHeld = (): string | null => layout.all.map(({ id }) => held[id]).find((why) => why !== undefined) ?? null;
  const measured = (project?: string): MeasuredIndex => measureCapabilities({
    ...readings,
    vectorHeld: project === undefined
      ? firstHeld()
      : held[project] ?? null,
  });
  const isClosed = (): boolean => closed;
  const reembedded = (project: string): Promise<unknown> => jobs[project] ?? Promise.resolve();
  const half: IndexHalf = { db, placeOf, now: context.now, measured, embedder, record, keepBuilds, reembedded, isClosed };
  try {
    const first = await placeOf(undefined);
    readings = { ...readings, refLinks: await holdsRefLinksTable(client, first.schema) };
    const reembeds = await projectsToReembed({ client, db, first, layout, placeOf }, measured(), record);
    held = Object.freeze(Object.fromEntries(reembeds.map(({ place, why }) => [place.id, why])));
    await buildMissingIndex(half, first);
    if (embedder !== undefined && record !== undefined) {
      for (const { place, stored } of reembeds) {
        const job = runReembedJob({ db, place, now: context.now, embedder, record, stored, keepBuilds, isClosed }).then((outcome) => {
          held = heldAfter(held, place.id, outcome);
          return outcome;
        });
        jobs = Object.freeze({ ...jobs, [place.id]: job });
        if (options.onReembed !== undefined) void job.then(options.onReembed);
      }
    }
  } catch (error) {
    await store.close();
    throw error;
  }
  return {
    store: {
      ...store,
      contract: (): HubContract => {
        const contract = store.contract();
        const capabilities = Object.freeze({ ...measured().capabilities, projection: false });
        return Object.freeze({ ...contract, capabilities, embedding: servedEmbedding(capabilities.vector, record) });
      },
      close: async () => {
        closed = true;
        await store.close();
        await Promise.all(Object.values(jobs));
      },
    },
    index: connectorIndex(half),
  };
}
