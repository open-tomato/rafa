/**
 * Tests for `loadTerminal` over modules written to a scratch folder, so
 * none of them needs a built `@open-tomato/terminal`. Each stand-in's
 * `createRenderer` answers a name, which tells the two places apart.
 */
import type { TerminalPlaces } from './load-terminal.js';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { loadTerminal, TERMINAL_PLACES } from './load-terminal.js';

/** A module that throws as it loads. */
const THROWS = 'throw new Error(\'planted: this module does not load\');\n';

/** A renderer module whose `createRenderer` answers `name`. */
function rendererNamed(name: string): string {
  return `export function createRenderer() { return '${name}'; }\n`;
}

let scratch = '';

beforeEach(() => {
  // The blank holds a path that a file URL has to escape.
  scratch = mkdtempSync(join(tmpdir(), 'rafa load-terminal-'));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** Writes the module given for each place; a place with none points at a file that is not there. */
function placesWith(sources: { readonly bundled?: string; readonly package?: string }): TerminalPlaces {
  const urlOf = (folder: string, source: string | undefined): URL => {
    const file = join(scratch, folder, 'index.js');
    if (source !== undefined) {
      mkdirSync(join(scratch, folder));
      writeFileSync(file, source);
    }
    return pathToFileURL(file);
  };
  return {
    bundled: urlOf('terminal', sources.bundled),
    specifier: urlOf('package', sources.package).href,
  };
}

/** What the loaded module's `createRenderer` answers, or null when nothing loaded. */
async function loadedName(places: TerminalPlaces): Promise<unknown> {
  const loaded = await loadTerminal(places);
  if (loaded === null) return null;
  const createRenderer: (...args: never[]) => unknown = loaded.createRenderer;
  return createRenderer();
}

describe('loadTerminal', () => {
  test('loads the file beside the running one when it exists, before the package', async () => {
    const places = placesWith({ bundled: rendererNamed('bundled'), package: rendererNamed('package') });

    expect(await loadedName(places)).toBe('bundled');
  });

  test('loads the package when there is no file beside the running one', async () => {
    const places = placesWith({ package: rendererNamed('package') });

    expect(await loadedName(places)).toBe('package');
  });

  test('answers null when neither place holds a module', async () => {
    expect(await loadTerminal(placesWith({}))).toBeNull();
  });

  test('answers null when the package throws as it loads', async () => {
    expect(await loadTerminal(placesWith({ package: THROWS }))).toBeNull();
  });

  test('answers null when the file beside the running one throws, and does not try the package', async () => {
    const places = placesWith({ bundled: THROWS, package: rendererNamed('package') });

    expect(await loadTerminal(places)).toBeNull();
  });

  test.each([
    ['no createRenderer', 'export const other = 1;\n'],
    ['a createRenderer that is no function', 'export const createRenderer = \'ink\';\n'],
    ['createRenderer on the default export alone', 'export default { createRenderer() {} };\n'],
  ])('answers null for a module with %s, in either place', async (_shape, source) => {
    expect(await loadTerminal(placesWith({ bundled: source }))).toBeNull();
    expect(await loadTerminal(placesWith({ package: source }))).toBeNull();
  });
});

describe('TERMINAL_PLACES', () => {
  test('names the file beside the module and the package', () => {
    expect(TERMINAL_PLACES.bundled.href).toBe(new URL('./terminal/index.js', import.meta.url).href);
    expect(TERMINAL_PLACES.specifier).toBe('@open-tomato/terminal');
  });
});
