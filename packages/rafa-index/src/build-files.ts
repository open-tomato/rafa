/**
 * The files an index's builds are kept in, and the four things done with
 * a finished one: {@link swapInBuild} makes it the serving build,
 * {@link heldBuilds} lists it, {@link pointAtBuild} goes back to it and
 * {@link pruneBuilds} deletes it. Nothing here opens a build to write it:
 * a named build holds the bytes it was made with until it is deleted.
 *
 * ## The names
 *
 * For an index file `<store>.index.sqlite`, all in one directory:
 *
 *   - `<store>.index.<build>.sqlite` is one named build, `<build>` the
 *     name `build-name.ts` makes.
 *   - `<store>.index.sqlite` is a hard link to the serving build, the one
 *     name a reader opens. An index made before builds had names is a
 *     plain file there, with no named build behind it.
 *   - `<store>.index.sqlite.link-<build>` is the link a swap makes before
 *     it renames it, gone once the swap ends.
 *
 * A name a person hands in is compared with the builds held and never
 * joined into a path.
 *
 * ## The swap
 *
 * The finished file is renamed to its build's name, linked under the
 * temporary name, and that link is renamed over the index file in one
 * step, so a reader opening the name finds the old build or the new one
 * whole. A rename of one link over another link of the same file does
 * nothing and leaves both names, so the temporary name is removed after
 * every swap, and pointing at the build that already serves makes none.
 *
 * A temporary name already there is refused, naming it, and left as it
 * was found: another swap to that build is running, or one was cut short.
 * A failed swap leaves the index file as it was, and removes its own
 * temporary link and the build it was swapping in.
 *
 * ## The serving build
 *
 * It is known by the name inside the index file ({@link servingBuild}),
 * never by its inode: a directory restored from a backup may hold two
 * files where there was one with two names.
 */
import type { BuildNameParts } from './build-name.js';
import type { LoaderState } from './loader.js';

import { existsSync, linkSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, parse } from 'node:path';

import { readBuildName } from './build-name.js';
import { openDatabase } from './loader.js';
import { readIndexMeta } from './schema.js';

/** A rebuild, or a change of the build that serves, refused before the index file was changed. */
export class IndexRebuildRefusal extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'IndexRebuildRefusal';
  }
}

/** One named build held beside the index file: its name, the name's parts and its file. */
export interface HeldBuild extends BuildNameParts {
  readonly name: string;
  /** The build's file, never to be written. */
  readonly path: string;
}

/** The calls a swap makes on the file system, each `node:fs`'s own when left out; a test hands one that fails. */
export interface SwapCalls {
  readonly link?: (from: string, to: string) => void;
  readonly rename?: (from: string, to: string) => void;
}

/** The suffix between the index file's name and the build's in a swap's temporary link. */
export const LINK_SUFFIX = '.link-';

/** The file of the build `name`, a name `build-name.ts` made and never one a person handed in. */
export function buildFilePath(indexPath: string, name: string): string {
  const { dir, ext, name: stem } = parse(indexPath);
  return join(dir, `${stem}.${name}${ext}`);
}

/** The temporary link of a swap to the build `name`. */
export function swapLinkPath(indexPath: string, name: string): string {
  return `${indexPath}${LINK_SUFFIX}${name}`;
}

/** The parts of `name`, `null` when it is no build's. */
function partsOf(name: string): BuildNameParts | null {
  try {
    return readBuildName(name);
  } catch {
    return null;
  }
}

/**
 * The named builds held beside the index file, oldest first. Any other
 * file is passed over, the index file itself and a build still being
 * made among them.
 */
export function heldBuilds(indexPath: string): readonly HeldBuild[] {
  const { ext, name: stem } = parse(indexPath);
  const prefix = `${stem}.`;
  const directory = dirname(indexPath);
  const builds = readdirSync(directory).flatMap((file): readonly HeldBuild[] => {
    if (!file.startsWith(prefix) || !file.endsWith(ext)) return [];
    const name = file.slice(prefix.length, file.length - ext.length);
    const parts = partsOf(name);
    return parts === null
      ? []
      : [Object.freeze({ ...parts, name, path: join(directory, file) })];
  });
  // A name opens with its stamp, in one width, so names sort as they were made.
  return Object.freeze(builds.sort((left, right) => (left.name < right.name
    ? -1
    : 1)));
}

/**
 * The name of the serving build, read from inside the index file. `null`
 * when no index file is there, and for an index made before builds had
 * names.
 */
export function servingBuild(indexPath: string, state?: LoaderState): string | null {
  if (!existsSync(indexPath)) return null;
  const database = openDatabase(indexPath, { readonly: true }, state);
  try {
    return readIndexMeta(database)?.build?.name ?? null;
  } finally {
    database.close();
  }
}

/** Refuse while a journal or log beside the index file says a write is in flight or was interrupted. */
export function refuseInFlight(indexPath: string): void {
  for (const suffix of ['-journal', '-wal']) {
    if (existsSync(`${indexPath}${suffix}`)) {
      throw new IndexRebuildRefusal(
        `${indexPath}${suffix} is there, so a write to the index is in flight or was interrupted;`
          + ' stop whatever writes it, then rebuild',
      );
    }
  }
}

/** Whether `error` is the file system saying a name is already taken. */
function isTaken(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

/** Put the index file's name on the build at `path`, by a link renamed over it. See the module note. */
function pointIndexAt(indexPath: string, name: string, path: string, calls: SwapCalls): void {
  const { link = linkSync, rename = renameSync } = calls;
  const linkPath = swapLinkPath(indexPath, name);
  try {
    link(path, linkPath);
  } catch (error) {
    if (!isTaken(error)) throw error;
    throw new IndexRebuildRefusal(
      `${linkPath} is already there, so another swap to that build is running or was interrupted; remove it once none is running`,
      { cause: error },
    );
  }
  try {
    rename(linkPath, indexPath);
  } finally {
    rmSync(linkPath, { force: true });
  }
}

/**
 * Make the finished file at `finishedPath` the serving build, under the
 * name `name`. Refused when a build of that name is held or the swap's
 * temporary link is there. Any failure leaves the index file as it was
 * and no file of this build under its name or the temporary one;
 * `finishedPath` is the caller's to remove.
 */
export function swapInBuild(indexPath: string, finishedPath: string, name: string, calls: SwapCalls = {}): void {
  const { rename = renameSync } = calls;
  const path = buildFilePath(indexPath, name);
  if (existsSync(path)) {
    throw new IndexRebuildRefusal(`${path} is already there, and a named build is never written again`);
  }
  rename(finishedPath, path);
  try {
    pointIndexAt(indexPath, name, path, calls);
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
}

/** What {@link pointAtBuild} may be handed beside the index file and the name. */
export interface PointOptions {
  readonly calls?: SwapCalls;
  /** The loader's process state, the module's own when left out. */
  readonly state?: LoaderState;
}

/**
 * Make the held build `name` the serving one, answering whether a swap was
 * made: `false` when it already serves. Refuses a name no build held has,
 * listing those held, and a write to the index file in flight.
 */
export function pointAtBuild(indexPath: string, name: string, options: PointOptions = {}): boolean {
  const { calls = {}, state } = options;
  const builds = heldBuilds(indexPath);
  const held = builds.find((build) => build.name === name);
  if (held === undefined) {
    const names = builds.length === 0
      ? 'none'
      : builds.map((build) => build.name).join(', ');
    throw new IndexRebuildRefusal(`no build ${JSON.stringify(name)} is held; the builds held are: ${names}`);
  }
  refuseInFlight(indexPath);
  if (servingBuild(indexPath, state) === held.name) return false;
  pointIndexAt(indexPath, held.name, held.path, calls);
  return true;
}

/** Refuse a count of builds to keep that is no whole number from 1. `null` keeps every build. */
export function checkKeepBuilds(keep: number | null): void {
  if (keep !== null && (!Number.isSafeInteger(keep) || keep < 1)) {
    throw new IndexRebuildRefusal(`an index keeps a whole number of builds from 1, or every one, not ${String(keep)}`);
  }
}

/**
 * Delete the oldest named builds past `keep`, answering their names,
 * oldest first. `keep` counts every named build, the serving one included,
 * and `null` keeps them all. The serving build is never deleted: when it
 * is among the oldest, the next oldest goes in its place.
 */
export function pruneBuilds(indexPath: string, keep: number | null, state?: LoaderState): readonly string[] {
  checkKeepBuilds(keep);
  if (keep === null) return Object.freeze([]);
  const builds = heldBuilds(indexPath);
  const past = builds.length - keep;
  if (past <= 0) return Object.freeze([]);
  const serving = servingBuild(indexPath, state);
  const pruned = builds
    .filter((build) => build.name !== serving)
    .slice(0, past);
  for (const build of pruned) rmSync(build.path, { force: true });
  return Object.freeze(pruned.map((build) => build.name));
}
