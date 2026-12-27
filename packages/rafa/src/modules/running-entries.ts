/**
 * Makes `@open-tomato/rafa` and its runtime subpaths answer with the
 * running rafa, for a module the project installed from npm.
 *
 * Such a module sits in the project's `node_modules`, so its own import
 * of `@open-tomato/rafa/store` would reach the project's copy of rafa:
 * a second rafa in the process, perhaps of another version. With no copy
 * there, it would not resolve at all. {@link registerRunningEntries}
 * registers each entry below as a virtual module, and Bun asks those
 * before it reads any `node_modules` folder.
 *
 * ## What each entry answers
 *
 *   - `./store` and `./ports`: the instances core itself runs. Each is
 *     imported when a module first asks for it, and not at registration.
 *   - `.`, `./plan`, `./learning` and `./config`: the file the build
 *     wrote beside the running one, such as `dist/plan/index.js` beside
 *     `dist/cli.js`. Core does not hold these. A source checkout has no
 *     such file, so there the import fails with an error naming the
 *     specifier.
 *   - `./cli`: always an error naming the specifier. Importing it would
 *     dispatch a second command line.
 *
 * An entry that fails never falls through to the project's own copy.
 *
 * The built files are bundled apart from `cli.js`, with a copy of core
 * inside them. So under `cli.js` what `.` exports is of the running
 * version, but it is not the instance `./store` answers with.
 *
 * ## Limits
 *
 * `build.module` takes an exact specifier and no pattern. The entries are
 * the ones the published package gives a runtime target, and a subpath
 * outside them still resolves as it would with nothing registered. The
 * hook that takes a pattern, `onResolve`, is not asked for these imports
 * by bun 1.3.14.
 *
 * Every entry answers an `import`, static or dynamic. A `require()` of
 * one that nothing has imported yet fails with bun's own error, which
 * names the specifier, and does not reach the project's copy either.
 *
 * ## Once per process
 *
 * A `Bun.plugin` registration lasts for the whole process, and a second
 * one of the same specifier replaces the first. So the first call leaves
 * a mark on `globalThis` and a later one does nothing. The mark is not a
 * variable of this module, since a module importing `.` brings a second
 * instance of this file into the process.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { messageOf } from '../core/config/sections.js';
import { RAFA_PACKAGE_NAME } from '../core/runtime/index.js';

/** The exports of one entry, by name. */
type EntryExports = Record<string, unknown>;

/** Answers the exports of the entry `specifier`, given the directory the build wrote its files in. */
type EntryLoader = (specifier: string, builtDirectory: string) => Promise<EntryExports>;

/** The mark the first registration leaves on `globalThis`. */
const REGISTERED = Symbol.for('@open-tomato/rafa/running-entries');

/** An entry answered by the file the build wrote at `file`, relative to its directory. */
function builtEntry(file: string): EntryLoader {
  return async (specifier, builtDirectory) => {
    const path = join(builtDirectory, file);
    if (!existsSync(path)) {
      throw new Error(`${specifier} cannot be imported by a module: the running rafa has no built file ${path} (a source checkout has none)`);
    }
    try {
      return await import(pathToFileURL(path).href) as EntryExports;
    } catch (error) {
      throw new Error(`${specifier} cannot be imported by a module: the built file ${path} failed to load: ${messageOf(error)}`, { cause: error });
    }
  };
}

/** The entry of the command line, which no module may import. */
const refusedCli: EntryLoader = (specifier) => Promise.reject(
  new Error(`${specifier} cannot be imported by a module: it would start a second rafa command line in this process`),
);

/** Each runtime entry by its key in the published `exports`; see the module note. */
const ENTRIES: Readonly<Record<string, EntryLoader>> = {
  '.': builtEntry('index.js'),
  './cli': refusedCli,
  './plan': builtEntry('plan/index.js'),
  './store': () => import('../effort/store/index.js'),
  './ports': () => import('../ports/index.js'),
  './learning': builtEntry('learning/index.js'),
  './config': builtEntry('config/index.js'),
};

/** What a module writes to import the entry at `key` of `exports`: `./store` is `@open-tomato/rafa/store`. */
function specifierOf(key: string): string {
  return `${RAFA_PACKAGE_NAME}${key.slice(1)}`;
}

/** Every specifier {@link registerRunningEntries} registers, in the order of the published `exports`. */
export const RUNNING_SPECIFIERS: readonly string[] = Object.keys(ENTRIES).map(specifierOf);

/**
 * Registers the running rafa's entries for the rest of the process. A
 * second call does nothing, whatever it is handed; see the module note.
 *
 * @param builtDirectory - The directory holding the built entries: the
 *   one of the file this code runs from, `dist/` in a build, when left
 *   out.
 */
export function registerRunningEntries(builtDirectory: string = dirname(fileURLToPath(import.meta.url))): void {
  if (Object.hasOwn(globalThis, REGISTERED)) return;
  Bun.plugin({
    name: 'rafa-running-entries',
    setup(build) {
      for (const [key, load] of Object.entries(ENTRIES)) {
        const specifier = specifierOf(key);
        build.module(specifier, async () => ({ loader: 'object', exports: await load(specifier, builtDirectory) }));
      }
    },
  });
  Object.defineProperty(globalThis, REGISTERED, { value: true });
}
