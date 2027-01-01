/**
 * The named builds of a project over a real Postgres where `POSTGRES_URL`
 * is set: what a rollback refuses, what a rebuild records and keeps, what
 * a prune deletes, and that a search is answered from one build whole on
 * either side of a rollback. Builds are made by the connector's own
 * rebuild and read from a connection outside it. Each case opens its store
 * under a schema prefix no other case or run holds, and drops only the
 * project schema that prefix made and the builds it names. Without a
 * database, the names of the build schemas run alone.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { PostgresHubStoreParts } from './hub-store.js';
import type { HubDatabase, HubTransaction } from './hub-tables.js';
import type { IndexBuild, IndexBuildOptions } from './index-build.js';
import type { HeldBuild, Rollback } from './index-builds.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';
import type { IndexEmbedder } from '@open-tomato/rafa-index';

import { WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { COLLAPSE_RULE_VERSION } from '@open-tomato/rafa/triage/bug-key';
import { describeEmbeddingRecord, IndexRebuildRefusal, readBuildName } from '@open-tomato/rafa-index';
import { SQL } from 'bun';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/bun-sql';

import { DEFAULT_PROJECT_ID, projectSchemaName } from './hub-projects.js';
import { openPostgresHubStoreParts } from './hub-store.js';
import { inProjectSchema } from './hub-tables.js';
import { rebuildProjectIndex } from './index-build.js';
import { buildSchemaName, heldBuilds, lockBuildChanges, pruneBuilds, rollbackProjectIndex, servingBuild } from './index-builds.js';
import { searchProjectIndex } from './index-search.js';
import { dropProject } from './testdata/project-drop.js';
import { bugRow, changeRow, findingRow } from './testdata/quotable-rows.js';
import { DRIZZLE_WIRE_MIGRATIONS } from './wire-migrations.js';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';

/** The clock of every case, which stands still. */
const T0 = '2026-11-26T10:00:00.000Z';

/** Every wire id the shipped migrations cover: what a migrated schema mirrors. */
const WIRE_IDS = DRIZZLE_WIRE_MIGRATIONS.flatMap(({ wire }) => wire);

/** The time a live case may take: its schemas and builds pass bun's 5 s default on a slow runner. */
const CASE_MS = 60_000;

/** How long a case lets a call go on before it reads that the call still waits. */
const BESIDE_MS = 300;

/** Two records of one dimension, whose hashes name their builds apart. */
const FIRST: EmbeddingRecord = Object.freeze({ model: 'fixture-lengths', hash: 'sha256:aaaa1111', dimension: 3, precision: 'half' });
const NEXT: EmbeddingRecord = Object.freeze({ ...FIRST, hash: 'sha256:bbbb2222' });

/** Vector search on, and off. */
const VECTOR_ON = true;
const VECTOR_OFF = false;

/** A payload carrying `tables`. */
function payloadOf(tables: Readonly<Record<string, readonly WireRow[]>>): WirePayload {
  return { format: WIRE_FORMAT, version: WIRE_VERSION, migrations: WIRE_IDS, tables, cursor: {} };
}

/** An embedder of three numbers per text, none of them zero. */
const EMBEDDER: IndexEmbedder = {
  dimension: 3,
  embed: async (texts) => texts.map((text) => Float32Array.from({ length: 3 }, (_, at) => 1 + ((text.length + at) % 5))),
};

describe('buildSchemaName', () => {
  it('refuses a name past 63 bytes, naming it', () => {
    expect(() => buildSchemaName('1'.repeat(40), 'f'.repeat(17))).toThrow('which is no schema name');
    expect(buildSchemaName('1'.repeat(40), 'f'.repeat(16))).toHaveLength(63);
  });

  it('names index_<project>_<build>, the project lower-cased', () => {
    expect(buildSchemaName(DEFAULT_PROJECT_ID, 'abc123')).toBe('index_default_abc123');
    expect(buildSchemaName('AB12', 'f0')).toBe('index_ab12_f0');
  });
});

const url = process.env['POSTGRES_URL']?.trim() ?? '';

describe.skipIf(url === '')('the named builds, live on POSTGRES_URL', () => {
  let admin: SQL;
  let parts: PostgresHubStoreParts | undefined;
  let db: HubDatabase;
  let schema = '';

  /** Opens a store under a fresh prefix, recording the schema its project makes for the drop. */
  async function open(): Promise<PostgresHubStoreParts> {
    const prefix = `test_idxbuilds_${crypto
      .randomUUID()
      .replaceAll('-', '')
      .slice(0, 8)}`;
    schema = projectSchemaName(prefix, DEFAULT_PROJECT_ID);
    const client = new SQL(url);
    db = drizzle({ client });
    parts = await openPostgresHubStoreParts({ directory: '/nonexistent', now: () => new Date(T0) }, { client, schemaPrefix: prefix });
    // The project's schema is made and migrated here, before any case reads it.
    await parts.placeOf(undefined);
    return parts;
  }

  /** Pushes one finding, the `seq`th of its device, saying `parser <what>`. */
  async function pushFinding(seq: number, what: string): Promise<void> {
    await parts?.store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, seq, `parser ${what}`)] }) });
  }

  /** Rebuilds the project from zero, so each call makes a build whether or not a row was pushed; the deltas are `index-delta.test.ts`'s. */
  async function rebuild(extra: Partial<IndexBuildOptions> = {}): Promise<IndexBuild> {
    const place = await (parts as PostgresHubStoreParts).placeOf(undefined);
    return rebuildProjectIndex({ db, place, request: { project: place.id, full: true }, now: () => new Date(T0), ...extra });
  }

  /** Rebuilds the project with vectors under `record`, storing it over any other as a re-embed does. */
  function reembed(record: EmbeddingRecord): Promise<IndexBuild> {
    return rebuild({ embedder: EMBEDDER, record, replaceRecord: true });
  }

  /** Rolls the project back to the build named `build`. */
  async function rollback(build: string, vector = VECTOR_OFF): Promise<Rollback> {
    const place = await (parts as PostgresHubStoreParts).placeOf(undefined);
    return rollbackProjectIndex({ db, place, build, vector });
  }

  /** The origin numbers a full-text search of the project answers, sorted. */
  async function found(): Promise<number[]> {
    const place = await (parts as PostgresHubStoreParts).placeOf(undefined);
    const { hits } = await searchProjectIndex({ db, place, request: { mode: 'fts', query: 'parser' }, vector: { vector: false, why: 'off' } });
    return hits.map((hit) => hit.origin.originSeq).sort((left, right) => left - right);
  }

  /** The builds held, oldest first, read outside any change of them. */
  function held(): Promise<readonly HeldBuild[]> {
    return inProjectSchema(drizzle({ client: admin }), schema, heldBuilds);
  }

  /** The names of the builds held, oldest first. */
  async function heldNames(): Promise<string[]> {
    return (await held()).map(({ name }) => name);
  }

  /** The pointer's row with the transaction that wrote it, which any write of it changes; `null` before the first swap. */
  async function pointer(): Promise<Readonly<Record<string, unknown>> | null> {
    const rows = await admin.unsafe<Record<string, unknown>[]>(`SELECT build_schema, stamp, built_at, xmin::text AS written FROM "${schema}".hub_index_serving`);
    return rows[0] ?? null;
  }

  /** Those of `schemas` that are there, as a connection outside every rebuild sees them. */
  async function there(schemas: readonly string[]): Promise<boolean[]> {
    const rows = await Promise.all(schemas.map((name) => admin.unsafe<{ found: boolean }[]>('SELECT to_regnamespace($1) IS NOT NULL AS found', [name])));
    return rows.map(([row]) => row?.found === true);
  }

  /** Each table of `build` as its name, its count of rows and the md5 of their text in sorted order. */
  async function contentOf(build: string): Promise<string[]> {
    const tables = await admin.unsafe<{ table_name: string }[]>('SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1', [build]);
    return Promise.all(tables.map(async ({ table_name: table }) => {
      const [read] = await admin.unsafe<{ n: number; digest: string }[]>(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(r::text, E'\\n' ORDER BY r::text), '')) AS digest FROM "${build}"."${table}" AS r`,
      );
      return `${table} ${String(read?.n)} ${String(read?.digest)}`;
    }));
  }

  /** What `refused` rejected with, a refusal of `rafa-index`, by its message. */
  async function refusalOf(refused: Promise<unknown>): Promise<string> {
    const error = await refused.then(() => null, (thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(IndexRebuildRefusal);
    return (error as IndexRebuildRefusal).message;
  }

  beforeAll(() => {
    admin = new SQL(url);
  });

  afterEach(async () => {
    await parts?.store.close();
    parts = undefined;
    await dropProject(admin, schema);
  });

  afterAll(async () => {
    await admin.close();
  });

  describe('a refused rollback', () => {
    it('lists the builds held, oldest first, for a name none has, a name of SQL and a build\'s schema among them', async () => {
      await open();
      const none = await refusalOf(rollback('nope'));
      const first = await rebuild();
      const second = await rebuild();
      const before = await pointer();

      const messages: string[] = [];
      for (const name of ['nope', '', '"; DROP SCHEMA public; --', '../store', first.schema]) messages.push(await refusalOf(rollback(name)));

      expect(none).toBe('no build "nope" is held for project default; the builds held are: none');
      expect(messages[0]).toBe(`no build "nope" is held for project default; the builds held are: ${first.name}, ${second.name}`);
      expect(messages.every((message) => message.endsWith(`the builds held are: ${first.name}, ${second.name}`))).toBe(true);
      expect(await pointer()).toEqual(before);
    }, CASE_MS);

    it('names both records for a build made under another than the stored one, vector search on or off', async () => {
      await open();
      await pushFinding(1, 'rewrite');
      const first = await reembed(FIRST);
      const next = await reembed(NEXT);
      const before = await pointer();

      const on = await refusalOf(rollback(first.name, VECTOR_ON));
      const off = await refusalOf(rollback(first.name, VECTOR_OFF));

      expect(on).toContain(`the build ${first.name} was made under the embedding record (${describeEmbeddingRecord(FIRST)})`);
      expect(on).toContain(`store metadata records (${describeEmbeddingRecord(NEXT)})`);
      expect(off).toBe(on);
      expect([await pointer(), await heldNames()]).toEqual([before, [first.name, next.name]]);
    }, CASE_MS);

    it('refuses a build with no vectors while vector search is on, and takes it while it is off', async () => {
      await open();
      await pushFinding(1, 'rewrite');
      const plain = await rebuild();
      const embedded = await reembed(FIRST);
      const before = await pointer();

      const refused = await refusalOf(rollback(plain.name, VECTOR_ON));
      const kept = await pointer();
      const taken = await rollback(plain.name, VECTOR_OFF);
      // The control: a build of the stored record is taken with vector search on.
      const back = await rollback(embedded.name, VECTOR_ON);

      expect(refused).toBe(`the build ${plain.name} holds no vectors, and vector search is on for project default; choose a build that holds them`);
      expect(kept).toEqual(before);
      expect([taken, back]).toEqual([
        { build: plain.name, schema: plain.schema, swapped: true },
        { build: embedded.name, schema: embedded.schema, swapped: true },
      ]);
    }, CASE_MS);
  });

  describe('what a rebuild records', () => {
    it('names the build by its stamp, its rows and its record, beside its schema, its marks and what it was made by', async () => {
      const { store } = await open();
      // The third bug is a security one and the fourth names no origin: neither is quoted, and the mark covers both.
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite'), findingRow(A, 2, 'parser cache')], out_of_scope_bugs: [bugRow(A, 1, 'wrong total', 0), bugRow(A, 2, 'token leak', 1), bugRow(null, null, 'orphan', 0)] }) });
      const plain = await rebuild();
      const embedded = await reembed(FIRST);

      const [first, second] = await held();

      expect(first).toEqual({
        name: '20261126T100000000Z-3-fts',
        schema: plain.schema,
        stamp: '20261126T100000000Z',
        madeAt: T0,
        rows: 3,
        marks: { findings: 2, blockers: 0, out_of_scope_bugs: 3, changes: 0 },
        embedding: null,
        collapseVersion: COLLAPSE_RULE_VERSION,
        specsDigest: first?.specsDigest ?? '',
      });
      expect(first?.specsDigest).toMatch(/^[0-9a-f]{64}$/);
      // The clock stands still, so the second stamp is the first's next millisecond.
      expect([second?.name, second?.embedding, second?.specsDigest]).toEqual(['20261126T100000001Z-3-aaaa1111', FIRST, first?.specsDigest]);
      expect([plain.name, embedded.name]).toEqual([first?.name ?? '', second?.name ?? '']);
      expect([plain.result.stamp, embedded.result.stamp]).toEqual([first?.stamp ?? '', second?.stamp ?? '']);
    }, CASE_MS);

    it('leaves the first build\'s schema as it was after a second build, each table\'s count and digest', async () => {
      const { store } = await open();
      await store.push({ device: A, payload: payloadOf({ findings: [findingRow(A, 1, 'parser rewrite')], changes: [changeRow(A, 1, 'cache eviction')] }) });
      const first = await reembed(FIRST);
      const before = await contentOf(first.schema);
      await pushFinding(2, 'cache');

      const second = await rebuild({ embedder: EMBEDDER, record: FIRST });
      const after = await contentOf(first.schema);
      const other = await contentOf(second.schema);
      await admin.unsafe(`UPDATE "${first.schema}".findings SET index_kind = 'planted'`);
      const planted = await contentOf(first.schema);

      expect(before).toHaveLength(5);
      expect(after).toEqual(before);
      expect(other).not.toEqual(before);
      // The control: a write into the first build is seen.
      expect(planted).not.toEqual(before);
      expect(await heldNames()).toEqual([first.name, second.name]);
    }, CASE_MS);

    it('leaves no schema, no row and the pointer as it was when a build fails after its row was written', async () => {
      await open();
      await pushFinding(1, 'rewrite');
      const serving = await rebuild();
      const before = await pointer();
      let made = '';

      const failed = rebuild({
        keepBuilds: 1,
        hooks: {
          beforeSwap: (name) => {
            made = name;
            throw new Error('planted failure before the swap');
          },
        },
      });

      await expect(failed).rejects.toThrow('planted failure before the swap');
      expect(made).toMatch(/^index_default_[0-9a-f]{12}$/);
      expect(await there([made, serving.schema])).toEqual([false, true]);
      expect([await heldNames(), await pointer()]).toEqual([[serving.name], before]);
    }, CASE_MS);
  });

  describe('what is deleted', () => {
    it('drops an unnamed serving index at the first rebuild, and keeps a named one at the next', async () => {
      await open();
      const unnamed = await rebuild();
      await admin.unsafe(`DELETE FROM "${schema}".hub_index_builds`);

      const first = await rebuild();
      const afterFirst = await there([unnamed.schema, first.schema]);
      const second = await rebuild();

      expect(afterFirst).toEqual([false, true]);
      expect(await there([first.schema, second.schema])).toEqual([true, true]);
      expect(await heldNames()).toEqual([first.name, second.name]);
    }, CASE_MS);

    it('prunes the oldest builds past keepBuilds, row and schema, and keeps every one when it is null or left out', async () => {
      await open();
      const first = await rebuild();
      const second = await rebuild({ keepBuilds: null });
      const third = await rebuild({ keepBuilds: 3 });
      const all = await heldNames();

      const fourth = await rebuild({ keepBuilds: 2 });

      expect(all).toEqual([first.name, second.name, third.name]);
      expect(await heldNames()).toEqual([third.name, fourth.name]);
      expect(await there([first, second, third, fourth].map((build) => build.schema))).toEqual([false, false, true, true]);
      expect((await pointer())?.['build_schema']).toBe(fourth.schema);
    }, CASE_MS);

    it('never prunes the serving build, the next oldest going in its place', async () => {
      await open();
      const first = await rebuild();
      const second = await rebuild();
      const third = await rebuild();
      await rollback(first.name);
      const prune = (keep: number | null): Promise<readonly string[]> => inProjectSchema(db, schema, async (tx: HubTransaction) => {
        await lockBuildChanges(tx);
        return pruneBuilds(tx, keep);
      });

      const answers = [await prune(null), await prune(3), await prune(2), await prune(1), await prune(1)];

      expect(answers).toEqual([[], [], [second.name], [third.name], []]);
      expect(await there([first, second, third].map((build) => build.schema))).toEqual([true, false, false]);
      expect(await heldNames()).toEqual([first.name]);
    }, CASE_MS);
  });

  describe('a rollback', () => {
    it('answers a search from the chosen build whole, and from the newer one before and after it', async () => {
      await open();
      await pushFinding(1, 'rewrite');
      const first = await rebuild();
      await pushFinding(2, 'cache');
      const second = await rebuild();

      const before = await found();
      const back = await rollback(first.name);
      const after = await found();
      const forward = await rollback(second.name);

      expect(before).toEqual([1, 2]);
      expect(after).toEqual([1]);
      expect(await found()).toEqual([1, 2]);
      expect([back, forward]).toEqual([
        { build: first.name, schema: first.schema, swapped: true },
        { build: second.name, schema: second.schema, swapped: true },
      ]);
      expect(Object.isFrozen(back)).toBe(true);
      expect(await heldNames()).toEqual([first.name, second.name]);
    }, CASE_MS);

    it('points at the build with its own stamp and time, and writes nothing when that build already serves', async () => {
      await open();
      const first = await rebuild();
      await rebuild({ now: () => new Date('2026-11-27T10:00:00.000Z') });
      await rollback(first.name);
      const pointed = await pointer();

      const again = await rollback(first.name, VECTOR_ON);

      expect(pointed).toMatchObject({ build_schema: first.schema, stamp: readBuildName(first.name).stamp, built_at: T0 });
      expect(again).toEqual({ build: first.name, schema: first.schema, swapped: false });
      expect(await pointer()).toEqual(pointed);
    }, CASE_MS);

    it('is followed by a rebuild that makes a newer build and serves it, the chosen one kept', async () => {
      await open();
      const first = await rebuild();
      const second = await rebuild();
      await rollback(first.name);

      const third = await rebuild();

      expect(await heldNames()).toEqual([first.name, second.name, third.name]);
      expect((await pointer())?.['build_schema']).toBe(third.schema);
    }, CASE_MS);

    it('waits for a reader of the serving build, which reads that build to its end', async () => {
      await open();
      await pushFinding(1, 'rewrite');
      const first = await rebuild();
      await pushFinding(2, 'cache');
      const second = await rebuild();
      let settled = false;
      let back: Promise<Rollback> | undefined;

      const read = await inProjectSchema(drizzle({ client: admin }), schema, async (tx) => {
        const locked = await servingBuild(tx);
        back = rollback(first.name).finally(() => {
          settled = true;
        });
        await Bun.sleep(BESIDE_MS);
        return { locked: locked?.schema, settled };
      });
      await back;

      expect(read).toEqual({ locked: second.schema, settled: false });
      expect((await pointer())?.['build_schema']).toBe(first.schema);
    }, CASE_MS);

    it('waits for a running rebuild, then reads the builds it left', async () => {
      await open();
      const first = await rebuild();
      let settled = false;
      let refused: Promise<string> | undefined;

      const second = await rebuild({
        keepBuilds: 1,
        hooks: {
          beforeSwap: async () => {
            refused = refusalOf(rollback(first.name).finally(() => {
              settled = true;
            }));
            await Bun.sleep(BESIDE_MS);
            expect(settled).toBe(false);
          },
        },
      });

      expect(await refused).toEndWith(`the builds held are: ${second.name}`);
      expect((await pointer())?.['build_schema']).toBe(second.schema);
    }, CASE_MS);
  });
});
