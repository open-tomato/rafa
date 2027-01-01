/**
 * Tests for the `device` section (`config-schema-device.ts`): its one key,
 * `device.name`, what its reader takes, its default, the section core is
 * handed, and the files it may be given in.
 *
 * Refusals come first in each block, each beside an accepting control, and
 * every refusal is SPELLED, never built from the module's own text. The
 * file cases go through `loadConfig` over scratch scopes: the key refused
 * in both of a project's tracked files, and read from the project's
 * private file and from the user scope, the controls that show the refusal
 * is the tracked file's and not the key's.
 *
 * Every case runs over core's section and this one registered alone, put
 * back in `afterAll`, so the file reads the same from the checkout root
 * and from `packages/rafa`.
 */
import type { ConfigSectionRegistry } from './core/config/section.js';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { setActiveLoggerSettings } from './adapters/logger/settings.js';
import { DEVICE_DEFAULTS, DEVICE_SECTION, DEVICE_SETTINGS } from './config-schema-device.js';
import { ConfigError, CORE_SECTION, parseConfigText } from './core/config/index.js';
import { loadConfig } from './core/config/load.js';
import {
  EMPTY_CONFIG_REGISTRY,
  registerConfigSections,
  restoreConfigSections,
} from './core/config/section.js';

/** The label every parsed text carries. No file is read at it. */
const PATH = '/repo/.rafa/config.yaml';

/** What the reader says it expected. */
const EXPECTED = 'expected a device name, such as laptop';

/** The project's YAML file, its private file and its module file, and the user scope's YAML file. */
const YAML = '.rafa/config.yaml';
const PRIVATE = '.rafa/config.local.yaml';
const MODULE = 'rafa.config.mjs';

/** The registry the file found, put back once every case has run. */
let held: ConfigSectionRegistry = EMPTY_CONFIG_REGISTRY;

/** Scratch directories made by a case, removed once every case has run. */
const scratch: string[] = [];

beforeAll(() => {
  held = registerConfigSections([]);
  restoreConfigSections(EMPTY_CONFIG_REGISTRY);
  registerConfigSections([CORE_SECTION, DEVICE_SECTION]);
});

afterAll(() => {
  restoreConfigSections(held);
  // Without the logger's section, each load hands the logger settings with no fields.
  setActiveLoggerSettings(null);
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** The problems of the `ConfigError` `attempt` throws or rejects with, or an empty list when it does neither. */
async function problemsOf(attempt: () => unknown): Promise<readonly string[]> {
  try {
    await attempt();
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

/** A fresh project root and home, holding `project` and `user`, each a text by its path under that directory. */
function scopesWith(
  project: Readonly<Record<string, string>>,
  user: Readonly<Record<string, string>> = {},
): { root: string; home: string } {
  const base = mkdtempSync(join(tmpdir(), 'rafa-config-device-'));
  scratch.push(base);
  const roots = { root: join(base, 'project'), home: join(base, 'home') };
  mkdirSync(roots.root);
  mkdirSync(roots.home);
  for (const [dir, texts] of [[roots.root, project], [roots.home, user]] as const) {
    for (const [name, text] of Object.entries(texts)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
  }
  return roots;
}

/** What `device.name` resolves to over `roots`, where from, and every warning printed. */
async function nameOver(roots: { root: string; home: string }): Promise<readonly unknown[]> {
  const warnings: string[] = [];
  const { config, sources } = await loadConfig(roots, {}, (message) => warnings.push(message));
  return [config.deviceName, sources.deviceName, warnings];
}

/** The refusal of `device.name` in the tracked project file at `path`. */
function trackedRefusal(path: string): string {
  return `${path}: device.name is never read from a project file a repository may track; set it in `
    + '.rafa/config.local.yaml, which rafa keeps gitignored, or in ~/.rafa/config.yaml or ~/.rafa/rafa.config.ts';
}

describe('device.name in a tracked project file', () => {
  it('is refused in .rafa/config.yaml, naming the key and the file', async () => {
    const roots = scopesWith({ [YAML]: 'device:\n  name: laptop\n' });

    expect(await problemsOf(() => nameOver(roots))).toEqual([trackedRefusal(join(roots.root, YAML))]);
  });

  it('is refused in the project\'s module file', async () => {
    const roots = scopesWith({ [MODULE]: 'export default { device: { name: \'laptop\' } };\n' });

    expect(await problemsOf(() => nameOver(roots))).toEqual([trackedRefusal(join(roots.root, MODULE))]);
  });

  it('is refused even when the user scope gives it too', async () => {
    const roots = scopesWith({ [YAML]: 'device.name: laptop\n' }, { [YAML]: 'device:\n  name: studio\n' });

    expect(await problemsOf(() => nameOver(roots))).toEqual([trackedRefusal(join(roots.root, YAML))]);
  });

  it('says nothing with no value, as any key does', async () => {
    const roots = scopesWith({ [YAML]: 'device:\n  name:\n' }, { [YAML]: 'device:\n  name: studio\n' });

    expect(await nameOver(roots)).toEqual(['studio', 'user', []]);
  });
});

describe('device.name in an untracked file', () => {
  it('is read from the user scope\'s config.yaml', async () => {
    expect(await nameOver(scopesWith({}, { [YAML]: 'device:\n  name: laptop\n' }))).toEqual(['laptop', 'user', []]);
  });

  it('is read from the user scope\'s module file', async () => {
    const roots = scopesWith({}, { '.rafa/rafa.config.mjs': 'export default { device: { name: \'laptop\' } };\n' });

    expect(await nameOver(roots)).toEqual(['laptop', 'user', []]);
  });

  it('is read from the project\'s private file, over the user scope\'s', async () => {
    const roots = scopesWith({ [PRIVATE]: 'device:\n  name: studio\n' }, { [YAML]: 'device:\n  name: laptop\n' });

    expect(await nameOver(roots)).toEqual(['studio', 'local', []]);
  });

  it('is named beside the private hosts when the private file gives any other setting', async () => {
    const roots = scopesWith({ [PRIVATE]: 'store: ndjson\ndevice:\n  name: studio\n' });

    expect(await problemsOf(() => nameOver(roots))).toEqual([
      `${join(roots.root, PRIVATE)}: store is not read from this file, which holds trust.linkHosts.private, device.name alone; `
        + 'set it in .rafa/config.yaml or the project\'s module file',
    ]);
  });
});

describe('the reader', () => {
  it.each([
    ['a number', '42', '42'],
    ['a boolean', 'true', 'true'],
    ['a list', '[laptop]', 'a list'],
    ['an empty string', '""', '""'],
    ['a blank string', '"  "', '"  "'],
  ])('refuses %s, naming the key and what was expected', async (_label, written, shown) => {
    expect(await problemsOf(() => parseConfigText(`device:\n  name: ${written}\n`, PATH))).toEqual([
      `${PATH}: device.name is ${shown}, ${EXPECTED}`,
    ]);
  });

  it('keeps any other string as written, one that prints nothing included', () => {
    const read = (written: string) => parseConfigText(`device:\n  name: ${written}\n`, PATH).values.deviceName;

    expect(read('laptop')).toBe('laptop');
    expect(read('"42"')).toBe('42');
    expect(read('" my laptop "')).toBe(' my laptop ');
    expect(read('"\\u200B"')).toBe('\u200b');
  });

  it('keeps any other key under device as an unknown key', () => {
    const file = parseConfigText('device:\n  id: laptop\n', PATH);

    expect(file.extras).toEqual([{ key: 'device.id', value: 'laptop' }]);
    expect(file.values.deviceName).toBeUndefined();
  });
});

describe('the device section', () => {
  it('resolves to no name when no file gives one', async () => {
    expect(await nameOver(scopesWith({}))).toEqual([null, 'default', []]);
    expect(DEVICE_DEFAULTS).toEqual({ deviceName: null });
    expect(Object.isFrozen(DEVICE_DEFAULTS)).toBe(true);
  });

  it('holds the one setting, no command line can name it, and no check', () => {
    expect(DEVICE_SECTION.package).toBe('device');
    expect(DEVICE_SECTION.settings).toBe(DEVICE_SETTINGS);
    expect(Object.entries(DEVICE_SETTINGS).map(([name, spec]) => [name, spec.key, spec.cli, spec.userScopeOnly])).toEqual([
      ['deviceName', 'device.name', false, true],
    ]);
    expect(DEVICE_SECTION.defaults).toBe(DEVICE_DEFAULTS);
    expect(DEVICE_SECTION.checks ?? []).toEqual([]);
  });
});
