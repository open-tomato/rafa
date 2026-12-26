/**
 * Holds the specifiers `registerRunningEntries`
 * (`packages/rafa/src/modules/running-entries.ts`) registers to the root
 * `package.json`: they are the entries of its `exports` that have a
 * runtime target, no more and no fewer. An entry the published package
 * gains without a registration would reach the project's own copy of
 * rafa from an installed module, and this file goes red first.
 *
 * It reads the list and registers nothing, so it needs no child process.
 * What a registered entry answers is the unit tests' beside the module.
 */
import { describe, expect, it } from 'bun:test';

import { RUNNING_SPECIFIERS } from '@open-tomato/rafa/modules/running-entries';

import rootManifest from '../../../../package.json';

/** The `exports` conditions that hold declarations and nothing to run. */
const TYPES_CONDITION = 'types';

/** Whether an `exports` target gives a file to run: a string, or a condition other than `types`. */
function hasRuntimeTarget(target: unknown): boolean {
  if (typeof target === 'string') return true;
  return typeof target === 'object' && target !== null
    && Object.keys(target).some((condition) => condition !== TYPES_CONDITION);
}

/** The specifiers of a manifest's `exports` that have a runtime target, sorted. */
function runtimeSpecifiers(name: string, exported: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(exported)
    .filter(([, target]) => hasRuntimeTarget(target))
    .map(([key]) => `${name}${key.slice(1)}`)
    .sort();
}

describe('the running entries', () => {
  it('are the root exports that have a runtime target', () => {
    const specifiers = runtimeSpecifiers(rootManifest.name, rootManifest.exports);

    expect(specifiers).toHaveLength(7);
    expect([...RUNNING_SPECIFIERS].sort()).toEqual(specifiers);
  });

  it('are read from string and conditional targets, a types-only one left out', () => {
    expect(runtimeSpecifiers('pkg', {
      '.': './index.js',
      './both': { types: './both.d.ts', import: './both.js' },
      './types': { types: './types.d.ts' },
    })).toEqual(['pkg', 'pkg/both']);
  });
});
