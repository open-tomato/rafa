#!/usr/bin/env bun
/**
 * The `rafa-hub` command, the package's `bin`: reads the hub's config
 * from the file `RAFA_HUB_CONFIG` names (`config.ts`), then starts the
 * server (`server.ts`) over the identity adapter `hub.auth.adapter`
 * picks and the connector `hub.store.engine` names, handed the listed
 * projects (`hub.projects`, or the one default project of
 * `hub.repository` in `hub.storePath`). Under `sqlite` (the default)
 * that is `connectSqliteHub` (`store/sqlite.ts`), each project's store
 * at the file its `storePath` names and its index beside it, the loader
 * handed the SQLite library the install record's `sqliteLibrary` names
 * (see "The install record at start"); under `postgres` it is
 * `connectPostgresHub` (`@open-tomato/rafa-hub-postgres`), reading its
 * URL from the variable `hub.store.postgres.urlVariable` names in the
 * command's environment. Neither is handed an embedder here. The server
 * rebuilds the pushed project's index after a push that added rows
 * unless `hub.index.rebuildAfterPush` is `false`. Logs are JSON lines on
 * standard output.
 *
 * ## The identity adapter
 *
 * Under `github` (the default) the repository-permission identity
 * (`identity/github.ts`) is handed the listed projects, and asks
 * GitHub's API which of their repositories the caller holds a role on.
 * Under `api-key` the API-key identity (`identity/api-key.ts`) reads
 * the variables `hub.auth.apiKeys` names from the command's environment,
 * once, at start, and looks every other bearer up in the key store.
 *
 * ## The keys file, the login and its routes, under `api-key`
 *
 * At start, under `api-key` alone, `runHub` opens the key store and the
 * login store in the keys file in the install record's `dataDir`
 * (`resolveKeysFile`), creating its directory as `rafa-hub login` does.
 * For one release a keys file found only at its old place, beside
 * `hub.storePath` (the first listed project's under `hub.projects`), is
 * opened there, and one `keys.old-place` warning naming the new place is
 * logged once the hub listens, beside the other start warnings. No key
 * takes a name
 * `hub.auth.apiKeys` holds. It hands the key store to the identity and
 * opens the login `hub.auth.login.mode` picks: under `basic` the login
 * store's, first set from `RAFA_HUB_LOGIN_USER` and
 * `RAFA_HUB_LOGIN_PASSWORD` when no login is set (`bootstrapLoginFromEnv`,
 * which keeps a set one), logging `login.set` with the user, or
 * `login.incomplete` naming the variable left empty; under `oauth` the
 * provider's, its client secret read now. The key routes and the key
 * page are opened over that login, each handed what its user may grant a
 * key over the listed projects (`key-grants.ts`), and handed to the
 * server, which answers them `404` under `github`. Stopping the server closes both
 * stores.
 *
 * The hub serves plain HTTP, so under `basic`, listening on a hostname
 * that is not loopback (`0.0.0.0` unless {@link RunHubOptions.hostname}
 * says), it logs one `login.insecure` warning once it listens: the
 * login's password crosses the network in clear unless TLS fronts it.
 *
 * ## The payload cap
 *
 * `dangerous.hub.maxPayloadRows` reaches the connector's context, so
 * the store's contract answers it, `/v1/status` with it, and the push
 * and pull routes hold every payload to it (`server-effort.ts`).
 *
 * Once it listens, a hub whose `dangerous.hub.maxPayloadRows` is
 * `unlimited` or above its default (`config-dangerous.ts`) logs one
 * `config.dangerous` warning naming the key and its value: a push or
 * pull page that large holds the hub's memory and its request for its
 * whole length. The default and any smaller cap log nothing.
 *
 * ## The limit of index builds
 *
 * `dangerous.hub.index.keepBuilds` reaches the connector's context, so a
 * rebuild deletes the oldest builds past it. `unlimited` or a count above
 * the default logs a `config.dangerous` warning of its own, since each
 * build is a full copy of the project's index on disk.
 *
 * A config read from YAML, named or as the fallback beside a missing
 * `.ts` file, logs one `config.yaml` warning once the hub listens,
 * naming the `.ts` file to write and rafa 1.0.0, which stops reading
 * YAML (`yamlConfigWarning`, `config-file.ts`).
 *
 * A config the reader refuses is logged as one `config.refused` line
 * holding every problem, and the command exits 1 without listening; so
 * is an `api-key` hub whose named variable is unset or empty, the line
 * naming the variable and never a value, a keys file that does not
 * open, an OAuth client secret's variable left unset, and a
 * `RAFA_HUB_LOGIN_USER` no basic login can carry. Under `sqlite` a store
 * that does not open is no reason to exit: the server answers `503` on
 * `/health` until it opens, which is what an operator reads. `SIGINT`
 * and `SIGTERM` stop the server, close the store and exit 0.
 *
 * ## The install record at start
 *
 * `runHub` reads the install record beside the config file
 * (`install-record.ts`) before the running config. A record the reader
 * refuses (another format, another hub version, no valid record) is
 * logged as one `config.refused` line naming `run rafa-hub install`,
 * and the command exits 1 without listening, as for a refused config.
 * No record at all answers the defaults and logs one `install.missing`
 * warning once the hub listens, beside the other start warnings, so a
 * start refused for any reason still logs its one `config.refused`
 * line alone.
 *
 * The SQLite library the store and index load is the record's
 * `sqliteLibrary`. For one release the operator file's
 * `hub.store.sqliteLibrary` is still read (`chooseSqliteLibrary` in
 * `config-store.ts`, through
 * `sqliteLibraryAt` in `hub-connect.ts`): named there, it loads, and one `config.deprecated`
 * warning naming `rafa-hub install` is logged once the hub listens; a
 * record and a file naming different libraries are one `config.refused`
 * line, the start opening nothing.
 *
 * ## The hub's id at start
 *
 * Once the record and the config are read, `runHub` reads the hub's id
 * from `rafa-hub.id.json` in the record's `dataDir`, minting it when
 * there is no file (`hub-id.ts`), and the server answers it as `hubId`
 * on `/v1/status`. An id file that cannot be read, or created, is one
 * `config.refused` line naming its path, and the command exits 1 without
 * listening. The id is read before the keys file is opened, so a refused
 * one sets no login. It is never written to the install record.
 *
 * ## The start under `postgres`
 *
 * Under `postgres` the start opens the connector before it listens,
 * last of what it opens, and the server serves that open connector
 * first, opening it again only once the server finds it gone. The open
 * reads the URL variable and the database's extensions, so a variable
 * left unset or empty (the line naming the variable, never a value), a
 * database missing `pg_search` or `pgvector` (the line naming each),
 * and any other open that fails are logged as one `config.refused`
 * line, and the command exits 1 without listening, the keys and login
 * stores already opened closed again.
 *
 * ## `rafa-hub index`
 *
 * `rafa-hub index builds|rollback|rebuild` lists the index builds of each
 * listed project, puts an earlier one back and makes a new one. It reads
 * the same record and config and opens the same connector as the start
 * (`hub-connect.ts`); it lives in `cli-index.ts`, whose module note says
 * what each command prints and refuses. Every argument list that opens
 * with `index` goes there, so the command names what it did not read.
 *
 * ## `rafa-hub login` and `rafa-hub keys`
 *
 * `rafa-hub login` sets the hub's login in the keys file in the install
 * record's `dataDir`, and `rafa-hub keys
 * list|projects|create|grant|revoke|pause|delete` drives a hub's key
 * routes at `--hub=<url>` or `RAFA_HUB_URL`; both live in `cli-keys.ts`,
 * whose module note says what each asks and prints.
 *
 * ## `rafa-hub install`
 *
 * `rafa-hub install` writes the hub's install record beside the file
 * `RAFA_HUB_CONFIG` names, from `--data-dir`, `--sqlite-library` and
 * `--model` with `--model-path` and `--model-dimension`, flags left out
 * keeping the record's values; it lives in `cli-install.ts`, whose
 * module note says what it checks and prints.
 *
 * ## `rafa-hub health`
 *
 * `rafa-hub health` asks `/health` of the hub at `127.0.0.1` on its
 * `hub.port`, exiting 0 on `200`; it lives in `cli-health.ts`.
 *
 * {@link runHub}, like `cli-index.ts`'s `runIndex`, `cli-keys.ts`'s
 * `runLogin` and `runKeys`, `cli-install.ts`'s `runInstall` and
 * `cli-health.ts`'s `runHealth`, is the whole command but the process's
 * exit, so a test runs it in process; importing this file starts nothing.
 *
 * Arguments naming no command print one line on standard error holding
 * {@link HUB_USAGE}, and the command exits 1.
 */
import type { HubDangerousConfig } from './config-dangerous.js';
import type { HubConfigLocation } from './config-file.js';
import type { SqliteLibraryChoice } from './config-store.js';
import type { HubConfig } from './config.js';
import type { HubEnv, HubOpeners, PostgresHubOpener, SqliteHubOpener } from './hub-connect.js';
import type { HubKeyStore, KeysFilePlace } from './identity/key-store.js';
import type { HubLoginStore } from './identity/login-store.js';
import type { HubIdentity } from './identity/port.js';
import type { HubInstallReading } from './install-record.js';
import type { HubLogin } from './login/basic.js';
import type { HubKeyRoutes } from './server-keys.js';
import type { HubLoginRoutes } from './server-login.js';
import type { HubConnected, HubLog, HubServer } from './server.js';

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import packageJson from '../package.json';

import { HEALTH_USAGE, HEALTH_WORD, isHealthCommand, runHealth } from './cli-health.js';
import { INDEX_USAGE, INDEX_WORD, runIndex } from './cli-index.js';
import { INSTALL_USAGE, INSTALL_WORD, installCommandOf, runInstall } from './cli-install.js';
import { KEYS_USAGE, keysCommandOf } from './cli-keys-args.js';
import { isLoginCommand, runKeys, runLogin } from './cli-keys.js';
import {
  DEFAULT_KEEP_BUILDS,
  DEFAULT_MAX_PAYLOAD_ROWS,
  isDangerousKeepBuilds,
  isDangerousPayloadCap,
  KEEP_BUILDS_KEY,
  MAX_PAYLOAD_ROWS_KEY,
  UNLIMITED,
} from './config-dangerous.js';
import { readHubConfig, yamlConfigWarning } from './config-file.js';
import { HUB_CONFIG_ENV, HubConfigError } from './config.js';
import { connectHub, hubOpeners, readInstallAtStart, servedProjects, sqliteLibraryAt } from './hub-connect.js';
import { readOrMintHubId } from './hub-id.js';
import { openApiKeyIdentity } from './identity/api-key.js';
import { GITHUB_API, openGitHubIdentity } from './identity/github.js';
import { openSqliteKeyStore, resolveKeysFile } from './identity/key-store.js';
import { bootstrapLoginFromEnv, LOGIN_USER_VARIABLE, openSqliteLoginStore } from './identity/login-store.js';
import { openKeyGrants } from './key-grants.js';
import { openBasicLogin } from './login/basic.js';
import { openOAuthLogin } from './login/oauth.js';
import { openKeyRoutes } from './server-keys.js';
import { openLoginRoutes } from './server-login.js';
import { DEFAULT_HOSTNAME, jsonLineLog, startHubServer } from './server.js';

/** The hub's version, as its `package.json` names it. */
export const HUB_VERSION: string = packageJson.version;

/** The signals that stop the hub. */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/** What `rafa-hub` takes, as a refused argument list says it. */
export const HUB_USAGE: string = `usage: rafa-hub (serves the hub), ${INDEX_USAGE}, rafa-hub login, ${HEALTH_USAGE}, ${INSTALL_USAGE}, or ${KEYS_USAGE}`;

/** What one run of `rafa-hub` does, by its arguments. */
export type HubCommand = 'serve' | 'index' | 'login' | 'keys' | 'install' | 'health';

/** What {@link runHub} may vary beyond the environment. */
export interface RunHubOptions {
  /** Opens the connector under `hub.store.engine: postgres`; `connectPostgresHub` when left out. */
  readonly connectPostgres?: PostgresHubOpener;
  /** Opens the connector under `hub.store.engine: sqlite`; `connectSqliteHub` when left out. */
  readonly connectSqlite?: SqliteHubOpener;
  /** Where log lines go; standard output when left out. */
  readonly log?: HubLog;
  /** GitHub's API root; {@link GITHUB_API} when left out. */
  readonly githubApi?: string;
  /** The hostname to listen on; {@link DEFAULT_HOSTNAME}, every interface, when left out. */
  readonly hostname?: string;
}

/** The hostnames no other machine reaches the hub at, beside every `127.x.x.x` address. */
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '::1', '[::1]']);

/** An IPv4 address in `127.0.0.0/8`. */
const LOOPBACK_IPV4 = /^127(?:\.\d{1,3}){3}$/;

/** Whether a hub listening on `hostname` is reached from this machine alone. */
export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase()) || LOOPBACK_IPV4.test(hostname);
}

/** The login and the key and login routes over it, opened at start under `api-key`. */
interface OpenedLogin {
  readonly login: HubLogin;
  readonly routes: { readonly login: HubLoginRoutes; readonly keys: HubKeyRoutes };
}

/** One thrown value as a {@link HubConfigError}, its message the problem `what` opens. */
function refusalOf(what: string, error: unknown): HubConfigError {
  return error instanceof HubConfigError
    ? error
    : new HubConfigError([`${what}: ${oneLine(error)}`]);
}

/**
 * The keys file a hub over `install`'s `dataDir` and `config`'s
 * `hub.storePath` opens (`resolveKeysFile`).
 *
 * @throws {HubConfigError} When no config file is named, so no record was read.
 */
function keysFileAt(install: HubInstallReading | null, config: HubConfig): KeysFilePlace {
  if (install === null) throw new HubConfigError([`${HUB_CONFIG_ENV} is not set, so no install record names the keys file's dataDir`]);
  return resolveKeysFile(install.record.dataDir, config.storePath);
}

/**
 * The id of a hub over `install`'s `dataDir` (`readOrMintHubId`).
 *
 * @throws {HubConfigError} When no config file is named, so no record
 *   was read, or the id file is refused.
 */
async function hubIdAt(install: HubInstallReading | null): Promise<string> {
  if (install === null) throw new HubConfigError([`${HUB_CONFIG_ENV} is not set, so no install record names the hub id's dataDir`]);
  return readOrMintHubId(install.record.dataDir);
}

/**
 * Opens the key store in the keys file at `path`, creating its
 * directory as `rafa-hub login` does, no key taking a name
 * `hub.auth.apiKeys` holds.
 *
 * @throws {HubConfigError} When the file does not open.
 */
function openKeyStore(config: HubConfig, path: string): HubKeyStore {
  try {
    mkdirSync(dirname(path), { recursive: true });
    return openSqliteKeyStore({ path, reservedNames: config.apiKeys });
  } catch (error) {
    throw refusalOf(`the keys file at ${path} did not open`, error);
  }
}

/**
 * The login `hub.auth.login` picks, opened over the keys file at `path`: under
 * `oauth` the provider's, its client secret read from `env` now; under
 * `basic` the login store's, its login set from `env` when none is set
 * (`bootstrapLoginFromEnv`), which logs `login.set` naming the user, or
 * `login.incomplete` naming the variable left empty.
 *
 * @throws {HubConfigError} When the client secret's variable is unset,
 *   or the bootstrap's user name is one no login can carry.
 */
async function openLogin(config: HubConfig, env: Readonly<Record<string, string | undefined>>, log: HubLog, path: string, onStore: (store: HubLoginStore) => void): Promise<HubLogin> {
  const oauth = config.login?.oauth ?? null;
  if (config.login?.mode === 'oauth' && oauth !== null) {
    try {
      return openOAuthLogin({ config: oauth, env });
    } catch (error) {
      throw refusalOf('hub.auth.login.oauth', error);
    }
  }

  let store: HubLoginStore;
  try {
    store = openSqliteLoginStore({ path });
  } catch (error) {
    throw refusalOf(`the keys file at ${path} did not open`, error);
  }
  onStore(store);
  let bootstrap;
  try {
    bootstrap = await bootstrapLoginFromEnv(store, env);
  } catch (error) {
    throw refusalOf(LOGIN_USER_VARIABLE, error);
  }
  if (bootstrap.outcome === 'set') log({ level: 'info', event: 'login.set', user: bootstrap.login.user });
  if (bootstrap.outcome === 'incomplete') log({ level: 'warn', event: 'login.incomplete', missing: bootstrap.missing });
  return openBasicLogin({ store });
}

/**
 * Opens the login over the keys file `store` is kept in, at `keysPath`,
 * then the key and login routes over it and `store`, both answering `hub.auth.login.oauth.callbackUrl`'s
 * origin beside each request's own. The login store it opens is handed
 * to `onStore`, for the caller to close.
 *
 * @throws {HubConfigError} When the file does not open, or the login refuses.
 */
async function openLoginRoutesOver(
  config: HubConfig,
  env: Readonly<Record<string, string | undefined>>,
  log: HubLog,
  keys: { readonly store: HubKeyStore; readonly path: string },
  onStore: (store: HubLoginStore) => void,
): Promise<OpenedLogin> {
  const { store } = keys;
  const login = await openLogin(config, env, log, keys.path, onStore);
  const callbackUrl = config.login?.oauth?.callbackUrl ?? null;
  const origins = callbackUrl === null
    ? []
    : [callbackUrl];
  const grants = openKeyGrants(servedProjects(config));
  return {
    login,
    routes: {
      login: openLoginRoutes({ login, store, grants, log, origins }),
      keys: openKeyRoutes({ login, store, grants, log, origins }),
    },
  };
}

/**
 * Logs one `login.insecure` warning when the login is `basic` and the
 * hub listens on `hostname`, not a loopback one: it serves plain HTTP,
 * so the login's password crosses the network in clear unless TLS
 * fronts the hub.
 */
function warnInsecureLogin(login: HubLogin | undefined, hostname: string, log: HubLog): void {
  if (login?.mode !== 'basic' || isLoopbackHostname(hostname)) return;

  log({
    level: 'warn',
    event: 'login.insecure',
    hostname,
    message: `hub.auth.login.mode is basic and the hub listens on ${hostname} over plain HTTP, so the login's password crosses the network in clear; serve it behind TLS, or listen on a loopback address`,
  });
}

/** Logs one `config.dangerous` warning: the limit at `key` is `limit` (null for `unlimited`), above `byDefault`, so `consequence`. */
function warnDangerousLimit(key: string, limit: number | null, byDefault: number, consequence: string, log: HubLog): void {
  const value = limit === null
    ? UNLIMITED
    : String(limit);
  log({
    level: 'warn',
    event: 'config.dangerous',
    key,
    value,
    message: `${key} is ${value}, above the default ${String(byDefault)}, so ${consequence}`,
  });
}

/**
 * Logs one `config.dangerous` warning for each key of `config`'s
 * `dangerous` section that is `unlimited` or above its default, and
 * nothing for the others.
 */
function warnDangerousConfig({ maxPayloadRows, keepBuilds }: HubDangerousConfig, log: HubLog): void {
  if (isDangerousPayloadCap(maxPayloadRows)) {
    const consequence = 'one push or pull page may hold the hub\'s memory and its request for as long as it runs';
    warnDangerousLimit(MAX_PAYLOAD_ROWS_KEY, maxPayloadRows, DEFAULT_MAX_PAYLOAD_ROWS, consequence, log);
  }
  if (isDangerousKeepBuilds(keepBuilds)) {
    const consequence = 'the index may fill the disk: each build is a full copy of its project\'s index';
    warnDangerousLimit(KEEP_BUILDS_KEY, keepBuilds, DEFAULT_KEEP_BUILDS, consequence, log);
  }
}

/** Logs one `keys.old-place` warning when the keys file at `place` was found beside `hub.storePath` alone. */
function warnOldKeysFile(place: KeysFilePlace | undefined, log: HubLog): void {
  const warning = place?.warning ?? null;
  if (place === undefined || warning === null) return;
  log({ level: 'warn', event: 'keys.old-place', path: place.path, message: warning });
}

/** Logs one `config.deprecated` warning naming `rafa-hub install` when `choice` was read from `hub.store.sqliteLibrary`. */
function warnSqliteLibraryKey(choice: SqliteLibraryChoice | undefined, log: HubLog): void {
  const warning = choice?.warning ?? null;
  if (warning === null) return;
  log({ level: 'warn', event: 'config.deprecated', key: 'hub.store.sqliteLibrary', message: warning });
}

/** Logs one `config.yaml` warning when `reading`, of the file `env` names, was in the YAML form. */
function warnYamlConfig(reading: HubConfigLocation, env: HubEnv, log: HubLog): void {
  const warning = yamlConfigWarning(env[HUB_CONFIG_ENV] ?? '', reading);
  if (warning !== null) log({ level: 'warn', event: 'config.yaml', path: reading.path, message: warning });
}

/** Logs one `install.missing` warning when `reading` found no record and answered the defaults. */
function warnMissingInstallRecord(reading: HubInstallReading | null, log: HubLog): void {
  const warning = reading?.warning ?? null;
  if (reading === null || warning === null) return;
  log({ level: 'warn', event: 'install.missing', path: reading.path, message: warning });
}

/**
 * Reads the install record beside the config file `env` names, then
 * the config and the hub's id, and starts the hub over them, answering
 * the running server, or null when one of the three was refused, which is
 * logged. Under `api-key` it opens the key and login stores in the keys
 * file in the record's `dataDir` first, bootstraps the login from `env`, and closes both when the
 * server stops. Never exits the process.
 */
export async function runHub(env: Readonly<Record<string, string | undefined>>, options: RunHubOptions = {}): Promise<HubServer | null> {
  const log = options.log ?? jsonLineLog();
  const hostname = options.hostname ?? DEFAULT_HOSTNAME;
  const opened: { close: () => void }[] = [];
  const closeOpened = (): void => {
    for (const file of opened.splice(0).reverse()) file.close();
  };
  const openers = hubOpeners(options);
  let install;
  let config;
  let location;
  let library: SqliteLibraryChoice | undefined;
  let hubId: string;
  let keysFile: KeysFilePlace | undefined;
  let identity;
  let keyLogin: OpenedLogin | undefined;
  let connected: HubConnected | undefined;
  try {
    install = await readInstallAtStart(env, HUB_VERSION);
    ({ config, ...location } = await readHubConfig(env));
    library = sqliteLibraryAt(install, config, env);
    hubId = await hubIdAt(install);
    keysFile = config.authAdapter === 'api-key'
      ? keysFileAt(install, config)
      : undefined;
    const store = keysFile === undefined
      ? undefined
      : openKeyStore(config, keysFile.path);
    if (store !== undefined) opened.push(store);
    identity = openIdentity(config, env, options.githubApi ?? GITHUB_API, store);
    if (store !== undefined && keysFile !== undefined) {
      keyLogin = await openLoginRoutesOver(config, env, log, { store, path: keysFile.path }, (loginStore) => opened.push(loginStore));
    }
    connected = await openAtStart(config, library.library, env, openers);
  } catch (error) {
    closeOpened();
    if (!(error instanceof HubConfigError)) throw error;

    log({ level: 'error', event: 'config.refused', problems: error.problems });
    return null;
  }

  const { repository, port, rebuildAfterPush } = config;
  const { library: sqliteLibrary } = library;
  const reopen = (): Promise<HubConnected> => connectHub(config, sqliteLibrary, env, openers);
  let server;
  try {
    server = startHubServer({
      port,
      hostname,
      version: HUB_VERSION,
      hubId,
      identity,
      openConnected: firstThen(connected, reopen),
      rebuildAfterPush,
      project: repository,
      projects: servedProjects(config),
      log,
      ...keyLogin?.routes,
    });
  } catch (error) {
    await connected?.store.close();
    closeOpened();
    throw error;
  }
  warnYamlConfig(location, env, log);
  warnMissingInstallRecord(install, log);
  warnOldKeysFile(keysFile, log);
  warnSqliteLibraryKey(library, log);
  warnInsecureLogin(keyLogin?.login, hostname, log);
  warnDangerousConfig(config, log);
  return opened.length === 0
    ? server
    : closingOnStop(server, closeOpened);
}

/** `server`, whose stop also runs `close` once the server has stopped. */
function closingOnStop(server: HubServer, close: () => void): HubServer {
  return {
    url: server.url,
    port: server.port,
    stop: async () => {
      try {
        await server.stop();
      } finally {
        close();
      }
    },
  };
}

/**
 * The identity adapter `hub.auth.adapter` picks: `api-key` over the
 * variables `hub.auth.apiKeys` names, read from `env` now, and over
 * `store`, asked on every request; or `github` asking `apiBase` which
 * listed projects' repositories the caller holds a role on.
 *
 * @throws {HubConfigError} Under `api-key`, when a named variable is unset or empty.
 */
function openIdentity(config: HubConfig, env: Readonly<Record<string, string | undefined>>, apiBase: string, store: HubKeyStore | undefined): HubIdentity {
  if (config.authAdapter === 'api-key') {
    return openApiKeyIdentity({ variables: config.apiKeys, env, ...store === undefined
      ? {}
      : { store } });
  }

  return openGitHubIdentity({ projects: config.projects, cacheForMs: config.cacheForMs, apiBase });
}

/**
 * The connector opened before the hub listens: under `postgres` alone,
 * whose open reads the URL variable and the extensions, and undefined
 * under `sqlite`, whose store the server opens once it listens.
 *
 * @throws {HubConfigError} When the `postgres` connector does not open,
 *   the problem its refusal.
 */
async function openAtStart(config: HubConfig, sqliteLibrary: string | null, env: HubEnv, openers: HubOpeners): Promise<HubConnected | undefined> {
  if (config.storeEngine !== 'postgres') return undefined;

  try {
    return await connectHub(config, sqliteLibrary, env, openers);
  } catch (error) {
    throw refusalOf('hub.store.engine is postgres and its store did not open', error);
  }
}

/** An opener answering `first` on its first call when there is one, and `open`'s answer on every other. */
function firstThen(first: HubConnected | undefined, open: () => Promise<HubConnected>): () => Promise<HubConnected> {
  let held = first;
  return () => {
    if (held === undefined) return open();

    const answer = held;
    held = undefined;
    return Promise.resolve(answer);
  };
}

/** The command `args` (the process's arguments past the script) name, or null for any other. */
export function hubCommandOf(args: readonly string[]): HubCommand | null {
  if (args.length === 0) return 'serve';
  if (isLoginCommand(args)) return 'login';
  if (args[0] === 'keys') {
    return keysCommandOf(args.slice(1)) === null
      ? null
      : 'keys';
  }
  if (args[0] === INDEX_WORD) return 'index';
  if (args[0] === INSTALL_WORD) {
    return installCommandOf(args.slice(1)) === null
      ? null
      : 'install';
  }
  if (args[0] === HEALTH_WORD) {
    return isHealthCommand(args.slice(1))
      ? 'health'
      : null;
  }
  return null;
}

/** One thrown value's message, on one line. */
function oneLine(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : String(error);
  return message.replace(/\s*\n\s*/g, '; ');
}

/** Serves the hub until a stop signal, exiting 1 when its config is refused. */
async function serve(): Promise<void> {
  const server = await runHub(process.env);
  if (server === null) process.exit(1);

  for (const signal of STOP_SIGNALS) {
    process.once(signal, () => {
      void server.stop().then(() => process.exit(0));
    });
  }
}

if (import.meta.main) {
  const command = hubCommandOf(process.argv.slice(2));
  if (command === null) {
    process.stderr.write(`rafa-hub: ${process.argv.slice(2).join(' ')} is not a command; ${HUB_USAGE}\n`);
    process.exit(1);
  }
  if (command === 'index') process.exit(await runIndex(process.argv.slice(3), process.env, HUB_VERSION));
  if (command === 'login') process.exit(await runLogin(process.env, HUB_VERSION));
  if (command === 'keys') process.exit(await runKeys(process.argv.slice(3), process.env));
  if (command === 'install') process.exit(await runInstall(process.argv.slice(3), process.env, HUB_VERSION));
  if (command === 'health') process.exit(await runHealth(process.env));

  await serve();
}
