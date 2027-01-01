/**
 * The connector's index rebuild over a real Postgres where `POSTGRES_URL`
 * is set: a build is a schema `index_<project>_<build>` holding a table
 * of quoted rows for each quotable row table, a copy of `ref_links` and
 * the build's metadata; its BM25 and HNSW indexes sit on the build's
 * tables and none on the row tables; a rebuild repoints the project in one transaction
 * and keeps the build before it, and one that fails changes nothing. What
 * a build's name records, the prune and the rollback are
 * `index-builds.test.ts`'s. Each case
 * opens its store under a schema prefix no other case or run holds, and
 * drops only the project schemas that prefix made and the builds they
 * name. Without a database, the refusals made before
 * anything connects run over a stand-in database.
 */
import type { EmbeddingPrecision, EmbeddingRecord } from './embedding-record.js';
import type { PostgresHubStoreParts } from './hub-store.js';
import type { HubDatabase } from './hub-tables.js';
import type { IndexBuildOptions } from './index-build.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';
import type { HubServedProject, HubStoreContext } from '@open-tomato/rafa-hub-port';
import type { IndexEmbedder } from '@open-tomato/rafa-index';

import { WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { strippedText } from '@open-tomato/rafa/triage/bug-key';
import { IndexRebuildRefusal, NO_EMBEDDER } from '@open-tomato/rafa-index';
import { SQL } from 'bun';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/bun-sql';

import { DEFAULT_PROJECT_ID, projectSchemaName } from './hub-projects.js';
import { openPostgresHubStoreParts } from './hub-store.js';
import { inProjectSchema } from './hub-tables.js';
import {
  BODY_COLUMN,
  BUILD_META_TABLE,
  DATE_COLUMN,
  EMBEDDING_COLUMN,
  HNSW_MAX_DIMENSION,
  INSERT_BATCH,
  KEY_COLUMN,
  KIND_COLUMN,
  LINKS_TABLE,
  rebuildProjectIndex,
} from './index-build.js';
import { servingBuild } from './index-builds.js';
import { dropProject } from './testdata/project-drop.js';
import { bugRow, changeRow, COLLECTED_AT, findingRow } from './testdata/quotable-rows.js';
import { DRIZZLE_WIRE_MIGRATIONS } from './wire-migrations.js';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';

const T0 = '2026-11-26T10:00:00.000Z';
const ONE: HubServedProject = { id: '1'.repeat(40), name: 'open-tomato/one' };
const TWO: HubServedProject = { id: '2'.repeat(40), name: 'open-tomato/two' };

/** Every wire id the shipped migrations cover: what a migrated schema mirrors. */
const WIRE_IDS = DRIZZLE_WIRE_MIGRATIONS.flatMap(({ wire }) => wire);

/** The tables whose rows a build quotes, in `WIRE_TABLES` order, written out so a change to the registry is seen here. */
const QUOTED_TABLES = ['findings', 'blockers', 'out_of_scope_bugs', 'changes'];

/** A build schema's name, its tail the 12 hex digits a rebuild draws. */
const BUILD_NAME = /^index_default_[0-9a-f]{12}$/;

/** The time a live case that plants rows may take: its schemas and builds pass bun's 5 s default on a slow runner. */
const CASE_MS = 60_000;

/** A payload carrying `tables`. */
function payloadOf(tables: Readonly<Record<string, readonly WireRow[]>>): WirePayload {
  return { format: WIRE_FORMAT, version: WIRE_VERSION, migrations: WIRE_IDS, tables, cursor: {} };
}

/** An embedder of `dimension` numbers per text, recording every text it was handed; no vector is zero. */
function recordingEmbedder(dimension = 3): IndexEmbedder & { readonly texts: string[] } {
  const texts: string[] = [];
  return {
    dimension,
    texts,
    embed: async (given) => {
      texts.push(...given);
      return given.map((text) => Float32Array.from({ length: dimension }, (_, at) => 1 + ((text.length + at) % 5)));
    },
  };
}

/** The embedding record `embedder`'s vectors are made under, at `precision`. */
function recordOf(embedder: IndexEmbedder, precision: EmbeddingPrecision = 'half'): EmbeddingRecord {
  return { model: 'fixture-lengths', hash: 'fixture', dimension: embedder.dimension, precision };
}

/** The options of a build embedding with `embedder` at `precision`. */
function embedding(embedder: IndexEmbedder, precision: EmbeddingPrecision = 'half'): Pick<IndexBuildOptions, 'embedder' | 'record'> {
  return { embedder, record: recordOf(embedder, precision) };
}

/** A context over the clock reading {@link T0}, with `extra` in it. */
function contextOf(extra: Partial<HubStoreContext> = {}): HubStoreContext {
  return { directory: '/nonexistent', now: () => new Date(T0), ...extra };
}

describe('rebuildProjectIndex, before it connects', () => {
  /** Options over a database that counts the transactions asked of it and opens none. */
  function standIn(extra: Partial<IndexBuildOptions>): { readonly options: IndexBuildOptions; readonly opened: () => number } {
    let transactions = 0;
    const db = { transaction: async () => { transactions += 1; throw new Error('the stand-in opens no transaction'); } } as unknown as HubDatabase;
    const options: IndexBuildOptions = {
      db,
      place: { id: DEFAULT_PROJECT_ID, schema: 'p_default' },
      request: { project: DEFAULT_PROJECT_ID },
      now: () => new Date(T0),
      ...extra,
    };
    return { options, opened: () => transactions };
  }

  it('refuses a vector-scoped rebuild with no embedder naming fts, before it opens a transaction', async () => {
    const { options, opened } = standIn({ request: { project: DEFAULT_PROJECT_ID, scope: 'vector' } });

    const refused = rebuildProjectIndex(options);

    await expect(refused).rejects.toBeInstanceOf(IndexRebuildRefusal);
    await expect(refused).rejects.toThrow('rebuild with scope \'fts\'');
    expect(opened()).toBe(0);
  });

  it('refuses a dimension the HNSW index of its precision cannot take, before it opens a transaction', async () => {
    const half = standIn(embedding(recordingEmbedder(HNSW_MAX_DIMENSION.half + 1)));
    const full = standIn(embedding(recordingEmbedder(HNSW_MAX_DIMENSION.full + 1), 'full'));
    const none = standIn(embedding(recordingEmbedder(0)));

    await expect(rebuildProjectIndex(half.options)).rejects.toThrow('from 1 to 4000, the most an HNSW index on halfvec takes');
    await expect(rebuildProjectIndex(full.options)).rejects.toThrow('from 1 to 2000, the most an HNSW index on vector takes');
    await expect(rebuildProjectIndex(none.options)).rejects.toBeInstanceOf(IndexRebuildRefusal);
    expect([half.opened(), full.opened(), none.opened()]).toEqual([0, 0, 0]);
  });

  it('refuses a count of builds to keep that is no whole number from 1, and a hash no build is named by, before it opens a transaction', async () => {
    const embedder = recordingEmbedder();
    const unnamed = standIn({ embedder, record: { ...recordOf(embedder), hash: '--' } });
    const counts = [0, -1, 1.5].map((keepBuilds) => standIn({ keepBuilds }));

    for (const { options } of counts) await expect(rebuildProjectIndex(options)).rejects.toThrow('an index keeps a whole number of builds from 1');
    await expect(rebuildProjectIndex(unnamed.options)).rejects.toThrow('holds no letter or digit to name a build by');
    expect([...counts, unnamed].map(({ opened }) => opened())).toEqual([0, 0, 0, 0]);
    expect(embedder.texts).toEqual([]);
  });

  it('opens a transaction for a dimension within the cap, as the control', async () => {
    const { options, opened } = standIn(embedding(recordingEmbedder(HNSW_MAX_DIMENSION.full), 'full'));

    await expect(rebuildProjectIndex(options)).rejects.toThrow('the stand-in opens no transaction');
    expect(opened()).toBe(1);
  });
});

const url = process.env['POSTGRES_URL']?.trim() ?? '';

describe.skipIf(url === '')('rebuildProjectIndex, live on POSTGRES_URL', () => {
  let admin: SQL;
  let parts: PostgresHubStoreParts | undefined;
  let db: HubDatabase;
  const projectSchemas: string[] = [];

  /** Opens a store under a fresh prefix, recording the schemas its projects make for the drop. */
  async function open(extra: Partial<HubStoreContext> = {}): Promise<PostgresHubStoreParts> {
    const prefix = `test_idxbuild_${crypto
      .randomUUID()
      .replaceAll('-', '')
      .slice(0, 8)}`;
    const ids = extra.projects?.map(({ id }) => id) ?? [DEFAULT_PROJECT_ID];
    projectSchemas.push(...ids.map((id) => projectSchemaName(prefix, id)));
    const client = new SQL(url);
    db = drizzle({ client });
    parts = await openPostgresHubStoreParts(contextOf(extra), { client, schemaPrefix: prefix });
    return parts;
  }

  /** Rebuilds the project `project` names from zero, as each case here is about a whole build; the deltas are `index-delta.test.ts`'s. */
  async function rebuild(project: string | undefined, extra: Partial<IndexBuildOptions> = {}): Promise<Awaited<ReturnType<typeof rebuildProjectIndex>>> {
    const place = await (parts as PostgresHubStoreParts).placeOf(project);
    return rebuildProjectIndex({ db, place, request: { project: place.id, full: true }, now: () => new Date(T0), ...extra });
  }

  /** Whether the schema `name` is there, as a connection outside every rebuild sees it. */
  async function exists(name: string): Promise<boolean> {
    const [row] = await admin.unsafe<{ found: boolean }[]>('SELECT to_regnamespace($1) IS NOT NULL AS found', [name]);
    return row?.found === true;
  }

  /** The build schema the pointer of `schema` names, read from outside, `null` before the first swap. */
  async function pointerOf(schema: string): Promise<string | null> {
    const rows = await admin.unsafe<{ build_schema: string }[]>(`SELECT build_schema FROM "${schema}".hub_index_serving`);
    return rows[0]?.build_schema ?? null;
  }

  /** The tables of `schema`, sorted. */
  async function tablesOf(schema: string): Promise<string[]> {
    const rows = await admin.unsafe<{ table_name: string }[]>(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name',
      [schema],
    );
    return rows.map((row) => row.table_name);
  }

  /** Every BM25 and HNSW index on a table of `schema`, as `<table>:<access method>`, sorted. */
  async function searchIndexesOn(schema: string): Promise<string[]> {
    const rows = await admin.unsafe<{ on_table: string; method: string }[]>(
      `SELECT t.relname AS on_table, am.amname AS method FROM pg_index i
         JOIN pg_class t ON t.oid = i.indrelid
         JOIN pg_class c ON c.oid = i.indexrelid
         JOIN pg_am am ON am.oid = c.relam
       WHERE t.relnamespace = to_regnamespace($1) AND am.amname IN ('bm25', 'hnsw')
       ORDER BY 1, 2`,
      [schema],
    );
    return rows.map((row) => `${row.on_table}:${row.method}`);
  }

  /** Every row of `table` in `build`, whole, by origin pair; Postgres answers a bigint as text. */
  async function rowsOf(build: string, table: string): Promise<Record<string, unknown>[]> {
    const rows = await admin.unsafe<Record<string, unknown>[]>(`SELECT * FROM "${build}"."${table}" ORDER BY origin_store, origin_seq`);
    return rows.map((row) => ({ ...row }));
  }

  beforeAll(() => {
    admin = new SQL(url);
  });

  afterEach(async () => {
    await parts?.store.close();
    parts = undefined;
    for (const schema of projectSchemas.splice(0)) await dropProject(admin, schema);
  });

  afterAll(async () => {
    await admin.close();
  });

  describe('what a build holds', () => {
    it('leaves out a security bug and a row with no origin', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      await store.push({ device: A, payload: payloadOf({ out_of_scope_bugs: [bugRow(A, 1, 'token leak', 1), bugRow(A, 2, 'wrong total', 0), bugRow(null, null, 'orphan bug', 0)], findings: [findingRow(null, null, 'orphan finding')] }) });
      // The control: the row table holds all three, so what the build lacks it left out.
      expect(await admin.unsafe(`SELECT what FROM "${schema}".out_of_scope_bugs`)).toHaveLength(3);

      const { schema: build, result } = await rebuild(undefined);

      expect((await rowsOf(build, 'out_of_scope_bugs')).map((row) => [row['origin_seq'], row[BODY_COLUMN]])).toEqual([['2', 'wrong total']]);
      expect(await rowsOf(build, 'findings')).toEqual([]);
      expect(result.rows).toBe(1);
    }, CASE_MS);

    it('leaves out a row whose quoted columns hold nothing', async () => {
      const { store } = await open();
      const empty: WireRow = { ...findingRow(A, 1, ''), what: null, artifact: 'only an artifact' };
      await store.push({ device: A, payload: payloadOf({ findings: [empty, findingRow(A, 2, ' \n '), findingRow(A, 3, 'parser rewrite')] }) });

      const { schema: build, result } = await rebuild(undefined);

      expect((await rowsOf(build, 'findings')).map((row) => row['origin_seq'])).toEqual(['3']);
      expect(result.rows).toBe(1);
    }, CASE_MS);

    it('makes a table for each quotable row table and none for an unquotable one holding rows', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      const commit: WireRow = { seq: 50, sha: 'sha-1', row_json: '{"subject":"parser rewrite"}', origin_store: A, origin_seq: 9 };
      await store.push({ device: A, payload: payloadOf({ commits: [commit], findings: [findingRow(A, 1, 'parser rewrite'), findingRow(A, 2, 'parser rewrite')], changes: [changeRow(A, 3, 'cache eviction')] }) });
      await admin.unsafe(`CREATE TABLE "${schema}".${LINKS_TABLE} (from_kind text, from_id text, ref_kind text, ref_text text)`);
      await admin.unsafe(`INSERT INTO "${schema}".${LINKS_TABLE} VALUES ('commit', 'sha-1', 'issue', '#1')`);
      expect(await admin.unsafe(`SELECT sha FROM "${schema}".commits`)).toHaveLength(1);

      const { schema: build, result } = await rebuild(undefined);

      expect(build).toMatch(BUILD_NAME);
      expect(await tablesOf(build)).toEqual([...QUOTED_TABLES, LINKS_TABLE, BUILD_META_TABLE].sort());
      expect(result.tables).toEqual([
        { table: 'findings', rows: 2 },
        { table: 'blockers', rows: 0 },
        { table: 'out_of_scope_bugs', rows: 0 },
        { table: 'changes', rows: 1 },
        { table: LINKS_TABLE, rows: 1 },
        { table: BUILD_META_TABLE, rows: 1 },
      ]);
      expect([result.project, result.rows, result.vectors, result.vector, result.why]).toEqual([DEFAULT_PROJECT_ID, 3, 0, false, NO_EMBEDDER]);
      expect(Object.isFrozen(result) && Object.isFrozen(result.tables)).toBe(true);
    }, CASE_MS);

    it('holds a finding\'s three columns as its body, with its kind, its date and its collapse key, and nothing else of the row', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      const fix = { cause: 'src/reader/lines.ts drops "é" at line 12', resolution: 'reverted in 0a1b2c3d' };
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite', fix)] }) });
      const [stored] = await admin.unsafe<{ seq: string }[]>(`SELECT seq FROM "${schema}".findings`);

      const { schema: build } = await rebuild(undefined);

      expect(await rowsOf(build, 'findings')).toEqual([{
        seq: stored?.seq ?? '',
        origin_store: A,
        origin_seq: '1',
        [BODY_COLUMN]: 'parser rewrite\nsrc/reader/lines.ts drops "é" at line 12\nreverted in 0a1b2c3d',
        [KIND_COLUMN]: 'finding',
        [DATE_COLUMN]: COLLECTED_AT,
        [KEY_COLUMN]: 'parser rewrite lines.ts drops "é" at line reverted in',
      }]);
    }, CASE_MS);

    it('writes every row of a table holding more than one batch, each beside its own text and key', async () => {
      const { store } = await open();
      const seqs = Array.from({ length: INSERT_BATCH + 1 }, (_, at) => at + 1);
      const textOf = (seq: number): string => `parser rewrite ${'x'.repeat(seq % 7)} no. ${String(seq)}`;
      await store.push({ device: A, payload: payloadOf({ findings: seqs.map((seq) => findingRow(A, seq, textOf(seq))) }) });

      const { schema: build, result } = await rebuild(undefined);

      expect(result.rows).toBe(INSERT_BATCH + 1);
      expect((await rowsOf(build, 'findings')).map((row) => [row['origin_seq'], row[BODY_COLUMN], row[KEY_COLUMN]]))
        .toEqual(seqs.map((seq) => [String(seq), textOf(seq), strippedText(textOf(seq))]));
    }, CASE_MS);

    it('records the project, the stamp and no dimension in the build\'s metadata, and points the project at the build', async () => {
      await open();
      const schema = projectSchemas[0] ?? '';

      const { schema: build, result } = await rebuild(undefined);
      const [meta] = await admin.unsafe<{ project: string; stamp: string; dimension: number | null; precision: string | null }[]>(
        `SELECT project, stamp, dimension, precision FROM "${build}".${BUILD_META_TABLE}`,
      );

      expect(meta).toEqual({ project: DEFAULT_PROJECT_ID, stamp: result.stamp, dimension: null, precision: null });
      expect(await pointerOf(schema)).toBe(build);
    });
  });

  describe('the build\'s indexes', () => {
    it('puts a BM25 and an HNSW index on each table of quoted rows, and none on the row tables', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite'), findingRow(A, 2, 'parser rewrite')], changes: [changeRow(A, 3, 'cache eviction')] }) });

      const { schema: build, result } = await rebuild(undefined, embedding(recordingEmbedder()));

      expect(await searchIndexesOn(schema)).toEqual([]);
      const expected = QUOTED_TABLES
        .flatMap((table) => [`${table}:bm25`, `${table}:hnsw`])
        .sort();
      expect(await searchIndexesOn(build)).toEqual(expected);
      expect([result.rows, result.vectors, result.vector, result.why]).toEqual([3, 3, true, null]);
    }, CASE_MS);

    it('finds a BM25 index planted on a row table, as the control that the check can fail', async () => {
      await open();
      const schema = projectSchemas[0] ?? '';
      await rebuild(undefined);

      await admin.unsafe(`CREATE INDEX planted_bm25 ON "${schema}".findings USING bm25 (seq, what) WITH (key_field = 'seq')`);

      expect(await searchIndexesOn(schema)).toEqual(['findings:bm25']);
    }, CASE_MS);

    it('stores vectors as halfvec under precision half and vector under full, embedding every body once', async () => {
      const { store } = await open();
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite')], changes: [changeRow(A, 3, 'cache eviction')] }) });
      const embedder = recordingEmbedder();

      const half = await rebuild(undefined, embedding(embedder));
      const [halfType] = await admin.unsafe<{ type: string }[]>(`SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute
        WHERE attrelid = to_regclass($1) AND attname = '${EMBEDDING_COLUMN}'`, [`"${half.schema}".findings`]);
      // A project holds one embedding record, so the full build is another project's.
      await parts?.store.close();
      const other = await open();
      await other.store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite')], changes: [changeRow(A, 3, 'cache eviction')] }) });
      const full = await rebuild(undefined, embedding(embedder, 'full'));
      const [fullType] = await admin.unsafe<{ type: string }[]>(`SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute
        WHERE attrelid = to_regclass($1) AND attname = '${EMBEDDING_COLUMN}'`, [`"${full.schema}".findings`]);

      expect([halfType?.type, fullType?.type]).toEqual(['halfvec(3)', 'vector(3)']);
      expect(embedder.texts.length).toBe(4);
    }, CASE_MS);
  });

  describe('the swap', () => {
    it('repoints the project at a new build on a second rebuild and keeps the old one', async () => {
      await open();
      const schema = projectSchemas[0] ?? '';

      const first = await rebuild(undefined);
      const second = await rebuild(undefined);

      expect(second.schema).not.toBe(first.schema);
      expect(second.result.stamp).not.toBe(first.result.stamp);
      expect(await pointerOf(schema)).toBe(second.schema);
      expect([await exists(first.schema), await exists(second.schema)]).toEqual([true, true]);
    });

    it('shows nothing of a build before its swap, and changes nothing when the build fails', async () => {
      await open();
      const schema = projectSchemas[0] ?? '';
      const serving = await rebuild(undefined);
      let seen: { readonly name: string; readonly visible: boolean } | undefined;

      const failed = rebuild(undefined, {
        hooks: {
          beforeSwap: async (name) => {
            seen = { name, visible: await exists(name) };
            throw new Error('planted failure before the swap');
          },
        },
      });

      await expect(failed).rejects.toThrow('planted failure before the swap');
      expect(seen?.visible).toBe(false);
      expect(await exists(seen?.name ?? '')).toBe(false);
      expect(await pointerOf(schema)).toBe(serving.schema);
      expect(await exists(serving.schema)).toBe(true);
    });

    it('leaves the serving build when a row table lacks the column its skip rule reads, naming the column', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite')], out_of_scope_bugs: [bugRow(A, 2, 'token leak', 1)] }) });
      const serving = await rebuild(undefined);
      const before = await rowsOf(serving.schema, 'findings');
      await admin.unsafe(`ALTER TABLE "${schema}".out_of_scope_bugs DROP COLUMN security`);

      const failed = await rebuild(undefined).then(() => null, (error: unknown) => error);

      // Drizzle's error names the query; Postgres's own, its cause, the column.
      expect(String((failed as Error | null)?.cause)).toContain('column "security" does not exist');
      expect(await pointerOf(schema)).toBe(serving.schema);
      expect(await rowsOf(serving.schema, 'findings')).toEqual(before);
      expect(before).toHaveLength(1);
    }, CASE_MS);

    it('refuses an embedder answering another count of vectors, with nothing changed', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite'), findingRow(A, 2, 'parser rewrite')] }) });
      const short: IndexEmbedder = { dimension: 3, embed: async () => [Float32Array.of(1, 2, 3)] };

      await expect(rebuild(undefined, embedding(short))).rejects.toThrow('the embedder answered 1 vectors for 2 texts');
      expect(await pointerOf(schema)).toBeNull();
    }, CASE_MS);

    it('keeps a reader on the build it locked until it is done, the swap waiting for it', async () => {
      const { store } = await open();
      const schema = projectSchemas[0] ?? '';
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite')] }) });
      const first = await rebuild(undefined);
      let next: Promise<string> | undefined;

      const read = await inProjectSchema(drizzle({ client: admin }), schema, async (tx) => {
        const locked = await servingBuild(tx);
        let swapped = false;
        next = rebuild(undefined).then((built) => {
          swapped = true;
          return built.schema;
        });
        await Bun.sleep(300);
        const [row] = await admin.unsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${locked?.schema ?? ''}".findings`);
        return { locked: locked?.schema, rows: row?.n, pointer: await pointerOf(schema), swapped };
      });
      const second = await next;

      expect(read).toEqual({ locked: first.schema, rows: 1, pointer: first.schema, swapped: false });
      expect(await pointerOf(schema)).toBe(second ?? '');
    }, CASE_MS);

    it('runs two rebuilds of one project one after the other, each a build of its own and the later one serving', async () => {
      await open();
      const schema = projectSchemas[0] ?? '';

      const both = await Promise.all([rebuild(undefined), rebuild(undefined)]);
      const [, later] = [...both].sort((left, right) => (left.name < right.name
        ? -1
        : 1));

      expect(await Promise.all(both.map(({ schema: name }) => exists(name)))).toEqual([true, true]);
      expect(new Set(both.map(({ name }) => name)).size).toBe(2);
      expect(await pointerOf(schema)).toBe(later?.schema ?? '');
    });
  });

  it('keeps each listed project\'s build apart, holding that project\'s rows', async () => {
    const { store } = await open({ projects: [ONE, TWO] });
    await store.push({ device: B, project: TWO.id, payload: payloadOf({ findings: [findingRow(B, 1, 'parser rewrite')] }) });

    const one = await rebuild(ONE.id);
    const two = await rebuild(TWO.id);

    expect(one.schema.startsWith(`index_${ONE.id}_`)).toBe(true);
    expect(two.schema.startsWith(`index_${TWO.id}_`)).toBe(true);
    expect([one.result.rows, two.result.rows]).toEqual([0, 1]);
    expect([await pointerOf(projectSchemas[0] ?? ''), await pointerOf(projectSchemas[1] ?? '')]).toEqual([one.schema, two.schema]);
  }, CASE_MS);
});
