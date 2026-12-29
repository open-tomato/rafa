/**
 * Tests for the receipt writer and its reader.
 *
 * Every store sits under a fresh temporary repo root, and the disk is
 * real; none opens `.rafa/effort/` of this checkout. A store that has to
 * have an origin is minted first through `withSqliteStore`, with the
 * project and the store id injected. What a write left is read through
 * `bun:sqlite` directly, with the columns named here, so the names and
 * the values are not read off the code under test. The table's own
 * CHECKs and indexes are read in `consultations-migration.test.ts`, and
 * the origin pair in `origins.test.ts`.
 *
 * Each refusal is one field away from a receipt the store takes, and a
 * case writes the receipt they all start from, so a writer refusing
 * everything reddens.
 */
import type { ConsultationHit, ConsultationRow } from './consultations.js';

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';

import {
  CONSULTATION_MODES,
  CONSULTATION_OUTCOMES,
  CONSULTATION_READERS,
  NO_SESSION,
  readConsultations,
  writeConsultation,
} from './consultations.js';
import { SQLITE_SCHEMA_VERSION } from './migrations.js';
import { sqliteStorePath, withSqliteStore } from './sqlite.js';

const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-consultations-')));
let planted = 0;

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** A repo root of its own, not yet on disk, so no case sees another's. */
function freshRoot(): string {
  planted += 1;
  return join(tempBase, `root-${String(planted)}`);
}

/** A fresh root whose store is minted as `storeId`. */
function mintedRoot(storeId = 'store-a'): string {
  const root = freshRoot();
  withSqliteStore(sqliteStorePath(root), 'write', true, () => undefined, {
    readProject: () => ({ rootCommit: 'a1b2c3d4', remote: null }),
    newStoreId: () => storeId,
  });
  return root;
}

/** Every `consultations` row as the table holds it, in `seq` order. */
function storedRows(root: string): Record<string, unknown>[] {
  const db = new Database(sqliteStorePath(root), { readonly: true });
  try {
    return db.query<Record<string, unknown>, []>('SELECT * FROM consultations ORDER BY seq').all();
  } finally {
    db.close();
  }
}

/** Runs one statement on the store under `root`, the module uninvolved. */
function plant(root: string, sql: string): void {
  const db = new Database(sqliteStorePath(root));
  try {
    db.run(sql);
  } finally {
    db.close();
  }
}

const ASKED = '2026-12-29T10:00:00.000Z';
const HASH = 'a'.repeat(64);
const OTHER_HASH = 'b'.repeat(64);

/** The refusal of a question over every project with no hub to ask. */
const NO_HUB = '--project=all needs a hub, and hub.url is not set';

/** One row an answer quoted. */
const HIT: ConsultationHit = { table: 'findings', originStore: 'store-b', originSeq: 7, matched: ['fts', 'vector'] };

/** An answered receipt the store takes, with `overrides` laid over it. */
function receipt(overrides: Partial<ConsultationRow> = {}): ConsultationRow {
  return {
    reader: 'door',
    sessionId: 's-1',
    taskLine: 'Add the module',
    askedAt: ASKED,
    questionHash: HASH,
    scope: 'project-1',
    modeAsked: 'hybrid',
    modeAnswered: 'fts',
    build: 'local:20261229T095900',
    degraded: ['vector', 'rerank'],
    hits: [HIT],
    withheld: 2,
    flagged: 1,
    outcome: 'answered',
    refusal: null,
    ...overrides,
  };
}

/** The receipt of a person's question no reader could answer. */
function refusedReceipt(overrides: Partial<ConsultationRow> = {}): ConsultationRow {
  return receipt({
    reader: 'recall',
    sessionId: null,
    taskLine: null,
    scope: 'all',
    modeAnswered: null,
    build: null,
    degraded: [],
    hits: [],
    withheld: 0,
    flagged: 0,
    outcome: 'refused',
    refusal: NO_HUB,
    ...overrides,
  });
}

/** Fields of a type the row does not declare. The cast is the plant. */
function untyped(overrides: Record<string, unknown>): Partial<ConsultationRow> {
  return overrides as Partial<ConsultationRow>;
}

/** A hit with one field laid over a storable one. */
function hit(overrides: Record<string, unknown>): Partial<ConsultationRow> {
  return untyped({ hits: [{ ...HIT, ...overrides }] });
}

/** Receipts the writer refuses, and the words the refusal gives. */
const REFUSED: readonly (readonly [string, Partial<ConsultationRow>, string])[] = [
  ['a hash that is no sha256', { questionHash: 'a1b2c3' }, '.questionHash is "a1b2c3", not a sha256 in lower-case hex'],
  ['a hash in upper case', { questionHash: 'A'.repeat(64) }, `.questionHash is "${'A'.repeat(64)}", not a sha256`],
  ['no hash', untyped({ questionHash: null }), '.questionHash is null, not a sha256'],
  ['a refusal with no text', { outcome: 'refused' }, '.refusal is missing, though the outcome is refused'],
  ['a refusal with blank text', { outcome: 'refused', refusal: ' ' }, '.refusal is blank'],
  ['text beside answered', { refusal: NO_HUB }, `.refusal is "${NO_HUB}", though the outcome is answered`],
  ['text beside empty', { outcome: 'empty', hits: [], refusal: NO_HUB }, `.refusal is "${NO_HUB}", though the outcome is empty`],
  ['no word on the refusal', untyped({ refusal: undefined }), '.refusal is undefined, though the outcome is answered'],
  ['a negative count withheld', { withheld: -1 }, '.withheld is -1, not an integer of 0 or more'],
  ['a negative count flagged', { flagged: -1 }, '.flagged is -1, not an integer of 0 or more'],
  ['a broken count', { withheld: 0.5 }, '.withheld is 0.5, not an integer of 0 or more'],
  ['a count as text', untyped({ flagged: '2' }), '.flagged is "2", not an integer of 0 or more'],
  ['no outcome', untyped({ outcome: undefined }), '.outcome is undefined, not one of answered, empty, refused'],
  ['an outcome of no known word', untyped({ outcome: 'failed' }), '.outcome is "failed", not one of answered, empty, refused'],
  ['a reader of no known word', untyped({ reader: 'cat' }), '.reader is "cat", not one of door, recall, triage'],
  ['a mode asked of no known word', untyped({ modeAsked: 'lexical' }), '.modeAsked is "lexical", not one of hybrid, fts, vector'],
  ['a mode answered of no known word', untyped({ modeAnswered: '' }), '.modeAnswered is "", not one of hybrid, fts, vector'],
  ['a blank session', { sessionId: '' }, '.sessionId is blank'],
  ['the word stored for no session', { sessionId: 'none' }, '.sessionId is "none", the word stored for no session; hand null'],
  ['a session left out', untyped({ sessionId: undefined }), '.sessionId is undefined, not a string'],
  ['a blank task line', { taskLine: ' ' }, '.taskLine is blank'],
  ['a blank scope', { scope: '' }, '.scope is blank'],
  ['no scope', untyped({ scope: null }), '.scope is missing'],
  ['a blank build', { build: '' }, '.build is blank'],
  ['a second spelling of one time', { askedAt: '2026-12-29T10:00:00Z' }, '.askedAt is "2026-12-29T10:00:00Z", not a UTC time'],
  ['a time with an offset', { askedAt: '2026-12-29T10:00:00.000+01:00' }, '.askedAt is "2026-12-29T10:00:00.000+01:00", not a UTC time'],
  ['a degraded that is no list', untyped({ degraded: 'vector' }), '.degraded is "vector", not a list'],
  ['a blank word in degraded', { degraded: ['vector', ''] }, '.degraded holds "" at 1, not a word without a comma'],
  ['a comma in degraded', { degraded: ['vector, rerank'] }, '.degraded holds "vector, rerank" at 0, not a word without a comma'],
  ['hits that are no list', untyped({ hits: '[]' }), '.hits is "[]", not a list'],
  ['a hit that is null', untyped({ hits: [HIT, null] }), '.hits holds null at 1, not a hit'],
  ['a hit of no merged table', hit({ table: 'push_held' }), '.hits names the table "push_held" at 0, which no merge carries'],
  ['a hit with half a pair', hit({ originSeq: null }), '.hits holds half an origin pair at 0'],
  ['a hit with the other half', hit({ originStore: null }), '.hits holds half an origin pair at 0'],
  ['a hit whose origin seq is 0', hit({ originSeq: 0 }), '.hits holds an originSeq at 0 that is 0, not an integer of 1 or more'],
  ['a hit whose origin store is blank', hit({ originStore: '' }), '.hits holds an originStore at 0 that is blank'],
  ['a hit whose signals are no list', hit({ matched: 'fts' }), '.hits holds a matched at 0 that is no list of signals'],
  ['a hit with a blank signal', hit({ matched: ['fts', ''] }), '.hits holds a matched at 0 that is no list of signals'],
];

describe('writeConsultation, refusing', () => {
  it.each(REFUSED)('refuses %s, opening nothing', (_name, overrides, words) => {
    const root = freshRoot();
    const write = (): unknown => writeConsultation(root, receipt(overrides));

    expect(write).toThrow(TypeError);
    expect(write).toThrow(`effort store: consultation${words}`);
    expect(write).toThrow('; nothing written');
    expect(existsSync(root)).toBe(false);
  });

  it('leaves a store that exists byte for byte as it was, and takes the receipt the refused ones start from', () => {
    const root = mintedRoot();
    const before = readFileSync(sqliteStorePath(root));

    expect(() => writeConsultation(root, receipt({ withheld: -1 }))).toThrow('.withheld is -1');
    expect(readFileSync(sqliteStorePath(root)).equals(before)).toBe(true);

    expect(writeConsultation(root, receipt()).appended).toBe(1);
  });

  it('refuses a store past this rafa', () => {
    const root = mintedRoot();
    plant(root, `PRAGMA user_version = ${String(SQLITE_SCHEMA_VERSION + 1)}`);

    expect(() => writeConsultation(root, receipt())).toThrow('schema version');
  });

  it('absorbs no conflict but the receipt\'s own: a taken origin pair throws', () => {
    const root = mintedRoot();
    writeConsultation(root, receipt());
    // The next row is seq 2, so a row already holding (store-a, 2) takes its pair.
    plant(root, 'UPDATE consultations SET origin_seq = 2');

    expect(() => writeConsultation(root, receipt({ questionHash: OTHER_HASH }))).toThrow('UNIQUE constraint failed');
    expect(storedRows(root)).toHaveLength(1);
  });
});

describe('writeConsultation', () => {
  it('stores a refused receipt naming hub.url, every column that has no answer empty', () => {
    const root = mintedRoot();

    const result = writeConsultation(root, refusedReceipt());

    expect(result).toEqual({ path: sqliteStorePath(root), appended: 1, skipped: 0 });
    expect(storedRows(root)).toEqual([{
      seq: 1,
      reader: 'recall',
      session_id: 'none',
      task_line: null,
      asked_at: ASKED,
      question_hash: HASH,
      scope: 'all',
      mode_asked: 'hybrid',
      mode_answered: null,
      build: null,
      degraded: null,
      hits: '[]',
      withheld: 0,
      flagged: 0,
      outcome: 'refused',
      refusal: NO_HUB,
      origin_store: 'store-a',
      origin_seq: 1,
    }]);
    expect(storedRows(root)[0]?.refusal).toContain('hub.url');
  });

  it('stores an empty receipt, with the build and the mode that found nothing', () => {
    const root = mintedRoot();
    const empty = receipt({ outcome: 'empty', hits: [], withheld: 0, flagged: 0 });

    expect(writeConsultation(root, empty).appended).toBe(1);

    expect(storedRows(root).map(({ outcome, refusal, hits, build }) => [outcome, refusal, hits, build]))
      .toEqual([['empty', null, '[]', 'local:20261229T095900']]);
    expect(readConsultations(root)).toEqual([empty]);
  });

  it('stores every column of an answered receipt, a hit as its four fields and nothing more', () => {
    const root = mintedRoot();
    // The quoted text, past the type and ahead of the fields: it may not reach the row.
    const quoted = { text: 'a private finding', ...HIT };

    writeConsultation(root, receipt({ hits: [quoted] }));

    expect(storedRows(root)).toEqual([{
      seq: 1,
      reader: 'door',
      session_id: 's-1',
      task_line: 'Add the module',
      asked_at: ASKED,
      question_hash: HASH,
      scope: 'project-1',
      mode_asked: 'hybrid',
      mode_answered: 'fts',
      build: 'local:20261229T095900',
      degraded: 'vector, rerank',
      hits: '[{"table":"findings","originStore":"store-b","originSeq":7,"matched":["fts","vector"]}]',
      withheld: 2,
      flagged: 1,
      outcome: 'answered',
      refusal: null,
      origin_store: 'store-a',
      origin_seq: 1,
    }]);
  });

  it('leaves one row for a replay, and says it added none', () => {
    const root = mintedRoot();
    writeConsultation(root, receipt());

    expect(writeConsultation(root, receipt())).toEqual({ path: sqliteStorePath(root), appended: 0, skipped: 1 });
    expect(storedRows(root)).toHaveLength(1);
  });

  it('leaves one row for a replay on a store with no origin, for a session and for none', () => {
    const root = freshRoot();
    for (const one of [receipt(), receipt(), refusedReceipt(), refusedReceipt()]) writeConsultation(root, one);

    expect(storedRows(root).map(({ session_id: session, origin_store: origin }) => [session, origin]))
      .toEqual([['s-1', null], ['none', null]]);
  });

  it('keeps the receipt stored first when a replay says otherwise', () => {
    const root = mintedRoot();
    writeConsultation(root, receipt());

    expect(writeConsultation(root, receipt({ withheld: 9, build: 'local:later' })).appended).toBe(0);
    expect(readConsultations(root)).toEqual([receipt()]);
  });

  it('leaves two rows for two questions asked at one instant', () => {
    const root = mintedRoot();

    writeConsultation(root, receipt());
    writeConsultation(root, receipt({ questionHash: OTHER_HASH }));

    expect(storedRows(root).map(({ question_hash: hash, origin_seq: seq }) => [hash, seq])).toEqual([[HASH, 1], [OTHER_HASH, 2]]);
  });

  it.each([
    ['reader', { reader: 'recall' }],
    ['session', { sessionId: 's-2' }],
    ['instant', { askedAt: '2026-12-29T10:00:00.001Z' }],
  ] as const)('leaves two rows for another %s', (_name, overrides) => {
    const root = mintedRoot();

    writeConsultation(root, receipt());
    writeConsultation(root, receipt(overrides));

    expect(storedRows(root)).toHaveLength(2);
  });

  it.each([
    ...CONSULTATION_READERS.map((reader) => [`reader ${reader}`, { reader }] as const),
    ...CONSULTATION_MODES.map((mode) => [`mode ${mode}`, { modeAsked: mode, modeAnswered: mode }] as const),
    ...CONSULTATION_OUTCOMES.map((outcome) => [
      `outcome ${outcome}`,
      { outcome, refusal: outcome === 'refused'
        ? NO_HUB
        : null },
    ] as const),
    ['a hit with no origin', { hits: [{ ...HIT, originStore: null, originSeq: null }] }],
  ] as const)('takes %s and answers it back', (_name, overrides) => {
    const root = mintedRoot();
    const one = receipt(overrides);

    writeConsultation(root, one);

    expect(readConsultations(root)).toEqual([one]);
  });
});

describe('readConsultations', () => {
  it('answers none over a store that does not exist, creating nothing', () => {
    const root = freshRoot();

    expect(readConsultations(root)).toEqual([]);
    expect(existsSync(root)).toBe(false);
  });

  it('answers null for the word stored when nobody was in a session', () => {
    const root = mintedRoot();
    writeConsultation(root, refusedReceipt());

    expect(storedRows(root).map(({ session_id: session }) => session)).toEqual([NO_SESSION]);
    expect(readConsultations(root)).toEqual([refusedReceipt()]);
  });

  it('orders by the time asked, then the origin pair, then seq', () => {
    const root = mintedRoot();
    const later = '2026-12-29T11:00:00.000Z';
    // Appended in the reverse of the order they are read in, and named by their hash.
    const appended: readonly (readonly [string, string, string | null, number | null])[] = [
      ['f', later, null, null],
      ['e', ASKED, 'store-b', 1],
      ['d', ASKED, 'store-a', 9],
      ['c', ASKED, 'store-a', 3],
      ['a', ASKED, null, null],
      ['b', ASKED, null, null],
    ];
    for (const [digit, askedAt, store, seq] of appended) {
      writeConsultation(root, receipt({ questionHash: digit.repeat(64), askedAt }));
      const pair = `origin_store = ${store === null
        ? 'NULL'
        : `'${store}'`}, origin_seq = ${String(seq ?? 'NULL')}`;
      plant(root, `UPDATE consultations SET ${pair} WHERE question_hash = '${digit.repeat(64)}'`);
    }

    expect(readConsultations(root).map(({ questionHash }) => questionHash[0])).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
