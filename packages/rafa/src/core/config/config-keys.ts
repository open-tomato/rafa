/**
 * Sorting a parsed config document's keys, for `config.ts`: each key
 * that names a setting, each that names none, each section that holds
 * no mapping, and each deprecated key; and the refusals that keep a
 * setting of the untracked files alone out of a tracked file, and every
 * other setting out of the project's private file. Split from `config.ts` when the
 * deprecated keys came, to keep that module under the 800-line cap of
 * `context/source.md`; moving a name between the two is a refactor.
 *
 * ## Deprecated keys
 *
 * A setting whose key moved names the old spelling as its spec's
 * `deprecatedKey`: `trust.authors` moved from `board.trustedAuthors`.
 * A file giving the old key alone is read as though it gave the new
 * one, the same value through the same reader, and the resolution
 * carries one warning per such file naming both keys, the new one as
 * the rename to make. A file giving both is refused naming both, by
 * the rule that refuses one setting given twice: letting either win
 * would be a silent choice. The rule is per file, as that one is: a
 * project file giving `trust.authors` over a user file still giving
 * `board.trustedAuthors` ranks as any two files do, the user file
 * warned about. A refusal or a warning names the deprecated key as the
 * file spells it, dotted, and so does a value its reader refuses.
 *
 * ## Settings of the untracked files alone
 *
 * A setting whose spec sets `userScopeOnly` is read from the files no
 * repository tracks: the project's PRIVATE file,
 * `.rafa/config.local.yaml`, and the user scope's two files,
 * `~/.rafa/config.yaml` and `~/.rafa/rafa.config.ts`. Two are:
 * `trust.linkHosts.private`, whose hosts must never sit in a tracked
 * file, and `device.name`, which names one machine and would name every
 * clone's from a tracked one. The private file is kept gitignored under every `tracking` flag
 * (`src/project/gitignore.ts`), `tracking.all` included. The project's
 * two other files, its `.rafa/config.yaml` and its `rafa.config.ts`, are
 * both refused for the setting, since either may be committed:
 * `tracking.all` leaves the first unignored, and nothing ignores the
 * second. The refusal names the key and the file, and says where the
 * key is read from. It is a refusal and not a value left unread, so a
 * host the person meant to trust, or a name they gave, is never dropped
 * in silence.
 * {@link userScopeOnlyProblems} answers it for one file;
 * `resolveConfig` (`config.ts`) asks it of each of those two files,
 * since a file is read with no word of the scope it sits in. A key
 * giving no value (`private:` alone) says nothing, as everywhere, and is
 * not refused.
 *
 * The private file holds those settings and no other:
 * {@link privateFileProblems} refuses every other setting it gives,
 * naming the key and the file. Read as a whole layer, it would be a
 * second untracked `.rafa/config.yaml` whose keys outrank the tracked
 * one's in silence, so a project's settings would differ between two
 * clones with no file in the repository saying why. A key naming no
 * setting is warned about there as in any file.
 */
import type { ConfigSetting } from './config-schema.js';
import type { ConfigExtra, Mapping } from './config-sections.js';
import type { DeprecatedKey } from './section.js';

import { describeValue, isMapping } from './config-sections.js';
import { CONFIG_FILE, PRIVATE_CONFIG_FILE } from './core-section.js';
import {
  activeDeprecatedKeys,
  activeSectionPaths,
  activeSettingByKey,
  activeSettings,
} from './section.js';

/**
 * Every key in `mapping` as a dotted path, descending into each
 * section that holds a mapping. A section holding anything else is
 * yielded as itself, for the caller to judge.
 */
function* entriesOf(mapping: Mapping, prefix: string, sectionPaths: ReadonlySet<string>): Generator<ConfigExtra> {
  for (const [name, value] of Object.entries(mapping)) {
    const key = prefix === ''
      ? name
      : `${prefix}.${name}`;
    if (sectionPaths.has(key) && isMapping(value)) yield* entriesOf(value, key, sectionPaths);
    else yield { key, value };
  }
}

/** `trust.authors` → `['trust']`; `a.b.c` → `['a', 'a.b']`; `store` → `[]`. */
function prefixesOf(key: string): string[] {
  const parts = key.split('.');
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join('.'));
}

/**
 * The sections a document may open: every registered setting's, and
 * every deprecated key's, so a key that moved out of a section is still
 * found under it.
 */
function openableSections(deprecated: ReadonlyMap<string, DeprecatedKey>): ReadonlySet<string> {
  return new Set([...activeSectionPaths(), ...[...deprecated.keys()].flatMap(prefixesOf)]);
}

/** A document's keys, sorted into what they are. */
export interface SortedKeys {
  /** The raw non-null value of each setting the document named. */
  named: ReadonlyMap<ConfigSetting, unknown>;
  /** Keys naming no setting and opening no section, retained. */
  extras: readonly ConfigExtra[];
  /** Each deprecated key the document gave, once, in the order given. */
  deprecated: readonly string[];
  /** The key the document first spelled each named setting with: its own, or its deprecated key. */
  spelled: ReadonlyMap<ConfigSetting, string>;
  /** Sections that are not mappings, and settings given twice. */
  problems: readonly string[];
}

/**
 * The sentence refusing a file that gives one setting under `first` and
 * again under `second`: the deprecated key beside the one it moved to
 * names both, and one key given twice names it once.
 */
function givenTwiceProblem(path: string, first: string, second: string): string {
  if (first === second) return `${path}: ${first} is given more than once`;
  const deprecated = activeDeprecatedKeys();
  const old = deprecated.has(first)
    ? first
    : second;
  const current = deprecated.get(old)?.movedTo ?? first;
  return `${path}: ${old} and ${current} are both given; ${old} is the deprecated spelling of ${current}, `
    + `so give ${current} alone`;
}

/**
 * Sorts every key of a parsed document: each setting's raw value, by
 * its key or its deprecated key, the unknown keys retained, the
 * deprecated keys given, and the problems. See "Unknown keys and
 * unusable values" in `config.ts`'s module note, and this module's.
 *
 * @param document - The parsed document, a mapping.
 * @param path - The file, as the caller named it; it labels each problem.
 * @returns The sorted keys.
 */
export function sortKeys(document: Mapping, path: string): SortedKeys {
  const named = new Map<ConfigSetting, unknown>();
  const seenAs = new Map<ConfigSetting, string>();
  const extras: ConfigExtra[] = [];
  const deprecated = new Set<string>();
  const problems: string[] = [];
  const settingByKey = activeSettingByKey();
  const deprecatedKeys = activeDeprecatedKeys();
  const sectionPaths = openableSections(deprecatedKeys);

  for (const entry of entriesOf(document, '', sectionPaths)) {
    const setting = settingByKey.get(entry.key) ?? deprecatedKeys.get(entry.key)?.setting;
    if (setting !== undefined) {
      const earlier = seenAs.get(setting);
      if (earlier !== undefined) {
        problems.push(givenTwiceProblem(path, earlier, entry.key));
      } else if (entry.value !== null) {
        named.set(setting, entry.value);
      }
      if (deprecatedKeys.has(entry.key)) deprecated.add(entry.key);
      seenAs.set(setting, entry.key);
      continue;
    }

    if (!sectionPaths.has(entry.key)) {
      extras.push(entry);
      continue;
    }
    // A section reaches here only when it holds no mapping.
    if (entry.value !== null) {
      const found = describeValue(entry.value);
      problems.push(`${path}: ${entry.key} must be a mapping, found ${found}`);
    }
  }

  return { named, extras, deprecated: [...deprecated], spelled: seenAs, problems };
}

/**
 * The sentence an operator reads about one deprecated key a file gave,
 * naming the key it moved to as the rename to make.
 *
 * @param key - The deprecated key, dotted, as the file gave it.
 * @param path - The file that gave it.
 * @returns One warning sentence.
 */
export function deprecatedKeyWarning(key: string, path: string): string {
  const current = activeDeprecatedKeys().get(key)?.movedTo ?? key;
  return `rafa config: ${key} in ${path} is deprecated and is read as ${current}; rename it to ${current}`;
}

/**
 * One problem per setting of the untracked files alone that a project's
 * tracked file gives, naming the key and the file; see "Settings of the
 * untracked files alone" in the module note.
 *
 * @param values - The file's value for each setting, undefined where it said nothing.
 * @param path - The file, as its layer names it.
 * @returns One refusal sentence per such setting, in registration order.
 */
export function userScopeOnlyProblems(
  values: Readonly<Partial<Record<ConfigSetting, unknown>>>,
  path: string,
): string[] {
  return Object.entries(activeSettings()).flatMap(([setting, spec]) => {
    if (spec?.userScopeOnly !== true || values[setting as ConfigSetting] === undefined) return [];
    return [`${path}: ${spec.key} is never read from a project file a repository may track; set it in `
      + `${PRIVATE_CONFIG_FILE}, which rafa keeps gitignored, or in ~/.rafa/config.yaml or ~/.rafa/rafa.config.ts`];
  });
}

/**
 * One problem per setting the project's private file gives that is not
 * a setting of the untracked files alone, naming the key and the file;
 * see "Settings of the untracked files alone" in the module note.
 *
 * @param values - The private file's value for each setting, undefined where it said nothing.
 * @param path - The private file, as its layer names it.
 * @returns One refusal sentence per such setting, in registration order.
 */
export function privateFileProblems(
  values: Readonly<Partial<Record<ConfigSetting, unknown>>>,
  path: string,
): string[] {
  const allowed = Object.values(activeSettings()).flatMap((spec) => spec?.userScopeOnly === true
    ? [spec.key]
    : []);
  return Object.entries(activeSettings()).flatMap(([setting, spec]) => {
    if (spec === undefined || spec.userScopeOnly === true || values[setting as ConfigSetting] === undefined) return [];
    return [`${path}: ${spec.key} is not read from this file, which holds ${allowed.join(', ')} alone; `
      + `set it in ${CONFIG_FILE} or the project's module file`];
  });
}
