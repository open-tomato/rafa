/**
 * The workspace row of `rafa doctor`: how many folders the root
 * manifest's `workspaces` globs make members, and each folder a glob
 * matches that holds no `package.json`. Such a folder is mostly what a
 * removed package leaves behind, holding only `node_modules/` or
 * `.turbo/`. Bun installs past it, but the always-run sweeps read every
 * folder a glob names and fail on it, with nothing else pointing at it.
 *
 * ```text
 * workspace  18 members
 * warn: it holds effort: import it before removing the folder. packages/old holds .rafa/effort/; run rafa effort import ...
 * warn: packages/old matches the workspace glob packages/* and holds no package.json; a leftover folder fails ...
 * ```
 *
 * ## What is read, and where
 *
 * {@link readDoctorWorkspace} reads `package.json` at the project root
 * and takes its `workspaces` value in either form the pure readers of
 * `packages/rafa-release/src/release/workspace-packages.ts` accept. It
 * then finds the folders each glob that does not open with `!` matches,
 * one directory level per glob segment: each segment is scanned with
 * `Bun.Glob#scanSync({ onlyFiles: false })` inside each folder the
 * segment before it matched, so a scan never reads deeper than one
 * level. A `**` segment walks down one level at a time and never enters
 * a `node_modules` folder. Inside a matched folder only two paths are
 * checked: `package.json` and `.rafa/effort`. That is why a stray
 * holding a large `node_modules` costs nothing. The matching itself,
 * `!` globs included, is `workspaceManifestPaths` for the member count
 * and `workspaceStrayFolders` for the strays.
 *
 * A project with no root `package.json`, or one whose manifest has no
 * `workspaces` glob, has no workspace, so its reading is
 * `present: false` and the row prints nothing. A root manifest that
 * exists but cannot be read, or that is not a JSON object, gives the
 * `?` line {@link workspaceProblemLine}, which names the problem. The
 * reading is never a throw.
 *
 * ## The lines
 *
 * {@link writeDoctorWorkspace} writes the `workspace  <n> members` line
 * at `info`, in text mode only. For each stray it writes the effort line
 * ({@link workspaceEffortLine}) first when the folder holds
 * `.rafa/effort/`, then the warning ({@link workspaceStrayLine}). The
 * warning names the folder and its glob, and says that a `!` glob in
 * `workspaces` silences a folder matched on purpose. Both are `warn` in
 * text and json mode alike. The json result carries the reading as
 * `workspace`, with its `strays` list. The row only warns: it never
 * changes `doctor`'s exit code and adds no refusal, because bun installs
 * past such a folder.
 */
import type { RafaContext } from '@open-tomato/rafa/core/command';
import type { WorkspaceStray } from '@open-tomato/rafa-release/release/workspace-packages';

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import {
  workspaceManifestPaths,
  workspaceStrayFolders,
} from '@open-tomato/rafa-release/release/workspace-packages';

/** The file name of the root manifest and of each member's. */
const MANIFEST = 'package.json';

/** The folder a stray may hold an effort store in, relative to the stray. */
export const EFFORT_DIR = '.rafa/effort';

/** The folder no scan enters. */
const NODE_MODULES = 'node_modules';

/** The glob segment that matches any depth. */
const GLOBSTAR = '**';

/** What the member count reads as when the root manifest could not be read. */
const UNREAD = '?';

/** The page and paragraph the effort line points to. */
export const EFFORT_IMPORT_POINTER = 'context/effort-store.md, "File exchange happens through rafa effort copy (export) and rafa effort import (import)"';

/** The filesystem reads the row makes; each left out is `node:fs` or Bun's own. */
export interface DoctorWorkspaceSeams {
  /** Reads a file's text. `readFileSync(path, 'utf8')` when left out. */
  readonly workspaceReadText?: (path: string) => string;
  /** Whether anything is at `path`. `existsSync` when left out. */
  readonly workspaceExists?: (path: string) => boolean;
  /** Whether `path` is a directory. `statSync(path).isDirectory()`, false on a failed stat, when left out. */
  readonly workspaceIsDirectory?: (path: string) => boolean;
  /**
   * The entries one glob segment matches directly inside `cwd`, as
   * names. `new Bun.Glob(segment).scanSync({ cwd, onlyFiles: false })`
   * when left out.
   */
  readonly workspaceScan?: (cwd: string, segment: string) => Iterable<string>;
}

/** One stray folder, and whether it holds an effort store. */
export interface DoctorWorkspaceStray extends WorkspaceStray {
  /** True when the folder holds `.rafa/effort/`. */
  readonly effort: boolean;
}

/** The row's reading; `strays` is there in every shape, so json's `workspace.strays` always is. */
export type DoctorWorkspaceReading =
  | { readonly present: false; readonly strays: readonly [] }
  | { readonly present: true; readonly ok: false; readonly problem: string; readonly strays: readonly [] }
  | {
    readonly present: true;
    readonly ok: true;
    /** How many matched folders are members: hold a `package.json` that no `!` glob excludes. */
    readonly members: number;
    /** Every stray folder, sorted by `dir`. */
    readonly strays: readonly DoctorWorkspaceStray[];
  };

/** The reads every seam left out falls back to. */
interface WorkspaceReads {
  readonly readText: (path: string) => string;
  readonly exists: (path: string) => boolean;
  readonly isDirectory: (path: string) => boolean;
  readonly scan: (cwd: string, segment: string) => Iterable<string>;
}

/** Whether `path` is a directory, false when it cannot be stat'd. */
function isDirectoryOnDisk(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The seams with each left out filled in. */
function readsOf(seams: DoctorWorkspaceSeams): WorkspaceReads {
  return {
    readText: seams.workspaceReadText ?? ((path: string): string => readFileSync(path, 'utf8')),
    exists: seams.workspaceExists ?? existsSync,
    isDirectory: seams.workspaceIsDirectory ?? isDirectoryOnDisk,
    scan: seams.workspaceScan
      ?? ((cwd: string, segment: string): Iterable<string> => new Bun.Glob(segment).scanSync({ cwd, onlyFiles: false })),
  };
}

/** True for a plain object, the shape a manifest must have. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The glob strings of a `workspaces` value that include, each with its `./` and trailing `/` dropped. */
function includedGlobs(workspaces: unknown): string[] {
  const field = Array.isArray(workspaces)
    ? workspaces
    : isRecord(workspaces)
      ? workspaces['packages']
      : undefined;
  if (!Array.isArray(field)) return [];
  return field.filter((glob): glob is string => typeof glob === 'string' && glob.trim() !== '')
    .map((glob) => glob.trim())
    .filter((glob) => !glob.startsWith('!'))
    .map((glob) => glob.replace(/^(?:\.\/)+/, '').replace(/\/+$/, ''));
}

/** Joins a folder relative to the root and a name below it, `/` between segments. */
function joinRelative(dir: string, name: string): string {
  return dir === ''
    ? name
    : `${dir}/${name}`;
}

/** The folders directly inside `dir` that `segment` matches, never `node_modules`. */
function scanLevel(root: string, dir: string, segment: string, reads: WorkspaceReads): string[] {
  const cwd = join(root, dir);
  if (!reads.isDirectory(cwd)) return [];
  return [...reads.scan(cwd, segment)]
    .map((name) => name.split('\\').join('/'))
    .filter((name) => name !== NODE_MODULES && !name.includes('/'))
    .map((name) => joinRelative(dir, name))
    .filter((path) => reads.isDirectory(join(root, path)));
}

/** `dir` and every folder below it, one level at a time, never entering `node_modules`. */
function descendants(root: string, dir: string, reads: WorkspaceReads): string[] {
  const found = [dir];
  let level = [dir];
  while (level.length > 0) {
    level = level.flatMap((each) => scanLevel(root, each, '*', reads));
    found.push(...level);
  }
  return found;
}

/** The folders `glob` matches under `root`, one directory level per segment. */
export function matchedFolders(root: string, glob: string, seams: DoctorWorkspaceSeams = {}): string[] {
  const reads = readsOf(seams);
  let level = [''];
  for (const segment of glob.split('/').filter((part) => part !== '' && part !== '.')) {
    level = segment === GLOBSTAR
      ? level.flatMap((dir) => descendants(root, dir, reads))
      : level.flatMap((dir) => scanLevel(root, dir, segment, reads));
  }
  return [...new Set(level.filter((dir) => dir !== ''))].sort();
}

/** The row's reading for the project at `root`; see the module note. Never a throw. */
export function readDoctorWorkspace(root: string, seams: DoctorWorkspaceSeams = {}): DoctorWorkspaceReading {
  const reads = readsOf(seams);
  const rootPath = join(root, MANIFEST);
  if (!reads.exists(rootPath)) return { present: false, strays: [] };
  let fields: unknown;
  try {
    fields = JSON.parse(reads.readText(rootPath));
  } catch (error) {
    return { present: true, ok: false, problem: `${rootPath} could not be read: ${messageOf(error)}`, strays: [] };
  }
  if (!isRecord(fields)) return { present: true, ok: false, problem: `${rootPath} is no JSON object`, strays: [] };
  const workspaces = fields['workspaces'];
  const globs = includedGlobs(workspaces);
  if (globs.length === 0) return { present: false, strays: [] };

  const folders = [...new Set(globs.flatMap((glob) => matchedFolders(root, glob, seams)))].sort();
  const manifests = folders.map((dir) => `${dir}/${MANIFEST}`)
    .filter((path) => reads.exists(join(root, path)));
  const members = workspaceManifestPaths(workspaces, manifests).length;
  const strays = workspaceStrayFolders(workspaces, folders, manifests)
    .map((stray) => ({ ...stray, effort: reads.isDirectory(join(root, stray.dir, EFFORT_DIR)) }));
  return { present: true, ok: true, members, strays };
}

/** The members line: `workspace  <n> members`. */
export function workspaceMembersLine(members: number): string {
  return `workspace  ${String(members)} ${members === 1
    ? 'member'
    : 'members'}`;
}

/** The `?` line for a root manifest that could not be read, naming the problem. */
export function workspaceProblemLine(problem: string): string {
  return `workspace  ${UNREAD} members: ${problem}`;
}

/** The warning for one stray folder, with the `!`-glob hint. */
export function workspaceStrayLine(stray: WorkspaceStray): string {
  return `${stray.dir} matches the workspace glob ${stray.glob} and holds no package.json; a leftover folder fails the always-run sweeps. Remove it once nothing in it is needed. A folder matched on purpose is silenced with a !${stray.dir} glob in workspaces.`;
}

/** The line written before the warning of a stray that holds `.rafa/effort/`. */
export function workspaceEffortLine(stray: WorkspaceStray): string {
  return `it holds effort: import it before removing the folder. ${stray.dir} holds ${EFFORT_DIR}/; run rafa effort import ${stray.dir}/${EFFORT_DIR}/effort.sqlite, as ${EFFORT_IMPORT_POINTER} says.`;
}

/**
 * Writes the row: the members line, or the `?` line, at `info` in text
 * mode only; then, for each stray, its effort line when it holds one and
 * its warning, both `warn` in either mode. Nothing for a project with no
 * workspace.
 */
export function writeDoctorWorkspace(
  context: Pick<RafaContext, 'output' | 'outputMode'>,
  reading: DoctorWorkspaceReading,
): void {
  if (!reading.present) return;
  const text = context.outputMode !== 'json';
  if (!reading.ok) {
    if (text) context.output.info(workspaceProblemLine(reading.problem));
    return;
  }
  if (text) context.output.info(workspaceMembersLine(reading.members));
  for (const stray of reading.strays) {
    if (stray.effort) context.output.warn(workspaceEffortLine(stray));
    context.output.warn(workspaceStrayLine(stray));
  }
}
