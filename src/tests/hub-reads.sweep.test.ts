/**
 * The hub-reads sweep: every registered setting marked `hubReads: true`
 * (`SettingSpec`, `packages/rafa/src/core/config/config-schema.ts`) has a
 * value that is pure data, no function and nothing holding one.
 *
 * Two readings stand for the value a setting can hold. Its default is
 * searched as it stands, and its reader is handed a function, bare and
 * inside each shape a config file can hold: a reader that answers a value
 * still holding the function would let a config module set one. Pure data is
 * what JSON spells (null, a boolean, a string, a finite number, a list, a
 * plain mapping) and a `Map` from strings to it, the shape a `map: true`
 * setting resolves to.
 *
 * A setting without the mark is not read, and a sweep over no marked
 * setting passes with nothing checked, so the planted settings below prove
 * the sweep over the same registry the real ones are registered with.
 */
import type { ConfigSection, ConfigSetting, SettingSpec } from '@open-tomato/rafa/core/config';

import { describe, expect, it, setDefaultTimeout } from 'bun:test';

import {
  activeDefaults,
  activeSettings,
  EMPTY_CONFIG_REGISTRY,
  registerConfigSections,
  restoreConfigSections,
} from '@open-tomato/rafa/core/config';

import { SETTING_NAMES, SETTINGS } from '../config-registry.js';

import { SWEEP_TIMEOUT } from './sweep-timeout.js';

setDefaultTimeout(SWEEP_TIMEOUT);

/** The function each reader is offered. */
function probe(): string {
  return 'probe';
}

/** True for a mapping with no class of its own. */
function isPlainMapping(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Where `value` holds something that is no pure data, one line each, `at` naming the value. */
function impuritiesOf(value: unknown, at: string): string[] {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return [];
  if (typeof value === 'number' && Number.isFinite(value)) return [];
  if (typeof value !== 'object') return [`${at} is ${typeof value}`];
  if (Array.isArray(value)) return value.flatMap((item, index) => impuritiesOf(item, `${at}[${index}]`));
  if (value instanceof Map) {
    return [...value].flatMap(([key, item]) => [
      ...typeof key === 'string'
        ? []
        : [`${at} has a key that is ${typeof key}`],
      ...impuritiesOf(item, `${at}.${String(key)}`),
    ]);
  }
  if (!isPlainMapping(value)) return [`${at} is an instance of a class`];
  return Reflect.ownKeys(value).flatMap((key) => typeof key === 'string'
    ? impuritiesOf(value[key], `${at}.${key}`)
    : [`${at} has a key that is ${typeof key}`]);
}

/** The probe bare, and inside each shape `spec`'s reader could read. */
function probesFor(spec: SettingSpec<ConfigSetting>): unknown[] {
  const mappings = ['probe', ...spec.itemKeys ?? []].map((key) => ({ [key]: probe }));
  return [probe, [probe], ...mappings, ...mappings.map((mapping) => [mapping])];
}

/** Every way a marked setting of the active registry breaks the rule, one line each. */
function hubReadsProblems(): string[] {
  const defaults: Readonly<Record<string, unknown>> = { ...activeDefaults() };
  const specs = Object.entries(activeSettings()) as [ConfigSetting, SettingSpec<ConfigSetting>][];
  return specs.filter(([, spec]) => spec.hubReads === true).flatMap(([name, spec]) => {
    const at = { label: spec.key, key: spec.key };
    const read = probesFor(spec).map((raw): unknown => spec.read(raw, at).value)
      .filter((value) => value !== undefined);
    return [
      ...impuritiesOf(defaults[name], `the default of ${spec.key}`),
      ...new Set(read.flatMap((value) => impuritiesOf(value, `a value read for ${spec.key}`))),
    ];
  });
}

/** One planted setting: its spec and its default. */
interface Planted {
  readonly spec: object;
  readonly value: unknown;
}

/** The problems found with `planted` registered as the only settings. */
function problemsWith(planted: Readonly<Record<string, Planted>>): string[] {
  const entries = Object.entries(planted);
  const section = {
    package: 'planted',
    settings: Object.fromEntries(entries.map(([name, { spec }]) => [name, spec])),
    defaults: Object.fromEntries(entries.map(([name, { value }]) => [name, value])),
  } as ConfigSection;
  const saved = registerConfigSections([]);
  try {
    restoreConfigSections(EMPTY_CONFIG_REGISTRY);
    registerConfigSections([section]);
    return hubReadsProblems();
  }
  finally {
    restoreConfigSections(saved);
  }
}

/** A reader that refuses every value, so the default alone is judged. */
const refuse = (): object => ({ value: undefined, problems: ['refused'], extras: [] });

/** A reader that answers whatever it is handed, a function included. */
const takeAnything = (raw: unknown): object => ({ value: raw, problems: [], extras: [] });

/** The problems of one planted setting marked `hubReads`, `value` its default. */
function markedWith(value: unknown, read: unknown = refuse): string[] {
  return problemsWith({ planted: { spec: { key: 'planted.key', read, cli: false, hubReads: true }, value } });
}

describe('settings marked hubReads', () => {
  it('reads every registered setting', () => {
    expect(Object.keys(activeSettings())).toEqual(expect.arrayContaining([...SETTING_NAMES]));
  });

  it('hold pure data in every registered setting that carries the mark', () => {
    expect(hubReadsProblems()).toEqual([]);
  });
});

describe('the hubReads sweep over planted settings', () => {
  it('names a default that is a function', () => {
    expect(markedWith(probe)).toEqual(['the default of planted.key is function']);
  });

  it('names a function held in a list, a mapping or a map, by its path', () => {
    expect(markedWith([1, { on: probe }])).toEqual(['the default of planted.key[1].on is function']);
    expect(markedWith(new Map([['a', [probe]]]))).toEqual(['the default of planted.key.a[0] is function']);
  });

  it('names a value JSON cannot spell', () => {
    expect(markedWith(new Date(0))).toEqual(['the default of planted.key is an instance of a class']);
    expect(markedWith(Number.NaN)).toEqual(['the default of planted.key is number']);
    expect(markedWith({ a: undefined })).toEqual(['the default of planted.key.a is undefined']);
    expect(markedWith({ [Symbol('s')]: 1 })).toEqual(['the default of planted.key has a key that is symbol']);
    expect(markedWith(new Map([[1, 'a']]))).toEqual(['the default of planted.key has a key that is number']);
  });

  it('names a reader that lets a function through behind a pure default', () => {
    expect(markedWith(null, takeAnything)).toEqual([
      'a value read for planted.key is function',
      'a value read for planted.key[0] is function',
      'a value read for planted.key.probe is function',
      'a value read for planted.key[0].probe is function',
    ]);
  });

  it('offers the function under each item key of a list of mappings', () => {
    const read = (raw: unknown): object => Array.isArray(raw) && Object.hasOwn(raw[0] as object, 'run')
      ? takeAnything(raw)
      : refuse();
    const spec = { key: 'planted.key', read, cli: false, itemKeys: ['run'], hubReads: true };
    expect(problemsWith({ planted: { spec, value: [] } })).toEqual(['a value read for planted.key[0].run is function']);
  });

  it('passes marked settings that hold pure data, rafa\'s own readers among them', () => {
    expect(markedWith({ a: [1, 'b', true, null], c: new Map([['d', {}]]) })).toEqual([]);
    expect(problemsWith({
      hubUrl: { spec: { ...SETTINGS.hubUrl, hubReads: true }, value: 'https://hub.example' },
      routing: { spec: { ...SETTINGS.routing, hubReads: true }, value: new Map([['bug', false]]) },
    })).toEqual([]);
  });

  it('leaves a setting without the mark alone', () => {
    const spec = { key: 'planted.key', read: takeAnything, cli: false };
    expect(problemsWith({ planted: { spec, value: probe } })).toEqual([]);
  });

  it('puts the registry back', () => {
    const before = activeSettings();
    markedWith(probe);
    expect(activeSettings()).toBe(before);
  });
});
