/**
 * The index contract suite run against the `sqlite` connector with one
 * rule broken, the fault {@link FAULT_ENV} names, so `contract.test.ts`
 * can hold that the suite fails a connector breaking that rule. Named
 * without `.test` so the full suite never runs it, as
 * `broken-store.fixture.ts` is: `contract.test.ts` spawns `bun test` on
 * this file's path once per fault and once with `none` as the control
 * that the harness itself passes.
 *
 * Each fault wraps the working connector rather than forking it, so the
 * one rule it breaks is the only difference. The suite is registered
 * twice, as `contract.test.ts` registers it for a real connector: once
 * as configured and once with the extension held off, with the probe
 * `contract.test.ts` hands `sqlite` (`sqlite-index-probe.ts`), so
 * `index-in-store`'s write to the store file shows in the store's
 * identity.
 */
import type { HubIndexConnector } from '../index-contract.js';
import type { HubConnector, HubIndex, IndexSearchRequest, IndexSearchResult } from '../port.js';

import { basename, dirname, join } from 'node:path';

import { heldBuilds } from '@open-tomato/rafa-index';
import { createLoaderState } from '@open-tomato/rafa-index/loader';
import { Database } from 'bun:sqlite';

import { DEFAULT_STORE_FILE } from '../../config.js';
import { hubIndexContract, INDEX_CONTRACT_EMBEDDER } from '../index-contract.js';
import { plantSqliteRefLinks, SQLITE_INDEX_PROBE } from '../sqlite-index-probe.js';
import { connectSqliteHub, indexFileName } from '../sqlite.js';

/** The environment variable naming the fault to plant. */
export const FAULT_ENV = 'RAFA_HUB_INDEX_FAULT';

/** The table `index-in-store` keeps its index rows in, inside the store file. */
const STAMP_TABLE = 'hub_index_stamps';

/** The `user_version` `writes-earlier-builds` writes into a build, which no search reads. */
const WRITTEN_VERSION = 1;

/** What a fault changes in an opened connector: the store and index it answers. */
type Plant = (hub: Awaited<ReturnType<HubConnector>>, storePath: string) => Awaited<ReturnType<HubConnector>>;

/** `hub` with its index replaced by `change` of it. */
function withIndex(hub: Awaited<ReturnType<HubConnector>>, change: (index: HubIndex) => HubIndex): Awaited<ReturnType<HubConnector>> {
  return { ...hub, index: change(hub.index) };
}

/** The row `table`, `originStore` and `originSeq` name, read from the store file; a copy of its columns. */
function readRow(storePath: string, table: string, originStore: string, originSeq: number): Record<string, unknown> | null {
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<Record<string, unknown>, [string, number]>(`SELECT * FROM ${table} WHERE origin_store = ? AND origin_seq = ?`)
      .get(originStore, originSeq);
  } finally {
    database.close();
  }
}

/**
 * Writes into every named build held beside the index file but `serving`:
 * a number in the file's header, so every row and every search stays as it
 * was and only the file's bytes change.
 */
function writeEarlierBuilds(storePath: string, serving: string): void {
  const indexPath = join(dirname(storePath), indexFileName(basename(storePath)));
  for (const build of heldBuilds(indexPath).filter(({ name }) => name !== serving)) {
    const database = new Database(build.path);
    try {
      database.run(`PRAGMA user_version = ${String(WRITTEN_VERSION)}`);
    } finally {
      database.close();
    }
  }
}

/**
 * Each fault, as a change to the working connector. `index-in-store`
 * writes its rebuild's stamp into a table of the store file. `answers-bodies`
 * adds the whole row, its unquoted columns too, to each hit of a search.
 * `answers-other-text` answers each hit the first line of its text alone,
 * so a finding loses its cause and its resolution.
 * `vector-without-load`
 * is told to hold the extension off, as no load is made, and answers
 * `vector: true` all the same. `writes-earlier-builds` writes into the
 * builds made before the one each rebuild serves.
 */
const FAULTS: Readonly<Record<string, Plant>> = {
  'none': (hub) => hub,
  'index-in-store': (hub, storePath) => withIndex(hub, (index) => ({
    ...index,
    rebuild: async (request) => {
      const built = await index.rebuild(request);
      const database = new Database(storePath);
      try {
        database.run(`CREATE TABLE IF NOT EXISTS ${STAMP_TABLE} (stamp TEXT NOT NULL)`);
        database.run(`INSERT INTO ${STAMP_TABLE} VALUES (?)`, [built.stamp]);
      } finally {
        database.close();
      }
      return built;
    },
  })),
  'answers-bodies': (hub, storePath) => withIndex(hub, (index) => ({
    ...index,
    search: async (request: IndexSearchRequest): Promise<IndexSearchResult> => {
      const found = await index.search(request);
      return Object.freeze({
        build: found.build,
        hits: Object.freeze(found.hits.map((hit) => Object.freeze({
          ...hit,
          row: readRow(storePath, hit.table, hit.origin.originStore, hit.origin.originSeq),
        }))),
      });
    },
  })),
  'answers-other-text': (hub) => withIndex(hub, (index) => ({
    ...index,
    search: async (request: IndexSearchRequest): Promise<IndexSearchResult> => {
      const found = await index.search(request);
      return Object.freeze({
        build: found.build,
        hits: Object.freeze(found.hits.map((hit) => Object.freeze({ ...hit, text: hit.text.split('\n')[0] ?? '' }))),
      });
    },
  })),
  'vector-without-load': (hub) => withIndex(hub, (index) => ({
    ...index,
    capabilities: () => Object.freeze({ ...index.capabilities(), vector: true }),
  })),
  'writes-earlier-builds': (hub, storePath) => withIndex(hub, (index) => ({
    ...index,
    rebuild: async (request) => {
      const built = await index.rebuild(request);
      writeEarlierBuilds(storePath, built.build);
      return built;
    },
  })),
};

const fault = process.env[FAULT_ENV] ?? '';
const plant = FAULTS[fault];
if (plant === undefined) throw new Error(`${FAULT_ENV} is ${JSON.stringify(fault)}; expected one of ${Object.keys(FAULTS).join(', ')}`);

/** Whether the fault opens the connector with no load, whatever the run asks. */
const NEVER_LOADS = fault === 'vector-without-load';

const options = { embedder: INDEX_CONTRACT_EMBEDDER, plantLinks: plantSqliteRefLinks, probe: SQLITE_INDEX_PROBE };

/** The `sqlite` connector with the fault planted, as `contract.test.ts` opens the real one. */
const connect: HubIndexConnector = async (context, setup) => {
  const holdOff = setup.holdExtensionOff || NEVER_LOADS;
  const hub = await connectSqliteHub(context, {
    embedder: setup.embedder,
    embeddingRecord: setup.embeddingRecord,
    loader: holdOff
      ? { library: null, platform: 'darwin', state: createLoaderState() }
      : { state: createLoaderState() },
  });
  const planted = plant(hub, join(context.directory, DEFAULT_STORE_FILE));
  return {
    index: planted.index,
    store: Object.freeze({
      ...hub.store,
      contract: () => {
        const own = hub.store.contract();
        return Object.freeze({ ...own, capabilities: Object.freeze({ ...planted.index.capabilities(), projection: own.capabilities.projection }) });
      },
    }),
  };
};

hubIndexContract(fault, connect, options);
hubIndexContract(`${fault}, extension off`, connect, { ...options, holdExtensionOff: true });
