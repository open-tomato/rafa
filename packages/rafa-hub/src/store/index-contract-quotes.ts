/**
 * The hub index contract's cases for what an index quotes, registered by
 * `hubIndexContract` (`index-contract.ts`) inside its own `describe`, so
 * each runs in that suite's case directory, over its connector and under
 * its hooks:
 *
 *   - a finding answers the text of its three columns, `what`, `cause` and
 *     `resolution`, one to a line;
 *   - a row of an unquotable table answers no hit;
 *   - a bug with `security = 1` answers no hit for its text, in any mode;
 *   - a row with no origin pair, which no hit could name, answers no hit;
 *   - fixed rows answer the text, and the build holds the collapse key,
 *     that each case writes as literals, so two connectors cannot quote or
 *     key one row in two ways. A hit carries no key, so it is read through
 *     the run's probe.
 *
 * "In any mode" is `fts`, and `vector` and `hybrid` in the run that holds
 * nothing off. A vector search answers every row the index holds, whatever
 * its words, so a case names the rows each mode answers beside a control
 * row that is quoted. The rows a case leaves out are held to be in the
 * store by its status.
 */
import type { QuotableTemplate } from './contract-quotables.js';
import type { HubIndex, HubStore, IndexSearchHit, IndexSearchRequest, IndexSearchResult } from './port.js';
import type { WirePayload, WireRow } from '@open-tomato/rafa/store';

import { describe, expect, it } from 'bun:test';

import { quotableBuilders } from './contract-quotables.js';
import { builders } from './contract.js';
import { keyOf, keysOf } from './index-contract-helpers.js';

/** The device every case pushes as, named by its store origin. */
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';

/** The date every row of the template was collected at, as a hit answers it. */
const COLLECTED = '2026-09-30T10:00:00.000Z';

/** What the cases are handed of the suite that registers them. */
export interface QuoteCaseWorld {
  /** Opens the connector over the case's directory, its store closed by the suite after the case. */
  readonly connect: () => Promise<{ readonly store: HubStore; readonly index: HubIndex }>;
  /** The rows the builders copy, read by the suite before its first case. */
  readonly template: () => QuotableTemplate;
  /** The collapse key of every row the serving index holds, by `table:store/seq`: the probe's reading. */
  readonly collapseKeys: () => Promise<Readonly<Record<string, string>>>;
  /** Whether the run holds the vector extension off, so only `fts` answers. */
  readonly holdExtensionOff: boolean;
  /** The project a rebuild records. */
  readonly project: string;
  /** The timeout of a case, each of which pushes rows. */
  readonly timeoutMs: number;
}

/** What a hit answers of the row it names. */
type Quote = Pick<IndexSearchHit, 'text' | 'kind' | 'date'>;

/** The key of the row A created as its `originSeq`th, in `table`, as {@link keyOf} spells a hit's. */
function key(table: string, originSeq: number): string {
  return `${table}:${A}/${String(originSeq)}`;
}

/** The quote of each hit of `answers`, by the hit's key. */
function quotesOf(answers: readonly IndexSearchResult[]): Readonly<Record<string, Quote>> {
  return Object.fromEntries(answers.flatMap((answer) => answer.hits)
    .map((hit) => [keyOf(hit), { date: hit.date, kind: hit.kind, text: hit.text }]));
}

/** `row` with no origin pair, as a rafa that stamped none wrote it. */
function withoutOrigin(row: WireRow): WireRow {
  return { ...row, origin_store: null, origin_seq: null };
}

/** Registers the cases for what an index quotes. Call it inside the index contract's `describe`. */
export function hubIndexQuoteCases(world: QuoteCaseWorld): void {
  const { collapseKeys, connect, holdExtensionOff, project, template, timeoutMs } = world;
  const { bug, change, blocker, finding, payload } = quotableBuilders(template);
  const { commit, session } = builders(template);

  /** The modes a run answers. */
  const modes: readonly IndexSearchRequest['mode'][] = holdExtensionOff
    ? ['fts']
    : ['fts', 'vector', 'hybrid'];

  /** Opens the connector, pushes `sent` as A and rebuilds. */
  const indexed = async (sent: WirePayload): Promise<{ readonly store: HubStore; readonly index: HubIndex }> => {
    const hub = await connect();
    await hub.store.push({ device: A, payload: sent });
    await hub.index.rebuild({ project });
    return hub;
  };

  /** One search for `query` in each mode the run answers, in {@link modes}' order. */
  const inEveryMode = (index: HubIndex, query: string): Promise<IndexSearchResult[]> => Promise.all(modes.map((mode) => index.search({ mode, query })));

  /**
   * The keys each mode answers when `control` is the one row the index
   * holds and no quoted text holds the words searched: `fts` finds nothing,
   * and the two modes with a vector half answer the control.
   */
  const controlOnly = (control: string): string[][] => modes.map((mode) => (mode === 'fts'
    ? []
    : [control]));

  describe('what the index quotes', () => {
    it('answers a finding\'s three columns, one to a line, whichever column holds the word, in any mode', async () => {
      const { index } = await indexed(payload({
        findings: [finding(A, 1, { what: 'parser rewrite', cause: 'cache eviction', resolution: 'tokens reordered' })],
      }));

      const byColumn = await Promise.all(['rewrite', 'eviction', 'reordered'].map((word) => index.search({ mode: 'fts', query: word })));
      const byMode = await inEveryMode(index, 'parser');
      const answers = [...byColumn, ...byMode];

      expect(answers.map((answer) => answer.hits.length)).toEqual(answers.map(() => 1));
      expect(answers.map((answer) => quotesOf([answer]))).toEqual(answers.map(() => ({
        [key('findings', 1)]: { date: COLLECTED, kind: 'finding', text: 'parser rewrite\ncache eviction\ntokens reordered' },
      })));
    }, timeoutMs);

    it('answers no hit for the text of an unquotable table\'s row', async () => {
      const { index, store } = await indexed(payload({
        commits: [{ ...commit(A, 1), row_json: JSON.stringify({ subject: 'numbat subject' }) }],
        sessions: [{ ...session(A, 2), row_json: JSON.stringify({ task: 'numbat session' }) }],
        findings: [finding(A, 3, { what: 'parser rewrite' })],
      }));
      const { rows } = await store.status();

      const answers = await inEveryMode(index, 'numbat');

      // The control: the store holds the rows the word is in.
      expect([rows['commits'], rows['sessions'], rows['findings']]).toEqual([1, 1, 1]);
      expect(answers.map((answer) => keysOf(answer.hits))).toEqual(controlOnly(key('findings', 3)));
      expect(JSON.stringify(answers)).not.toContain('numbat');
      expect(Object.keys(await collapseKeys())).toEqual([key('findings', 3)]);
    }, timeoutMs);

    it('answers no hit for the text of a bug with security = 1, in any mode', async () => {
      const { index, store } = await indexed(payload({
        out_of_scope_bugs: [
          bug(A, 1, { what: 'numbat token leak', security: 1 }),
          bug(A, 2, { what: 'numbat wrong total', security: 0 }),
        ],
      }));
      const { rows } = await store.status();

      const secret = await inEveryMode(index, 'token leak');
      const shared = await index.search({ mode: 'fts', query: 'numbat' });

      expect(rows['out_of_scope_bugs']).toBe(2);
      expect(secret.map((answer) => keysOf(answer.hits))).toEqual(controlOnly(key('out_of_scope_bugs', 2)));
      // The control: the bug beside it, which is not a security one, is found by the word they share.
      expect(keysOf(shared.hits)).toEqual([key('out_of_scope_bugs', 2)]);
      expect(JSON.stringify([secret, shared])).not.toContain('leak');
      expect(Object.keys(await collapseKeys())).toEqual([key('out_of_scope_bugs', 2)]);
    }, timeoutMs);

    it('answers no hit for a row with no origin', async () => {
      const { index, store } = await indexed(payload({
        findings: [
          withoutOrigin(finding(A, 1, { what: 'numbat without origin' })),
          finding(A, 2, { what: 'numbat with origin' }),
        ],
        changes: [withoutOrigin(change(A, 3, { summary: 'numbat unnamed change' }))],
      }));
      const { rows } = await store.status();

      const answers = await inEveryMode(index, 'numbat');

      // The control: the store holds the rows the index leaves out.
      expect([rows['findings'], rows['changes']]).toEqual([2, 1]);
      expect(answers.map((answer) => keysOf(answer.hits))).toEqual(modes.map(() => [key('findings', 2)]));
      expect(Object.keys(await collapseKeys())).toEqual([key('findings', 2)]);
    }, timeoutMs);

    it('answers fixed rows\' text as stored and holds their collapse key, each the literal written here', async () => {
      const { index } = await indexed(payload({
        findings: [finding(A, 1, {
          what: 'src/reader/lines.ts drops "é" at line 12',
          cause: 'packages/rafa/src/report/parse.ts splits twice',
          resolution: 'reverted in 0a1b2c3d',
        })],
        out_of_scope_bugs: [bug(A, 2, { what: 'exit 137 from /tmp/rafa-1653/run.sh' })],
        changes: [change(A, 3, { summary: 'rafa effort lists 3 new flags' })],
        blockers: [blocker(A, 4, { what: '0a1b2c3d 42' })],
      }));

      // A word of each row, since a full-text search requires every word of its query.
      const answers = await Promise.all(['drops', 'exit', 'flags', '42'].map((word) => index.search({ mode: 'fts', query: word })));

      expect(quotesOf(answers)).toEqual({
        [key('findings', 1)]: {
          date: COLLECTED,
          kind: 'finding',
          text: 'src/reader/lines.ts drops "é" at line 12\npackages/rafa/src/report/parse.ts splits twice\nreverted in 0a1b2c3d',
        },
        [key('out_of_scope_bugs', 2)]: { date: COLLECTED, kind: 'bug', text: 'exit 137 from /tmp/rafa-1653/run.sh' },
        [key('changes', 3)]: { date: COLLECTED, kind: 'change', text: 'rafa effort lists 3 new flags' },
        [key('blockers', 4)]: { date: COLLECTED, kind: 'blocker', text: '0a1b2c3d 42' },
      });
      // Hashes, folder prefixes and numbers are out of a key; a text of nothing else keys on nothing.
      expect(await collapseKeys()).toEqual({
        [key('findings', 1)]: 'lines.ts drops "é" at line parse.ts splits twice reverted in',
        [key('out_of_scope_bugs', 2)]: 'exit from run.sh',
        [key('changes', 3)]: 'rafa effort lists new flags',
        [key('blockers', 4)]: '',
      });
    }, timeoutMs);
  });
}
