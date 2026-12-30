import type { ProjectLockSection } from './lock.js';
import type { ConfigSection, ConfigSectionRegistry, RafaConfig } from '../core/config/index.js';

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import {
  ConfigSectionError,
  EMPTY_CONFIG_REGISTRY,
  registerConfigSections,
  resolveConfig,
  restoreConfigSections,
} from '../core/config/index.js';

import { canonicalJson, projectKeysDigest, projectLockSection, projectSectionDrift } from './lock-project.js';
import { parseProjectLock, ProjectLockError, withLockSection } from './lock.js';

/** The digest of an empty `keys`: what `printf '{}' | sha256sum` prints. */
const EMPTY_DIGEST = 'sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a';

/** One setting a test registers: its file key, its default, and whether a hub reads it. */
interface Planted {
  readonly key: string;
  readonly value: unknown;
  readonly hubReads?: true;
}

/** Registers `planted`, by setting name, as the only settings, and answers what they resolve to. */
function resolved(planted: Readonly<Record<string, Planted>>): Readonly<RafaConfig> {
  const entries = Object.entries(planted);
  const read = (raw: unknown): object => ({ value: raw, problems: [], extras: [] });
  const section = {
    package: 'planted',
    settings: Object.fromEntries(entries.map(([name, { key, hubReads }]) => [name, { key, read, cli: false, hubReads }])),
    defaults: Object.fromEntries(entries.map(([name, { value }]) => [name, value])),
  } as ConfigSection;
  restoreConfigSections(EMPTY_CONFIG_REGISTRY);
  registerConfigSections([section]);
  return resolveConfig().config;
}

/** The section of `keys`, each value registered as a marked setting. */
function sectionOf(keys: Readonly<Record<string, unknown>>): ProjectLockSection {
  return projectLockSection(resolved(Object.fromEntries(
    Object.entries(keys).map(([key, value], index) => [`planted${String(index)}`, { key, value, hubReads: true }]),
  )));
}

let saved: ConfigSectionRegistry;

beforeEach(() => {
  saved = registerConfigSections([]);
});

afterEach(() => {
  restoreConfigSections(saved);
});

describe('canonicalJson', () => {
  it('sorts the names of every mapping, writes no space and keeps a list in order', () => {
    expect(canonicalJson({ b: [{ d: 1, c: 'x y' }, 2], a: null, B: true }))
      .toBe('{"B":true,"a":null,"b":[{"c":"x y","d":1},2]}');
  });

  it('sorts names that read as numbers as text', () => {
    expect(canonicalJson({ 2: 'b', 10: 'a' })).toBe('{"10":"a","2":"b"}');
  });

  it('writes a Map as the mapping it stands for', () => {
    expect(canonicalJson(new Map<string, unknown>([['b', new Map([['c', 1]])], ['a', false]])))
      .toBe('{"a":false,"b":{"c":1}}');
  });

  it.each([
    ['a function', { on: () => 'hidden' }, 'the value.on: it is function'],
    ['an undefined', [undefined], 'the value[0]: it is undefined'],
    ['a hole in a list', new Array(1), 'the value[0]: it is undefined'],
    ['a number that is not finite', Number.NaN, 'the value: it is a number that is not finite'],
    ['an instance of a class', { at: new Date(0) }, 'the value.at: it is an instance of a class'],
    ['a Map with a key that is no string', new Map([[1, 'a']]), 'the value: it is a map with a key that is number'],
  ])('refuses %s, naming where it is', (_, value, problem) => {
    expect(() => canonicalJson(value)).toThrow(ProjectLockError);
    expect(() => canonicalJson(value)).toThrow(`rafa.lock cannot hold ${problem}, and a lock holds pure data`);
  });
});

describe('projectLockSection', () => {
  it('holds an empty keys to a fixed digest', () => {
    expect(projectKeysDigest({})).toBe(EMPTY_DIGEST);
    expect(projectLockSection(resolved({ plain: { key: 'plain.key', value: 'kept out' } })))
      .toEqual({ digest: EMPTY_DIGEST, keys: {} });
  });

  it('takes the marked settings alone, by their dotted keys, sorted', () => {
    const section = projectLockSection(resolved({
      alpha: { key: 'z.last', value: 3, hubReads: true },
      beta: { key: 'm.unmarked', value: 'no' },
      gamma: { key: 'a.b.first', value: 'yes', hubReads: true },
    }));
    expect(section.keys).toEqual({ 'a.b.first': 'yes', 'z.last': 3 });
    expect(Object.keys(section.keys)).toEqual(['a.b.first', 'z.last']);
  });

  it('keeps a mapping whole under its setting\'s key, a Map as a mapping with its names sorted', () => {
    const { keys } = sectionOf({ 'b.map': new Map<string, unknown>([['z', { c: 'x', b: true }], ['a', null]]) });
    expect(JSON.stringify(keys)).toBe('{"b.map":{"a":null,"z":{"b":true,"c":"x"}}}');
  });

  it('digests the canonical JSON of the keys', () => {
    // printf '{"a.list":[2,1],"b.map":{"a":null,"z":{"b":true,"c":"x"}}}' | sha256sum
    expect(sectionOf({ 'b.map': { z: { c: 'x', b: true }, a: null }, 'a.list': [2, 1] }).digest)
      .toBe('sha256:ee3da6e5c7d554211a41d2ea129c786604de319bd66c33e569a6c034c2a1de4f');
  });

  it('answers the same section whatever order settings and names come in, and another for another value', () => {
    const section = sectionOf({ 'a.one': { x: 1, y: 2 }, 'b.two': [1, 2] });
    expect(JSON.stringify(sectionOf({ 'b.two': [1, 2], 'a.one': { y: 2, x: 1 } }))).toBe(JSON.stringify(section));
    expect(sectionOf({ 'a.one': { x: 1, y: 2 }, 'b.two': [2, 1] }).digest).not.toBe(section.digest);
  });

  it('refuses a marked setting that holds a function, naming its key', () => {
    expect(() => sectionOf({ 'hooks.on': [() => 'hidden'] })).toThrow('rafa.lock cannot hold hooks.on[0]: it is function');
  });

  it('refuses to answer an empty section when no setting is registered at all', () => {
    const config = resolved({ alpha: { key: 'a', value: 1, hubReads: true } });
    restoreConfigSections(EMPTY_CONFIG_REGISTRY);
    expect(() => projectLockSection(config)).toThrow(ConfigSectionError);
  });

  it('gives a section the lock takes and reads back with nothing differing', () => {
    const section = sectionOf({ 'b.map': new Map([['z', 1], ['a', 2]]), 'a.zero': -0, 'c.text': 'é "x"' });
    const read = parseProjectLock(withLockSection(null, 'project', section)).project;
    expect(read).not.toBeNull();
    expect(projectSectionDrift(section, read)).toBeNull();
  });
});

describe('projectSectionDrift', () => {
  it('names the keys that changed, that the lock lacks and that it alone holds, sorted', () => {
    const locked = sectionOf({ 'c.gone': 1, 'b.changed': { on: true }, 'd.same': [1] });
    const current = sectionOf({ 'd.same': [1], 'b.changed': { on: false }, 'a.new': null });
    expect(projectSectionDrift(current, locked)).toEqual({ keys: ['a.new', 'b.changed', 'c.gone'] });
  });

  it('answers null for equal sections, the names of a mapping in another order included', () => {
    const current = sectionOf({ 'a.map': { x: 1, y: 2 } });
    expect(projectSectionDrift(current, { digest: current.digest, keys: { 'a.map': { y: 2, x: 1 } } })).toBeNull();
  });

  it('differs from a lock with no project section, an empty section included', () => {
    expect(projectSectionDrift(sectionOf({ 'a.one': 1 }), null)).toEqual({ keys: ['a.one'] });
    expect(projectSectionDrift({ digest: EMPTY_DIGEST, keys: {} }, null)).toEqual({ keys: [] });
  });

  it('catches a lock whose keys were edited under the old digest, and one whose digest alone was', () => {
    const current = sectionOf({ 'a.one': 1 });
    expect(projectSectionDrift(current, { ...current, keys: { 'a.one': 2 } })).toEqual({ keys: ['a.one'] });
    expect(projectSectionDrift(current, { ...current, digest: EMPTY_DIGEST })).toEqual({ keys: [] });
  });

  it('reads a key named after an object\'s own method as a key', () => {
    const current = sectionOf({ 'a.one': 1 });
    expect(projectSectionDrift(current, { ...current, keys: { ...current.keys, toString: 'x' } })).toEqual({ keys: ['toString'] });
  });
});
