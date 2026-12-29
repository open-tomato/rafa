/**
 * A build's name: the refusals first, then the name made and read back,
 * the stamp that is always later than the newest one, the short hash and
 * the digest of the table specs. No clock is read: each case hands the
 * time over.
 */
import type { EmbeddingRecord } from './embedding-record.js';
import type { IndexTableSpec } from './rebuild.js';

import { describe, expect, it } from 'bun:test';

import {
  buildName,
  BuildNameRefusal,
  NO_VECTORS,
  readBuildName,
  shortHash,
  SHORT_HASH_LENGTH,
  specsDigest,
  stampAfter,
} from './build-name.js';

const STAMP = '20261229T094530123Z';
const NOW = new Date('2026-12-29T09:45:30.123Z');
const RECORD: EmbeddingRecord = Object.freeze({ model: 'nomic', hash: 'sha256:0123456789abcdef', dimension: 3, precision: 'half' });

const FINDINGS: IndexTableSpec = Object.freeze({
  name: 'findings',
  columns: Object.freeze(['trigger', 'what']),
  kind: 'finding',
  dateColumn: 'found_at',
});
const BUGS: IndexTableSpec = Object.freeze({
  name: 'out_of_scope_bugs',
  columns: Object.freeze(['what']),
  kind: 'bug',
  dateColumn: 'seen_at',
  skip: Object.freeze({ column: 'security', value: 1 }),
});

describe('readBuildName, refusing', () => {
  it.each([
    ['a path separator in front', `../${STAMP}-12-fts`],
    ['a path separator inside', `${STAMP}-12-fts/x`],
    ['a path separator in the last part', `${STAMP}-12-a/b`],
    ['a backslash', `${STAMP}-12-a\\b`],
    ['a missing stamp', '12-fts'],
    ['an empty stamp', '-12-fts'],
    ['missing rows', `${STAMP}-fts`],
    ['empty rows', `${STAMP}--fts`],
    ['a missing last part', `${STAMP}-12`],
    ['an empty last part', `${STAMP}-12-`],
    ['a fourth part', `${STAMP}-12-fts-1`],
    ['no text', ''],
    ['a space in front', ` ${STAMP}-12-fts`],
    ['a newline behind', `${STAMP}-12-fts\n`],
    ['an upper-case last part', `${STAMP}-12-FTS`],
    ['a last part past the short hash', `${STAMP}-12-${'a'.repeat(SHORT_HASH_LENGTH + 1)}`],
    ['rows with a leading zero', `${STAMP}-012-fts`],
    ['rows below zero', `${STAMP}--1-fts`],
    ['rows past what a number holds exactly', `${STAMP}-9007199254740993-fts`],
    ['a stamp with no milliseconds', '20261229T094530Z-12-fts'],
    ['a stamp of no month', '20261329T094530123Z-12-fts'],
    ['a stamp of no day', '20260230T094530123Z-12-fts'],
  ])('refuses %s', (_, text) => {
    expect(() => readBuildName(text)).toThrow(BuildNameRefusal);
    expect(() => readBuildName(text)).toThrow(`${JSON.stringify(text)} is no build name`);
  });
});

describe('shortHash', () => {
  it.each(['', '---', 'sha256:', 'sha256:--/', 'é'])('refuses %j, which holds no letter or digit', (hash) => {
    expect(() => shortHash(hash)).toThrow(BuildNameRefusal);
    expect(() => shortHash(hash)).toThrow(`${JSON.stringify(hash)} holds no letter or digit`);
  });

  it.each(['fts', 'sha256:FTS'])('refuses %j, which would name a build with vectors as one without', (hash) => {
    expect(() => shortHash(hash)).toThrow(BuildNameRefusal);
  });

  it('answers the first 12 letters and digits, lower-cased, a leading sha256: left out', () => {
    expect([
      shortHash('sha256:0123456789abcdef'),
      shortHash('ABCDEF0123456789'),
      shortHash('../a-b_c/d'),
      shortHash('sha256-aaaa'),
      shortHash('ftsx'),
    ]).toEqual(['0123456789ab', 'abcdef012345', 'abcd', 'sha256aaaa', 'ftsx']);
  });
});

describe('buildName', () => {
  it.each(['', 'today', '20261329T094530123Z', '../20261229T094530123Z', '2026-12-29T09:45:30.123Z'])('refuses the stamp %j', (stamp) => {
    expect(() => buildName(stamp, 1, null)).toThrow(BuildNameRefusal);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])('refuses %p rows', (rows) => {
    expect(() => buildName(STAMP, rows, null)).toThrow(BuildNameRefusal);
  });

  it('refuses a record whose hash holds no letter or digit', () => {
    expect(() => buildName(STAMP, 1, { ...RECORD, hash: '--' })).toThrow('holds no letter or digit');
  });

  it('ends in fts with no record and in the short hash with one', () => {
    expect(buildName(STAMP, 0, null)).toBe(`${STAMP}-0-fts`);
    expect(buildName(STAMP, 8621, RECORD)).toBe(`${STAMP}-8621-0123456789ab`);
  });

  it('is read back into its parts', () => {
    expect(readBuildName(buildName(STAMP, 0, null))).toEqual({ stamp: STAMP, rows: 0, embedded: NO_VECTORS });
    expect(readBuildName(buildName(STAMP, 8621, RECORD))).toEqual({ stamp: STAMP, rows: 8621, embedded: shortHash(RECORD.hash) });
  });
});

describe('stampAfter', () => {
  it('refuses a newest stamp that is no stamp, and a clock that tells no time a stamp can hold', () => {
    expect(() => stampAfter(NOW, 'yesterday')).toThrow(BuildNameRefusal);
    expect(() => stampAfter(new Date(Number.NaN), null)).toThrow(BuildNameRefusal);
    expect(() => stampAfter(new Date(Date.UTC(10_000, 0, 1)), null)).toThrow(BuildNameRefusal);
    expect(() => stampAfter(NOW, '99991231T235959999Z')).toThrow(BuildNameRefusal);
  });

  it('answers the clock with no newest stamp and past an earlier one', () => {
    expect(stampAfter(NOW, null)).toBe(STAMP);
    expect(stampAfter(NOW, '20261229T094530122Z')).toBe(STAMP);
  });

  it('answers one millisecond past the newest stamp when the clock is not later', () => {
    expect(stampAfter(NOW, STAMP)).toBe('20261229T094530124Z');
    expect(stampAfter(NOW, '20261231T235959999Z')).toBe('20270101T000000000Z');
  });

  it('gives a fixed clock stamps whose text order is the order they were made in', () => {
    const made = Array.from({ length: 5 }).reduce<readonly string[]>((stamps) => [...stamps, stampAfter(NOW, stamps.at(-1) ?? null)], []);

    expect(new Set(made).size).toBe(5);
    expect([...made].sort()).toEqual([...made]);
  });
});

describe('specsDigest', () => {
  const base = specsDigest([FINDINGS, BUGS]);

  it.each<[string, readonly IndexTableSpec[]]>([
    ['a table name', [{ ...FINDINGS, name: 'changes' }, BUGS]],
    ['a column', [{ ...FINDINGS, columns: ['trigger', 'cause'] }, BUGS]],
    ['a column more', [{ ...FINDINGS, columns: ['trigger', 'what', 'cause'] }, BUGS]],
    ['the order of the columns', [{ ...FINDINGS, columns: ['what', 'trigger'] }, BUGS]],
    ['two columns joined into one name', [{ ...FINDINGS, columns: ['trigger,what'] }, BUGS]],
    ['the order of the tables', [BUGS, FINDINGS]],
    ['a table less', [FINDINGS]],
    ['a kind', [{ ...FINDINGS, kind: 'lesson' }, BUGS]],
    ['a date column', [{ ...FINDINGS, dateColumn: 'seen_at' }, BUGS]],
    ['a skip rule gained', [{ ...FINDINGS, skip: { column: 'security', value: 1 } }, BUGS]],
    ['a skip rule lost', [FINDINGS, { ...BUGS, skip: undefined }]],
    ['a skip column', [FINDINGS, { ...BUGS, skip: { column: 'hidden', value: 1 } }]],
    ['a skip value', [FINDINGS, { ...BUGS, skip: { column: 'security', value: 0 } }]],
    ['the type of a skip value', [FINDINGS, { ...BUGS, skip: { column: 'security', value: '1' } }]],
  ])('changes with %s', (_, specs) => {
    expect(specsDigest(specs)).not.toBe(base);
  });

  it('is the same sha256 for equal specs, whatever order their keys were written in', () => {
    const rewritten: IndexTableSpec = { dateColumn: 'found_at', kind: 'finding', columns: ['trigger', 'what'], name: 'findings' };

    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(specsDigest([rewritten, { ...BUGS, skip: { value: 1, column: 'security' } }])).toBe(base);
  });

  it('answers the digest pinned here, since a build keeps it and a later release compares it', () => {
    const canonical = '[["findings",["trigger","what"],"finding","found_at",null],["out_of_scope_bugs",["what"],"bug","seen_at",["security",1]]]';

    const hashed = new Bun.CryptoHasher('sha256').update(canonical);

    expect(base).toBe(hashed.digest('hex'));
  });
});
