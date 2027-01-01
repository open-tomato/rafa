/**
 * The connector `HUB_CONNECTORS` names `postgres`: it opens the store on
 * the URL the named environment variable holds, beside an index that is
 * built at open when none serves the first project, rebuilds, searches
 * its serving build by full text alone with no embedder given, walks its
 * links, and answers the capabilities it measured at open (`index-capabilities.test.ts` holds each one's two
 * answers). Without a database, the cases hold the refusals
 * made before anything connects; where `POSTGRES_URL` is set, each live
 * case opens both halves under a schema prefix of its own and drops only
 * the schemas that prefix made and the builds they name. The first are of
 * the builds: a refused rollback, one that searches read with no reopen,
 * searches beside a run of them, an index with no name, and each
 * project's own. One reopens with
 * an embedder a hub whose builds were made with none, and reads the
 * re-embed job make vectors of them, within {@link REOPEN_MS}, and one
 * asks a rollback beside that job. The last
 * reopen a hub whose builds are put back to the shape before a hit's text:
 * the first project's is built again at open, another's is refused until
 * its rebuild, and a build with no quotable table serves on.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { ReembedOutcome } from './reembed-job.js';
import type { WirePayload } from '@open-tomato/rafa/store';
import type { HubServedProject, HubStoreContext } from '@open-tomato/rafa-hub-port';
import type { IndexEmbedder } from '@open-tomato/rafa-index';

import { WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { IndexRebuildRefusal, IndexSearchRefusal } from '@open-tomato/rafa-index';
import { SQL } from 'bun';
import { describe, expect, it } from 'bun:test';

import { connectPostgresHub } from './hub-connector.js';
import { DEFAULT_PROJECT_ID, projectSchemaName } from './hub-projects.js';
import { reembeddingWhy } from './reembed-job.js';
import { dropProject } from './testdata/project-drop.js';
import { COLLECTED_AT, findingRow } from './testdata/quotable-rows.js';
import { DRIZZLE_WIRE_MIGRATIONS } from './wire-migrations.js';

const CONTEXT: HubStoreContext = { directory: '/nonexistent', now: () => new Date('2026-11-26T10:00:00.000Z') };

/** The time the reopen case may take. */
const REOPEN_MS = 5_000;

/** The time a case over an old build may take: its schemas and builds pass bun's 5 s default on a slow runner. */
const CASE_MS = 60_000;

/** How long a case lets a call that has to wait go on before it reads that the call has not settled. */
const BESIDE_MS = 100;

/** The two projects the old-build case serves, the first the one the open builds for. */
const ONE: HubServedProject = { id: '1'.repeat(40), name: 'open-tomato/one' };
const TWO: HubServedProject = { id: '2'.repeat(40), name: 'open-tomato/two' };

/** The tables whose rows a build quotes. */
const QUOTED_TABLES = ['findings', 'blockers', 'out_of_scope_bugs', 'changes'];

/** The record the reopen's embedder makes its vectors under. */
const RECORD: EmbeddingRecord = Object.freeze({ model: 'fixture-reopen', hash: 'sha256-reopen', dimension: 3, precision: 'half' });

/** The store origin of the device the reopen case pushes as. */
const DEVICE = 'aaaaaaaa-0000-4000-8000-00000000000a';

/** One finding holding the word the reopen case searches for. */
const ONE_ROW: WirePayload = {
  format: WIRE_FORMAT,
  version: WIRE_VERSION,
  migrations: DRIZZLE_WIRE_MIGRATIONS.flatMap(({ wire }) => wire),
  tables: { findings: [findingRow(DEVICE, 1, 'parser change')] },
  cursor: {},
};

/** An embedder of {@link RECORD}'s dimension whose calls wait until it is released; `entered` resolves at its first. */
function gatedEmbedder(): IndexEmbedder & { readonly entered: Promise<void>; readonly release: () => void } {
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  return {
    dimension: RECORD.dimension,
    entered: entered.promise,
    release: () => gate.resolve(),
    embed: async (texts) => {
      entered.resolve();
      await gate.promise;
      return texts.map((text) => Float32Array.from({ length: RECORD.dimension }, (_, at) => 1 + ((text.length + at) % 5)));
    },
  };
}

describe('connectPostgresHub, before it connects', () => {
  it('refuses an unset URL variable, naming it', async () => {
    const opened = connectPostgresHub(CONTEXT, { urlVariable: 'HUB_DB_URL', env: {} });

    await expect(opened).rejects.toThrow('the environment variable HUB_DB_URL is unset');
  });

  it('refuses an empty URL variable, naming it', async () => {
    const opened = connectPostgresHub(CONTEXT, { urlVariable: 'HUB_DB_URL', env: { HUB_DB_URL: '  ' } });

    await expect(opened).rejects.toThrow('the environment variable HUB_DB_URL is empty');
  });
});

const url = process.env['POSTGRES_URL']?.trim() ?? '';

describe.skipIf(url === '')('connectPostgresHub, live on POSTGRES_URL', () => {
  /** Runs `work` under a fresh schema prefix, dropping after it each of `projects`' schemas and the builds it names. `servingBuild` reads the first's when it is named none. */
  async function underPrefix(
    work: (prefix: string, servingBuild: (project?: string) => Promise<string | undefined>, admin: SQL) => Promise<void>,
    projects: readonly string[] = [DEFAULT_PROJECT_ID],
  ): Promise<void> {
    const prefix = `test_connector_${crypto
      .randomUUID()
      .replaceAll('-', '')
      .slice(0, 6)}`;
    const admin = new SQL(url);
    const servingBuild = async (project = projects[0] ?? DEFAULT_PROJECT_ID): Promise<string | undefined> => {
      const schema = projectSchemaName(prefix, project);
      const [pointer] = await admin.unsafe<{ build_schema: string }[]>(`SELECT build_schema FROM "${schema}".hub_index_serving`);
      return pointer?.build_schema;
    };
    try {
      await work(prefix, servingBuild, admin);
    } finally {
      for (const project of projects) await dropProject(admin, projectSchemaName(prefix, project));
      await admin.close();
    }
  }

  const open = (schemaPrefix: string, context: HubStoreContext = CONTEXT): ReturnType<typeof connectPostgresHub> => connectPostgresHub(context, { urlVariable: 'POSTGRES_URL', schemaPrefix });

  /** Puts `build` of the project's `schema` back to the old shape, its tables of quoted rows holding no kind, date or collapse key, and takes its name, which no build of that shape had. */
  async function makeOld(admin: SQL, schema: string, build: string | undefined): Promise<void> {
    await admin.unsafe(`DELETE FROM "${schema}".hub_index_builds WHERE build_schema = $1`, [String(build)]);
    for (const table of QUOTED_TABLES) {
      await admin.unsafe(`ALTER TABLE "${String(build)}"."${table}" DROP COLUMN index_kind, DROP COLUMN index_date, DROP COLUMN index_collapse_key`);
    }
  }

  it('refuses a rollback to a name no build has, listing those held, and names the build a search read, before and after one, with no reopen', async () => {
    await underPrefix(async (prefix, servingBuild) => {
      const { store, index } = await open(prefix);
      try {
        const [opened] = (await index.builds()).builds;
        await store.push({ device: DEVICE, payload: ONE_ROW });
        const rebuilt = await index.rebuild({ project: DEFAULT_PROJECT_ID });
        const serving = await servingBuild();
        const answered = async (): Promise<readonly [string | null, number]> => {
          const { build, hits } = await index.search({ mode: 'fts', query: 'parser' });
          return [build, hits.length];
        };

        const refused = await index.rollback({ build: 'nope' }).catch((error: unknown) => error);
        const afterRefusal = [await servingBuild(), await answered()];
        const rolled = await index.rollback({ build: opened?.name ?? '' });
        const afterRollback = await answered();
        const listed = await index.builds({ project: DEFAULT_PROJECT_ID });
        const again = await index.rollback({ build: opened?.name ?? '' });

        expect(refused).toBeInstanceOf(IndexRebuildRefusal);
        expect((refused as Error).message).toBe(`no build "nope" is held for project ${DEFAULT_PROJECT_ID}; the builds held are: ${opened?.name ?? ''}, ${rebuilt.build}`);
        expect(afterRefusal).toEqual([serving, [rebuilt.build, 1]]);
        expect([rolled, again]).toEqual([{ build: opened?.name ?? '', swapped: true }, { build: opened?.name ?? '', swapped: false }]);
        expect(afterRollback).toEqual([opened?.name ?? '', 0]);
        expect(listed).toEqual({ builds: [
          { name: '20261126T100000000Z-0-fts', madeAt: '2026-11-26T10:00:00.000Z', rows: 0, embedding: null, serving: true },
          { name: '20261126T100000001Z-1-fts', madeAt: '2026-11-26T10:00:00.000Z', rows: 1, embedding: null, serving: false },
        ] });
        expect([rolled, listed, listed.builds, ...listed.builds].every((value) => Object.isFrozen(value))).toBe(true);
      } finally {
        await store.close();
      }
    });
  }, CASE_MS);

  it('answers every search beside a run of rollbacks from one build whole, naming it', async () => {
    await underPrefix(async (prefix) => {
      const { store, index } = await open(prefix);
      try {
        const [opened] = (await index.builds()).builds;
        await store.push({ device: DEVICE, payload: ONE_ROW });
        const { build } = await index.rebuild({ project: DEFAULT_PROJECT_ID });
        const read: string[] = [];
        let rolling = true;
        const search = async (): Promise<void> => {
          while (rolling) {
            const found = await index.search({ mode: 'fts', query: 'parser' });
            read.push(`${String(found.build)} answered ${String(found.hits.length)}`);
          }
        };

        const searching = Promise.all([1, 2, 3].map(search));
        try {
          for (const name of [opened?.name, build, opened?.name, build, opened?.name, build]) {
            await index.rollback({ build: name ?? '' });
            await index.search({ mode: 'fts', query: 'parser' });
          }
        } finally {
          rolling = false;
          await searching;
        }

        expect([...new Set(read)].sort()).toEqual([`${opened?.name ?? ''} answered 0`, `${build} answered 1`]);
      } finally {
        await store.close();
      }
    });
  }, CASE_MS);

  it('answers a null build and lists none over an index made before builds had names, until its first rebuild', async () => {
    await underPrefix(async (prefix, _servingBuild, admin) => {
      const { store, index } = await open(prefix);
      try {
        await admin.unsafe(`DELETE FROM "${projectSchemaName(prefix, DEFAULT_PROJECT_ID)}".hub_index_builds`);

        const unnamed = await index.search({ mode: 'fts', query: 'parser' });
        const listed = await index.builds();
        const rebuilt = await index.rebuild({ project: DEFAULT_PROJECT_ID });

        expect([unnamed, listed]).toEqual([{ build: null, hits: [] }, { builds: [] }]);
        expect(rebuilt.made).toBe('full');
        expect((await index.search({ mode: 'fts', query: 'parser' })).build).toBe(rebuilt.build);
      } finally {
        await store.close();
      }
    });
  }, CASE_MS);

  it('lists and rolls back the builds of the project named, and the first listed one\'s for none', async () => {
    await underPrefix(async (prefix) => {
      const { store, index } = await open(prefix, { ...CONTEXT, projects: [ONE, TWO] });
      try {
        const [opened] = (await index.builds()).builds;
        await store.push({ device: DEVICE, project: TWO.id, payload: ONE_ROW });
        const second = await index.rebuild({ project: TWO.id });
        await index.rebuild({ project: ONE.id, full: true });

        const refused = await index.rollback({ build: second.build }).catch((error: unknown) => String(error));
        const rolled = await index.rollback({ build: opened?.name ?? '' });

        expect(refused).toContain(`is held for project ${ONE.id}`);
        expect(rolled.swapped).toBe(true);
        expect((await index.builds({ project: ONE.id })).builds.map(({ serving }) => serving)).toEqual([true, false]);
        expect((await index.builds({ project: TWO.id })).builds.map(({ name, serving }) => [name, serving])).toEqual([[second.build, true]]);
        expect((await index.search({ mode: 'fts', project: TWO.id, query: 'parser' })).build).toBe(second.build);
      } finally {
        await store.close();
      }
    }, [ONE.id, TWO.id]);
  }, CASE_MS);

  it('builds the index at open when none serves the project, so a search and a walk answer before any rebuild', async () => {
    await underPrefix(async (prefix, servingBuild) => {
      const { store, index } = await open(prefix);

      expect(await servingBuild()).toStartWith('index_default_');
      expect((await index.search({ mode: 'fts', query: 'x' })).hits).toEqual([]);
      expect(await index.links({ kind: 'commit', id: 'x' })).toEqual({ graph: false, links: [] });

      await store.close();
    });
  });

  it('leaves the serving build as it is when the connector opens again', async () => {
    await underPrefix(async (prefix, servingBuild) => {
      const first = await open(prefix);
      const built = await servingBuild();
      await first.store.close();

      const second = await open(prefix);

      expect(built).toBeDefined();
      expect(await servingBuild()).toBe(built);
      await second.store.close();
    });
  });

  it('keeps every build under a context naming no count, then the newest alone under keepBuilds 1', async () => {
    await underPrefix(async (prefix, servingBuild, admin) => {
      const held = async (): Promise<string[]> => (await admin.unsafe<{ build_schema: string }[]>(
        `SELECT build_schema FROM "${projectSchemaName(prefix, DEFAULT_PROJECT_ID)}".hub_index_builds ORDER BY name`,
      )).map((row) => row.build_schema);
      const first = await open(prefix);
      const opened = await servingBuild();
      await first.index.rebuild({ project: DEFAULT_PROJECT_ID, full: true });
      const rebuilt = await servingBuild();
      await first.store.close();
      const all = await held();

      const second = await open(prefix, { ...CONTEXT, keepBuilds: 1 });
      const reopened = await held();
      await second.index.rebuild({ project: DEFAULT_PROJECT_ID, full: true });
      await second.store.close();

      expect(all).toEqual([opened ?? '', rebuilt ?? '']);
      expect(reopened).toEqual(all);
      expect(await held()).toEqual([await servingBuild() ?? '']);
      expect(all).not.toContain(await servingBuild() ?? '');
    });
  }, CASE_MS);

  it('opens a store and an index that rebuilds, searches and walks under fts alone, both refusing a request once the store is closed', async () => {
    await underPrefix(async (prefix, servingBuild) => {
      const { store, index } = await open(prefix);
      const opened = await servingBuild();

      expect((await store.status()).devices).toEqual([]);
      expect(index.capabilities()).toEqual({ fts: true, vector: false, graph: false });
      expect(store.contract().capabilities).toEqual({ fts: true, vector: false, graph: false, projection: false });
      const kept = await index.rebuild({ project: DEFAULT_PROJECT_ID });
      expect(await servingBuild()).toBe(opened);
      const rebuilt = await index.rebuild({ project: DEFAULT_PROJECT_ID, full: true });
      expect([kept.made, rebuilt.made]).toEqual(['none', 'full']);
      expect(rebuilt).toEqual({ ...kept, build: rebuilt.build, made: 'full', stamp: rebuilt.stamp });
      expect([kept.build, rebuilt.build]).toEqual([`${kept.stamp}-0-fts`, `${rebuilt.stamp}-0-fts`]);
      expect(rebuilt.stamp).not.toBe(kept.stamp);
      expect([rebuilt.project, rebuilt.rows, rebuilt.vector, rebuilt.why]).toEqual([DEFAULT_PROJECT_ID, 0, false, 'no embedder configured']);
      expect(await servingBuild()).not.toBe(opened);
      expect((await index.search({ mode: 'fts', query: 'x' })).hits).toEqual([]);
      await expect(index.search({ mode: 'hybrid', query: 'x' })).rejects.toThrow('(no embedder configured); search with mode \'fts\'');

      await store.close();

      await expect(store.status()).rejects.toThrow('closed');
      await expect(index.search({ mode: 'fts', query: 'x' })).rejects.toThrow('closed');
      await expect(index.rebuild({ project: DEFAULT_PROJECT_ID })).rejects.toThrow('closed');
      await expect(index.links({ kind: 'commit', id: 'x' })).rejects.toThrow('closed');
      await expect(index.builds()).rejects.toThrow('closed');
      await expect(index.rollback({ build: rebuilt.build })).rejects.toThrow('closed');
    });
  });

  it('re-embeds a build made with no embedder when the hub reopens with one, vector false until the job swaps it in', async () => {
    await underPrefix(async (prefix, servingBuild) => {
      const schema = projectSchemaName(prefix, DEFAULT_PROJECT_ID);
      const admin = new SQL(url);
      const storedModel = async (): Promise<string | null> => {
        const [row] = await admin.unsafe<{ model: string | null }[]>(`SELECT embedding_model AS model FROM "${schema}".hub_store_meta`);
        return row?.model ?? null;
      };
      const ftsOnly = await open(prefix);
      await ftsOnly.store.push({ device: DEVICE, payload: ONE_ROW });
      await ftsOnly.index.rebuild({ project: DEFAULT_PROJECT_ID });
      await ftsOnly.store.close();
      const ftsBuild = await servingBuild();
      const embedder = gatedEmbedder();
      const outcome = Promise.withResolvers<ReembedOutcome>();

      const { store, index } = await connectPostgresHub(CONTEXT, {
        urlVariable: 'POSTGRES_URL',
        schemaPrefix: prefix,
        embedder,
        embeddingRecord: RECORD,
        onReembed: outcome.resolve,
      });
      try {
        expect([index.capabilities().vector, store.contract().capabilities.vector, await storedModel()]).toEqual([false, false, null]);
        await expect(index.search({ mode: 'vector', query: 'parser' })).rejects.toThrow(`(${reembeddingWhy(null, RECORD)}); search with mode 'fts'`);
        expect((await index.search({ mode: 'fts', query: 'parser' })).hits).toHaveLength(1);

        await embedder.entered;
        embedder.release();
        const settled = await outcome.promise;

        expect(settled).toEqual({ state: 'swapped', project: DEFAULT_PROJECT_ID, stored: null, record: RECORD, vectors: 1 });
        expect([index.capabilities().vector, store.contract().capabilities.vector, await storedModel()]).toEqual([true, true, RECORD.model]);
        expect((await index.search({ mode: 'vector', query: 'parser' })).hits).toHaveLength(1);
        expect(await servingBuild()).not.toBe(ftsBuild);
      } finally {
        embedder.release();
        await store.close();
        await admin.close();
      }
    });
  }, REOPEN_MS);

  it('holds a rollback asked beside the re-embed until it settles, then refuses a build with no vectors, vector search being on', async () => {
    await underPrefix(async (prefix) => {
      const ftsOnly = await open(prefix);
      await ftsOnly.store.push({ device: DEVICE, payload: ONE_ROW });
      const plain = await ftsOnly.index.rebuild({ project: DEFAULT_PROJECT_ID });
      await ftsOnly.store.close();
      const embedder = gatedEmbedder();
      const { store, index } = await connectPostgresHub(CONTEXT, { urlVariable: 'POSTGRES_URL', schemaPrefix: prefix, embedder, embeddingRecord: RECORD });
      try {
        await embedder.entered;
        let settled = false;
        const rolling = index.rollback({ build: plain.build }).then(() => 'taken', (error: unknown) => String(error))
          .finally(() => {
            settled = true;
          });
        await Bun.sleep(BESIDE_MS);
        const settledBeside = settled;
        embedder.release();

        expect(await rolling).toContain(`the build ${plain.build} holds no vectors, and vector search is on`);
        expect(settledBeside).toBe(false);
        const { builds } = await index.builds();
        expect(builds.at(-1)).toMatchObject({ embedding: RECORD, rows: 1, serving: true });
        expect((await index.search({ mode: 'vector', query: 'parser' })).build).toBe(builds.at(-1)?.name ?? '');
      } finally {
        embedder.release();
        await store.close();
      }
    });
  }, CASE_MS);

  it('refuses another project\'s old build naming the rebuild, in each mode, and answers hits with text from the first\'s, built again at open', async () => {
    await underPrefix(async (prefix, servingBuild, admin) => {
      const projects = [ONE, TWO];
      const embedder = gatedEmbedder();
      embedder.release();
      const embedding = { urlVariable: 'POSTGRES_URL', schemaPrefix: prefix, embedder, embeddingRecord: RECORD };
      const built = await connectPostgresHub({ ...CONTEXT, projects }, embedding);
      for (const { id } of projects) {
        await built.store.push({ device: DEVICE, project: id, payload: ONE_ROW });
        await built.index.rebuild({ project: id });
      }
      await built.store.close();
      const old = [await servingBuild(ONE.id), await servingBuild(TWO.id)];
      for (const [at, { id }] of projects.entries()) await makeOld(admin, projectSchemaName(prefix, id), old[at]);

      const { store, index } = await connectPostgresHub({ ...CONTEXT, projects }, embedding);
      try {
        for (const mode of ['fts', 'vector', 'hybrid'] as const) {
          const refused = await index.search({ mode, project: TWO.id, query: 'parser' }).catch((error: unknown) => error);
          expect(refused).toBeInstanceOf(IndexSearchRefusal);
          expect((refused as Error).message).toBe(
            `index search: project ${TWO.id} has an index of an older shape, which holds no kind or date beside its text; rebuild the index (rafa-hub index rebuild)`,
          );
        }
        const first = await index.search({ mode: 'fts', project: ONE.id, query: 'parser' });
        expect(first.hits.map(({ date, kind, text }) => [text, kind, date])).toEqual([['parser change', 'finding', COLLECTED_AT]]);
        expect([await servingBuild(ONE.id) === old[0], await servingBuild(TWO.id) === old[1]]).toEqual([false, true]);

        await index.rebuild({ project: TWO.id });
        const second = await index.search({ mode: 'fts', project: TWO.id, query: 'parser' });
        expect(second.hits.map(({ kind, text }) => [text, kind])).toEqual([['parser change', 'finding']]);
      } finally {
        await store.close();
      }
    }, [ONE.id, TWO.id]);
  }, CASE_MS);

  it('leaves a serving build with no quotable table as it is when the connector opens again, a search over it answering no hit', async () => {
    await underPrefix(async (prefix, servingBuild, admin) => {
      const first = await open(prefix);
      await first.store.close();
      const built = await servingBuild();
      for (const table of QUOTED_TABLES) await admin.unsafe(`DROP TABLE "${String(built)}"."${table}"`);

      const { store, index } = await open(prefix);

      expect((await index.search({ mode: 'fts', query: 'parser' })).hits).toEqual([]);
      expect(await servingBuild()).toBe(built);
      await store.close();
    });
  }, CASE_MS);
});
