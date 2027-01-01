/**
 * The entries a project's git history suggests for its record of moves:
 * the reading behind `rafa moves propose`.
 *
 * {@link readProposal} compares two commits, the merge base of a base
 * branch with HEAD and HEAD itself, and answers one entry per rename git
 * sees between them. It writes nothing, and uncommitted work is left out.
 *
 * ## The base
 *
 * `base` is looked up as a local branch, then as a branch of `origin`, then
 * as anything else git can name: a tag, a sha, `HEAD~3`. The caller passes
 * a name; which one stands in for a missing argument is its rule.
 *
 * ## What is one entry
 *
 * Only a rename counts. A copy, an added file and a deleted file suggest
 * nothing, however alike two of them look to a person.
 *
 * A folder is one entry when all of this holds, and the topmost folder that
 * passes wins:
 *
 *   - every file it held at the merge base was renamed;
 *   - each kept its path below the folder, and all went to one new folder;
 *   - HEAD holds no file under the old name. A file added there since, or a
 *     move of `docs` to `docs/guide`, keeps `docs` a name in use, and an
 *     entry for it would call a living folder old;
 *   - the new folder is not the root of the project, which has no name.
 *
 * So the only file of a folder, moved to another folder under its own name,
 * reads as the folder's move. Any other rename is an entry of its own file.
 *
 * Git pairs the files, by their content. Between files with the same
 * content, empty ones above all, it can pair two that are not each other's,
 * and a folder holding such a file then falls apart into entries of files.
 * That is one reason why a person reads the entries before accepting them.
 *
 * ## What is left out
 *
 * A move the project's record holds, whatever versions it has there. That
 * is an entry with the same two names, or one of a folder that already
 * takes this path to its new place. Paths are compared normalised.
 *
 * ## The versions
 *
 * They are suggestions, counted from the project's version, or from `0.0.0`
 * when it has none: `validFrom` is `0.0.0`, `validTo` the next minor and
 * `expires` the next major. A prerelease counts as its release, so
 * `1.0.0-rc.1` gives `1.1.0` and `2.0.0`. `owner` is empty, which the config
 * refuses, so a person has to fill it in. The config also refuses an entry
 * whose old name the record holds with another new one over the same
 * versions; there the person sets `validFrom` too.
 *
 * ## The refusals
 *
 * No reading throws on what git says. Each way it can fail has a name, a
 * {@link ProposalRefusal}, and the caller has the words for it. Git exits
 * without a word when a name does not resolve and when two histories share
 * no commit, and says something about any other failure: that is how the
 * three are told apart. A shallow clone that ends before the merge base
 * reads as unrelated histories.
 *
 * ## How git is asked
 *
 * In the directory the runner was made for, the root of the project. Paths
 * are relative to it, also where it is a folder of a larger repository
 * (`--relative`); a file that crossed its edge is no rename there. `-z`
 * keeps a path with a space or a line break whole.
 */
import type { MoveEntry } from '@open-tomato/rafa/core/config';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';

import { posix } from 'node:path';

import { gitSaid } from '@open-tomato/rafa/core/git';
import { parseSemanticVersion } from '@open-tomato/rafa/project/semantic-version';

import { plainPath } from './path-rewriter.js';

/** The version a project without one is counted from, and the first one an old name is valid in. */
const FIRST_VERSION = '0.0.0';

/** What `git rev-parse` prints for a commit, in either of git's hashes. */
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A suggested entry: one of the record, of a path, with no `stage`. */
export type ProposedMove = Omit<MoveEntry, 'kind' | 'stage'> & { readonly kind: 'path' };

/**
 * Why there is no proposal:
 *
 *   - `base-reads-as-option`: the base opens with `-`; git is not run;
 *   - `base-not-found`: no branch, tag or commit has the name;
 *   - `unrelated-histories`: the base and HEAD share no commit;
 *   - `git-failed`: git could not do what it was asked, and said why.
 */
export type ProposalRefusal = 'base-reads-as-option' | 'base-not-found' | 'unrelated-histories' | 'git-failed';

/** What git suggests, or why it could not be read. */
export type ProposalReading =
  | {
    readonly ok: true;
    /** The base as it was given. */
    readonly base: string;
    /** The sha of the commit HEAD was compared with. */
    readonly mergeBase: string;
    /** The suggested entries by their old name, empty when nothing was renamed. */
    readonly entries: readonly ProposedMove[];
  }
  | {
    readonly ok: false;
    /** The base as it was given. */
    readonly base: string;
    readonly refusal: ProposalRefusal;
    /** What git said, or nothing when it was silent or not run. */
    readonly said: string;
  };

/** What {@link readProposal} reads. */
export interface ProposalOptions {
  /** The branch, tag or commit to compare HEAD with. */
  readonly base: string;
  /** The entries of the project's own record. */
  readonly recorded: readonly MoveEntry[];
  /** The project's version, or null when it has none (`./project-version.ts`). */
  readonly version: string | null;
  /** Runs git in the root of the project. */
  readonly git: GitRunner;
}

/** A path and the one it became. */
interface Rename {
  readonly old: string;
  readonly new: string;
}

/** What a diff says about renames. */
interface TreeChange {
  /** The files that were renamed. */
  readonly renames: readonly Rename[];
  /** Every path HEAD holds and the merge base did not. */
  readonly arrived: readonly string[];
}

/** A value read from git, or why there is none. */
type GitReading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: ProposalRefusal; readonly said: string };

/** The refusal for a git command that did not answer; `silent` is the one for a git that said nothing. */
function refusedBy(result: GitResult, silent: ProposalRefusal): GitReading<never> {
  const said = gitSaid(result);
  return { ok: false, refusal: said === ''
    ? silent
    : 'git-failed', said };
}

/** The commit `base` names; see "The base". */
function readBaseCommit(base: string, git: GitRunner): GitReading<string> {
  if (base.startsWith('-')) return { ok: false, refusal: 'base-reads-as-option', said: '' };
  let problem = '';
  // Its error stream alone: for a range, git prints the commits of it and then fails without a word.
  for (const name of [`refs/heads/${base}`, `refs/remotes/origin/${base}`, base]) {
    const result = git(['rev-parse', '--verify', '--quiet', `${name}^{commit}`]);
    const commit = result.stdout.trim();
    if (result.ok && COMMIT.test(commit)) return { ok: true, value: commit };
    if (!result.ok && problem === '') problem = result.stderr.trim();
  }
  return refusedBy({ ok: false, stdout: '', stderr: problem }, 'base-not-found');
}

/** The commit `commit` and HEAD last shared. */
function readMergeBase(commit: string, git: GitRunner): GitReading<string> {
  const result = git(['merge-base', commit, 'HEAD']);
  return result.ok
    ? { ok: true, value: result.stdout.trim() }
    : refusedBy(result, 'unrelated-histories');
}

/** What `git diff --name-status -z` printed, read; a rename and a copy hold two paths, any other line one. */
function parseChange(listing: string): TreeChange {
  const fields = listing.split('\0');
  const renames: Rename[] = [];
  const arrived: string[] = [];
  for (let at = 0; at + 1 < fields.length;) {
    const status = fields[at] ?? '';
    const from = fields[at + 1] ?? '';
    const isPair = /^[RC]/.test(status);
    const to = isPair
      ? fields[at + 2] ?? ''
      : from;
    if (status.startsWith('R')) renames.push({ old: from, new: to });
    if (isPair || status === 'A') arrived.push(to);
    at += isPair
      ? 3
      : 2;
  }
  return { renames, arrived };
}

/** What changed between `mergeBase` and HEAD. */
function readChange(mergeBase: string, git: GitRunner): GitReading<TreeChange> {
  const result = git(['diff', '--name-status', '-z', '--find-renames', '--relative', mergeBase, 'HEAD', '--']);
  return result.ok
    ? { ok: true, value: parseChange(result.stdout) }
    : refusedBy(result, 'git-failed');
}

/** Every file `mergeBase` held. */
function readFiles(mergeBase: string, git: GitRunner): GitReading<readonly string[]> {
  const result = git(['ls-tree', '-r', '-z', '--name-only', mergeBase]);
  return result.ok
    ? { ok: true, value: result.stdout.split('\0').filter((path) => path !== '') }
    : refusedBy(result, 'git-failed');
}

/** The folders `path` is in, topmost first. */
function foldersOf(path: string): readonly string[] {
  const names = path.split('/').slice(0, -1);
  return names.map((_, at) => names.slice(0, at + 1).join('/'));
}

/** The folder that took the place of `folder` when `path`, a file in it, became `renamed`, or null when none did, the root included. */
function newFolderOf(folder: string, path: string, renamed: string | undefined): string | null {
  const below = path.slice(folder.length);
  return renamed !== undefined && renamed.endsWith(below)
    ? renamed.slice(0, -below.length)
    : null;
}

/** Each folder of `files`, the merge base's, with the one it became as a whole, or null; see "What is one entry". */
function movedFolders(files: readonly string[], change: TreeChange): ReadonlyMap<string, string | null> {
  const renamed = new Map(change.renames.map((rename) => [rename.old, rename.new]));
  const moved = new Map<string, string | null>();
  for (const path of files) {
    for (const folder of foldersOf(path)) {
      const target = newFolderOf(folder, path, renamed.get(path));
      const agreed = !moved.has(folder) || moved.get(folder) === target;
      moved.set(folder, agreed
        ? target
        : null);
    }
  }
  for (const folder of change.arrived.flatMap(foldersOf)) moved.set(folder, null);
  return moved;
}

/** The renames of `change` with those of a whole folder made one, by their old name. */
function foldRenames(files: readonly string[], change: TreeChange): readonly Rename[] {
  const moved = movedFolders(files, change);
  const folded = new Map<string, string>();
  for (const rename of change.renames) {
    const folder = foldersOf(rename.old).find((name) => typeof moved.get(name) === 'string');
    const target = folder === undefined
      ? null
      : moved.get(folder) ?? null;
    if (folder === undefined || target === null) folded.set(rename.old, rename.new);
    else folded.set(folder, target);
  }
  return [...folded]
    .map(([from, to]) => ({ old: from, new: to }))
    .sort((left, right) => left.old < right.old
      ? -1
      : 1);
}

/** True when `entry`, one of the project's record, states `rename` or the move of a folder that does it. */
function states(entry: MoveEntry, rename: Rename): boolean {
  if (entry.kind !== 'path') return false;
  const from = plainPath(entry.old);
  const to = plainPath(entry.new);
  if (from === rename.old) return to === rename.new;
  return rename.old.startsWith(`${from}/`)
    && posix.join(to, rename.old.slice(from.length)) === rename.new;
}

/** The versions suggested for a project at `version`. Throws when it is none, which no reader of it lets through. */
function versionsAfter(version: string): Pick<ProposedMove, 'validTo' | 'expires'> {
  const parsed = parseSemanticVersion(version);
  if (parsed === null) throw new Error(`the version of the project is "${version}", which is no version`);
  return {
    validTo: `${String(parsed.major)}.${String(parsed.minor + 1)}.0`,
    expires: `${String(parsed.major + 1)}.0.0`,
  };
}

/** The entry suggested for `rename`, its fields in the order a record has them. */
function entryFor(rename: Rename, versions: Pick<ProposedMove, 'validTo' | 'expires'>): ProposedMove {
  return {
    old: rename.old,
    new: rename.new,
    kind: 'path',
    validFrom: FIRST_VERSION,
    validTo: versions.validTo,
    owner: '',
    expires: versions.expires,
  };
}

/**
 * The entries the commits since `base` suggest for the project's record.
 * Never throws on what git answers; see the module note.
 */
export function readProposal({ base, recorded, version, git }: ProposalOptions): ProposalReading {
  const versions = versionsAfter(version ?? FIRST_VERSION);
  const refuse = ({ refusal, said }: { refusal: ProposalRefusal; said: string }): ProposalReading => ({ ok: false, base, refusal, said });

  const commit = readBaseCommit(base, git);
  if (!commit.ok) return refuse(commit);
  const mergeBase = readMergeBase(commit.value, git);
  if (!mergeBase.ok) return refuse(mergeBase);
  const change = readChange(mergeBase.value, git);
  if (!change.ok) return refuse(change);
  const files = readFiles(mergeBase.value, git);
  if (!files.ok) return refuse(files);

  const entries = foldRenames(files.value, change.value)
    .filter((rename) => !recorded.some((entry) => states(entry, rename)))
    .map((rename) => entryFor(rename, versions));
  return { ok: true, base, mergeBase: mergeBase.value, entries };
}
