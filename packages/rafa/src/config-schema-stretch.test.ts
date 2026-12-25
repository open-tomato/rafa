/**
 * Tests for the `stretch` section (`config-schema-stretch.ts`): its two
 * keys, `stretch.checksWait` and `stretch.checksCeiling`, read from a
 * file, their defaults, and the section core is handed.
 *
 * Negative cases come first in each block, and each refusal sits beside
 * an accepting control of the same key, so a reader that refused
 * everything fails here rather than passing. Every refusal is SPELLED,
 * never built from the module's own text. The file cases register the
 * section alone over an empty registry for their read, whatever an
 * earlier file of the run left active, and put that registry back after.
 */
import type { ConfigFile } from './core/config/index.js';

import { describe, expect, it } from 'bun:test';

import {
  CHECKS_CEILING_KEY,
  CHECKS_WAIT_KEY,
  DEFAULT_CHECKS_CEILING,
  DEFAULT_CHECKS_WAIT,
  STRETCH_DEFAULTS,
  STRETCH_SECTION,
  STRETCH_SETTINGS,
} from './config-schema-stretch.js';
import { ConfigError, parseConfigText } from './core/config/index.js';
import {
  EMPTY_CONFIG_REGISTRY,
  registerConfigSections,
  restoreConfigSections,
} from './core/config/section.js';
import { waitDuration } from './core/config/sections.js';

/** The project file's path, as a refusal names it. */
const PROJECT = '/repo/.rafa/config.yaml';

/** What the duration reader says it expected. */
const EXPECTED = 'expected a duration of whole seconds, minutes or hours above zero, such as 90s, 20m or 1h';

/** `text` read as the project file with the `stretch` section alone registered. */
function readFile(text: string): ConfigFile {
  const previous = registerConfigSections([]);
  restoreConfigSections(EMPTY_CONFIG_REGISTRY);
  registerConfigSections([STRETCH_SECTION]);
  try {
    return parseConfigText(text, PROJECT);
  } finally {
    restoreConfigSections(previous);
  }
}

/** The `ConfigError` `attempt` threw; fails the case when it threw nothing else. */
function refusal(attempt: () => unknown): ConfigError {
  try {
    attempt();
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('expected a ConfigError, and nothing was thrown');
}

describe('stretch.checksCeiling in a config file', () => {
  it('refuses a zero duration, naming the key and the file', () => {
    expect(refusal(() => readFile('stretch:\n  checksCeiling: 0m\n')).problems).toEqual([
      `${PROJECT}: stretch.checksCeiling is "0m", ${EXPECTED}`,
    ]);
  });

  it('refuses a bare number rather than reading it as minutes', () => {
    expect(refusal(() => readFile('stretch:\n  checksCeiling: 90\n')).problems).toEqual([
      `${PROJECT}: stretch.checksCeiling is 90, ${EXPECTED}`,
    ]);
  });

  it('refuses a compound duration and a spelled-out unit', () => {
    expect(refusal(() => readFile('stretch:\n  checksCeiling: 1h30m\n')).problems).toEqual([
      `${PROJECT}: stretch.checksCeiling is "1h30m", ${EXPECTED}`,
    ]);
    expect(refusal(() => readFile('stretch:\n  checksCeiling: 90 minutes\n')).problems).toEqual([
      `${PROJECT}: stretch.checksCeiling is "90 minutes", ${EXPECTED}`,
    ]);
  });

  it('says nothing for stretch.checksCeiling when the file leaves it out', () => {
    expect(readFile('stretch:\n  checksWait: 20m\n').values.stretchChecksCeiling).toBeUndefined();
  });

  it('keeps 2h, 45m and 5400s as written, the control', () => {
    const read = ['2h', '45m', '5400s'].map((raw) => readFile(`stretch:\n  checksCeiling: ${raw}\n`));

    expect(read.map((file) => [file.values.stretchChecksCeiling, file.extras])).toEqual([
      ['2h', []],
      ['45m', []],
      ['5400s', []],
    ]);
  });

  it('reads both keys side by side, each into its own setting, the control', () => {
    const file = readFile('stretch:\n  checksWait: 15m\n  checksCeiling: 2h\n');

    expect([file.values.stretchChecksWait, file.values.stretchChecksCeiling]).toEqual(['15m', '2h']);
  });

  it('keeps a key under stretch other than the two as an unknown key, read into no setting', () => {
    const file = readFile('stretch:\n  checksLimit: 2h\n');

    expect(file.extras.map((extra) => extra.key)).toEqual(['stretch.checksLimit']);
    expect(file.values.stretchChecksCeiling).toBeUndefined();
  });
});

describe('the stretch section', () => {
  it('resolves the ceiling to 90m and the first bound to 20m when no layer names them', () => {
    expect([DEFAULT_CHECKS_WAIT, DEFAULT_CHECKS_CEILING]).toEqual(['20m', '90m']);
    expect(STRETCH_DEFAULTS).toEqual({ stretchChecksWait: '20m', stretchChecksCeiling: '90m' });
    expect(Object.isFrozen(STRETCH_DEFAULTS)).toBe(true);
  });

  it('names each key as a file spells it', () => {
    expect([CHECKS_WAIT_KEY, CHECKS_CEILING_KEY]).toEqual(['stretch.checksWait', 'stretch.checksCeiling']);
  });

  it('holds two settings, the wait then its ceiling, no command line can name, and no check', () => {
    expect(STRETCH_SECTION.package).toBe('stretch');
    expect(Object.entries(STRETCH_SECTION.settings).map(([name, spec]) => [name, spec.key, spec.cli])).toEqual([
      ['stretchChecksWait', 'stretch.checksWait', false],
      ['stretchChecksCeiling', 'stretch.checksCeiling', false],
    ]);
    expect(STRETCH_SECTION.defaults).toBe(STRETCH_DEFAULTS);
    expect(STRETCH_SECTION.checks ?? []).toEqual([]);
  });

  it('reads both keys with core\'s waitDuration', () => {
    expect([STRETCH_SETTINGS.stretchChecksWait.read, STRETCH_SETTINGS.stretchChecksCeiling.read]).toEqual([
      waitDuration,
      waitDuration,
    ]);
  });
});
