/**
 * Opening the connector a config names (`hub-connect.ts`): what stops it
 * before an opener is called, then what each engine's opener is handed.
 * The openers are stand-ins that record their arguments, so no case makes
 * a store. The whole opening over a real store is held by `bin.test.ts`
 * and `cli-index.test.ts`.
 */
import type { HubOpeners } from './hub-connect.js';
import type { HubConnected } from './server.js';
import type { HubStoreContext } from './store/port.js';

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { connectPostgresHub } from '@open-tomato/rafa-hub-postgres';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { readHubConfig } from './config-file.js';
import { HUB_CONFIG_ENV, HubConfigError } from './config.js';
import { connectHub, hubOpeners, readInstallAtStart, servedProjects, sqliteLibraryAt } from './hub-connect.js';
import { INSTALL_RECORD_FILE } from './install-record.js';
import { connectSqliteHub } from './store/sqlite.js';

const VERSION = '0.0.0-hub-connect';
const LIBRARY = '/opt/lib/libsqlite3.so';

/** What every stand-in opener answers, a `sqliteVec` with it. */
const OPENED = { store: {}, index: {}, sqliteVec: { loaded: true, why: null } } as unknown as HubConnected;

let root = '';

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-connect-')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Writes a config of `lines` under `hub:`; answers the environment naming it. */
function envOver(lines: string): Readonly<Record<string, string>> {
  const path = join(root, 'hub.yaml');
  writeFileSync(path, `hub:\n  repository: open-tomato/rafa\n  storePath: store/hub.sqlite\n${lines}`);
  return { [HUB_CONFIG_ENV]: path };
}

/** Openers recording what each is handed. */
function recording(): { readonly openers: HubOpeners; readonly handed: unknown[][] } {
  const handed: unknown[][] = [];
  return {
    openers: {
      connectPostgres: async (context, options) => {
        handed.push(['postgres', context, options]);
        return OPENED;
      },
      connectSqlite: async (context, options) => {
        handed.push(['sqlite', context, options]);
        return OPENED;
      },
    },
    handed,
  };
}

describe('readInstallAtStart', () => {
  it('refuses a record another hub version wrote', async () => {
    const env = envOver('');
    const record = { installVersion: 1, hub: '0.0.0-other', bun: Bun.version, dataDir: root, sqliteLibrary: null, models: [] };
    writeFileSync(join(root, INSTALL_RECORD_FILE), JSON.stringify(record));

    await expect(readInstallAtStart(env, VERSION)).rejects.toThrow('written by hub 0.0.0-other');
    expect((await readInstallAtStart(env, '0.0.0-other'))?.record.hub).toBe('0.0.0-other');
  });

  it('answers null when no config file is named, or an empty name is', async () => {
    expect(await readInstallAtStart({}, VERSION)).toBeNull();
    expect(await readInstallAtStart({ [HUB_CONFIG_ENV]: ' ' }, VERSION)).toBeNull();
  });
});

describe('sqliteLibraryAt', () => {
  it('refuses with no install record read, and two different libraries', async () => {
    const env = envOver(`  store:\n    sqliteLibrary: ${LIBRARY}\n`);
    const { config } = await readHubConfig(env);
    const install = await readInstallAtStart(env, VERSION);
    if (install === null) throw new Error('no record was read');

    expect(() => sqliteLibraryAt(null, config, env)).toThrow(HubConfigError);
    expect(() => sqliteLibraryAt({ ...install, record: { ...install.record, sqliteLibrary: '/other.so' } }, config, env)).toThrow('expected one library');
  });

  it('answers the library the config names, with its warning, when the record names none', async () => {
    const env = envOver(`  store:\n    sqliteLibrary: ${LIBRARY}\n`);
    const { config } = await readHubConfig(env);

    const choice = sqliteLibraryAt(await readInstallAtStart(env, VERSION), config, env);

    expect(choice.library).toBe(LIBRARY);
    expect(choice.warning).toContain('run rafa-hub install');
  });
});

describe('connectHub', () => {
  it.each([
    ['sqlite', ''],
    ['postgres', '  store:\n    engine: postgres\n'],
  ])('hands the %s opener dangerous.hub.index.keepBuilds in the context: 3 left out, the count written, null for unlimited', async (engine, store) => {
    const { openers, handed } = recording();

    for (const written of [undefined, '5', 'unlimited']) {
      const env = envOver(written === undefined
        ? store
        : `${store}dangerous:\n  hub:\n    index:\n      keepBuilds: ${written}\n`);
      const { config } = await readHubConfig(env);
      await connectHub(config, null, env, openers);
    }

    const kept = handed.map(([opener, context]) => [opener, (context as HubStoreContext).keepBuilds]);
    expect(kept).toEqual([[engine, 3], [engine, 5], [engine, null]]);
  });

  it('hands the postgres opener the variable and the environment, and answers its store and index alone', async () => {
    const env = envOver('  store:\n    engine: postgres\n    postgres:\n      urlVariable: HUB_URL\n');
    const { config } = await readHubConfig(env);
    const { openers, handed } = recording();

    const connected = await connectHub(config, LIBRARY, env, openers);

    expect(handed).toHaveLength(1);
    expect(handed[0]).toMatchObject(['postgres', { directory: join(root, 'store') }, { urlVariable: 'HUB_URL', env }]);
    expect(Object.keys(connected).sort()).toEqual(['index', 'store']);
  });

  it('hands the sqlite opener the store files and the library, and the context the projects and the payload cap', async () => {
    const env = envOver('');
    const { config } = await readHubConfig(env);
    const { openers, handed } = recording();

    const connected = await connectHub(config, LIBRARY, env, openers);

    expect(connected).toBe(OPENED);
    expect(handed).toHaveLength(1);
    expect(handed[0]).toMatchObject([
      'sqlite',
      { directory: join(root, 'store'), projects: servedProjects(config), maxPayloadRows: config.maxPayloadRows },
      { fileName: 'hub.sqlite', storeFiles: [{ storePath: join(root, 'store', 'hub.sqlite') }], loader: { library: LIBRARY }, project: 'open-tomato/rafa' },
    ]);
  });
});

describe('hubOpeners', () => {
  it('answers the two real connectors, each replaced by the one given', () => {
    const { openers } = recording();

    expect(hubOpeners()).toEqual({ connectPostgres: connectPostgresHub, connectSqlite: connectSqliteHub });
    expect(hubOpeners({ connectSqlite: openers.connectSqlite })).toEqual({ connectPostgres: connectPostgresHub, connectSqlite: openers.connectSqlite });
  });
});
