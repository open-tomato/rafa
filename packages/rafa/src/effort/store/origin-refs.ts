/**
 * What a clone knows of `origin`, read with git: the branches under
 * `refs/remotes/origin/` with their tips, and the commits reachable from
 * a list of tips.
 *
 * Both readings decide what a push may carry (`row-scope.ts`), so both
 * err to the short side: a name or a commit left out only leaves rows
 * held, and one answered wrongly publishes them. Neither asks the
 * network, and neither writes to the repository or the store.
 *
 * ## A failure answers nothing, with a reason
 *
 * Neither function throws. A folder that does not exist or is no
 * repository, a git that cannot be started and a git that exits non-zero
 * each answer an empty reading whose `problem` says why, and what git
 * printed before it failed is dropped. A caller that never looks at
 * `problem` therefore holds rows and publishes none.
 *
 * A repository with no `origin` is no failure: it answers no branch and
 * a null `problem`.
 *
 * ## The branches
 *
 * {@link readOriginRefs} leaves out every symbolic ref, such as the
 * `refs/remotes/origin/HEAD` a clone writes: it is another ref's name,
 * not a branch of its own. A ref called `HEAD` is left out when it is
 * not symbolic too, since `HEAD` is never a branch name.
 *
 * The names are what the clone last heard: a branch deleted on `origin`
 * is answered until a fetch prunes it.
 *
 * ## The commits
 *
 * {@link readReachableCommits} runs `git rev-list --ignore-missing
 * --missing=allow-any --stdin`. A clone often lacks a tip, or a commit
 * under one it has. Measured on git 2.53.0 over a tip whose parent
 * object is gone: without `--missing=allow-any` the walk exits 128 with
 * `Failed to traverse parents`; with it, it exits 0 and answers the
 * commits it could reach.
 *
 * Every tip is in the answer, one absent from the clone included, which
 * `rev-list` alone does not print: the tip itself was seen on `origin`.
 *
 * Two things that would make a private commit look reachable are shut
 * out, each measured on the same git:
 *
 *   - `--stdin` reads options as well as commits, so a line `--all`
 *     answers every local branch. A tip that is no full object id is
 *     dropped, and neither handed to git nor answered.
 *   - A replace ref (`git replace --graft`) and the older
 *     `info/grafts` file give a commit parents it does not have. The
 *     walk is run with both turned off, and follows the parents the
 *     commits were pushed with.
 */
import type { PublicRef } from './public-refs.js';
import type { GitResult } from '../../core/git/index.js';

import { spawnSync } from 'node:child_process';
import { devNull } from 'node:os';

import { messageOf } from '../../core/config/sections.js';
import { gitSaid } from '../../core/git/index.js';

import { OBJECT_ID } from './public-refs.js';

/** Where a clone keeps what it knows of `origin`'s branches. */
const ORIGIN_PREFIX = 'refs/remotes/origin/';

/** The name of a remote's default branch pointer, which is no branch. */
const HEAD_REF = 'HEAD';

/** One line a ref: its full name, its tip, and the ref it points at when it is symbolic. */
const REF_FORMAT = '%(refname)%09%(objectname)%09%(symref)';

/** Fields a {@link REF_FORMAT} line holds. */
const REF_FIELD_COUNT = 3;

/** The walk; see the module note for each option. */
const REACHABLE_ARGS = ['rev-list', '--ignore-missing', '--missing=allow-any', '--stdin'];

/**
 * Bytes one git command may print. The walk prints 41 a commit, so this
 * holds over six million; past it the reading fails and answers nothing.
 */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** The branches `origin` holds, as far as this clone knows. */
export interface OriginRefsReading {
  /** Each branch, named without `origin/`, with its tip, by name; empty when git failed. */
  readonly refs: readonly PublicRef[];
  /** Why nothing could be read, or null when git answered. */
  readonly problem: string | null;
}

/** The commits reachable from a list of tips, as far as this clone holds them. */
export interface ReachableCommitsReading {
  /** The full object ids, the tips among them; empty when git failed. */
  readonly commits: ReadonlySet<string>;
  /** Why nothing could be read, or null when git answered. */
  readonly problem: string | null;
}

/**
 * Runs git in `cwd` with `input` on its standard input. Never throws: a
 * git that could not be started or was cut off is a failed result.
 */
function runGit(cwd: string, args: readonly string[], input = ''): GitResult {
  const result = spawnSync('git', [...args], {
    cwd,
    input,
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C', GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: devNull },
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  if (result.error !== undefined) {
    return { ok: false, stdout: '', stderr: `could not run git in ${cwd}: ${messageOf(result.error)}` };
  }
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** The reason a failed `command` is answered with. */
function problemOf(command: string, result: GitResult): string {
  const said = gitSaid({ ...result, stdout: '' });
  return said === ''
    ? `git ${command} failed`
    : `git ${command} failed: ${said}`;
}

/** The lines of `stdout` that hold anything. */
function linesOf(stdout: string): readonly string[] {
  return stdout.split('\n').filter((line) => line !== '');
}

/** The branch one {@link REF_FORMAT} line names, or null for a line that names none. */
function branchOf(line: string): PublicRef | null {
  const fields = line.split('\t');
  const [name = '', tipOid = '', target = ''] = fields;
  if (fields.length !== REF_FIELD_COUNT || !name.startsWith(ORIGIN_PREFIX) || target !== '') return null;

  const ref = name.slice(ORIGIN_PREFIX.length);
  return ref === HEAD_REF || !OBJECT_ID.test(tipOid)
    ? null
    : { ref, tipOid };
}

/**
 * The branches under `refs/remotes/origin/` in the repository `cwd` is
 * in, each named without `origin/` and with its tip, sorted by name.
 * Symbolic refs and any ref called `HEAD` are left out.
 *
 * Answers none with a null `problem` for a repository with no `origin`,
 * and none with the reason when git failed. Never throws.
 */
export function readOriginRefs(cwd: string): OriginRefsReading {
  const result = runGit(cwd, ['for-each-ref', `--format=${REF_FORMAT}`, ORIGIN_PREFIX]);
  if (!result.ok) return { refs: [], problem: problemOf('for-each-ref', result) };

  const refs = linesOf(result.stdout)
    .map(branchOf)
    .filter((ref) => ref !== null);
  return { refs, problem: null };
}

/**
 * The commits reachable from `tips` in the repository `cwd` is in, every
 * tip included, whether or not the clone holds it. A commit the clone
 * lacks ends its line of the walk there. A tip that is no full object id
 * is dropped.
 *
 * Answers no commit, tips included, with the reason when git failed.
 * With no tip left to walk from it answers none and runs no git. Never
 * throws. See the module note.
 */
export function readReachableCommits(cwd: string, tips: readonly string[]): ReachableCommitsReading {
  const walked = [...new Set(tips.filter((tip) => OBJECT_ID.test(tip)))];
  if (walked.length === 0) return { commits: new Set(), problem: null };

  const result = runGit(cwd, REACHABLE_ARGS, `${walked.join('\n')}\n`);
  if (!result.ok) return { commits: new Set(), problem: problemOf('rev-list', result) };
  return { commits: new Set([...walked, ...linesOf(result.stdout)]), problem: null };
}
