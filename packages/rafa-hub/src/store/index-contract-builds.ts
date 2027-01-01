/**
 * The hub index contract's cases for the named builds an index is made
 * of, registered by `hubIndexContract` (`index-contract.ts`) inside its
 * own `describe`, so each runs in that suite's case directory, over its
 * connector and under its hooks:
 *
 *   - a rollback to a name no build held has is refused, listing those
 *     held, with nothing changed;
 *   - a rebuild after a push adds a build, and every build held before is
 *     left identical;
 *   - a search made after a rollback names the chosen build and answers its
 *     rows alone, in every mode the run answers;
 *   - a rebuild after a rollback adds to a copy of the chosen build and
 *     points at it, a new one;
 *   - a fourth build under `keepBuilds: 3` leaves three, the oldest gone
 *     and the newest answering;
 *   - a rebuild with no new row makes none;
 *   - each table is read past its own mark, so a row numbered below
 *     another table's mark is not passed over;
 *   - with vector search on, a delta embeds only the rows it adds and a
 *     full rebuild every row;
 *   - with vector search on, the build after a rebuild under another
 *     embedding record carries that record's hash in its name.
 *
 * A build is made by a rebuild, never by a push: the port's push takes
 * rows, and the hub asks the rebuild after it. A connector that opens with
 * no index makes one of no row, so it is among the builds a case counts,
 * and every case counts them by name.
 *
 * What a build holds is read through the run's probe
 * (`HubIndexProbe.buildIdentity`), which no call of the port answers, so a
 * write into a build no search reads is seen.
 */
import type { QuotableTemplate } from './contract-quotables.js';
import type { HubIndex, HubStore, IndexSearchRequest } from './port.js';
import type { WirePayload } from '@open-tomato/rafa/store';
import type { EmbeddingRecord, IndexEmbedder } from '@open-tomato/rafa-index';

import { describe, expect, it } from 'bun:test';

import { quotableBuilders } from './contract-quotables.js';
import { keysOf, refusal } from './index-contract-helpers.js';

/** The two devices the cases push as, and a third that pushes nothing and so pulls both. */
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';

/** The word the rows of both pushes share. */
const SHARED = 'parser';

/** The count of builds the pruning case keeps. */
const KEPT = 3;

/** The hash of the record the last case reopens under, which a build's name ends with. */
const OTHER_HASH = 'another';

/** A store and the index over it. */
interface Hub {
  readonly store: HubStore;
  readonly index: HubIndex;
}

/** What one case's open of the connector may set in place of the run's own. */
export interface BuildCaseOpening {
  /** The context's count of builds to keep; every one when left out. */
  readonly keepBuilds?: number;
  /** The embedder handed to the connector. */
  readonly embedder?: IndexEmbedder;
  /** The record the embedder's vectors are made under. */
  readonly embeddingRecord?: EmbeddingRecord;
}

/** What the cases are handed of the suite that registers them. */
export interface BuildCaseWorld {
  /** Opens the connector over the case's directory, its store closed by the suite after the case. */
  readonly connect: (opening?: BuildCaseOpening) => Promise<Hub>;
  /** Closes a store the case opened, so the connector can be opened again over the same directory. */
  readonly disconnect: (store: HubStore) => Promise<void>;
  /** The probe's identity of the build named; rejects for one that is not held. */
  readonly buildIdentity: (build: string) => Promise<string>;
  /** The probe's identity of the index serving. */
  readonly indexIdentity: () => Promise<string>;
  /** The rows the builders copy, read by the suite before its first case. */
  readonly template: () => QuotableTemplate;
  /** The embedder of the run. */
  readonly embedder: IndexEmbedder;
  /** The record the run hands the connector beside it. */
  readonly embeddingRecord: EmbeddingRecord;
  /** Whether the run holds the vector extension off, so only `fts` answers. */
  readonly holdExtensionOff: boolean;
  /** The project a rebuild records. */
  readonly project: string;
  /** The timeout of a case, each of which pushes rows. */
  readonly timeoutMs: number;
}

/** The key of the row `origin` created as its `originSeq`th, in `table`. */
function key(table: string, origin: string, originSeq: number): string {
  return `${table}:${origin}/${String(originSeq)}`;
}

/** The rows of A's push that hold {@link SHARED}. */
const FIRST_SHARED: readonly string[] = [key('changes', A, 3), key('findings', A, 1)];

/** The rows of both pushes that hold {@link SHARED}. */
const BOTH_SHARED: readonly string[] = [key('changes', A, 3), key('changes', B, 2), key('findings', A, 1)];

/** The quoted texts of A's push, sorted. */
const FIRST_TEXTS: readonly string[] = ['cache eviction', 'parser notes', 'parser rewrite'];

/** The quoted texts of B's push, sorted, none of them one of A's. */
const SECOND_TEXTS: readonly string[] = ['parser cleanup', 'tokens reordered'];

/** The builds held, oldest first, by name. */
async function namesOf(index: HubIndex): Promise<readonly string[]> {
  return (await index.builds()).builds.map(({ name }) => name);
}

/** The builds marked as serving, by name. */
async function servingOf(index: HubIndex): Promise<readonly string[]> {
  return (await index.builds()).builds.filter(({ serving }) => serving).map(({ name }) => name);
}

/** The build a search for {@link SHARED} names, and the rows it answers, sorted. */
async function answerOf(index: HubIndex): Promise<readonly [string | null, readonly string[]]> {
  const { build, hits } = await index.search({ mode: 'fts', query: SHARED });
  return [build, keysOf(hits)];
}

/** Registers the cases for an index's named builds. Call it inside the index contract's `describe`. */
export function hubIndexBuildCases(world: BuildCaseWorld): void {
  const { buildIdentity, connect, disconnect, embedder, embeddingRecord, holdExtensionOff, indexIdentity, project, template, timeoutMs } = world;
  const { change, finding, payload } = quotableBuilders(template);

  /** The modes a run answers. */
  const modes: readonly IndexSearchRequest['mode'][] = holdExtensionOff
    ? ['fts']
    : ['fts', 'vector', 'hybrid'];

  /** A's push: two findings and a change, of {@link FIRST_TEXTS}. */
  const firstPush = (): WirePayload => payload({
    findings: [finding(A, 1, { what: 'parser rewrite' }), finding(A, 2, { what: 'cache eviction' })],
    changes: [change(A, 3, { summary: 'parser notes' })],
  });

  /** B's push: a finding and a change, of {@link SECOND_TEXTS}. */
  const secondPush = (): WirePayload => payload({
    findings: [finding(B, 1, { what: 'tokens reordered' })],
    changes: [change(B, 2, { summary: 'parser cleanup' })],
  });

  /** The identity of each build named. */
  const identitiesOf = (builds: readonly string[]): Promise<readonly string[]> => Promise.all(builds.map(buildIdentity));

  /** Pushes `sent` as `device` and rebuilds, answering the build that serves. */
  const rebuiltAfter = async ({ index, store }: Hub, device: string, sent: WirePayload): Promise<string> => {
    await store.push({ device, payload: sent });
    return (await index.rebuild({ project })).build;
  };

  /** Opens the connector and makes a build of A's rows, then one of both pushes', which serves. */
  const twoBuilds = async (): Promise<Hub & { readonly first: string; readonly second: string }> => {
    const hub = await connect();
    const first = await rebuiltAfter(hub, A, firstPush());
    const second = await rebuiltAfter(hub, B, secondPush());
    return { ...hub, first, second };
  };

  describe('the named builds', () => {
    it('refuses a rollback to an unknown name, listing the builds held, and changes nothing', async () => {
      const { first, index, second } = await twoBuilds();
      const listed = await index.builds();
      const serving = await indexIdentity();
      const held = listed.builds.map(({ name }) => name);

      const refused = await refusal(index.rollback({ build: 'nope' }));

      expect(held).toEqual(expect.arrayContaining([first, second]));
      expect(refused).toContain('no build "nope" is held');
      expect(held.filter((name) => !refused.includes(name))).toEqual([]);
      expect(await index.builds()).toEqual(listed);
      expect(await indexIdentity()).toBe(serving);
    }, timeoutMs);

    it('adds a build at a rebuild after a push, leaving each earlier one identical', async () => {
      const hub = await connect();
      await rebuiltAfter(hub, A, firstPush());
      const held = await namesOf(hub.index);
      const before = await identitiesOf(held);

      await hub.store.push({ device: B, payload: secondPush() });
      const rebuilt = await hub.index.rebuild({ project });

      expect(rebuilt.made).toBe('delta');
      expect(await namesOf(hub.index)).toEqual([...held, rebuilt.build]);
      expect(await identitiesOf(held)).toEqual(before);
      // The control: the reading tells the new build from each earlier one.
      expect(before).not.toContain(await buildIdentity(rebuilt.build));
    }, timeoutMs);

    it('names the chosen build and answers its rows alone in a search made after a rollback, in every mode', async () => {
      const { first, index, second } = await twoBuilds();
      const before = await answerOf(index);

      const rolled = await index.rollback({ build: first });
      const after = await answerOf(index);
      const byMode = await Promise.all(modes.map((mode) => index.search({ mode, query: SHARED })));

      expect(before).toEqual([second, BOTH_SHARED]);
      expect(rolled).toEqual({ build: first, swapped: true });
      expect(after).toEqual([first, FIRST_SHARED]);
      expect(byMode.map(({ build }) => build)).toEqual(modes.map(() => first));
      expect(byMode.flatMap(({ hits }) => hits).filter(({ origin }) => origin.originStore === B)).toEqual([]);
      expect(await servingOf(index)).toEqual([first]);
    }, timeoutMs);

    it('points a rebuild after a rollback at a new build, made from the chosen one', async () => {
      const { first, index, second } = await twoBuilds();
      const before = await identitiesOf([first, second]);
      await index.rollback({ build: first });

      const rebuilt = await index.rebuild({ project });

      expect(rebuilt.made).toBe('delta');
      expect([first, second]).not.toContain(rebuilt.build);
      expect((await namesOf(index)).at(-1)).toBe(rebuilt.build);
      expect(await servingOf(index)).toEqual([rebuilt.build]);
      expect(await answerOf(index)).toEqual([rebuilt.build, BOTH_SHARED]);
      expect(await identitiesOf([first, second])).toEqual(before);
    }, timeoutMs);

    it(`leaves ${String(KEPT)} builds after a fourth under keepBuilds ${String(KEPT)}, the oldest gone and the newest answering`, async () => {
      const hub = await connect({ keepBuilds: KEPT });
      const opening = await namesOf(hub.index);
      const one = await rebuiltAfter(hub, A, firstPush());
      const two = await rebuiltAfter(hub, B, secondPush());
      const full = await namesOf(hub.index);
      const [oldest = ''] = opening;
      // The control: the oldest is read while it is held.
      const readable = await buildIdentity(oldest);

      const three = await rebuiltAfter(hub, C, payload({ changes: [change(C, 1, { summary: 'parser fallout' })] }));

      expect(opening.length).toBe(1);
      expect(full).toEqual([oldest, one, two]);
      expect(readable.length).toBeGreaterThan(0);
      expect(await namesOf(hub.index)).toEqual([one, two, three]);
      expect(await servingOf(hub.index)).toEqual([three]);
      expect(await refusal(buildIdentity(oldest))).toContain(oldest);
      expect(await answerOf(hub.index)).toEqual([three, [...BOTH_SHARED, key('changes', C, 1)].sort()]);
    }, timeoutMs);

    it('makes no build at a rebuild with no new row, answering the one that serves', async () => {
      const hub = await connect();
      const serving = await rebuiltAfter(hub, A, firstPush());
      const held = await namesOf(hub.index);
      const identity = await indexIdentity();
      const content = await buildIdentity(serving);

      const again = await hub.store.push({ device: A, payload: firstPush() });
      const rebuilt = await hub.index.rebuild({ project });

      expect([again.added, rebuilt.made, rebuilt.build, rebuilt.rows]).toEqual([0, 'none', serving, FIRST_TEXTS.length]);
      expect(await namesOf(hub.index)).toEqual(held);
      expect(await indexIdentity()).toBe(identity);
      expect(await buildIdentity(serving)).toBe(content);
    }, timeoutMs);

    it('reads each table past its own mark, not past the highest of them all', async () => {
      const hub = await connect();
      await rebuiltAfter(hub, A, payload({
        findings: [1, 2, 3].map((originSeq) => finding(A, originSeq, { what: `parser fault ${String(originSeq)}` })),
        changes: [change(A, 4, { summary: 'parser notes' })],
      }));

      await hub.store.push({ device: B, payload: payload({ changes: [change(B, 1, { summary: 'quillwort entry' })] }) });
      const rebuilt = await hub.index.rebuild({ project });
      const found = await hub.index.search({ mode: 'fts', query: 'quillwort' });
      const { tables } = await hub.store.pull({ device: C, since: {} });

      const seqs = (table: string): number[] => (tables[table] ?? []).map((row) => Number(row['seq']));
      // The premise: the change pushed last is numbered at or below the findings' mark.
      expect(Math.max(...seqs('changes'))).toBeLessThanOrEqual(Math.max(...seqs('findings')));
      expect([rebuilt.made, rebuilt.rows]).toEqual(['delta', 5]);
      expect(keysOf(found.hits)).toEqual([key('changes', B, 1)]);
    }, timeoutMs);

    if (!holdExtensionOff) {
      it('embeds only the rows added for a delta, and every row for a full rebuild', async () => {
        const handed: string[] = [];
        const counting: IndexEmbedder = {
          dimension: embedder.dimension,
          embed: (texts) => {
            handed.push(...texts);
            return embedder.embed(texts);
          },
        };
        const hub = await connect({ embedder: counting });
        await rebuiltAfter(hub, A, firstPush());
        const first = handed.splice(0).sort();

        await hub.store.push({ device: B, payload: secondPush() });
        const delta = await hub.index.rebuild({ project });
        const added = handed.splice(0).sort();
        const full = await hub.index.rebuild({ project, full: true });
        const whole = handed.splice(0).sort();

        expect([delta.made, full.made]).toEqual(['delta', 'full']);
        expect(first).toEqual([...FIRST_TEXTS]);
        expect(added).toEqual([...SECOND_TEXTS]);
        expect(whole).toEqual([...FIRST_TEXTS, ...SECOND_TEXTS].sort());
        expect([delta.vectors, full.vectors]).toEqual([whole.length, whole.length]);
      }, timeoutMs);

      it('names the build after a rebuild under another embedding record by that record\'s hash', async () => {
        const before = await connect();
        const earlier = await rebuiltAfter(before, A, firstPush());
        const content = await buildIdentity(earlier);
        await disconnect(before.store);

        const { index } = await connect({ embeddingRecord: { ...embeddingRecord, hash: OTHER_HASH } });
        const rebuilt = await index.rebuild({ project });
        const found = await index.search({ mode: 'vector', query: SHARED });

        expect(earlier).toEndWith(`-${embeddingRecord.hash}`);
        expect(rebuilt.build).toEndWith(`-${OTHER_HASH}`);
        expect([rebuilt.rows, rebuilt.vectors]).toEqual([FIRST_TEXTS.length, FIRST_TEXTS.length]);
        expect([found.build, found.hits.length]).toEqual([rebuilt.build, FIRST_TEXTS.length]);
        expect(await servingOf(index)).toEqual([rebuilt.build]);
        expect(await buildIdentity(earlier)).toBe(content);
      }, timeoutMs);
    }
  });
}
