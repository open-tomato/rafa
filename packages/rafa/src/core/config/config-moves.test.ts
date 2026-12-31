/**
 * Tests for the reader of a record of moves (`config-moves.ts`): every
 * refusal, then what it accepts and keeps; and for the reader of the
 * version a project pins, `writtenFor`.
 *
 * The reader is driven directly, with no file, so a case names the raw
 * value it hands over. Each refusal case starts from {@link entry}, which
 * the first accepting case reads with no problem, so a refusal is the
 * changed field's and not the fixture's.
 */
import type { MoveEntry } from './config-moves.js';
import type { Reading, ValueAt } from './config-sections.js';

import { describe, expect, it } from 'bun:test';

import { MOVE_KEYS, MOVE_KINDS, MOVE_STAGES, moveEntries, writtenForVersion } from './config-moves.js';

/** Where every case reads its value. */
const AT: ValueAt = { label: 'F: moves', key: 'moves' };

/** What a refused `expires` is told to be. */
const MAJOR = 'a major version, X.0.0 with X of 1 or more';

/** A usable raw entry, with `change` laid over it. */
function entry(change: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    old: 'docs/old',
    new: 'docs/new',
    kind: 'path',
    validFrom: '0.1.0',
    validTo: '0.2.0',
    owner: 'markos',
    expires: '1.0.0',
    ...change,
  };
}

/** A usable raw entry with `field` left out. */
function entryWithout(field: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entry()).filter(([name]) => name !== field));
}

/** The reading of `raw` as a whole record. */
function read(raw: unknown): Reading<readonly MoveEntry[]> {
  return moveEntries(raw, AT);
}

/** The old names of the usable entries of `raw`. */
function keptNames(raw: unknown): readonly string[] | undefined {
  return read(raw).value?.map((move) => move.old);
}

describe('moveEntries, refusing an entry', () => {
  it.each(['old', 'new', 'kind', 'validFrom', 'validTo', 'owner', 'expires'])('refuses an entry with no %s', (field) => {
    const reading = read([entryWithout(field)]);

    expect(reading.problems).toEqual([`F: moves[0] cannot be used: moves[0].${field} is missing`]);
    expect(reading.value).toEqual([]);
  });

  it.each([
    ['old', 'a non-empty string'],
    ['new', 'a non-empty string'],
    ['kind', 'one of: path, config-key'],
    ['validFrom', 'a version such as 1.2.0'],
    ['validTo', 'a version such as 1.2.0'],
    ['owner', 'a non-empty string'],
    ['expires', MAJOR],
  ])('refuses an entry whose %s is empty, blank or null', (field, expected) => {
    for (const [value, found] of [['', '""'], ['  ', '"  "'], [null, 'null']] as const) {
      const reading = read([entry({ [field]: value })]);

      expect(reading.problems).toEqual([`F: moves[0] cannot be used: moves[0].${field} is ${found}, expected ${expected}`]);
      expect(reading.value).toEqual([]);
    }
  });

  it.each(['1.2.0', '1.0.1', '0.0.0', '1.0.0-rc.1', '1.0.0+build.1', '1.0', 'v1.0.0', 1])('refuses an expires of %p', (expires) => {
    const reading = read([entry({ expires })]);

    expect(reading.problems).toEqual([`F: moves[0] cannot be used: moves[0].expires is ${JSON.stringify(expires)}, expected ${MAJOR}`]);
    expect(reading.value).toEqual([]);
  });

  it('refuses an expires lower than validTo, and takes one equal to it', () => {
    expect(read([entry({ validTo: '1.2.0' })]).problems).toEqual([
      'F: moves[0] cannot be used: moves[0].expires is "1.0.0", expected a version not lower than validTo, "1.2.0"',
    ]);
    expect(read([entry({ validTo: '1.0.0' })]).problems).toEqual([]);
  });

  it.each(['validFrom', 'validTo'])('refuses a %s that does not parse as a version', (field) => {
    for (const value of ['0.2', 'v0.2.0', 'latest', 0.2]) {
      expect(read([entry({ [field]: value })]).problems).toEqual([
        `F: moves[0] cannot be used: moves[0].${field} is ${JSON.stringify(value)}, expected a version such as 1.2.0`,
      ]);
    }
  });

  it.each(['0.2.0', '0.10.0'])('refuses a validFrom of %s, not lower than a validTo of 0.2.0', (validFrom) => {
    const reading = read([entry({ validFrom })]);

    expect(reading.problems).toEqual([
      `F: moves[0] cannot be used: moves[0].validFrom is "${validFrom}", expected a version lower than validTo, "0.2.0"`,
    ]);
    expect(reading.value).toEqual([]);
  });

  it('orders the versions as semver does, not as text', () => {
    expect(read([entry({ validFrom: '0.9.0', validTo: '0.10.0' })]).problems).toEqual([]);
  });

  it.each(['folder', 'Path', 'toString'])('refuses the unknown kind %s', (kind) => {
    expect(read([entry({ kind })]).problems).toEqual([
      `F: moves[0] cannot be used: moves[0].kind is "${kind}", expected one of: path, config-key`,
    ]);
  });

  it.each(['error', '', true])('refuses the unknown stage %p', (stage) => {
    expect(read([entry({ stage })]).problems).toEqual([
      `F: moves[0] cannot be used: moves[0].stage is ${JSON.stringify(stage)}, expected one of: warn, refuse`,
    ]);
  });

  it('names every fault of one entry in one problem', () => {
    expect(read([entry({ owner: '', expires: '1.2.0', validFrom: '0.3.0' })]).problems).toEqual([
      `F: moves[0] cannot be used: moves[0].owner is "", expected a non-empty string; moves[0].expires is "1.2.0", expected ${MAJOR}; moves[0].validFrom is "0.3.0", expected a version lower than validTo, "0.2.0"`,
    ]);
  });

  it.each([
    ['a string', 'docs/old', '"docs/old"'],
    ['a list', [], 'a list'],
    ['null', null, 'null'],
  ])('refuses an entry that is %s', (_label, raw, found) => {
    expect(read([raw]).problems).toEqual([`F: moves[0] cannot be used: it is ${found}, expected a mapping`]);
  });

  it.each([
    ['a mapping', entry(), 'a mapping'],
    ['null', null, 'null'],
  ])('refuses a record that is %s, with no value', (_label, raw, found) => {
    expect(read(raw)).toEqual({
      value: undefined,
      problems: [`F: moves is ${found}, expected a list of moves`],
      extras: [],
    });
  });
});

describe('moveEntries, over two entries of one old name', () => {
  it('refuses the later of two whose intervals overlap, and names the earlier', () => {
    const reading = read([
      entry({ validFrom: '0.1.0', validTo: '0.3.0' }),
      entry({ validFrom: '0.2.0', validTo: '0.4.0', new: 'docs/newer' }),
    ]);

    expect(reading.problems).toEqual([
      'F: moves[1] cannot be used: moves[1].old is "docs/old", valid from 0.2.0 to 0.4.0, which overlaps moves[0], valid from 0.1.0 to 0.3.0',
    ]);
    expect(reading.value?.map((move) => move.new)).toEqual(['docs/new']);
  });

  it('refuses the overlap whichever entry comes first, and one interval inside another', () => {
    const wide = entry({ validFrom: '0.1.0', validTo: '0.9.0' });
    const inside = entry({ validFrom: '0.3.0', validTo: '0.4.0' });

    for (const pair of [[wide, inside], [inside, wide], [wide, wide]]) {
      const reading = read(pair);
      expect(reading.problems).toHaveLength(1);
      expect(reading.problems[0]).toStartWith('F: moves[1] cannot be used: moves[1].old is "docs/old"');
    }
  });

  it.each(['./name', 'name/', './name/', 'name//', 'a/../name'])('reads the path %s as name', (old) => {
    const reading = read([entry({ old: 'name' }), entry({ old })]);

    expect(reading.problems).toHaveLength(1);
    expect(reading.problems[0]).toStartWith(`F: moves[1] cannot be used: moves[1].old is "${old}"`);
  });

  it('keeps the old name as written, and tells .name from name', () => {
    expect(read([entry({ old: './name/' }), entry({ old: '.name' })]).problems).toEqual([]);
    expect(keptNames([entry({ old: './name/' }), entry({ old: '.name' })])).toEqual(['./name/', '.name']);
  });

  it('compares a config key as written', () => {
    const keys = [
      entry({ kind: 'config-key', old: 'name' }),
      entry({ kind: 'config-key', old: 'name/' }),
    ];

    expect(read(keys).problems).toEqual([]);
    expect(read([keys[0], keys[0]]).problems).toHaveLength(1);
  });

  it('takes one old name in two kinds over one interval', () => {
    expect(read([entry(), entry({ kind: 'config-key' })]).problems).toEqual([]);
  });

  it('takes two intervals that only touch, in either order', () => {
    const first = entry({ validFrom: '0.1.0', validTo: '0.2.0' });
    const second = entry({ validFrom: '0.2.0', validTo: '0.3.0' });

    for (const pair of [[first, second], [second, first]]) {
      const reading = read(pair);
      expect(reading.problems).toEqual([]);
      expect(reading.value).toHaveLength(2);
    }
  });

  it('holds no overlap against an entry it refused', () => {
    const reading = read([entry({ owner: '' }), entry()]);

    expect(reading.problems).toEqual(['F: moves[0] cannot be used: moves[0].owner is "", expected a non-empty string']);
    expect(reading.value).toHaveLength(1);
  });
});

describe('moveEntries, reading a usable entry', () => {
  it('answers each field as written, stage null, list and entry frozen', () => {
    const reading = read([entry()]);

    expect(reading).toEqual({
      value: [
        {
          old: 'docs/old',
          new: 'docs/new',
          kind: 'path',
          validFrom: '0.1.0',
          validTo: '0.2.0',
          owner: 'markos',
          expires: '1.0.0',
          stage: null,
        },
      ],
      problems: [],
      extras: [],
    });
    expect(Object.isFrozen(reading.value)).toBe(true);
    expect(Object.isFrozen(reading.value?.[0])).toBe(true);
  });

  it('reads an empty record as no entries', () => {
    expect(read([])).toEqual({ value: [], problems: [], extras: [] });
  });

  it('reads every kind and every stage, and a null stage as none', () => {
    for (const kind of MOVE_KINDS) expect(read([entry({ kind })]).value?.[0]?.kind).toBe(kind);
    for (const stage of MOVE_STAGES) expect(read([entry({ stage })]).value?.[0]?.stage).toBe(stage);
    expect(read([entry({ stage: null })]).value?.[0]?.stage).toBeNull();
  });

  it('names every key it reads in MOVE_KEYS, so a full entry leaves no extra', () => {
    const full = entry({ stage: 'warn' });

    expect(Object.keys(full)).toEqual([...MOVE_KEYS]);
    expect(read([full]).extras).toEqual([]);
  });

  it('keeps the good entries beside bad ones, with one problem per bad one', () => {
    const raw = [
      entry({ old: 'a' }),
      entry({ old: 'b', expires: '1.2.0' }),
      entry({ old: 'c' }),
      entry({ old: 'd', owner: '', kind: 'folder' }),
    ];

    expect(keptNames(raw)).toEqual(['a', 'c']);
    expect(read(raw).problems.map((problem) => problem.split(' cannot')[0])).toEqual(['F: moves[1]', 'F: moves[3]']);
  });

  it('retains an unknown key as an extra, on a usable entry and on a refused one', () => {
    const reading = read([entry({ reason: 'why' }), entry({ old: 'b', owner: '', Stage: 'warn' })]);

    expect(reading.value).toHaveLength(1);
    expect(reading.value?.[0]).not.toHaveProperty('reason');
    expect(reading.problems).toHaveLength(1);
    expect(reading.extras).toEqual([
      { key: 'moves[0].reason', value: 'why' },
      { key: 'moves[1].Stage', value: 'warn' },
    ]);
  });
});

describe('writtenForVersion', () => {
  const PIN: ValueAt = { label: 'F: writtenFor', key: 'writtenFor' };

  it.each(['0.62.1', '1.0.0-rc.1', '1.0.0+build.1'])('keeps the version %s as written', (version) => {
    expect(writtenForVersion(version, PIN)).toEqual({ value: version, problems: [], extras: [] });
  });

  it.each(['latest', '', 'v0.62.1', '0.62', '^0.62.1', 0.62, { version: '0.62.1' }, null])('refuses %p', (raw) => {
    const reading = writtenForVersion(raw, PIN);

    expect(reading.value).toBeUndefined();
    expect(reading.problems).toHaveLength(1);
    expect(reading.problems[0]).toStartWith('F: writtenFor is ');
    expect(reading.problems[0]).toEndWith(', expected a version such as 1.2.0');
  });
});
