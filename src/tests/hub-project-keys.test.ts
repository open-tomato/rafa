/**
 * The hub's two lists of project keys, `PROJECT_KEYS` and
 * `PROJECT_DANGEROUS_KEYS` in `packages/rafa-hub/src/config-top-level.ts`,
 * held to the settings the client registers. The hub imports nothing of
 * the client, so it spells the lists out, and a key added to a config
 * section without its name there is refused by the hub without being
 * pointed to the project's `rafa.config.ts`. The test sits at the root,
 * where both sides can be imported.
 *
 * Both lists are compared whole, so a name the client no longer
 * registers fails as well as one the hub misses.
 */
import { describe, expect, it } from 'bun:test';

import { PROJECT_DANGEROUS_KEYS, PROJECT_KEYS, TOP_LEVEL_KEYS } from '../../packages/rafa-hub/src/config-top-level.js';
import { SETTING_BY_KEY } from '../config-registry.js';

/** The section both files hold, whose own keys the second list names. */
const DANGEROUS_PREFIX = 'dangerous.';

/** Every key a project's config file writes, dotted. */
const KEYS: readonly string[] = [...SETTING_BY_KEY.keys()];

/** The distinct first segments of `keys`, sorted. */
function firstSegments(keys: readonly string[]): string[] {
  return [...new Set(keys.map((key) => key.split('.')[0] ?? key))].sort();
}

describe('the hub\'s lists of project keys', () => {
  it('holds every top-level key the client registers, less the sections the hub\'s file takes', () => {
    const registered = firstSegments(KEYS).filter((key) => !TOP_LEVEL_KEYS.includes(key));

    expect([...PROJECT_KEYS].sort()).toEqual(registered);
  });

  it('holds every key the client registers under dangerous', () => {
    const registered = firstSegments(KEYS
      .filter((key) => key.startsWith(DANGEROUS_PREFIX))
      .map((key) => key.slice(DANGEROUS_PREFIX.length)));

    expect([...PROJECT_DANGEROUS_KEYS].sort()).toEqual(registered);
  });
});
