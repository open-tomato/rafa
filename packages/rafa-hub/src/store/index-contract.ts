/**
 * The hub index port's contract suite: the cases every {@link HubIndex}
 * a connector opens passes, exported as one function a test calls with a
 * name, a connector and options, as `contract.ts` does for the rows. A
 * connector written outside this package (Postgres, Dolt) runs exactly
 * the cases the SQLite one does.
 *
 * ```ts
 * import { hubIndexContract, INDEX_CONTRACT_EMBEDDER } from './index-contract.js';
 *
 * // `connectSomeHub`, `someProbe` and `plantSomeLinks` stand for any connector's own.
 * const options = { embedder: INDEX_CONTRACT_EMBEDDER, plantLinks: plantSomeLinks, probe: someProbe };
 * hubIndexContract('some', connectSomeHub, options);
 * hubIndexContract('some, extension off', connectSomeHub, { ...options, holdExtensionOff: true });
 * ```
 *
 * ## What it covers
 *
 *   - **rebuild**: the rows indexed, one full-text row each, the vector rows
 *     the capability allows, the project recorded, a new stamp for each
 *     rebuild asked for in full.
 *   - **`fts` search**: a word finds the rows holding it across tables,
 *     the limit holds, operators and quotes are plain words.
 *   - **`vector` and `hybrid` search, under both capability answers**: a
 *     run made without `holdExtensionOff` holds that `vector` is `true`
 *     and both modes answer; a run made with it holds that `vector` is
 *     `false`, that both modes are refused with a message naming `fts`,
 *     and that `fts` still answers. One runner, called twice, covers both.
 *   - **`links`** over a `ref_links` table planted in the store, and over
 *     a store holding none.
 *   - **A rebuild beside a push**: the store's identity is the one the
 *     push left, whatever the rebuild did, and the index's identity is a
 *     new one, since a rebuild builds its index beside the serving one and
 *     swaps it in. The two cases that hold the index's identity to be new
 *     ask for a full rebuild: one adds no row, and in the other the
 *     rebuild may read the store before the push commits, when any other
 *     may leave the serving index as it is.
 *   - **A second push** keeps the index attached and answering.
 *   - **What a search answers**: a table, an origin pair, a score, a text,
 *     a kind and a date per hit, in frozen records, and the text of no
 *     column the row is not quoted by.
 *   - **What the index quotes** (`index-contract-quotes.ts`): a finding's
 *     three columns, no row of an unquotable table, no security bug, no
 *     row with no origin, and the text and collapse key of fixed rows.
 *   - **The named builds** (`index-contract-builds.ts`): what a rebuild
 *     adds to them and leaves as it was, the delta and its marks, the
 *     rollback, the count kept and the build's name.
 *
 * ## What it is handed
 *
 * The connector is called as `connector(context, setup)`: the port's
 * `HubStoreContext`, then the {@link HubIndexSetup} the run's options
 * name, the embedder to embed with, its embedding record and whether the
 * vector extension is to be held off. A case may hand another embedder or
 * record, and a context naming `keepBuilds`. A connector that cannot be
 * told is handed the setup and ignores it, so only the run that holds
 * nothing off can pass it.
 *
 * The suite reads no file: what it holds of a connector's storage it
 * reads through the options' {@link HubIndexProbe}, called with the
 * case's context. `storeIdentity()` answers one string for the rows the
 * store holds and `indexIdentity()` one for the index serving them, so
 * a rebuild is held to leave the first as it was, and one that adds rows
 * or is asked for in full to change the second. `buildIdentity(build)`
 * answers one string for what the named build holds, whether or not it
 * serves, so a build is held to stay as it was made. The SQLite
 * connector's probe (`sqlite-index-probe.ts`) hashes its store file and
 * the named build's file and reads its index file's inode; a connector
 * with no files answers its own measure of the same things.
 * `collapseKeys()` answers the key the serving index
 * holds beside each row's text, which no search answers. The options'
 * {@link HubIndexLinkPlanter} plants the `ref_links` rows the `links`
 * cases walk, between two opens of the connector.
 *
 * ## The pushes it makes
 *
 * Real ones, of quotable rows (`contract-quotables.ts`): a store is made
 * under the temporary directory through `@open-tomato/rafa/store`,
 * exported, and every row is a copy of the export's row with its quoted
 * columns and origin pair set by the case, then passed through
 * `decodeWirePayload`. Each row the cases of this file push is a finding
 * or a change, and carries the words a search looks for in a quoted column
 * (`what`, `summary`) and in no other, since the quoted columns are what an
 * index may hold. The quote cases push the other tables too, and rows an
 * index must leave out.
 *
 * Every case that pushes rows carries {@link CASE_TIMEOUT_MS}, since over
 * Postgres it makes schemas and builds an index of its own.
 *
 * ## Each case's world
 *
 * A fresh directory under the temporary directory and a clock per case,
 * every store the case opened closed and the directory removed after it,
 * whatever the case did. The helpers that read nothing of a connector's
 * storage live in `index-contract-helpers.ts`.
 */
import type { QuotableTemplate } from './contract-quotables.js';
import type { HubConnector, HubIndex, HubStore, HubStoreContext } from './port.js';
import type { WireRow, WirePayload } from '@open-tomato/rafa/store';
import type { EmbeddingRecord, IndexEmbedder } from '@open-tomato/rafa-index';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';

import { quotableBuilders, readQuotableTemplate } from './contract-quotables.js';
import { hubIndexBuildCases, type BuildCaseOpening } from './index-contract-builds.js';
import { frozenWithKeys, holdsOnlyHitFields, keyOf, keysOf, refusal, unquotedTexts } from './index-contract-helpers.js';
import { hubIndexQuoteCases } from './index-contract-quotes.js';

/** The two devices a case pushes as, each named by its store origin. */
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';

/** The clock every case's connector reads. */
const T0 = '2026-11-09T10:00:00.000Z';

/** The project every rebuild records. */
const PROJECT = 'index-contract-project';

/** The tables the suite fills. */
const FINDINGS = 'findings';
const CHANGES = 'changes';

/** The timeout of a case that pushes rows: over Postgres its schemas and builds pass bun's 5 s default on a slow runner. */
const CASE_TIMEOUT_MS = 60_000;

/** The words the rows carry, and the one no row holds. */
const PARSER = 'parser';
const CACHE = 'cache';
const ABSENT = 'zzzabsent';

/**
 * The fixture embedder the suite's options are given: the count of `a`
 * and of `b` in a text, then a constant one, so no vector is zero and no
 * model runs.
 */
export const INDEX_CONTRACT_EMBEDDER: IndexEmbedder = {
  dimension: 3,
  embed: (texts) => Promise.resolve(texts.map((text) => new Float32Array([
    [...text].filter((letter) => letter === 'a').length,
    [...text].filter((letter) => letter === 'b').length,
    1,
  ]))),
};

/**
 * The record a connector is handed beside the suite's embedder, its
 * dimension that of the embedder a case gives. One connector's setup
 * hands it on when its connector takes a record.
 */
export function indexContractEmbeddingRecord(dimension: number): EmbeddingRecord {
  return { model: 'index-contract-fixture', hash: 'fixture', dimension, precision: 'half' };
}

/**
 * How the suite reads a connector's storage, called with the case's
 * context after the connector opened over it. Each answer is an opaque
 * string the suite only compares with an earlier one.
 */
export interface HubIndexProbe {
  /** The identity of the rows the store holds, which a rebuild must leave as it was. */
  readonly storeIdentity: (context: HubStoreContext) => Promise<string>;
  /** The identity of the index serving, which a rebuild that adds rows or is full replaces with a new one. */
  readonly indexIdentity: (context: HubStoreContext) => Promise<string>;
  /** The collapse key of every row the serving index holds, by `table:store/seq`. */
  readonly collapseKeys: (context: HubStoreContext) => Promise<Readonly<Record<string, string>>>;
  /** The identity of the named build held, which nothing may change once it is made; rejects, naming it, for one not held. */
  readonly buildIdentity: (context: HubStoreContext, build: string) => Promise<string>;
}

/** One `ref_links` row the `links` cases plant: from kind and id, then ref kind and text. */
export type HubIndexLink = readonly [fromKind: string, fromId: string, refKind: string, refText: string];

/**
 * Plants `links` in the store the case's context names, its connector
 * closed, so the next open finds a `ref_links` table holding them.
 */
export type HubIndexLinkPlanter = (context: HubStoreContext, links: readonly HubIndexLink[]) => Promise<void>;

/** What a run is configured with. */
export interface HubIndexContractOptions {
  /** The embedder vector search embeds with; {@link INDEX_CONTRACT_EMBEDDER} is the fixture. */
  readonly embedder: IndexEmbedder;
  /** How the suite reads the identities of the store, the index and a build, and the keys the index holds. */
  readonly probe: HubIndexProbe;
  /** How the suite plants the `ref_links` rows the `links` cases walk. */
  readonly plantLinks: HubIndexLinkPlanter;
  /** Whether the vector extension is held off, so `vector` is `false` though an embedder is given. */
  readonly holdExtensionOff?: boolean;
}

/** What the connector is handed beside the context. */
export interface HubIndexSetup {
  /** The embedder to embed with. */
  readonly embedder: IndexEmbedder;
  /** The record the embedder's vectors are made under, for a connector that takes one. */
  readonly embeddingRecord: EmbeddingRecord;
  /** Whether the vector extension is to be held off. */
  readonly holdExtensionOff: boolean;
}

/** A connector the suite can tell what to embed with and whether to hold the extension off. */
export type HubIndexConnector = (context: HubStoreContext, setup: HubIndexSetup) => ReturnType<HubConnector>;

/** The store and index one case opened. */
interface Connected {
  readonly store: HubStore;
  readonly index: HubIndex;
}

/**
 * Registers the contract's cases for one connector, under a `describe`
 * naming it. Call it from a test file, once per connector and once more
 * with `holdExtensionOff` for the vector answer that is `false`.
 */
export function hubIndexContract(name: string, connector: HubIndexConnector, options: HubIndexContractOptions): void {
  const { embedder, plantLinks, probe } = options;
  const holdExtensionOff = options.holdExtensionOff === true;
  const embeddingRecord = indexContractEmbeddingRecord(embedder.dimension);
  const setup: HubIndexSetup = { embedder, embeddingRecord, holdExtensionOff };

  describe(`the hub index contract: ${name}`, () => {
    let template: QuotableTemplate | undefined;
    let directory = '';
    let opened: HubStore[] = [];
    /** The template the rows are built from, read before the first case. */
    const templateRead = (): QuotableTemplate => {
      if (template === undefined) throw new Error('hub index contract: the template was not read');
      return template;
    };
    const { change, finding, payload } = quotableBuilders(templateRead);
    /** The context the case's connector is opened over and its probe reads. */
    const context = (): HubStoreContext => ({ directory, now: () => new Date(T0) });
    const storeIdentity = (): Promise<string> => probe.storeIdentity(context());
    const indexIdentity = (): Promise<string> => probe.indexIdentity(context());

    /** The rows a push carries: two findings and a change, each holding a word a search looks for. */
    const rows = (origin: string, first: number): Readonly<Record<string, readonly WireRow[]>> => ({
      [FINDINGS]: [
        finding(origin, first, { what: `${PARSER} rewrite` }),
        finding(origin, first + 1, { what: `${CACHE} eviction` }),
      ],
      [CHANGES]: [change(origin, first + 2, { summary: `${PARSER} notes` })],
    });

    /** A payload of {@link rows} created by `origin`. */
    const pushOf = (origin: string, first = 1): WirePayload => payload(rows(origin, first));

    /** The key of the row `origin` created as its `originSeq`th, in `table`. */
    const key = (table: string, origin: string, originSeq: number): string => `${table}:${origin}/${String(originSeq)}`;

    /** Opens the connector over the case's directory, as `opening` changes the run's setup, its store closed after the case. */
    const connect = async (opening: BuildCaseOpening = {}): Promise<Connected> => {
      const { keepBuilds, ...given } = opening;
      const hub = await connector({ ...context(), keepBuilds }, { ...setup, ...given });
      opened.push(hub.store);
      return hub;
    };

    /** Closes a store the case opened, which leaves the opened list, so the connector can be opened again. */
    const disconnect = async (store: HubStore): Promise<void> => {
      await store.close();
      opened = opened.filter((held) => held !== store);
    };

    /** Opens the connector, pushes `first`'s rows as A and rebuilds, so a search finds them. */
    const connectWithRows = async (): Promise<Connected> => {
      const hub = await connect();
      await hub.store.push({ device: A, payload: pushOf(A) });
      await hub.index.rebuild({ project: PROJECT });
      return hub;
    };

    /**
     * Opens the connector once, closes it, plants links in its store, and
     * opens it again. Only the first open's store leaves the opened list,
     * so a store the case opened before is still closed after the case.
     */
    const connectWithLinks = async (links: readonly HubIndexLink[]): Promise<Connected> => {
      const first = await connect();
      await disconnect(first.store);
      await plantLinks(context(), links);
      return connect();
    };

    beforeAll(() => {
      template = readQuotableTemplate();
    });
    beforeEach(() => {
      directory = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-hub-index-contract-')));
    });
    afterEach(async () => {
      const stores = opened;
      opened = [];
      try {
        await Promise.all(stores.map((store) => store.close()));
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    });

    describe('capabilities', () => {
      it('answers fts true and no projection, frozen, as measured at open', async () => {
        const { index } = await connect();

        const capabilities = index.capabilities();

        expect(capabilities.fts).toBe(true);
        expect(Object.isFrozen(capabilities)).toBe(true);
        expect(Object.keys(capabilities).sort()).toEqual(['fts', 'graph', 'vector']);
      });

      it('answers the store\'s contract the index\'s fts, vector and graph', async () => {
        const { index, store } = await connect();
        const { fts, graph, vector } = store.contract().capabilities;

        expect({ fts, graph, vector }).toEqual(index.capabilities());
      });

      it('answers graph false over a store holding no ref_links, and true over one holding it', async () => {
        const without = await connect();
        const withLinks = await connectWithLinks([['commit', 'abc123', 'issue', '#1']]);

        expect(without.index.capabilities().graph).toBe(false);
        expect(withLinks.index.capabilities().graph).toBe(true);
      });
    });

    describe('rebuild', () => {
      it('answers the project, a stamp and the rows it read, one full-text row each', async () => {
        const { index, store } = await connect();
        await store.push({ device: A, payload: pushOf(A) });

        const rebuilt = await index.rebuild({ project: PROJECT });

        expect(rebuilt.project).toBe(PROJECT);
        expect(rebuilt.stamp.length).toBeGreaterThan(0);
        expect(rebuilt.rows).toBe(3);
        expect(rebuilt.tables.length).toBeGreaterThan(0);
        expect(Object.isFrozen(rebuilt)).toBe(true);
        expect(Object.isFrozen(rebuilt.tables)).toBe(true);
      }, CASE_TIMEOUT_MS);

      it('reads no row from a store holding none', async () => {
        const { index } = await connect();

        const rebuilt = await index.rebuild({ project: PROJECT });

        expect([rebuilt.rows, rebuilt.vectors]).toEqual([0, 0]);
      });

      it('answers a new stamp each time it is run in full', async () => {
        const { index } = await connectWithRows();

        const first = await index.rebuild({ project: PROJECT });
        const second = await index.rebuild({ project: PROJECT, full: true });

        expect(second.stamp).not.toBe(first.stamp);
        expect(second.rows).toBe(first.rows);
      }, CASE_TIMEOUT_MS);

      it('finds the rows a push added once the index is rebuilt', async () => {
        const { index, store } = await connectWithRows();
        await store.push({ device: B, payload: pushOf(B, 1) });

        await index.rebuild({ project: PROJECT });
        const found = await index.search({ mode: 'fts', query: CACHE });

        expect(keysOf(found.hits)).toEqual([key(FINDINGS, A, 2), key(FINDINGS, B, 2)]);
      }, CASE_TIMEOUT_MS);
    });

    describe('fts search', () => {
      it('finds every row holding a word, across tables, as references', async () => {
        const { index } = await connectWithRows();

        const found = await index.search({ mode: 'fts', query: PARSER });

        expect(keysOf(found.hits)).toEqual([key(CHANGES, A, 3), key(FINDINGS, A, 1)]);
      }, CASE_TIMEOUT_MS);

      it('answers no hit for a word no row holds', async () => {
        const { index } = await connectWithRows();

        const found = await index.search({ mode: 'fts', query: ABSENT });

        expect(found.hits).toEqual([]);
      }, CASE_TIMEOUT_MS);

      it('answers best first, a higher score first, and at most the limit', async () => {
        const { index } = await connectWithRows();

        const all = await index.search({ mode: 'fts', query: PARSER });
        const one = await index.search({ limit: 1, mode: 'fts', query: PARSER });

        expect(all.hits.length).toBe(2);
        expect(all.hits[0]?.score ?? 0).toBeGreaterThanOrEqual(all.hits[1]?.score ?? 0);
        expect(one.hits.map(keyOf)).toEqual(all.hits.slice(0, 1).map(keyOf));
      }, CASE_TIMEOUT_MS);

      it('requires every word of a query, and reads an operator as a word', async () => {
        const { index } = await connectWithRows();

        const both = await index.search({ mode: 'fts', query: `${PARSER} rewrite` });
        const mismatched = await index.search({ mode: 'fts', query: `${PARSER} eviction` });
        const operator = await index.search({ mode: 'fts', query: `${PARSER} OR ${CACHE}` });

        expect(both.hits.map(keyOf)).toEqual([key(FINDINGS, A, 1)]);
        expect(mismatched.hits).toEqual([]);
        expect(operator.hits).toEqual([]);
      }, CASE_TIMEOUT_MS);

      it('answers quotes, wildcards and emoji as plain words, never as a failure', async () => {
        const { index } = await connectWithRows();

        const answers = await Promise.all(['"', `${PARSER}" OR ${CACHE}"`, '* NEAR(', '🙂', '\'; DROP TABLE findings; --']
          .map((query) => index.search({ mode: 'fts', query })));

        expect(answers.map((answer) => answer.hits)).toEqual([[], [], [], [], []]);
      }, CASE_TIMEOUT_MS);

      it('refuses an empty query and a limit that is no whole number above zero', async () => {
        const { index } = await connectWithRows();

        const refused = await Promise.all([
          refusal(index.search({ mode: 'fts', query: '  ' })),
          refusal(index.search({ limit: 0, mode: 'fts', query: PARSER })),
          refusal(index.search({ limit: 1.5, mode: 'fts', query: PARSER })),
        ]);

        expect(refused.every((message) => message.length > 0)).toBe(true);
      }, CASE_TIMEOUT_MS);
    });

    if (holdExtensionOff) {
      describe('vector search off', () => {
        it('answers vector false though an embedder was given', async () => {
          const { index } = await connect();

          expect(index.capabilities().vector).toBe(false);
        });

        it('refuses a vector search naming fts', async () => {
          const { index } = await connectWithRows();

          const refused = await refusal(index.search({ mode: 'vector', query: PARSER }));

          expect(refused).toContain('fts');
        }, CASE_TIMEOUT_MS);

        it('refuses a hybrid search naming fts', async () => {
          const { index } = await connectWithRows();

          const refused = await refusal(index.search({ mode: 'hybrid', query: PARSER }));

          expect(refused).toContain('fts');
        }, CASE_TIMEOUT_MS);

        it('answers the same query in fts mode, as the control', async () => {
          const { index } = await connectWithRows();

          const found = await index.search({ mode: 'fts', query: PARSER });

          expect(keysOf(found.hits)).toEqual([key(CHANGES, A, 3), key(FINDINGS, A, 1)]);
        }, CASE_TIMEOUT_MS);

        it('rebuilds with no vector row, answering why, and refuses a vector-scoped rebuild naming fts', async () => {
          const { index, store } = await connect();
          await store.push({ device: A, payload: pushOf(A) });
          const before = await indexIdentity();

          const rebuilt = await index.rebuild({ project: PROJECT });
          const refused = await refusal(index.rebuild({ project: PROJECT, scope: 'vector' }));

          expect([rebuilt.rows, rebuilt.vectors, rebuilt.vector]).toEqual([3, 0, false]);
          expect(rebuilt.why).not.toBeNull();
          expect(refused).toContain('fts');
          expect(await indexIdentity()).not.toBe(before);
        }, CASE_TIMEOUT_MS);
      });
    } else {
      describe('vector search on', () => {
        it('answers vector true, an embedder given and the extension loaded', async () => {
          const { index } = await connect();

          expect(index.capabilities().vector).toBe(true);
        });

        it('rebuilds one vector row per row read, answering no why', async () => {
          const { index, store } = await connect();
          await store.push({ device: A, payload: pushOf(A) });

          const rebuilt = await index.rebuild({ project: PROJECT });

          expect([rebuilt.rows, rebuilt.vectors, rebuilt.vector, rebuilt.why]).toEqual([3, 3, true, null]);
        }, CASE_TIMEOUT_MS);

        it('answers a vector search with every row, nearest first, a score of at most one', async () => {
          const { index } = await connectWithRows();

          const found = await index.search({ mode: 'vector', query: 'a' });

          expect(keysOf(found.hits)).toEqual([key(CHANGES, A, 3), key(FINDINGS, A, 1), key(FINDINGS, A, 2)]);
          expect(found.hits.every((hit) => hit.score <= 1)).toBe(true);
          expect(found.hits.map((hit) => hit.score)).toEqual([...found.hits.map((hit) => hit.score)].sort((left, right) => right - left));
        }, CASE_TIMEOUT_MS);

        it('answers at most the limit of a vector search', async () => {
          const { index } = await connectWithRows();

          const found = await index.search({ limit: 2, mode: 'vector', query: 'a' });

          expect(found.hits.length).toBe(2);
        }, CASE_TIMEOUT_MS);

        it('answers a hybrid search ranking the rows both searches find first', async () => {
          const { index } = await connectWithRows();

          const found = await index.search({ mode: 'hybrid', query: CACHE });

          expect(found.hits.map(keyOf)[0]).toBe(key(FINDINGS, A, 2));
          expect(keysOf(found.hits)).toEqual([key(CHANGES, A, 3), key(FINDINGS, A, 1), key(FINDINGS, A, 2)]);
        }, CASE_TIMEOUT_MS);

        it('answers a hybrid search for a word no row holds from the vector half alone', async () => {
          const { index } = await connectWithRows();

          const found = await index.search({ mode: 'hybrid', query: ABSENT });

          expect(found.hits.length).toBeGreaterThan(0);
        }, CASE_TIMEOUT_MS);
      });
    }

    describe('links', () => {
      const LINKS: readonly HubIndexLink[] = [
        ['commit', 'abc123', 'issue', '#1'],
        ['issue', '#1', 'pr', '#2'],
        ['pr', '#2', 'issue', '#3'],
      ];

      it('walks one hop from a node when no depth is named', async () => {
        const { index } = await connectWithLinks(LINKS);

        const walked = await index.links({ id: 'abc123', kind: 'commit' });

        expect(walked).toEqual({ graph: true, links: [{ depth: 1, id: '#1', kind: 'issue' }] });
      });

      it('walks to the depth named, nearest first, each node once with its fewest hops', async () => {
        const { index } = await connectWithLinks(LINKS);

        const walked = await index.links({ depth: 3, id: 'abc123', kind: 'commit' });

        expect(walked.links).toEqual([
          { depth: 1, id: '#1', kind: 'issue' },
          { depth: 2, id: '#2', kind: 'pr' },
          { depth: 3, id: '#3', kind: 'issue' },
        ]);
      });

      it('answers no link from a node nothing links from', async () => {
        const { index } = await connectWithLinks(LINKS);

        const walked = await index.links({ depth: 3, id: 'unknown', kind: 'commit' });

        expect(walked).toEqual({ graph: true, links: [] });
      });

      it('answers graph false and no link over a store holding no ref_links', async () => {
        const { index } = await connect();

        const walked = await index.links({ id: 'abc123', kind: 'commit' });

        expect(walked).toEqual({ graph: false, links: [] });
      });

      it('answers frozen records holding only the kind, the id and the depth of each node', async () => {
        const { index } = await connectWithLinks(LINKS);

        const walked = await index.links({ depth: 2, id: 'abc123', kind: 'commit' });

        expect(Object.isFrozen(walked)).toBe(true);
        expect(Object.isFrozen(walked.links)).toBe(true);
        expect(walked.links.every((link) => frozenWithKeys(link, ['depth', 'id', 'kind']))).toBe(true);
      });

      it('refuses a start node with no id and a depth that is no whole number above zero', async () => {
        const { index } = await connectWithLinks(LINKS);

        const refused = await Promise.all([
          refusal(index.links({ id: '', kind: 'commit' })),
          refusal(index.links({ depth: 0, id: 'abc123', kind: 'commit' })),
        ]);

        expect(refused.every((message) => message.length > 0)).toBe(true);
      });
    });

    describe('a rebuild beside a push', () => {
      it('leaves the store\'s identity as the push left it, and swaps a new index in', async () => {
        const { index, store } = await connectWithRows();
        const indexBefore = await indexIdentity();

        const pushing = store.push({ device: B, payload: pushOf(B) });
        const rebuilding = index.rebuild({ project: PROJECT, full: true });
        const pushed = await pushing;
        const storeAfterPush = await storeIdentity();
        const rebuilt = await rebuilding;

        expect(pushed.added).toBe(3);
        expect(rebuilt.project).toBe(PROJECT);
        expect(await storeIdentity()).toBe(storeAfterPush);
        expect(await indexIdentity()).not.toBe(indexBefore);
      }, CASE_TIMEOUT_MS);

      it('leaves the store\'s identity unchanged by a rebuild run alone', async () => {
        const { index } = await connectWithRows();
        const storeBefore = await storeIdentity();
        const indexBefore = await indexIdentity();

        await index.rebuild({ project: PROJECT, full: true });

        expect(await storeIdentity()).toBe(storeBefore);
        expect(await indexIdentity()).not.toBe(indexBefore);
      }, CASE_TIMEOUT_MS);

      it('holds the rows of both once a rebuild is run after them', async () => {
        const { index, store } = await connectWithRows();
        const pushing = store.push({ device: B, payload: pushOf(B) });
        const rebuilding = index.rebuild({ project: PROJECT });
        await Promise.all([pushing, rebuilding]);

        await index.rebuild({ project: PROJECT });
        const found = await index.search({ mode: 'fts', query: PARSER });
        const status = await store.status();

        expect(keysOf(found.hits)).toEqual([
          key(CHANGES, A, 3),
          key(CHANGES, B, 3),
          key(FINDINGS, A, 1),
          key(FINDINGS, B, 1),
        ]);
        expect(status.rows[FINDINGS]).toBe(4);
      }, CASE_TIMEOUT_MS);
    });

    describe('a second push', () => {
      it('keeps the index attached and answering the rows indexed before it', async () => {
        const { index, store } = await connectWithRows();
        const first = await index.search({ mode: 'fts', query: PARSER });

        const second = await store.push({ device: B, payload: pushOf(B) });
        const answered = await index.search({ mode: 'fts', query: PARSER });

        expect(second.added).toBe(3);
        expect(keysOf(answered.hits)).toEqual(keysOf(first.hits));
      }, CASE_TIMEOUT_MS);

      it('keeps the index answering after a push that adds nothing', async () => {
        const { index, store } = await connectWithRows();

        const again = await store.push({ device: A, payload: pushOf(A) });
        const answered = await index.search({ mode: 'fts', query: CACHE });

        expect(again.added).toBe(0);
        expect(keysOf(answered.hits)).toEqual([key(FINDINGS, A, 2)]);
      }, CASE_TIMEOUT_MS);

      it('answers both pushes\' rows from the index once it is rebuilt', async () => {
        const { index, store } = await connectWithRows();
        await store.push({ device: B, payload: pushOf(B) });

        await index.rebuild({ project: PROJECT });
        const answered = await index.search({ mode: 'fts', query: CACHE });

        expect(keysOf(answered.hits)).toEqual([key(FINDINGS, A, 2), key(FINDINGS, B, 2)]);
      }, CASE_TIMEOUT_MS);
    });

    describe('what a search answers', () => {
      it('holds only a table, an origin pair, a score, a text, a kind and a date per hit, in frozen records, for fts', async () => {
        const { index } = await connectWithRows();

        const found = await index.search({ mode: 'fts', query: PARSER });

        expect(found.hits.length).toBe(2);
        expect(holdsOnlyHitFields(found)).toBe(true);
      }, CASE_TIMEOUT_MS);

      it('holds the text of no unquoted column of a row it answers, in any mode', async () => {
        const { index } = await connectWithRows();
        const { [CHANGES]: changes = [], [FINDINGS]: findings = [] } = rows(A, 1);
        const unquoted = [
          ...findings.flatMap((row) => unquotedTexts(row, ['what', 'cause', 'resolution'])),
          ...changes.flatMap((row) => unquotedTexts(row, ['summary'])),
        ];

        const answers = [await index.search({ mode: 'fts', query: PARSER })];
        if (!holdExtensionOff) {
          answers.push(await index.search({ mode: 'vector', query: PARSER }), await index.search({ mode: 'hybrid', query: PARSER }));
        }
        const text = JSON.stringify(answers);

        // Controls: the quoted texts are in the answers, and the unquoted ones looked for are the rows' own.
        expect([`${PARSER} rewrite`, `${PARSER} notes`].filter((quoted) => !text.includes(quoted))).toEqual([]);
        expect(unquoted).toEqual(expect.arrayContaining(['fixture task', 'fixture trigger', 'fixture-artifact']));
        expect(unquoted.filter((value) => text.includes(value))).toEqual([]);
      }, CASE_TIMEOUT_MS);

      it('names a row by the origin pair it was created with, whoever pushed it', async () => {
        const { index, store } = await connect();
        await store.push({ device: B, payload: pushOf(A) });
        await index.rebuild({ project: PROJECT });

        const found = await index.search({ mode: 'fts', query: CACHE });

        expect(found.hits.map((hit) => hit.origin)).toEqual([{ originSeq: 2, originStore: A }]);
      }, CASE_TIMEOUT_MS);

      if (!holdExtensionOff) {
        it('holds only a table, an origin pair, a score, a text, a kind and a date per hit for vector and hybrid too', async () => {
          const { index } = await connectWithRows();

          const vector = await index.search({ mode: 'vector', query: 'a' });
          const hybrid = await index.search({ mode: 'hybrid', query: PARSER });

          expect(vector.hits.length).toBeGreaterThan(0);
          expect(hybrid.hits.length).toBeGreaterThan(0);
          expect(holdsOnlyHitFields(vector)).toBe(true);
          expect(holdsOnlyHitFields(hybrid)).toBe(true);
        }, CASE_TIMEOUT_MS);
      }
    });

    hubIndexQuoteCases({
      collapseKeys: () => probe.collapseKeys(context()),
      connect,
      holdExtensionOff,
      project: PROJECT,
      template: templateRead,
      timeoutMs: CASE_TIMEOUT_MS,
    });

    hubIndexBuildCases({
      buildIdentity: (build) => probe.buildIdentity(context(), build),
      connect,
      disconnect,
      embedder,
      embeddingRecord,
      holdExtensionOff,
      indexIdentity,
      project: PROJECT,
      template: templateRead,
      timeoutMs: CASE_TIMEOUT_MS,
    });
  });
}
