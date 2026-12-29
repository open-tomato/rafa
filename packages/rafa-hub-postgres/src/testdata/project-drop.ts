/**
 * How a live test takes a project off the database: its schema and every
 * index build it holds. A build is a schema of its own, named `index_…`
 * whatever prefix the test opened under, so it is found only through the
 * project's schema: by its row in `hub_index_builds`, or by the pointer
 * `hub_index_serving`, which alone names a build made before builds had
 * names.
 */
import type { SQL } from 'bun';

/** The tables of a project's schema that name builds, each in its `build_schema` column. */
const BUILD_TABLES = ['hub_index_builds', 'hub_index_serving'] as const;

/** The build schemas the project's `schema` names, each once; none for a schema that is not there or holds neither table. */
async function buildSchemasOf(admin: SQL, schema: string): Promise<readonly string[]> {
  const named = new Set<string>();
  for (const table of BUILD_TABLES) {
    const [held] = await admin.unsafe<{ found: boolean }[]>('SELECT to_regclass($1) IS NOT NULL AS found', [`"${schema}".${table}`]);
    if (held?.found !== true) continue;
    const rows = await admin.unsafe<{ build_schema: string }[]>(`SELECT build_schema FROM "${schema}".${table}`);
    for (const row of rows) named.add(row.build_schema);
  }
  return [...named];
}

/**
 * Drops every build the project's `schema` names, then the schema, and no
 * other. A schema that was never made drops nothing, so a case that failed
 * before its store opened is cleaned up the same way.
 */
export async function dropProject(admin: SQL, schema: string): Promise<void> {
  for (const build of await buildSchemasOf(admin, schema)) await admin.unsafe(`DROP SCHEMA IF EXISTS "${build}" CASCADE`);
  await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
}
