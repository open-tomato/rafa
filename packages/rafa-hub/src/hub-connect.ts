/**
 * Opening the connector a hub's config names, shared by the serving start
 * (`bin.ts`) and `rafa-hub index` (`cli-index.ts`), so both open the same
 * store under the same readings and neither imports the other.
 *
 * {@link connectHub} opens the engine `hub.store.engine` names over the
 * listed projects. The SQLite library it hands the loader is
 * {@link sqliteLibraryAt}'s, picked from the install record
 * {@link readInstallAtStart} reads and the config's
 * `hub.store.sqliteLibrary`. {@link hubOpeners} answers the two real
 * connectors, each replaced by the one a test hands in.
 *
 * Importing this file opens nothing.
 */
import type { SqliteLibraryChoice } from './config-store.js';
import type { HubConfig } from './config.js';
import type { HubInstallReading } from './install-record.js';
import type { HubConnected } from './server.js';
import type { HubServedProject, HubStoreContext } from './store/port.js';
import type { SqliteHubConnectorOptions } from './store/sqlite.js';
import type { PostgresHubOptions } from '@open-tomato/rafa-hub-postgres';

import { basename, dirname, resolve } from 'node:path';

import { connectPostgresHub } from '@open-tomato/rafa-hub-postgres';

import { chooseSqliteLibrary, DEFAULT_POSTGRES_URL_VARIABLE } from './config-store.js';
import { HUB_CONFIG_ENV, HubConfigError } from './config.js';
import { readInstallRecord } from './install-record.js';
import { connectSqliteHub } from './store/sqlite.js';

/** The environment `rafa-hub` reads its config file's name, its keys and its URL variable from. */
export type HubEnv = Readonly<Record<string, string | undefined>>;

/** Opens the `postgres` connector: `connectPostgresHub`'s shape. */
export type PostgresHubOpener = (context: HubStoreContext, options: PostgresHubOptions) => Promise<HubConnected>;

/** Opens the `sqlite` connector: `connectSqliteHub`'s shape. */
export type SqliteHubOpener = (context: HubStoreContext, options: SqliteHubConnectorOptions) => Promise<HubConnected>;

/** The connectors {@link connectHub} opens, one per engine. */
export interface HubOpeners {
  /** Opens the connector under `hub.store.engine: postgres`. */
  readonly connectPostgres: PostgresHubOpener;
  /** Opens the connector under `hub.store.engine: sqlite`. */
  readonly connectSqlite: SqliteHubOpener;
}

/** The openers `given`, `connectPostgresHub` and `connectSqliteHub` in place of each one left out. */
export function hubOpeners(given: Partial<HubOpeners> = {}): HubOpeners {
  return {
    connectPostgres: given.connectPostgres ?? connectPostgresHub,
    connectSqlite: given.connectSqlite ?? connectSqliteHub,
  };
}

/**
 * Reads the install record beside the config file `env` names, for a hub
 * at `hubVersion`; null when no config file is named, which
 * `readHubConfig` then refuses.
 *
 * @throws {HubConfigError} When the record is refused.
 */
export async function readInstallAtStart(env: HubEnv, hubVersion: string): Promise<HubInstallReading | null> {
  const named = env[HUB_CONFIG_ENV];
  return named === undefined || named.trim() === ''
    ? null
    : readInstallRecord(named, hubVersion);
}

/**
 * The SQLite library a hub over `install`'s record and `config`'s
 * `hub.store.sqliteLibrary`, read from the file `env` names, loads
 * (`chooseSqliteLibrary`), with the warning the key gives.
 *
 * @throws {HubConfigError} When no config file is named, so no record
 *   was read, or the record and the file name different libraries.
 */
export function sqliteLibraryAt(install: HubInstallReading | null, config: HubConfig, env: HubEnv): SqliteLibraryChoice {
  const named = env[HUB_CONFIG_ENV];
  if (install === null || named === undefined) throw new HubConfigError([`${HUB_CONFIG_ENV} is not set, so no install record names the SQLite library`]);

  const choice = chooseSqliteLibrary(
    { path: install.path, library: install.record.sqliteLibrary },
    { path: resolve(named), library: config.sqliteLibrary },
  );
  if (choice.value === undefined) throw new HubConfigError(choice.problems);
  return choice.value;
}

/** The projects `config` lists, by `id` and `name` alone, as the port and `/v1/status` know them. */
export function servedProjects(config: HubConfig): readonly HubServedProject[] {
  return config.projects.map(({ id, name }) => Object.freeze({ id, name }));
}

/**
 * Opens the connector `hub.store.engine` names over `config`'s projects
 * with its payload cap and its limit of index builds: under `postgres` by `openers.connectPostgres`, its
 * URL read from `env` by the variable `hub.store.postgres.urlVariable`
 * names, and answers its store and index alone, so the `store.opened`
 * line holds no `sqliteVec`; under `sqlite` by `openers.connectSqlite`,
 * each project's store and index in its file, the loader handed
 * `sqliteLibrary`, the library {@link sqliteLibraryAt} picked, and
 * answers the connector's `sqliteVec` with them.
 */
export function connectHub(config: HubConfig, sqliteLibrary: string | null, env: HubEnv, openers: HubOpeners): Promise<HubConnected> {
  const { storePath, repository, projects, maxPayloadRows, keepBuilds } = config;
  const context: HubStoreContext = {
    directory: dirname(storePath),
    now: () => new Date(),
    projects: servedProjects(config),
    maxPayloadRows,
    keepBuilds,
  };
  if (config.storeEngine === 'postgres') {
    const opened = openers.connectPostgres(context, { urlVariable: config.postgresUrlVariable ?? DEFAULT_POSTGRES_URL_VARIABLE, env });
    return opened.then(({ store, index }) => ({ store, index }));
  }

  return openers.connectSqlite(
    context,
    {
      fileName: basename(storePath),
      storeFiles: projects.map(({ id, storePath: file }) => ({ id, storePath: file })),
      loader: { library: sqliteLibrary },
      project: repository,
    },
  );
}
