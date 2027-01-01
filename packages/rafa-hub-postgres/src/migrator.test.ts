/**
 * The migrator and the shipped migrations: every journal entry is pinned
 * to its file's hash and covered in `wire-migrations.ts`, a changed file
 * reddens the pin (with a tampered copy as the control that proves the
 * check can fail), and, where `POSTGRES_URL` is set, a project's schema is
 * built apart from `public`, migrated once, and refused when its log holds
 * a hash the shipped file does not, and a migration that throws rejects
 * the call once, leaves no unhandled rejection and releases the reserved
 * connection. The named builds' table, `hub_index_builds`, is held here to
 * the rows it refuses, beside the rows it takes, and `dropProject`
 * (`testdata/project-drop.ts`) to every build a project names. Each live case creates a uniquely named schema and drops
 * only that one.
 */
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SQL } from 'bun';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';

import {
  MIGRATIONS_TABLE,
  SHIPPED_MIGRATION_HASHES,
  SHIPPED_MIGRATIONS_FOLDER,
  appliedHashFaults,
  migrateProjectSchema,
  pinnedHashFaults,
  readFolderMigrations,
} from './migrator.js';
import { WIRE_TABLES } from './schema.js';
import { dropProject } from './testdata/project-drop.js';
import { DRIZZLE_WIRE_MIGRATIONS } from './wire-migrations.js';

const shipped = readFolderMigrations(SHIPPED_MIGRATIONS_FOLDER);

describe('the shipped migrations', () => {
  it('hash as pinned, entry by entry', () => {
    expect(pinnedHashFaults(SHIPPED_MIGRATION_HASHES, shipped)).toEqual([]);
  });

  it('are each covered in the wire-id table, in journal order', () => {
    expect(DRIZZLE_WIRE_MIGRATIONS.map(({ tag }) => tag)).toEqual(shipped.map(({ tag }) => tag));
  });

  it('have a snapshot beside each journal entry', () => {
    const missing = shipped
      .map((_, index) => join(SHIPPED_MIGRATIONS_FOLDER, 'meta', `${String(index).padStart(4, '0')}_snapshot.json`))
      .filter((path) => !existsSync(path));
    expect(missing).toEqual([]);
  });

  it('name no Postgres schema, so search_path places them', () => {
    const text = shipped.map(({ tag }) => readFileSync(join(SHIPPED_MIGRATIONS_FOLDER, `${tag}.sql`), 'utf8')).join('\n');
    expect(text).not.toMatch(/"public"\.|CREATE SCHEMA|SET search_path/i);
  });
});

describe('the pin check', () => {
  let scratch = '';

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'rafa-hub-postgres-migrator-'));
    cpSync(SHIPPED_MIGRATIONS_FOLDER, scratch, { recursive: true });
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('reads an untouched copy as the shipped folder', () => {
    expect(pinnedHashFaults(SHIPPED_MIGRATION_HASHES, readFolderMigrations(scratch))).toEqual([]);
  });

  it('names a shipped migration whose file changed', () => {
    const [first] = SHIPPED_MIGRATION_HASHES;
    if (first === undefined) throw new Error('no shipped migration');
    appendFileSync(join(scratch, `${first.tag}.sql`), '\n');
    const faults = pinnedHashFaults(SHIPPED_MIGRATION_HASHES, readFolderMigrations(scratch));
    expect(faults).toHaveLength(1);
    expect(faults[0]).toStartWith(`${first.tag}: shipped as ${first.hash}, the file hashes `);
  });

  it('names a migration with no pin and a pin with no migration', () => {
    const extra = { tag: '0001_next', when: 2, hash: 'b' };
    expect(pinnedHashFaults([], [extra])).toEqual(['0001_next: migration with no pinned hash']);
    expect(pinnedHashFaults([{ tag: '0001_next', hash: 'b' }], [])).toEqual(['0001_next: pinned hash with no migration']);
    expect(pinnedHashFaults([{ tag: '0001_other', hash: 'b' }], [extra])).toEqual([
      '0001_other: pinned where the journal holds 0001_next',
    ]);
  });
});

describe('the applied-hash check', () => {
  const folder = [{ tag: '0000_first', when: 10, hash: 'a' }];

  it('accepts a log of the shipped hashes, and an empty one', () => {
    expect(appliedHashFaults(folder, [{ hash: 'a', createdAt: 10 }])).toEqual([]);
    expect(appliedHashFaults(folder, [])).toEqual([]);
  });

  it('names a migration logged under another hash, with both hashes', () => {
    expect(appliedHashFaults(folder, [{ hash: 'z', createdAt: 10 }])).toEqual([
      '0000_first was applied as z, the shipped file hashes a',
    ]);
  });

  it('names a logged migration no journal entry holds', () => {
    expect(appliedHashFaults(folder, [{ hash: 'a', createdAt: 11 }])).toEqual([
      'a migration logged at 11 is in no journal entry',
    ]);
  });
});

const url = process.env['POSTGRES_URL'];

/** The time a case over the builds' table may take: its migrated schema can pass bun's 5 s default on a slow runner. */
const BUILDS_MS = 60_000;

/** Columns of a row of `hub_index_builds`, by name. */
type BuildColumns = Readonly<Record<string, string | number | null>>;

/** The columns of a build with no vectors, each value one `hub_index_builds` takes. */
const FTS_BUILD: BuildColumns = Object.freeze({
  name: '20261229T094530123Z-3-fts',
  build_schema: 'index_default_0123456789ab',
  made_at: '2026-12-29T09:45:30.123Z',
  rows: 3,
  marks: '{"findings":7,"changes":0}',
  embedding_model: null,
  embedding_hash: null,
  embedding_dimension: null,
  embedding_precision: null,
  collapse_version: 1,
  specs_digest: 'd'.repeat(64),
});

/** The embedding columns of a build with vectors. */
const EMBEDDED: BuildColumns = Object.freeze({
  embedding_model: 'fixture',
  embedding_hash: 'sha256:abc',
  embedding_dimension: 3,
  embedding_precision: 'half',
});

/** A row the table refuses: what is wrong with it, the columns that make it so, and the constraint or column the refusal names. */
type RefusedBuild = readonly [what: string, over: BuildColumns, names: string];

/** Each row the table refuses. */
const REFUSED_BUILDS: readonly RefusedBuild[] = [
  ['an empty name', { name: '' }, 'hub_index_builds_name'],
  ['no name', { name: null }, '"name"'],
  ['a schema that is no build\'s', { build_schema: 'public' }, 'hub_index_builds_schema'],
  ['a schema with a letter where the prefix has its underscore', { build_schema: 'indexes_x' }, 'hub_index_builds_schema'],
  ['no schema', { build_schema: null }, '"build_schema"'],
  ['no time', { made_at: null }, '"made_at"'],
  ['fewer rows than none', { rows: -1 }, 'hub_index_builds_rows'],
  ['no row count', { rows: null }, '"rows"'],
  ['no marks', { marks: null }, '"marks"'],
  ['marks that are no object', { marks: '[7]' }, 'hub_index_builds_marks'],
  ['marks that are no JSON', { marks: 'findings=7' }, 'type json'],
  ['no collapse version', { collapse_version: null }, '"collapse_version"'],
  ['a collapse version under 1', { collapse_version: 0 }, 'hub_index_builds_collapse'],
  ['no specs digest', { specs_digest: null }, '"specs_digest"'],
  ['an empty specs digest', { specs_digest: '' }, 'hub_index_builds_specs'],
  ['an embedding dimension of 0', { ...EMBEDDED, embedding_dimension: 0 }, 'hub_index_builds_dimension'],
  ['a precision of neither kind', { ...EMBEDDED, embedding_precision: 'double' }, 'hub_index_builds_precision'],
  ...Object.entries(EMBEDDED).flatMap(([column, value]): RefusedBuild[] => [
    [`an embedding record with no ${column}`, { ...EMBEDDED, [column]: null }, 'hub_index_builds_embedding'],
    [`${column} alone of an embedding record`, { [column]: value }, 'hub_index_builds_embedding'],
  ]),
];

/** How long a case waits for a stray rejection to surface after the call settles. */
const UNHANDLED_SETTLE_MS = 200;

/** How long a case waits for the one pooled connection to come back. */
const RELEASE_WAIT_MS = 2000;

describe('migrateProjectSchema, without a database', () => {
  it('refuses a schema name it would have to quote, before it connects', async () => {
    const client = { reserve: () => { throw new Error('connected'); } } as unknown as SQL;
    await expect(migrateProjectSchema(client, 'Project"; DROP')).rejects.toThrow('is no schema name');
  });
});

describe.skipIf(url === undefined || url === '')('migrateProjectSchema, live on POSTGRES_URL', () => {
  let client: SQL;
  const created: string[] = [];

  /** A schema name no other case or run holds, recorded for the drop. */
  function freshSchema(): string {
    const name = `test_migrator_${crypto.randomUUID().replaceAll('-', '')}`;
    created.push(name);
    return name;
  }

  /** The tables a schema holds. */
  async function tablesOf(schema: string): Promise<string[]> {
    const rows = await client.unsafe<{ table_name: string }[]>(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name',
      [schema],
    );
    return rows.map((row) => row.table_name);
  }

  beforeAll(() => {
    client = new SQL(url as string);
  });

  afterEach(async () => {
    for (const name of created.splice(0)) await client.unsafe(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
  });

  afterAll(async () => {
    await client.close();
  });

  it('builds every table in the project\'s schema, with its log beside them', async () => {
    const schema = freshSchema();
    await migrateProjectSchema(client, schema);
    expect(await tablesOf(schema)).toEqual(
      [...Object.keys(WIRE_TABLES), 'hub_devices', 'hub_index_builds', 'hub_index_serving', 'hub_store_meta', MIGRATIONS_TABLE].sort(),
    );
  });

  it('builds two projects apart, and resets search_path on the pooled connection', async () => {
    const first = freshSchema();
    const second = freshSchema();
    await migrateProjectSchema(client, first);
    await migrateProjectSchema(client, second);
    expect(await tablesOf(second)).toEqual(await tablesOf(first));
    const [path] = await client.unsafe<{ search_path: string }[]>('SHOW search_path');
    expect(path?.search_path).not.toContain('test_migrator_');
  });

  it('applies each migration once, however often it runs', async () => {
    const schema = freshSchema();
    await migrateProjectSchema(client, schema);
    await migrateProjectSchema(client, schema);
    const rows = await client.unsafe<{ hash: string }[]>(`SELECT hash FROM "${schema}"."${MIGRATIONS_TABLE}"`);
    expect(rows.map((row) => row.hash)).toEqual(SHIPPED_MIGRATION_HASHES.map(({ hash }) => hash));
  });

  it('rejects once on a migration that throws, leaving no unhandled rejection and the connection released', async () => {
    const schema = freshSchema();
    const folder = mkdtempSync(join(tmpdir(), 'rafa-hub-postgres-throwing-'));
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    // One connection in the pool, so a reserved connection left unreleased stalls the next query.
    const single = new SQL(url as string, { max: 1 });
    process.on('unhandledRejection', onUnhandled);
    try {
      cpSync(SHIPPED_MIGRATIONS_FOLDER, folder, { recursive: true });
      const journalPath = join(folder, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
      const last = journal.entries.at(-1);
      if (last === undefined) throw new Error('no shipped migration');
      journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag: '9999_throws' });
      writeFileSync(journalPath, JSON.stringify(journal));
      writeFileSync(join(folder, '9999_throws.sql'), 'SELECT 1/0;');

      const reasons: unknown[] = [];
      await migrateProjectSchema(single, schema, { folder }).catch((reason: unknown) => {
        reasons.push(reason);
      });
      await Bun.sleep(UNHANDLED_SETTLE_MS);

      expect(reasons).toHaveLength(1);
      expect(String(reasons[0])).toContain('SELECT 1/0');
      expect(unhandled).toEqual([]);
      const next = await Promise.race([
        single.unsafe<{ one: number }[]>('SELECT 1 AS one').then((rows) => rows[0]?.one),
        Bun.sleep(RELEASE_WAIT_MS).then(() => 'still reserved'),
      ]);
      expect(next).toBe(1);
      const logged = await single.unsafe<{ count: string }[]>(`SELECT count(*) AS count FROM "${schema}"."${MIGRATIONS_TABLE}"`);
      expect(Number(logged[0]?.count)).toBe(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      await single.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('refuses a schema whose log holds another hash, naming the tag and both hashes', async () => {
    const schema = freshSchema();
    await migrateProjectSchema(client, schema);
    await client.unsafe(`UPDATE "${schema}"."${MIGRATIONS_TABLE}" SET hash = 'edited'`);
    const [first] = SHIPPED_MIGRATION_HASHES;
    await expect(migrateProjectSchema(client, schema)).rejects.toThrow(
      `${first?.tag} was applied as edited, the shipped file hashes ${first?.hash}`,
    );
  });

  describe('the named builds, `hub_index_builds`', () => {
    /** Writes a row of {@link FTS_BUILD} with `over` in place of its columns. */
    async function insertBuild(schema: string, over: BuildColumns = {}): Promise<void> {
      const row = { ...FTS_BUILD, ...over };
      const names = Object.keys(row).map((name) => `"${name}"`);
      const marks = names.map((_, at) => `$${String(at + 1)}`);
      await client.unsafe(`INSERT INTO "${schema}".hub_index_builds (${names.join(', ')}) VALUES (${marks.join(', ')})`, Object.values(row));
    }

    /** The names the table holds, sorted. */
    async function namesOf(schema: string): Promise<string[]> {
      const rows = await client.unsafe<{ name: string }[]>(`SELECT name FROM "${schema}".hub_index_builds ORDER BY name`);
      return rows.map(({ name }) => name);
    }

    it('refuses each row that is no whole build record, naming what it breaks, and holds none of them', async () => {
      const schema = freshSchema();
      await migrateProjectSchema(client, schema);

      const missed: string[] = [];
      for (const [what, over, names] of REFUSED_BUILDS) {
        const answer = await insertBuild(schema, over).then(() => 'taken', (error: unknown) => String(error));
        if (!answer.includes(names)) missed.push(`${what}: ${answer}`);
      }

      expect(missed).toEqual([]);
      expect(await namesOf(schema)).toEqual([]);
    }, BUILDS_MS);

    it('refuses a name held already, and a schema another build holds', async () => {
      const schema = freshSchema();
      await migrateProjectSchema(client, schema);
      await insertBuild(schema);

      await expect(insertBuild(schema, { build_schema: 'index_default_other' })).rejects.toThrow('hub_index_builds_pkey');
      await expect(insertBuild(schema, { name: 'other' })).rejects.toThrow('hub_index_builds_one_schema');

      expect(await namesOf(schema)).toEqual([String(FTS_BUILD['name'])]);
    }, BUILDS_MS);

    it('takes a build with no vectors beside one with them, the control that each refusal is its row\'s own', async () => {
      const schema = freshSchema();
      await migrateProjectSchema(client, schema);

      await insertBuild(schema);
      await insertBuild(schema, { ...EMBEDDED, name: '20261229T094530124Z-0-abc', build_schema: 'index_default_ba9876543210', rows: 0, marks: '{}' });

      expect(await namesOf(schema)).toEqual(['20261229T094530123Z-3-fts', '20261229T094530124Z-0-abc']);
    }, BUILDS_MS);

    it('are each dropped with the project, beside one the pointer alone names, and no other schema is', async () => {
      const schema = freshSchema();
      await migrateProjectSchema(client, schema);
      const [first, second, pointed, other] = Array.from({ length: 4 }, () => {
        const name = `index_test_${crypto.randomUUID().replaceAll('-', '')}`;
        created.push(name);
        return name;
      }) as [string, string, string, string];
      for (const name of [first, second, pointed, other]) await client.unsafe(`CREATE SCHEMA "${name}"`);
      await insertBuild(schema, { name: 'first', build_schema: first });
      await insertBuild(schema, { name: 'second', build_schema: second });
      await client.unsafe(`INSERT INTO "${schema}".hub_index_serving (id, build_schema, stamp, built_at) VALUES (1, $1, 's', 's')`, [pointed]);

      await dropProject(client, schema);
      // The control: a project whose schema is gone names no build, and drops nothing.
      await dropProject(client, schema);

      const left = await client.unsafe<{ nspname: string }[]>(
        'SELECT nspname FROM pg_namespace WHERE nspname IN ($1, $2, $3, $4, $5)',
        [schema, first, second, pointed, other],
      );
      expect(left.map(({ nspname }) => nspname)).toEqual([other]);
    }, BUILDS_MS);
  });
});
