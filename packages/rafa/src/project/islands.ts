/**
 * Islands: state a linked worktree keeps in a `.rafa/` of its own while
 * the project's state lives in the main checkout's.
 *
 * ## What an island is
 *
 * A linked worktree whose repository tracks its module config file
 * finds its project at the worktree itself, and its state root, the
 * folder whose `.rafa/` is the project scope, in the main checkout
 * (`stateRootOf` in `scope.ts`). Whatever an older rafa wrote under the
 * worktree's own `<root>/.rafa/` is then read by nothing: an ISLAND. It
 * is one when {@link ProjectFound.stateRoot} differs from
 * {@link ProjectFound.root} and `<root>/.rafa/` holds any entry besides
 * {@link ISLAND_IGNORED}, the since-last-command snapshot
 * (`src/status/seen.ts`, whose `SEEN_FILE` spells the same name), which
 * a command writes wherever it ran and is safe to lose. A worktree
 * holding a `.rafa/config.yaml` of its own is an explicit island and
 * keeps its state root at its root, so it is never one.
 *
 * `.rafa/` is gitignored, so git cannot list it: {@link readIsland}
 * lists the folder itself, as `rafa cleanup` does for the worktrees it
 * ticks.
 *
 * ## The warning
 *
 * {@link islandWarning} names the folder, the entries found in it, a
 * directory spelled with a trailing `/`, and the next step: move them
 * into `<stateRoot>/.rafa/`, and for `effort/` run `rafa effort import`
 * on its store file, which merges the rows into the main store rather
 * than overwrite it (`context/effort-store.md`, the file exchange).
 * {@link islandWarningsAt} answers it for a working directory, and
 * `src/rafa.ts` hands it to the dispatcher among the warnings it writes
 * after the start event, so it repeats on every command, in text as a
 * `warn:` line and under `--output=json` as a `log` event at `warn`
 * level, until the folders are gone.
 *
 * A `.rafa/` that cannot be listed for any reason but its absence
 * answers a warning naming the failure, rather than throw out of every
 * command. A working directory the walk refuses answers no warning:
 * the dispatcher reports that refusal itself for the commands that
 * need a project.
 */
import type { ProjectFound, ScopeResolution, ScopeSeams } from './scope.js';
import type { Dirent } from 'node:fs';

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { SCOPE_DIR, resolveScope, ScopeError } from './scope.js';

/** The one entry of a worktree's own `.rafa/` that makes no island; see the module note. */
export const ISLAND_IGNORED = 'status-seen.json';

/** The directory of the effort store under a `.rafa/`. */
const EFFORT_DIR = 'effort';

/** The store file under {@link EFFORT_DIR} that `rafa effort import` takes. */
const EFFORT_STORE_FILE = 'effort.sqlite';

/** An island found: the folder, the state root it should move to, and what it holds. */
export interface Island {
  /** `<root>/.rafa`, the worktree's own folder. */
  readonly dir: string;
  /** `<stateRoot>/.rafa`, the project scope its entries belong in. */
  readonly target: string;
  /** Its entries besides {@link ISLAND_IGNORED}, sorted, a directory ending in `/`. */
  readonly entries: readonly string[];
}

/** Reads one directory: its entries with their types, as `readdirSync` with `withFileTypes` answers. */
export type ListDirectory = (dir: string) => readonly Dirent[];

/** The {@link ListDirectory} over the disk. */
const DISK_LIST: ListDirectory = (dir) => readdirSync(dir, { withFileTypes: true });

/** True when `error` is the absence of the path listed. */
function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

/**
 * The entries of `dir` that make an island, sorted, each directory
 * ending in `/`: every entry but {@link ISLAND_IGNORED}. Empty when
 * `dir` does not exist. Throws when it exists and cannot be listed.
 */
export function islandEntriesIn(dir: string, list: ListDirectory = DISK_LIST): readonly string[] {
  let found: readonly Dirent[];
  try {
    found = list(dir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return found
    .filter((entry) => entry.name !== ISLAND_IGNORED)
    .map((entry) => entry.isDirectory()
      ? `${entry.name}/`
      : entry.name)
    .sort();
}

/**
 * The island of the project `found`, or null when it has none: when
 * its state root is its root, or its root's `.rafa/` holds nothing but
 * {@link ISLAND_IGNORED}. Throws when that folder exists and cannot be
 * listed.
 */
export function readIsland(
  found: Pick<ProjectFound, 'root' | 'stateRoot'>,
  list: ListDirectory = DISK_LIST,
): Island | null {
  if (found.stateRoot === found.root) return null;
  const dir = join(found.root, SCOPE_DIR);
  const entries = islandEntriesIn(dir, list);
  return entries.length === 0
    ? null
    : { dir, target: join(found.stateRoot, SCOPE_DIR), entries };
}

/** The warning line for `island`; see "The warning" in the module note. */
export function islandWarning(island: Island): string {
  const effort = `${EFFORT_DIR}/`;
  const moved = island.entries.filter((entry) => entry !== effort);
  const steps = [
    ...(moved.length === 0
      ? []
      : [`move ${moved.join(', ')} into ${island.target}/`]),
    ...(island.entries.includes(effort)
      ? [`run \`rafa effort import ${join(island.dir, EFFORT_DIR, EFFORT_STORE_FILE)}\` to merge effort/ into the project's store`]
      : []),
  ];
  return `this worktree keeps state rafa no longer reads in ${island.dir}: ${island.entries.join(', ')}; `
    + `the project's state is in ${island.target}. To keep it, ${steps.join(', and ')}, then remove ${island.dir}.`;
}

/** Where {@link islandWarningsAt} reads: the scope seams, the walk and the lister, each defaulting to the disk. */
export interface IslandSeams extends ScopeSeams {
  /** Resolves the scope of a working directory; `resolveScope` by default. */
  readonly resolve?: (start: string, seams: ScopeSeams) => ScopeResolution;
  /** Lists a directory; `readdirSync` by default. */
  readonly list?: ListDirectory;
}

/**
 * The island warning of the project holding `cwd`, as a list of none or
 * one line: none when no project holds it, the walk refuses it, or the
 * project has no island. A `.rafa/` that cannot be listed answers a
 * line naming the failure. See the module note.
 */
export function islandWarningsAt(cwd: string, seams: IslandSeams): readonly string[] {
  const { resolve = resolveScope, list = DISK_LIST, ...scopeSeams } = seams;
  let scope: ScopeResolution;
  try {
    scope = resolve(cwd, scopeSeams);
  } catch (error) {
    if (error instanceof ScopeError) return [];
    throw error;
  }
  if (!scope.found) return [];
  try {
    const island = readIsland(scope, list);
    return island === null
      ? []
      : [islandWarning(island)];
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : String(error);
    return [`cannot list ${join(scope.root, SCOPE_DIR)} for state rafa no longer reads: ${message}`];
  }
}
