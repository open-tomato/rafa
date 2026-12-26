/**
 * Tests for `config-keys.ts`'s deprecated keys, read through the module
 * that calls it: `board.trustedAuthors`, the key `trust.authors` moved
 * from, read alone as the same value with one warning naming
 * `trust.authors`, and refused beside `trust.authors` naming both. Then
 * its settings of the untracked files alone, through `loadConfig` over
 * scratch scopes: `trust.linkHosts.private` refused at load in the
 * project's `.rafa/config.yaml` and in its `rafa.config.mjs`, naming the
 * key, and read from the user scope's file and from the project's
 * private `.rafa/config.local.yaml`, the controls that show the refusal
 * is the tracked file's and not the key's; the private file ranked over
 * the user scope, and refusing every other setting; beside them, a project's
 * `trust.linkHosts.wellKnown` replacing the default list whole.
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

import { setActiveLoggerSettings } from '../../adapters/logger/settings.js';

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
  // With core's section alone, each load hands the logger settings with no fields.
  setActiveLoggerSettings(null);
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

/** What each scope's files hold: the project's YAML and module file, and the user scope's YAML file. */
interface ScopeTexts {
  readonly project?: string;
  readonly projectModule?: string;
  readonly projectPrivate?: string;
  readonly user?: string;
}

/** A fresh project root and home under the temp directory, each file of `texts` written where it reads from. */
function scopesWith(texts: ScopeTexts): { root: string; home: string } {
  const { root, home } = projectWith(texts.project ?? 'version: 1\n');
  if (texts.projectModule !== undefined) writeFileSync(join(root, 'rafa.config.mjs'), texts.projectModule);
  if (texts.projectPrivate !== undefined) writeFileSync(join(root, '.rafa', 'config.local.yaml'), texts.projectPrivate);
  if (texts.user !== undefined) {
    mkdirSync(join(home, '.rafa'), { recursive: true });
    writeFileSync(join(home, '.rafa', 'config.yaml'), texts.user);
  }
  return { root, home };
}

/** The problems loading `roots` is refused with, or an empty list when it loads. */
async function loadRefusalOf(roots: { root: string; home: string }): Promise<readonly string[]> {
  try {
    await loadConfig(roots, {}, () => undefined);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

/** The refusal of `trust.linkHosts.private` in the project file at `path`. */
function privateRefusal(path: string): string {
  return `${path}: trust.linkHosts.private is never read from a project file a repository may track; set it in `
    + '.rafa/config.local.yaml, which rafa keeps gitignored, or in ~/.rafa/config.yaml or ~/.rafa/rafa.config.ts';
}

/** The refusal of `key` in the project's private file at `path`. */
function privateFileRefusal(path: string, key: string): string {
  return `${path}: ${key} is not read from this file, which holds trust.linkHosts.private alone; `
    + 'set it in .rafa/config.yaml or the project\'s module file';
}

describe('trust.linkHosts.private, read from the untracked files alone', () => {
  it('is refused at load from the project\'s .rafa/config.yaml, naming the key and the file', async () => {
    const roots = scopesWith({ project: 'trust:\n  linkHosts:\n    private: [nas.home.arpa]\n' });

    expect(await loadRefusalOf(roots)).toEqual([privateRefusal(join(roots.root, '.rafa', 'config.yaml'))]);
  });

  it('is refused at load from the project\'s module file too, which may be tracked as well', async () => {
    const roots = scopesWith({
      projectModule: 'export default { trust: { linkHosts: { private: [\'nas.home.arpa\'] } } };\n',
    });

    expect(await loadRefusalOf(roots)).toEqual([privateRefusal(join(roots.root, 'rafa.config.mjs'))]);
  });

  it('is refused in the project\'s file even when the user scope gives it too', async () => {
    const roots = scopesWith({
      project: 'trust.linkHosts.private: [grow.home.arpa]\n',
      user: 'trust:\n  linkHosts:\n    private: [nas.home.arpa]\n',
    });

    expect(await loadRefusalOf(roots)).toEqual([privateRefusal(join(roots.root, '.rafa', 'config.yaml'))]);
  });

  it('is read from the user scope\'s file with no refusal and no warning, the control', async () => {
    const warnings: string[] = [];
    const roots = scopesWith({ user: 'trust:\n  linkHosts:\n    private: [nas.home.arpa]\n' });

    const resolved = await loadConfig(roots, {}, (message) => warnings.push(message));

    expect([resolved.config.trustLinkHostsPrivate, resolved.sources.trustLinkHostsPrivate]).toEqual([['nas.home.arpa'], 'user']);
    expect(warnings).toEqual([]);
  });

  it('lets a project file give the other two lists, and private with no value, which says nothing', async () => {
    const roots = scopesWith({ project: 'trust:\n  linkHosts:\n    own: [github.com]\n    private:\n' });

    const resolved = await loadConfig(roots, {}, () => undefined);

    expect(resolved.config.trustLinkHostsOwn).toEqual(['github.com']);
    expect([resolved.config.trustLinkHostsPrivate, resolved.sources.trustLinkHostsPrivate]).toEqual([[], 'default']);
  });

  it('is read from the project\'s private .rafa/config.local.yaml, its origin naming that file', async () => {
    const warnings: string[] = [];
    const roots = scopesWith({ projectPrivate: 'trust:\n  linkHosts:\n    private: [nas.home.arpa]\n' });

    const resolved = await loadConfig(roots, {}, (message) => warnings.push(message));

    expect([resolved.config.trustLinkHostsPrivate, resolved.sources.trustLinkHostsPrivate]).toEqual([['nas.home.arpa'], 'local']);
    expect(resolved.provenance.trustLinkHostsPrivate).toEqual({ file: join(roots.root, '.rafa', 'config.local.yaml'), entry: 0 });
    expect(warnings).toEqual([]);
  });

  it('ranks the private file over the user scope\'s, the list replaced whole', async () => {
    const roots = scopesWith({
      projectPrivate: 'trust.linkHosts.private: [grow.home.arpa]\n',
      user: 'trust:\n  linkHosts:\n    private: [nas.home.arpa]\n',
    });

    const resolved = await loadConfig(roots, {}, () => undefined);

    expect(resolved.config.trustLinkHostsPrivate).toEqual(['grow.home.arpa']);
  });

  it('refuses any other setting in the private file, naming the key and the file, and leaves the file unread without one', async () => {
    const path = (root: string): string => join(root, '.rafa', 'config.local.yaml');
    const other = scopesWith({ projectPrivate: 'trust:\n  linkHosts:\n    own: [github.com]\n    private: [nas.home.arpa]\n' });
    const templates = scopesWith({ projectPrivate: 'templates: [solo]\n' });
    const none = scopesWith({ project: 'trust:\n  linkHosts:\n    own: [github.com]\n' });

    expect(await loadRefusalOf(other)).toEqual([privateFileRefusal(path(other.root), 'trust.linkHosts.own')]);
    expect(await loadRefusalOf(templates)).toEqual([privateFileRefusal(path(templates.root), 'templates')]);
    expect((await loadConfig(none, {}, () => undefined)).config.trustLinkHostsPrivate).toEqual([]);
  });

  it('warns about an unknown key in the private file as about one in any file', async () => {
    const warnings: string[] = [];
    const roots = scopesWith({ projectPrivate: 'nonesuch: 1\n' });

    await loadConfig(roots, {}, (message) => warnings.push(message));

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith(`rafa config: unknown key "nonesuch" in ${join(roots.root, '.rafa', 'config.local.yaml')} has no effect`);
  });

  it('refuses a private file that cannot be read rather than reading it as absent', async () => {
    const roots = scopesWith({});
    mkdirSync(join(roots.root, '.rafa', 'config.local.yaml'));

    const problems = await loadRefusalOf(roots);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toStartWith(`${join(roots.root, '.rafa', 'config.local.yaml')}: cannot be read (`);
  });

  it('reads the same project text as a plain file, since a file alone names no scope', () => {
    const file = parseConfigText('trust:\n  linkHosts:\n    private: [nas.home.arpa]\n', PATH);

    expect(file.values.trustLinkHostsPrivate).toEqual(['nas.home.arpa']);
    expect(() => resolveConfig({ local: file })).toThrow(privateRefusal(PATH));
    expect(resolveConfig({ userLocal: file }).config.trustLinkHostsPrivate).toEqual(['nas.home.arpa']);
    expect(resolveConfig({ privateFile: file }).config.trustLinkHostsPrivate).toEqual(['nas.home.arpa']);
  });
});

describe('trust.linkHosts.wellKnown', () => {
  it('resolves to the six default hosts when no file gives it', async () => {
    const resolved = await loadConfig(scopesWith({}), {}, () => undefined);

    expect([resolved.config.trustLinkHostsWellKnown, resolved.sources.trustLinkHostsWellKnown]).toEqual([
      ['react.dev', 'eslint.org', 'bun.sh', 'developer.mozilla.org', 'nodejs.org', 'typescriptlang.org'],
      'default',
    ]);
  });

  it('is replaced whole by a project value, no default host kept beside it', async () => {
    const roots = scopesWith({ project: 'trust:\n  linkHosts:\n    wellKnown: [vitejs.dev]\n' });

    const resolved = await loadConfig(roots, {}, () => undefined);

    expect([resolved.config.trustLinkHostsWellKnown, resolved.sources.trustLinkHostsWellKnown]).toEqual([
      ['vitejs.dev'],
      'local',
    ]);
  });

  it('is replaced whole by a project value over the user scope\'s list, the two never merged', async () => {
    const roots = scopesWith({
      project: 'trust:\n  linkHosts:\n    wellKnown: [vitejs.dev]\n',
      user: 'trust:\n  linkHosts:\n    wellKnown: [react.dev, svelte.dev]\n',
    });

    const resolved = await loadConfig(roots, {}, () => undefined);

    expect(resolved.config.trustLinkHostsWellKnown).toEqual(['vitejs.dev']);
  });

  it('takes an empty project list as the answer, holding every documentation host', async () => {
    const roots = scopesWith({ project: 'trust:\n  linkHosts:\n    wellKnown: []\n' });

    const resolved = await loadConfig(roots, {}, () => undefined);

    expect([resolved.config.trustLinkHostsWellKnown, resolved.sources.trustLinkHostsWellKnown]).toEqual([[], 'local']);
  });
});

describe('the deprecated key index', () => {
  it('names trustAuthors under board.trustedAuthors, moved to trust.authors, and no other index holds it', () => {
    expect([...activeDeprecatedKeys()]).toEqual([
      ['board.trustedAuthors', { setting: 'trustAuthors', movedTo: 'trust.authors' }],
    ]);
    expect(activeSettingByKey().get('trust.authors')).toBe('trustAuthors');
    expect(activeSettingByKey().has('board.trustedAuthors')).toBe(false);
    expect(activeSectionPaths().has('trust')).toBe(true);
    expect(activeKnownKeysAbove('board.nonesuch')[1]).not.toContain('trustedAuthors');
    expect(activeKnownKeysAbove('trust.nonesuch')).toEqual(['trust', ['authors', 'linkHosts']]);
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
