/**
 * The commit that made a move, looked up in the project's git history for
 * the message of `./failure.ts`.
 *
 * {@link findMoveCommit} answers the full sha of the newest commit, of
 * those HEAD reaches, that removed the entry's old path. A folder is
 * removed by the commit that took the last file out of it: one that
 * deleted a file and left others there is passed over.
 *
 * ## When it answers null
 *
 *   - the entry is a config key, which has no path; git is not run;
 *   - the path was never tracked, or never removed;
 *   - the clone is shallow and the commit is not in it. The oldest commit
 *     it holds reads as one that added every file, so it is never named;
 *   - a merge commit removed the path itself, as no branch it joined had:
 *     git shows no changes of its own for a merge;
 *   - git failed, for any reason. The message is complete without the
 *     commit, so the failure is not worth stopping a check for.
 *
 * ## How git is asked
 *
 * With one `git log`, in the directory the runner was made for, which is
 * the root of the project. The entry's paths are relative to it, also
 * where it is a folder of a larger repository. Three options are there for
 * a wrong answer they prevent:
 *
 *   - `-t` lists the folders a commit removed and not only the files,
 *     which tells an emptied folder from one that lost a file;
 *   - `--full-history` keeps both sides of a merge. Without it git follows
 *     the first parent that agrees with the merge, and misses the move
 *     when that is a branch the path was never on;
 *   - `--literal-pathspecs` takes a `*` or a leading `:` as part of a name.
 *
 * `--relative` prints paths as the entry has them, relative to the
 * project. `--no-follow` and `--no-show-signature` undo two settings of a
 * person's git config: `log.follow` misses the move once another file is
 * renamed to the old name, and `log.showSignature` prints lines before the
 * sha.
 */
import type { MoveEntry } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { plainPath } from './path-rewriter.js';

/** The `git log` that lists each commit removing something at or under a path, newest first. */
const REMOVALS = [
  '--literal-pathspecs',
  'log',
  '--full-history',
  '--no-follow',
  '--no-show-signature',
  '--format=%H',
  '--name-status',
  '-z',
  '-t',
  '--relative',
  '--diff-filter=D',
  '--',
];

/** The status before a removed path. The first one of a commit comes after a line break. */
const REMOVED = /^\n?D$/;

/** The first commit in `listing`, what {@link REMOVALS} printed, that removed `path` itself. */
function removerOf(path: string, listing: string): string | null {
  const fields = listing.split('\0');
  let commit: string | null = null;
  for (let at = 0; at < fields.length; at += 1) {
    if (!REMOVED.test(fields[at] ?? '')) {
      commit = fields[at] ?? null;
      continue;
    }
    // A status is followed by its path, which is read here and never as a commit.
    at += 1;
    if (fields[at] === path) return commit;
  }
  return null;
}

/** The sha of the commit that made `move`, or null. `git` runs in the project's root; see the module note. */
export function findMoveCommit(move: MoveEntry, git: GitRunner): string | null {
  if (move.kind !== 'path') return null;
  const path = plainPath(move.old);
  const { ok, stdout } = git([...REMOVALS, path]);
  return ok
    ? removerOf(path, stdout)
    : null;
}
