/**
 * Tests for the locked-settings declaration: every entry is a
 * `SETTINGS` key, and the set is exactly the seven declared so far,
 * spelled here by their dotted file keys rather than read off the
 * module.
 */
import { describe, expect, it } from 'bun:test';

import { LOCKED_SETTINGS } from './config-locked.js';
import { SETTINGS } from './config-registry.js';

describe('LOCKED_SETTINGS', () => {
  it('holds every entry to a SETTINGS key', () => {
    const names = new Set(Object.keys(SETTINGS));

    expect(LOCKED_SETTINGS.filter((name) => !names.has(name))).toEqual([]);
  });

  it('locks effort.sync, effort.syncSkew, effort.syncMerge, effort.syncRefs, prerequisites.required and the claims keys and nothing else', () => {
    const keys = LOCKED_SETTINGS.map((name) => SETTINGS[name].key);

    expect(keys).toEqual([
      'effort.sync',
      'effort.syncSkew',
      'effort.syncMerge',
      'effort.syncRefs',
      'prerequisites.required',
      'claims.staleAfter',
      'claims.ahead',
    ]);
  });

  it('holds no entry twice', () => {
    expect(new Set(LOCKED_SETTINGS).size).toBe(LOCKED_SETTINGS.length);
  });

  it('does not compile a name outside SETTINGS', () => {
    // @ts-expect-error -- 'effort.sync' is a file key, not a setting name
    const wrong: typeof LOCKED_SETTINGS[number] = 'effort.sync';

    expect(Object.keys(SETTINGS)).not.toContain(wrong);
  });
});
