/**
 * The connector's probe for the hub index contract suite: how the suite
 * reads, from outside the connector, the identity of a project's rows, of
 * the index serving it and of one named build, and the collapse keys the
 * serving index holds. Each identity is an opaque string the suite only
 * compares with an earlier one.
 *
 *   - {@link rowTablesChecksum}, the store's identity: a sha256 over every
 *     table of the project's schema but the pointer `hub_index_serving` and
 *     the named builds' `hub_index_builds`, in name order, each as its
 *     name, the md5 of its rows' text in sorted order, and the definition
 *     of every index on it. A rebuild must leave it as it was: a row it
 *     wrote, or an index it put on a row table, changes it. The two are
 *     left out because they name the builds and the one that serves, which
 *     is what a rebuild is there to change.
 *   - {@link servingBuildIdentity}, the index's identity: the serving
 *     build's schema, then each of its tables with its relfilenode and its
 *     indexes' names and relfilenodes, in name order; `none` for a
 *     project no build serves yet. A rebuild swaps in a new schema of
 *     new tables, so it changes; a search leaves it.
 *   - {@link servingCollapseKeys}, the collapse key of each row the serving
 *     build holds, by `table:store/seq`: what no search answers, since a
 *     hit carries no key. None for a project no build serves yet.
 *   - {@link buildContentIdentity}, one named build's identity, whether or
 *     not it serves: each table of its schema, in name order, with its count
 *     of rows and the md5 of their text in sorted order. A value written
 *     into the build changes it, and a build a later rebuild copies keeps
 *     it. The name is looked up in `hub_index_builds` and never made into a
 *     schema name; a name no row holds, and a row whose schema holds no
 *     table, are refused.
 *
 * {@link postgresIndexProbe} wraps the four over a URL, opening a client of
 * its own for each reading and closing it after, and is what the package's
 * entry exports: it takes and answers plain values alone, the leak rule's
 * shape, with `schemaOf` naming the project schema a case's context opened.
 */
import type { HubStoreContext } from '@open-tomato/rafa-hub-port';

import { SQL } from 'bun';

import { KEY_COLUMN } from './index-build.js';
import { quoted } from './index-builds.js';
import { SCHEMA_NAME } from './migrator.js';

/** The pointer table, which names the serving build and which the store identity leaves out. */
const POINTER_TABLE = 'hub_index_serving';

/** The table of the project's named builds, which the store identity leaves out as it does the pointer. */
const BUILDS_TABLE = 'hub_index_builds';

/** The index identity of a project no build serves yet. */
export const NO_SERVING_BUILD = 'none';

/** What {@link postgresIndexProbe} reads over. */
export interface PostgresIndexProbeOptions {
  /** The Postgres URL the probe opens its own client on. */
  readonly url: string;
  /** The project schema the connector opened over `context` keeps its rows in. */
  readonly schemaOf: (context: HubStoreContext) => string;
}

/** The four readings, in the shape the index contract suite's probe takes. */
export interface PostgresIndexProbe {
  /** The project's row tables' checksum: {@link rowTablesChecksum}. */
  readonly storeIdentity: (context: HubStoreContext) => Promise<string>;
  /** The serving build's tables and their indexes' relfilenodes: {@link servingBuildIdentity}. */
  readonly indexIdentity: (context: HubStoreContext) => Promise<string>;
  /** The serving build's collapse keys, by `table:store/seq`: {@link servingCollapseKeys}. */
  readonly collapseKeys: (context: HubStoreContext) => Promise<Readonly<Record<string, string>>>;
  /** The row counts and content digest of the build named: {@link buildContentIdentity}. */
  readonly buildIdentity: (context: HubStoreContext, build: string) => Promise<string>;
}

/** `schema`, refused when it is no name the connector quotes safely. */
function checkedSchema(schema: string): string {
  if (!SCHEMA_NAME.test(schema)) throw new TypeError(`hub postgres: "${schema}" is no schema name`);
  return schema;
}

/** The sha256 of `text`, hex. */
function sha256Of(text: string): string {
  return new Bun.CryptoHasher('sha256')
    .update(text)
    .digest('hex');
}

/** The checksum of the project's row tables; see the module note. */
export async function rowTablesChecksum(client: SQL, schema: string): Promise<string> {
  const tables = await client.unsafe<{ table_name: string }[]>(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = $1 AND table_type = 'BASE TABLE' AND table_name NOT IN ($2, $3) ORDER BY table_name`,
    [checkedSchema(schema), POINTER_TABLE, BUILDS_TABLE],
  );
  const lines: string[] = [];
  for (const { table_name: table } of tables) {
    const [rows] = await client.unsafe<{ digest: string }[]>(
      `SELECT md5(coalesce(string_agg(r::text, E'\\n' ORDER BY r::text), '')) AS digest FROM ${quoted(schema)}.${quoted(table)} AS r`,
    );
    const indexes = await client.unsafe<{ indexdef: string }[]>(
      'SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname',
      [schema, table],
    );
    lines.push(`${table}\t${rows?.digest ?? ''}\t${indexes.map((index) => index.indexdef).join(';')}`);
  }
  return sha256Of(lines.join('\n'));
}

/** The schema of the build the pointer of the project's `schema` names, or `null` before its first rebuild. */
async function servingBuildSchema(client: SQL, schema: string): Promise<string | null> {
  const [pointer] = await client.unsafe<{ build_schema: string }[]>(
    `SELECT build_schema FROM ${quoted(checkedSchema(schema))}.${quoted(POINTER_TABLE)} WHERE id = 1`,
  );
  return pointer?.build_schema ?? null;
}

/** The serving build's tables and their indexes' relfilenodes; see the module note. */
export async function servingBuildIdentity(client: SQL, schema: string): Promise<string> {
  const build = await servingBuildSchema(client, schema);
  if (build === null) return NO_SERVING_BUILD;
  const tables = await client.unsafe<{ name: string; node: string; indexes: string }[]>(
    `SELECT c.relname AS name, c.relfilenode::text AS node,
        coalesce(string_agg(i.relname || '=' || i.relfilenode::text, ',' ORDER BY i.relname), '') AS indexes
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_index x ON x.indrelid = c.oid
      LEFT JOIN pg_class i ON i.oid = x.indexrelid
      WHERE n.nspname = $1 AND c.relkind = 'r'
      GROUP BY c.relname, c.relfilenode ORDER BY c.relname`,
    [build],
  );
  return [build, ...tables.map((table) => `${table.name}@${table.node}[${table.indexes}]`)].join('\n');
}

/** The collapse key of each row the serving build holds, frozen; see the module note. */
export async function servingCollapseKeys(client: SQL, schema: string): Promise<Readonly<Record<string, string>>> {
  const build = await servingBuildSchema(client, schema);
  if (build === null) return Object.freeze({});
  // The build's tables of quoted rows are those holding the key column.
  const tables = await client.unsafe<{ table_name: string }[]>(
    'SELECT table_name FROM information_schema.columns WHERE table_schema = $1 AND column_name = $2 ORDER BY table_name',
    [build, KEY_COLUMN],
  );
  const keys: (readonly [string, string])[] = [];
  for (const { table_name: table } of tables) {
    // `origin_seq` is a bigint, which raw SQL answers as text.
    const rows = await client.unsafe<{ origin_store: string; origin_seq: string; collapse_key: string }[]>(
      `SELECT origin_store, origin_seq, ${quoted(KEY_COLUMN)} AS collapse_key FROM ${quoted(checkedSchema(build))}.${quoted(table)}`,
    );
    keys.push(...rows.map((row) => [`${table}:${row.origin_store}/${String(row.origin_seq)}`, row.collapse_key] as const));
  }
  return Object.freeze(Object.fromEntries(keys));
}

/** The tables of the build named `name` of the project's `schema`, each with its rows and their digest; see the module note. */
export async function buildContentIdentity(client: SQL, schema: string, name: string): Promise<string> {
  const [held] = await client.unsafe<{ build_schema: string }[]>(
    `SELECT build_schema FROM ${quoted(checkedSchema(schema))}.${quoted(BUILDS_TABLE)} WHERE name = $1`,
    [name],
  );
  if (held === undefined) throw new Error(`hub postgres: no build ${JSON.stringify(name)} is held`);
  const build = checkedSchema(held.build_schema);
  const tables = await client.unsafe<{ table_name: string }[]>(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = $1 AND table_type = 'BASE TABLE' ORDER BY table_name`,
    [build],
  );
  if (tables.length === 0) throw new Error(`hub postgres: the schema of the build ${name} holds no table`);
  const lines: string[] = [];
  for (const { table_name: table } of tables) {
    const [read] = await client.unsafe<{ rows: number; digest: string }[]>(
      `SELECT count(*)::int AS rows, md5(coalesce(string_agg(r::text, E'\\n' ORDER BY r::text), '')) AS digest
        FROM ${quoted(build)}.${quoted(table)} AS r`,
    );
    lines.push(`${table} rows=${String(read?.rows)} md5=${read?.digest ?? ''}`);
  }
  return lines.join('\n');
}

/** Runs `read` on a client of its own opened on `url`, closing it after. */
async function withClient<T>(url: string, read: (client: SQL) => Promise<T>): Promise<T> {
  const client = new SQL(url);
  try {
    return await read(client);
  } finally {
    await client.close();
  }
}

/** The probe over `options.url`; see the module note. */
export function postgresIndexProbe(options: PostgresIndexProbeOptions): PostgresIndexProbe {
  const { schemaOf, url } = options;
  return Object.freeze({
    storeIdentity: (context: HubStoreContext) => withClient(url, (client) => rowTablesChecksum(client, schemaOf(context))),
    indexIdentity: (context: HubStoreContext) => withClient(url, (client) => servingBuildIdentity(client, schemaOf(context))),
    collapseKeys: (context: HubStoreContext) => withClient(url, (client) => servingCollapseKeys(client, schemaOf(context))),
    buildIdentity: (context: HubStoreContext, build: string) => withClient(url, (client) => buildContentIdentity(client, schemaOf(context), build)),
  });
}
