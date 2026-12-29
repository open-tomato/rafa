/**
 * The delta (`index-delta.ts`), made through the connector's rebuild over
 * a real Postgres where `POSTGRES_URL` is set. What starts a rebuild from
 * zero is first, one case per trigger: each takes a row the serving build
 * holds out of the row table and pushes a new one, so a build that copied
 * still holds the row taken, beside a control showing the same rebuild
 * without the trigger is a delta. The failures follow, each leaving the
 * builds held and the pointer as they were. Then a rebuild with nothing to
 * add, a change in `ref_links` alone, the rows, marks and indexes of a
 * delta over two tables of different counts, and the texts embedded by a
 * delta and by a rebuild from zero. Last, a delta holds the rows of a
 * build from zero over the same project and answers the same full-text
 * hits and scores, with a control that the build it copied did not.
 *
 * Each case opens its store under a schema prefix no other case or run
 * holds, and drops only the project schema that prefix made and the builds
 * it names. The embedder counts letters and records the texts it was
 * handed, so no model runs.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { PostgresHubStoreParts } from './hub-store.js';
import type { HubDatabase } from './hub-tables.js';
import type { IndexBuild, IndexBuildOptions } from './index-build.js';
import type { HeldBuild } from './index-builds.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';
import type { IndexSearchHit } from '@open-tomato/rafa-hub-port';
import type { IndexEmbedder } from '@open-tomato/rafa-index';

import { WIRE_FORMAT, WIRE_VERSION } from '@open-tomato/rafa/store';
import { IndexRebuildRefusal } from '@open-tomato/rafa-index';
import { SQL } from 'bun';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/bun-sql';

import { DEFAULT_PROJECT_ID, projectSchemaName } from './hub-projects.js';
import { openPostgresHubStoreParts } from './hub-store.js';
import { inProjectSchema } from './hub-tables.js';
import { EMBED_BATCH, LINKS_TABLE, rebuildProjectIndex } from './index-build.js';
import { heldBuilds, rollbackProjectIndex } from './index-builds.js';
import { searchProjectIndex } from './index-search.js';
import { dropProject } from './testdata/project-drop.js';
import { bugRow, changeRow, findingRow } from './testdata/quotable-rows.js';
import { DRIZZLE_WIRE_MIGRATIONS } from './wire-migrations.js';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';

/** The clock of every case, which stands still. */
const T0 = '2026-12-29T10:00:00.000Z';

/** Every wire id the shipped migrations cover: what a migrated schema mirrors. */
const WIRE_IDS = DRIZZLE_WIRE_MIGRATIONS.flatMap(({ wire }) => wire);

/** The time a live case may take: its schemas and builds pass bun's 5 s default on a slow runner. */
const CASE_MS = 60_000;

/** The record {@link EMBEDDER}'s vectors are made under. */
const RECORD: EmbeddingRecord = Object.freeze({ model: 'fixture-letters', hash: 'sha256:aa11', dimension: 3, precision: 'half' });

/** The batches the embedder was handed, in order. */
let batches: (readonly string[])[] = [];

/** Three counts of the text, none zero, the texts written down as handed. */
const EMBEDDER: IndexEmbedder = {
  dimension: 3,
  embed: async (texts) => {
    batches = [...batches, texts];
    return texts.map((text) => Float32Array.of(1 + text.length, 1 + text.split('e').length, 1 + text.split('r').length));
  },
};

/** The options of a build with vectors. */
const EMBEDDED: Partial<IndexBuildOptions> = { embedder: EMBEDDER, record: RECORD };

/** A payload carrying `tables`. */
function payloadOf(tables: Readonly<Record<string, readonly WireRow[]>>): WirePayload {
  return { format: WIRE_FORMAT, version: WIRE_VERSION, migrations: WIRE_IDS, tables, cursor: {} };
}

/** A finding of each text, numbered from `from`. */
function findings(from: number, ...texts: readonly string[]): readonly WireRow[] {
  return texts.map((text, at) => findingRow(A, from + at, text));
}

const url = process.env['POSTGRES_URL']?.trim() ?? '';

describe.skipIf(url === '')('the delta, live on POSTGRES_URL', () => {
  let admin: SQL;
  let parts: PostgresHubStoreParts;
  let db: HubDatabase;
  let schema = '';

  /** Opens a store under a fresh prefix, holding three findings and one change, so the two marks differ. */
  async function open(): Promise<void> {
    const prefix = `test_idxdelta_${crypto
      .randomUUID()
      .replaceAll('-', '')
      .slice(0, 8)}`;
    schema = projectSchemaName(prefix, DEFAULT_PROJECT_ID);
    const client = new SQL(url);
    db = drizzle({ client });
    parts = await openPostgresHubStoreParts({ directory: '/nonexistent', now: () => new Date(T0) }, { client, schemaPrefix: prefix });
    await push({ findings: findings(1, 'write the parser', 'ship the parser', 'review the lexer'), changes: [changeRow(A, 1, 'parser drops a token')] });
  }

  /** Closes the store and drops what it made. */
  async function close(): Promise<void> {
    await parts.store.close();
    await dropProject(admin, schema);
  }

  /** Pushes `tables` to the project. */
  async function push(tables: Readonly<Record<string, readonly WireRow[]>>): Promise<void> {
    await parts.store.push({ device: A, payload: payloadOf(tables) });
  }

  /** One rebuild of the project, a delta wherever one may be made, from zero when `full`. */
  async function rebuild(extra: Partial<IndexBuildOptions> = {}, full?: boolean): Promise<IndexBuild> {
    const place = await parts.placeOf(undefined);
    return rebuildProjectIndex({ db, place, request: { project: place.id, full }, now: () => new Date(T0), ...extra });
  }

  /** The builds held, oldest first, read outside any rebuild. */
  function held(): Promise<readonly HeldBuild[]> {
    return inProjectSchema(drizzle({ client: admin }), schema, heldBuilds);
  }

  /** The pointer's row with the transaction that wrote it, which any write of it changes. */
  async function pointer(): Promise<Readonly<Record<string, unknown>>> {
    const [row] = await admin.unsafe<Record<string, unknown>[]>(`SELECT build_schema, stamp, xmin::text AS written FROM "${schema}".hub_index_serving`);
    return { ...row };
  }

  /** The body of each row of `table` in `build`, sorted. */
  async function bodies(build: string, table: string): Promise<string[]> {
    const rows = await admin.unsafe<{ body: string }[]>(`SELECT index_body AS body FROM "${build}"."${table}"`);
    return rows.map(({ body }) => body).sort();
  }

  /** Each table of `build` but its metadata, as its name, its count of rows and the md5 of their text in sorted order, vectors included. */
  async function contentOf(build: string): Promise<string[]> {
    const tables = await admin.unsafe<{ table_name: string }[]>(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name <> \'index_meta\' ORDER BY 1',
      [build],
    );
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

  beforeEach(async () => {
    batches = [];
    await open();
  });

  afterEach(close);

  afterAll(async () => {
    await admin.close();
  });

  describe('a rebuild from zero, by its trigger', () => {
    /**
     * Makes a first build under `first`, takes its first finding out of the
     * row table, pushes a change, runs `trigger` and rebuilds under `next`,
     * answering what was made: a build that copied still holds the finding.
     */
    async function remade(first: Partial<IndexBuildOptions>, next: Partial<IndexBuildOptions>, trigger = async (): Promise<void> => {}, full?: boolean): Promise<string> {
      expect((await rebuild(first)).made).toBe('full');
      await admin.unsafe(`DELETE FROM "${schema}".findings WHERE origin_seq = 1`);
      await push({ changes: [changeRow(A, 2, 'lexer loops')] });
      await trigger();
      const { made, result, schema: build } = await rebuild(next, full);
      const copied = (await bodies(build, 'findings')).includes('write the parser');
      expect({ copied, rows: result.rows }).toEqual(made === 'delta'
        ? { copied: true, rows: 5 }
        : { copied: false, rows: 4 });
      return made;
    }

    it('control: with none of them the serving build is copied, with vectors and without', async () => {
      expect(await remade({}, {})).toBe('delta');
      await close();
      await open();
      expect(await remade(EMBEDDED, EMBEDDED)).toBe('delta');
    }, CASE_MS);

    it('is asked for by full', async () => {
      expect(await remade({}, {}, undefined, true)).toBe('full');
    }, CASE_MS);

    it('follows an unnamed index, which holds no mark and is dropped', async () => {
      expect(await remade({}, {}, async () => {
        await admin.unsafe(`DELETE FROM "${schema}".hub_index_builds`);
      })).toBe('full');
      expect(await held()).toHaveLength(1);
    }, CASE_MS);

    it.each([
      ['model', { model: 'other-model' }],
      ['hash', { hash: 'sha256:bb22' }],
      ['precision', { precision: 'full' }],
    ] as const)('follows an embedding record of another %s', async (_field, change) => {
      // The store metadata's record is taken away, or the claim would refuse the build before anything is read.
      const forget = async (): Promise<void> => {
        await admin.unsafe(`UPDATE "${schema}".hub_store_meta SET embedding_model = NULL, embedding_hash = NULL, embedding_dimension = NULL, embedding_precision = NULL`);
      };
      expect(await remade(EMBEDDED, { ...EMBEDDED, record: { ...RECORD, ...change } }, forget)).toBe('full');
    }, CASE_MS);

    it('follows a build with vectors over one with none, and one with none over one with vectors', async () => {
      expect(await remade({}, EMBEDDED)).toBe('full');
      await push({ findings: findings(4, 'token lost') });
      const plain = await rebuild();
      expect([plain.made, plain.result.rows, plain.result.vectors]).toEqual(['full', 5, 0]);
    }, CASE_MS);

    it('follows another version of the collapse rule', async () => {
      expect(await remade({}, {}, async () => {
        await admin.unsafe(`UPDATE "${schema}".hub_index_builds SET collapse_version = collapse_version + 1`);
      })).toBe('full');
    }, CASE_MS);

    it('follows another digest of the specs, as a quotable table gone from the project makes one', async () => {
      expect(await remade({}, {}, async () => {
        await admin.unsafe(`DROP TABLE "${schema}".blockers`);
      })).toBe('full');
      const [first, second] = await held();
      expect(second?.specsDigest).not.toBe(first?.specsDigest ?? '');
    }, CASE_MS);

    it('follows a table whose highest seq is below its mark, whatever another table holds', async () => {
      expect(await remade({}, {}, async () => {
        await admin.unsafe(`UPDATE "${schema}".findings SET seq = 0 WHERE origin_seq = 3`);
      })).toBe('full');
      expect((await held()).map(({ marks }) => [marks['findings'], marks['changes']])).toEqual([[3, 1], [2, 2]]);
    }, CASE_MS);

    it('follows a table emptied since, with no new row beside it', async () => {
      await rebuild();
      await admin.unsafe(`DELETE FROM "${schema}".changes`);

      const { made, result } = await rebuild();

      expect([made, result.rows]).toEqual(['full', 3]);
    }, CASE_MS);

    it('is every re-embed\'s, under the record the serving build has too', async () => {
      expect(await remade(EMBEDDED, { ...EMBEDDED, replaceRecord: true })).toBe('full');
      batches = [];
      const again = await rebuild({ ...EMBEDDED, replaceRecord: true });
      expect([again.made, batches.flat().length]).toEqual(['full', 4]);
    }, CASE_MS);
  });

  describe('a delta that fails', () => {
    /** Runs a delta that is refused and answers its refusal, the builds held and the pointer read to be as they were. */
    async function refusedDelta(extra: Partial<IndexBuildOptions> = {}): Promise<string> {
      await push({ changes: [changeRow(A, 2, 'lexer loops')] });
      const before = [await held(), await pointer()];
      const message = await refusalOf(rebuild({ ...EMBEDDED, ...extra }));
      expect([await held(), await pointer()]).toEqual(before);
      return message;
    }

    it('is refused when the build copied lost a row, naming both counts and the full rebuild', async () => {
      const { name, schema: build } = await rebuild(EMBEDDED);
      await admin.unsafe(`DELETE FROM "${build}".findings WHERE origin_seq = 1`);

      expect(await refusedDelta()).toBe(
        `the build holds 4 rows, having copied ${name}, which recorded 4, and added 1; if the build copied is at fault, a full rebuild makes one from zero`,
      );
      expect((await rebuild(EMBEDDED, true)).made).toBe('full');
    }, CASE_MS);

    it('is refused when the build copied cannot be read, which a full rebuild replaces', async () => {
      const { name, schema: build } = await rebuild(EMBEDDED);
      await admin.unsafe(`DROP TABLE "${build}".findings`);

      expect(await refusedDelta()).toBe(`the findings of the build ${name} could not be copied; if the build copied is at fault, a full rebuild makes one from zero`);
      expect((await rebuild(EMBEDDED, true)).made).toBe('full');
    }, CASE_MS);

    it('is refused when the embedder answers another count of vectors', async () => {
      await rebuild(EMBEDDED);

      expect(await refusedDelta({ embedder: { ...EMBEDDER, embed: async () => [] } })).toBe('the embedder answered 0 vectors for 1 texts');
      // The control: without the fault the same rebuild is a delta.
      expect((await rebuild(EMBEDDED)).made).toBe('delta');
    }, CASE_MS);
  });

  describe('a rebuild with nothing to add', () => {
    it('answers the serving build, and makes, embeds, swaps and prunes nothing', async () => {
      await rebuild(EMBEDDED);
      const serving = await rebuild(EMBEDDED, true);
      const before = [await held(), await pointer(), await contentOf(serving.schema)];
      batches = [];
      let swapping = false;

      const again = await rebuild({ ...EMBEDDED, keepBuilds: 1, hooks: { beforeSwap: () => { swapping = true; } } });

      expect(again).toEqual({ ...serving, made: 'none', result: { ...serving.result, made: 'none' } });
      expect(again.result.vectors).toBe(4);
      expect([await held(), await pointer(), await contentOf(serving.schema)]).toEqual(before);
      expect([batches, swapping]).toEqual([[], false]);
      expect(Object.isFrozen(again) && Object.isFrozen(again.result) && Object.isFrozen(again.result.tables)).toBe(true);
    }, CASE_MS);

    it('is what new rows that are not quoted or name no origin come to, until a quoted one joins them', async () => {
      const { name } = await rebuild();
      await push({ out_of_scope_bugs: [bugRow(A, 1, 'token leak', 1)], findings: [findingRow(null, null, 'orphan')] });

      const none = await rebuild();
      await push({ findings: findings(5, 'ship the lexer') });
      const delta = await rebuild();

      expect([none.made, none.name]).toEqual(['none', name]);
      expect([delta.made, delta.result.rows]).toEqual(['delta', 5]);
      expect(await bodies(delta.schema, 'out_of_scope_bugs')).toEqual([]);
      expect((await held()).at(-1)?.marks).toEqual({ findings: 5, blockers: 0, out_of_scope_bugs: 1, changes: 1 });
    }, CASE_MS);
  });

  describe('a change in ref_links alone', () => {
    const LINK = '(\'commit\', \'abc\', \'issue\', \'#1\')';

    /** Runs `statement` on the project's schema, `links` standing for its table of links. */
    async function onLinks(statement: string): Promise<void> {
      await admin.unsafe(statement.replaceAll('links', `"${schema}".${LINKS_TABLE}`));
    }

    /** The links `build` holds, as text, sorted. */
    async function linksOf(build: string): Promise<string[]> {
      const rows = await admin.unsafe<{ link: string }[]>(`SELECT r::text AS link FROM "${build}".${LINKS_TABLE} AS r`);
      return rows.map(({ link }) => link).sort();
    }

    /** Rebuilds after each of `statements` alone, answering what was made and the links then held; one more rebuild after each must make nothing. */
    async function afterEachOf(statements: readonly string[]): Promise<(readonly [string, readonly string[]])[]> {
      const seen: (readonly [string, readonly string[]])[] = [];
      for (const statement of statements) {
        await onLinks(statement);
        const { made, result, schema: build } = await rebuild(EMBEDDED);
        seen.push([made, await linksOf(build)]);
        expect(result.rows).toBe(4);
        expect((await rebuild(EMBEDDED)).made).toBe('none');
      }
      return seen;
    }

    it('makes a delta for a table made, a link added, repeated, rewritten and taken away, embedding nothing', async () => {
      await rebuild(EMBEDDED);
      batches = [];

      const seen = await afterEachOf([
        'CREATE TABLE links (from_kind text, from_id text, ref_kind text, ref_text text)',
        `INSERT INTO links VALUES ${LINK}`,
        `INSERT INTO links VALUES ${LINK}`,
        'UPDATE links SET ref_text = \'#2\' WHERE ctid = (SELECT min(ctid) FROM links)',
        'DELETE FROM links WHERE ref_text = \'#1\'',
      ]);

      expect(seen).toEqual([
        ['delta', []],
        ['delta', ['(commit,abc,issue,#1)']],
        ['delta', ['(commit,abc,issue,#1)', '(commit,abc,issue,#1)']],
        ['delta', ['(commit,abc,issue,#1)', '(commit,abc,issue,#2)']],
        ['delta', ['(commit,abc,issue,#2)']],
      ]);
      expect(batches).toEqual([]);
    }, CASE_MS);

    it('makes a delta for a column added, one renamed with every row as it was, and the table gone', async () => {
      await onLinks('CREATE TABLE links (from_kind text, from_id text, ref_kind text, ref_text text)');
      await onLinks(`INSERT INTO links VALUES ${LINK}`);
      await rebuild(EMBEDDED);

      const seen = await afterEachOf(['ALTER TABLE links ADD COLUMN run jsonb', 'ALTER TABLE links RENAME COLUMN run TO note']);
      await onLinks('DROP TABLE links');
      const gone = await rebuild(EMBEDDED);

      expect(seen).toEqual([['delta', ['(commit,abc,issue,#1,)']], ['delta', ['(commit,abc,issue,#1,)']]]);
      expect([gone.made, gone.result.tables.map(({ table }) => table).includes(LINKS_TABLE)]).toEqual(['delta', false]);
    }, CASE_MS);
  });

  describe('a delta', () => {
    it('adds each table\'s rows above its own mark, vectors and indexes over them all, and leaves the build it copied as it was', async () => {
      const first = await rebuild(EMBEDDED);
      const before = await contentOf(first.schema);
      // Changes 2 and 3 are at or below the findings' mark of 3, so one mark for both tables would lose them.
      await push({ changes: [changeRow(A, 2, 'lexer loops'), changeRow(A, 3, 'token lost')], findings: findings(4, 'ship the lexer') });

      const second = await rebuild(EMBEDDED);
      const indexes = await admin.unsafe<{ tablename: string; indexname: string }[]>(
        'SELECT tablename, indexname FROM pg_indexes WHERE schemaname = $1 AND tablename IN (\'findings\', \'changes\') ORDER BY 2',
        [second.schema],
      );

      expect([second.made, second.name]).toEqual(['delta', '20261229T100000001Z-7-aa11']);
      expect(second.result).toEqual({
        project: DEFAULT_PROJECT_ID,
        build: '20261229T100000001Z-7-aa11',
        made: 'delta',
        stamp: '20261229T100000001Z',
        rows: 7,
        vectors: 7,
        tables: [
          { table: 'findings', rows: 4 },
          { table: 'blockers', rows: 0 },
          { table: 'out_of_scope_bugs', rows: 0 },
          { table: 'changes', rows: 3 },
          { table: 'index_meta', rows: 1 },
        ],
        vector: true,
        why: null,
      });
      expect(await bodies(second.schema, 'findings')).toEqual(['review the lexer', 'ship the lexer', 'ship the parser', 'write the parser']);
      expect(await bodies(second.schema, 'changes')).toEqual(['lexer loops', 'parser drops a token', 'token lost']);
      expect(indexes.map(({ indexname }) => indexname)).toEqual(['changes_bm25', 'changes_hnsw', 'findings_bm25', 'findings_hnsw']);
      expect((await held()).map(({ marks, name, rows }) => [name, rows, marks['findings'], marks['changes']])).toEqual([[first.name, 4, 3, 1], [second.name, 7, 4, 3]]);
      expect(await contentOf(first.schema)).toEqual(before);
    }, CASE_MS);

    it('is made over the build a rollback chose, by that build\'s marks', async () => {
      const first = await rebuild();
      await push({ changes: [changeRow(A, 2, 'lexer loops')] });
      await rebuild();
      await rollbackProjectIndex({ db, place: await parts.placeOf(undefined), build: first.name, vector: false });

      const third = await rebuild();

      expect([third.made, third.name]).toEqual(['delta', '20261229T100000002Z-5-fts']);
      expect(await bodies(third.schema, 'changes')).toEqual(['lexer loops', 'parser drops a token']);
    }, CASE_MS);

    it('embeds the added rows alone, where a full rebuild embeds every row', async () => {
      const added = Array.from({ length: EMBED_BATCH + 1 }, (_, at) => `finding ${String(at)}`);
      await rebuild(EMBEDDED);
      await push({ findings: findings(4, ...added) });
      batches = [];

      const delta = await rebuild(EMBEDDED);
      const byDelta = batches;
      batches = [];
      const full = await rebuild(EMBEDDED, true);

      expect([delta.made, delta.result.vectors, full.made, full.result.vectors]).toEqual(['delta', EMBED_BATCH + 5, 'full', EMBED_BATCH + 5]);
      expect(byDelta.map((batch) => batch.length)).toEqual([EMBED_BATCH, 1]);
      expect(byDelta.flat()).toEqual(added);
      // The findings' 68 rows in two batches, then the one change.
      expect(batches.map((batch) => batch.length)).toEqual([EMBED_BATCH, 4, 1]);
    }, CASE_MS);
  });

  describe('a search over a delta', () => {
    /** The full-text hits of the serving build for two queries, with their scores, more asked for than it holds. */
    async function answers(): Promise<readonly (readonly IndexSearchHit[])[]> {
      const place = await parts.placeOf(undefined);
      const found: (readonly IndexSearchHit[])[] = [];
      for (const query of ['parser', 'the lexer']) {
        found.push((await searchProjectIndex({ db, place, request: { limit: 100, mode: 'fts', query }, vector: { vector: false, why: 'off' } })).hits);
      }
      return found;
    }

    it.each([['no vectors', {}], ['vectors', EMBEDDED]] as const)('answers the hits and scores of a build from zero over the same rows, with %s', async (_half, options) => {
      await rebuild(options);
      const before = await answers();
      const texts = Array.from({ length: 24 }, (_, at) => `${at % 2 === 0
        ? 'the lexer and a token'
        : 'ship the parser, parser first'} ${'word '.repeat(at)}`);
      await push({ findings: findings(4, ...texts), changes: [changeRow(A, 2, 'the lexer loops')] });

      const delta = await rebuild(options);
      const byDelta = await answers();
      const full = await rebuild(options, true);
      const byFull = await answers();

      expect([delta.made, full.made]).toEqual(['delta', 'full']);
      expect(byDelta).toEqual(byFull);
      expect(byDelta.every((hits) => hits.length > 10)).toBe(true);
      expect(await contentOf(delta.schema)).toEqual(await contentOf(full.schema));
      // The control: the build copied scores the row it already held another way.
      const [first] = before[0] ?? [];
      expect(first).toBeDefined();
      expect(byDelta[0]).not.toContainEqual(first as IndexSearchHit);
    }, CASE_MS);
  });
});
