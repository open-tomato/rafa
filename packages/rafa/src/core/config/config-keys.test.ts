/**
 * Tests for `config-keys.ts`'s deprecated keys, read through the module
 * that calls it: `board.trustedAuthors`, the key `trust.authors` moved
 * from, read alone as the same value with one warning naming
 * `trust.authors`, and refused beside `trust.authors` naming both.
 *
 * Every case runs over core's section registered alone, put back in
 * `afterAll`, so the file reads the same from the checkout root (whose
 * preload registers every section) and from `packages/rafa` (where
 * nothing is). Each warning and refusal case has its control beside it:
 * the same file under `trust.authors` alone is read with no warning, and
 * the same key given twice under one spelling keeps the sentence it
 * always had, so a reading that warned about every key, or refused every
 * pair, fails.
 */
import type { ConfigSectionRegistry } from './section.js';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { sortKeys } from './config-keys.js';
import { loadConfig } from './config-load.js';
import { ConfigError, parseConfigText, resolveConfig } from './config.js';
import { CORE_SECTION } from './core-section.js';
import {
  activeDeprecatedKeys,
  activeKnownKeysAbove,
  activeSectionPaths,
  activeSettingByKey,
  EMPTY_CONFIG_REGISTRY,
  mergeConfigSections,
  registerConfigSections,
  restoreConfigSections,
} from './section.js';

/** The label every parsed text carries. */
const PATH = '/project/.rafa/config.yaml';

/** The warning a file at {@link PATH} giving `board.trustedAuthors` reads. */
const WARNING = `rafa config: board.trustedAuthors in ${PATH} is deprecated and is read as trust.authors; `
  + 'rename it to trust.authors';

/** The refusal of a file at {@link PATH} giving both keys. */
const BOTH = `${PATH}: board.trustedAuthors and trust.authors are both given; `
  + 'board.trustedAuthors is the deprecated spelling of trust.authors, so give trust.authors alone';

/** The registry the file found, put back once every case has run. */
let held: ConfigSectionRegistry = EMPTY_CONFIG_REGISTRY;

/** Scratch directories made by a case, removed once every case has run. */
const scratch: string[] = [];

beforeAll(() => {
  held = registerConfigSections([]);
  restoreConfigSections(EMPTY_CONFIG_REGISTRY);
  registerConfigSections([CORE_SECTION]);
});

afterAll(() => {
  restoreConfigSections(held);
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** The problems `text` is refused with, or an empty list when it is read. */
function refusalOf(text: string): readonly string[] {
  try {
    parseConfigText(text, PATH);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

/** A fresh project root and home under the temp directory, the project's YAML file holding `text`. */
function projectWith(text: string): { root: string; home: string } {
  const base = mkdtempSync(join(tmpdir(), 'rafa-config-keys-'));
  scratch.push(base);
  const root = join(base, 'project');
  const home = join(base, 'home');
  mkdirSync(join(root, '.rafa'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(root, '.rafa', 'config.yaml'), text);
  return { root, home };
}

describe('the deprecated key index', () => {
  it('names trustAuthors under board.trustedAuthors, moved to trust.authors, and no other index holds it', () => {
    expect([...activeDeprecatedKeys()]).toEqual([
      ['board.trustedAuthors', { setting: 'trustAuthors', movedTo: 'trust.authors' }],
    ]);
    expect(activeSettingByKey().get('trust.authors')).toBe('trustAuthors');
    expect(activeSettingByKey().has('board.trustedAuthors')).toBe(false);
    expect(activeSectionPaths().has('trust')).toBe(true);
    expect(activeKnownKeysAbove('board.nonesuch')[1]).not.toContain('trustedAuthors');
    expect(activeKnownKeysAbove('trust.nonesuch')).toEqual(['trust', ['authors']]);
  });

  it('refuses a section whose key is another section\'s deprecated key, naming both packages', () => {
    const thief = {
      package: 'thief',
      settings: { trackingAll: { ...CORE_SECTION.settings.trackingAll, key: 'board.trustedAuthors' } },
      defaults: { trackingAll: false },
    };

    expect(() => mergeConfigSections(EMPTY_CONFIG_REGISTRY, [CORE_SECTION, thief])).toThrow(
      'file key board.trustedAuthors is defined by package "core" under setting trustAuthors'
      + ' and again by package "thief" under setting trackingAll',
    );
  });
});

describe('board.trustedAuthors read alone', () => {
  it('reads the nested and the flat spelling as trust.authors, the same value through the same reader', () => {
    const nested = parseConfigText('board:\n  trustedAuthors: [hubot, "dependabot[bot]"]\n', PATH);
    const flat = parseConfigText('board.trustedAuthors: [hubot, "dependabot[bot]"]\n', PATH);
    const current = parseConfigText('trust:\n  authors: [hubot, "dependabot[bot]"]\n', PATH);

    expect(nested.values.trustAuthors).toEqual(['hubot', 'dependabot[bot]']);
    expect(flat.values.trustAuthors).toEqual(current.values.trustAuthors);
    expect([nested.extras, flat.extras]).toEqual([[], []]);
    expect([nested.deprecated, flat.deprecated, current.deprecated]).toEqual([
      ['board.trustedAuthors'],
      ['board.trustedAuthors'],
      undefined,
    ]);
  });

  it('resolves trust.authors off the old key with one warning naming trust.authors, and none off the new key', () => {
    const old = resolveConfig({ file: parseConfigText('board:\n  trustedAuthors: [hubot]\n', PATH) });
    const current = resolveConfig({ file: parseConfigText('trust:\n  authors: [hubot]\n', PATH) });

    expect([old.config.trustAuthors, old.sources.trustAuthors]).toEqual([['hubot'], 'file']);
    expect(old.warnings).toEqual([WARNING]);
    expect(current.config.trustAuthors).toEqual(['hubot']);
    expect(current.warnings).toEqual([]);
  });

  it('warns once for a board section holding the old key beside a sibling key, which still reads', () => {
    const file = parseConfigText('board:\n  trustedAuthors: [hubot]\n  relationships: native\n', PATH);
    const resolved = resolveConfig({ file });

    expect(resolved.warnings).toEqual([WARNING]);
    expect(resolved.config.boardRelationships).toBe('native');
  });

  it('labels a value the reader refuses with the key the file gave', () => {
    expect(refusalOf('board:\n  trustedAuthors: [octo cat]\n')).toEqual([
      `${PATH}: board.trustedAuthors[0] is "octo cat", expected a GitHub login`,
    ]);
    expect(refusalOf('trust:\n  authors: [octo cat]\n')).toEqual([
      `${PATH}: trust.authors[0] is "octo cat", expected a GitHub login`,
    ]);
  });

  it('lets a higher file\'s trust.authors outrank a lower file\'s old key, the lower file still warned about', () => {
    const user = parseConfigText('board:\n  trustedAuthors: [hubot]\n', PATH);
    const project = parseConfigText('trust:\n  authors: [octocat]\n', '/project/rafa.config.ts');
    const resolved = resolveConfig({ file: project, user });

    expect([resolved.config.trustAuthors, resolved.sources.trustAuthors]).toEqual([['octocat'], 'file']);
    expect(resolved.warnings).toEqual([WARNING]);
  });

  it('prints the warning once through loadConfig, and nothing for the new key', async () => {
    const oldWarnings: string[] = [];
    const newWarnings: string[] = [];
    const oldRoots = projectWith('board:\n  trustedAuthors: [hubot]\n');
    const newRoots = projectWith('trust:\n  authors: [hubot]\n');

    const old = await loadConfig(oldRoots, {}, (message) => oldWarnings.push(message));
    const current = await loadConfig(newRoots, {}, (message) => newWarnings.push(message));

    expect(old.config.trustAuthors).toEqual(['hubot']);
    expect(oldWarnings).toEqual([
      `rafa config: board.trustedAuthors in ${join(oldRoots.root, '.rafa', 'config.yaml')} is deprecated `
      + 'and is read as trust.authors; rename it to trust.authors',
    ]);
    expect(current.config.trustAuthors).toEqual(['hubot']);
    expect(newWarnings).toEqual([]);
  });
});

describe('board.trustedAuthors beside trust.authors', () => {
  it('refuses a file giving both, naming both, in either order and either spelling', () => {
    expect(refusalOf('board:\n  trustedAuthors: [hubot]\ntrust:\n  authors: [hubot]\n')).toEqual([BOTH]);
    expect(refusalOf('trust:\n  authors: [hubot]\nboard:\n  trustedAuthors: [hubot]\n')).toEqual([BOTH]);
    expect(refusalOf('board.trustedAuthors: [hubot]\ntrust.authors: [octocat]\n')).toEqual([BOTH]);
  });

  it('refuses both even when one of them is empty, since either winning would be a silent choice', () => {
    expect(refusalOf('board:\n  trustedAuthors:\ntrust:\n  authors: [hubot]\n')).toEqual([BOTH]);
  });

  it('keeps the sentence for one key given twice under one spelling, the control', () => {
    expect(refusalOf('board.trustedAuthors: [a]\nboard:\n  trustedAuthors: [b]\n')).toEqual([
      `${PATH}: board.trustedAuthors is given more than once`,
    ]);
    expect(refusalOf('trust.authors: [a]\ntrust:\n  authors: [b]\n')).toEqual([
      `${PATH}: trust.authors is given more than once`,
    ]);
  });
});

describe('sortKeys', () => {
  it('answers the key each setting was spelled with and each deprecated key once', () => {
    const sorted = sortKeys({ board: { trustedAuthors: ['hubot'], relationships: 'native' }, store: 'ndjson' }, PATH);

    expect(sorted.named.get('trustAuthors')).toEqual(['hubot']);
    expect(sorted.spelled.get('trustAuthors')).toBe('board.trustedAuthors');
    expect(sorted.spelled.get('boardRelationships')).toBe('board.relationships');
    expect(sorted.deprecated).toEqual(['board.trustedAuthors']);
    expect([sorted.extras, sorted.problems]).toEqual([[], []]);
  });
});
