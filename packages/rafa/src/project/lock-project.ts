/**
 * The `project` section of `rafa.lock` (`lock.ts`), built from a resolved
 * config: the settings a hub reads, so that a hub never has to run a
 * project's config (#1493).
 *
 * ## The keys
 *
 * A setting is in the section when its `SettingSpec` carries
 * `hubReads: true`. It is one entry, spelled with the dotted key a config
 * file spells it with, and its value is kept whole: a setting that holds a
 * mapping is one entry holding that mapping, never one entry per name in
 * it. A `Map`, what a `map: true` setting resolves to, is written as the
 * mapping it stands for, since `JSON.stringify` would write it as `{}`.
 *
 * The section depends on the values alone: neither the order the settings
 * were registered in nor the order a file spells a mapping in changes it.
 *
 * ## The digest
 *
 * `sha256:` and the hex digest of the canonical JSON of `keys`
 * ({@link canonicalJson}), so a reformatted lock keeps its digest.
 *
 * ## The comparison
 *
 * {@link projectSectionDrift} compares the values and never trusts the
 * digest a lock holds: a lock edited by hand is caught with its digest
 * left as it was, and with its keys left as they were.
 *
 * This file reads the config's registry, which `lock.ts` must not.
 */
import type { ProjectLockSection } from './lock.js';
import type { ConfigSetting, RafaConfig } from '../core/config/index.js';

import { createHash } from 'node:crypto';

import { registeredSettings } from '../core/config/index.js';

import { LOCK_FILE, ProjectLockError } from './lock.js';

/** How a lock's `project` section differs from the one the config gives. */
export interface ProjectSectionDrift {
  /**
   * The dotted keys whose value differs, or that one side alone holds,
   * sorted. Empty when the lock holds no `project` section and no setting
   * is marked, or when the digest is all that differs.
   */
  readonly keys: readonly string[];
}

/** The order of two names by UTF-16 code unit, the same in every locale. */
function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0;
  return left < right
    ? -1
    : 1;
}

/** The refusal of a value JSON cannot hold; it names where the value is and its type, never the value. */
function refuseValue(at: string, what: string): never {
  throw new ProjectLockError(`${LOCK_FILE} cannot hold ${at}: it is ${what}, and a lock holds pure data`);
}

/** The names and values of a mapping or a `Map`, or a refusal of anything else. */
function entriesOf(value: object, at: string): readonly (readonly [string, unknown])[] {
  if (value instanceof Map) {
    return [...value as Map<unknown, unknown>].map(([name, item]) => typeof name === 'string'
      ? [name, item] as const
      : refuseValue(at, `a map with a key that is ${typeof name}`));
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) refuseValue(at, 'an instance of a class');
  return Object.entries(value);
}

/**
 * `value` as canonical JSON: no space, and the names of every mapping
 * sorted by UTF-16 code unit at every depth. A list keeps its order.
 *
 * @param value - Pure data; a `Map` with string keys is read as a mapping.
 * @param at - What a refusal calls the value.
 * @throws ProjectLockError for a value JSON cannot hold, a function, an
 * `undefined` and a number that is not finite among them, where
 * `JSON.stringify` would leave it out or write `null`.
 */
export function canonicalJson(value: unknown, at = 'the value'): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? JSON.stringify(value)
      : refuseValue(at, 'a number that is not finite');
  }
  if (typeof value !== 'object') return refuseValue(at, typeof value);
  if (Array.isArray(value)) {
    return `[${Array.from(value, (item: unknown, index) => canonicalJson(item, `${at}[${String(index)}]`)).join(',')}]`;
  }
  const members = [...entriesOf(value, at)]
    .sort(([left], [right]) => byCodeUnit(left, right))
    .map(([name, item]) => `${JSON.stringify(name)}:${canonicalJson(item, `${at}.${name}`)}`);
  return `{${members.join(',')}}`;
}

/** The digest of a `project` section's `keys`: `sha256:` and 64 hex digits. */
export function projectKeysDigest(keys: ProjectLockSection['keys']): string {
  return `sha256:${createHash('sha256').update(canonicalJson(keys, 'the project keys'), 'utf8')
    .digest('hex')}`;
}

/**
 * The `project` section `config` gives, read off the registered settings;
 * see the module note. With no setting marked, `keys` is empty.
 *
 * @param config - The resolved values, `ResolvedConfig.config`.
 * @throws ProjectLockError, naming the key, for a marked setting whose
 * value is no pure data.
 * @throws ConfigSectionError when no config section is registered, which
 * would otherwise read as a project with no setting marked.
 */
export function projectLockSection(config: Readonly<RafaConfig>): ProjectLockSection {
  const settings = registeredSettings();
  const entries = (Object.keys(settings) as ConfigSetting[])
    .filter((setting) => settings[setting].hubReads === true)
    .map((setting): [string, unknown] => {
      const { key } = settings[setting];
      return [key, JSON.parse(canonicalJson(config[setting], key))];
    })
    .sort(([left], [right]) => byCodeUnit(left, right));
  const keys = Object.fromEntries(entries);
  return { digest: projectKeysDigest(keys), keys };
}

/** One key's value as canonical JSON, or null when `section` does not hold the key. */
function heldAs(section: ProjectLockSection | null, key: string): string | null {
  return section !== null && Object.hasOwn(section.keys, key)
    ? canonicalJson(section.keys[key], key)
    : null;
}

/**
 * How `locked` differs from `current`, or null when it does not.
 *
 * @param current - What the config gives now ({@link projectLockSection}).
 * @param locked - The lock's `project` section, or null when it holds none,
 * which differs from every section, an empty one included.
 */
export function projectSectionDrift(
  current: ProjectLockSection,
  locked: ProjectLockSection | null,
): ProjectSectionDrift | null {
  const held = new Set([...Object.keys(current.keys), ...Object.keys(locked?.keys ?? {})]);
  const keys = [...held].filter((key) => heldAs(current, key) !== heldAs(locked, key)).sort(byCodeUnit);
  return keys.length === 0 && locked?.digest === current.digest
    ? null
    : { keys };
}
