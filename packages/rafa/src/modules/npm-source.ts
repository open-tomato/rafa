/**
 * Finds the folder of a module the project installed from npm, for a
 * `modules: [{ npm: '<name>' }]` source.
 *
 * rafa installs nothing: the project's own package manager put the
 * package there, and this module only reads what it left on the disk.
 *
 * ## Where it looks
 *
 * `<project root>/node_modules/<name>`, then the same under each parent
 * folder of the root. The first of those holding a `package.json` is the
 * answer, and the walk stops there. A folder with no `package.json`, and
 * a link whose target is gone, are passed over.
 *
 * ## What it refuses
 *
 * Each refusal is one sentence naming the package:
 *
 *   - A name npm would not install under, such as `../x` or an absolute
 *     path. It is refused before any path is built from it, so a name can
 *     never lead out of a `node_modules` folder.
 *   - A package found in none of the folders. The sentence names no
 *     install command, since rafa does not know the project's package
 *     manager.
 *   - A package whose real path is outside the project root's real path.
 *     A link into `node_modules/.pnpm` stays inside. A copy in a parent
 *     folder of the project does not, and neither does a link to a folder
 *     elsewhere: the sentence names the path found. The walk does not go
 *     on past such a copy, since the first one found is the one the
 *     project's own imports would reach.
 *
 * The project root is the checkout the command runs in, so a linked
 * worktree reads its own install and never the main checkout's.
 *
 * ## Why the disk and not a resolver
 *
 * The name is handed to neither `Bun.resolveSync`, `import.meta.resolve`
 * nor a bare `import()`. With no `node_modules` folder above the
 * importer, bun 1.3.14 answers those from its install cache, which would
 * load a package the project never installed.
 */
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { describeValue, messageOf } from '../core/config/sections.js';
import { isInside } from '../project/package-of.js';
import { selfAndAncestors } from '../project/scope.js';

/** The folder of an installed package, or the one sentence saying why there is none. */
export type NpmSourceFolder =
  | {
    /** The package's folder as found, `<folder>/node_modules/<name>`, with no link in it followed. */
    readonly directory: string;
  }
  | {
    /** Why the source is refused, naming the package. */
    readonly problem: string;
  };

/** The longest name npm takes, its scope included. */
const MAX_NAME_LENGTH = 214;

/**
 * A package name, with or without a scope. Neither part opens with a dot,
 * an underscore or a dash, so no part is `.` or `..`. Capitals are let
 * through: npm refuses them for a new package and still serves old ones.
 */
const PACKAGE_NAME = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/i;

/** The names npm keeps for itself. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(['node_modules', 'favicon.ico']);

/** Whether `name` is one npm would install a package under. */
function isPackageName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && PACKAGE_NAME.test(name) && !RESERVED_NAMES.has(name.toLowerCase());
}

/**
 * The folder of the package `name` installed in the project at
 * `projectRoot`, an absolute path, or the problem refusing it. Never
 * throws; see the module note for the walk and the refusals.
 */
export function findNpmSource(name: string, projectRoot: string): NpmSourceFolder {
  const refused = `npm source ${describeValue(name)} is refused`;
  if (!isPackageName(name)) return { problem: `${refused}: it is not a valid npm package name` };

  const directory = selfAndAncestors(projectRoot)
    .map((folder) => join(folder, 'node_modules', name))
    .find((folder) => existsSync(join(folder, 'package.json')));
  if (directory === undefined) {
    return { problem: `${refused}: it is not installed in the project ${projectRoot}, and rafa installs no module itself` };
  }

  try {
    const real = realpathSync(directory);
    if (isInside(realpathSync(projectRoot), real)) return { directory };
    const found = real === directory
      ? directory
      : `${directory}, a link to ${real}`;
    return { problem: `${refused}: it was found at ${found}, outside the project ${projectRoot}` };
  } catch (error) {
    return { problem: `${refused}: the real path of ${directory} or of the project ${projectRoot} cannot be read: ${messageOf(error)}` };
  }
}
