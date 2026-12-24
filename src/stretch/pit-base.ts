/**
 * The base reading of the pit stop (#1770): how far the default branch has
 * moved since the stretch started, and whether `stretch/<n>` still merges
 * with it. In stretch 119 `integration` gained two pull requests and
 * `stretch/119` stopped merging into it, and only a follow-ups record
 * found it (#1761). The reading decides nothing; its reader does.
 *
 * ## What is read, in order
 *
 * 1. `git fetch origin <default>`, so the reading is never taken from a
 *    stale `origin/<default>`.
 * 2. The commit `origin/<default>` names. The later commands are handed
 *    that sha and not the ref, since every worktree of the repository
 *    shares its refs and another session's fetch may move the ref between
 *    two of them.
 * 3. The stretch's start commit. `stretch.json` records none, so it is
 *    derived: the newest first-parent commit of the default branch whose
 *    committer date is at or before `startedAt`. Measured on 2026-12-24 for
 *    stretches 119, 120 and 121, it named the commit each `stretch/<n>`
 *    started at. A commit made before `startedAt` and pushed after it is
 *    read as one the stretch started with.
 * 4. The count of commits on the default branch since that start commit.
 * 5. `git merge-tree --write-tree` of the default branch and the stretch
 *    branch, and the files it conflicts on.
 *
 * The first command that fails ends the reading, held as not read with
 * what git said.
 *
 * {@link readPushedBase} is the same reading of the stretch branch as it
 * was pushed: it runs `git fetch origin stretch/<n>` first and merges
 * `origin/stretch/<n>`. The pit stop reads that one, since a pull request
 * merged on GitHub moves the local branch only when something pulls it,
 * and `rafa stretch item --resume` over a pull request merged already
 * pulls nothing.
 *
 * ## What it writes
 *
 * A fetch moves the `origin/` ref it names and `FETCH_HEAD`, and `merge-tree`
 * adds the merged tree to the object database. No branch, no tag, no index
 * and no file of the checkout is touched, so it is safe in a dirty
 * checkout.
 *
 * ## How a conflict is told from a failure
 *
 * `git merge-tree` exits 1 for a conflicted merge and for a branch it
 * cannot resolve, and the runner answers only whether git exited 0. The
 * output tells them apart: a conflicted merge opens with the merged tree's
 * object id, and a failed one writes nothing on stdout. `-z` keeps git from
 * quoting a path. The measurements are in the module note of
 * `packages/rafa-pr/src/pr/triage/conflict.ts`, whose reader does the same;
 * it is not on that package's facade, which is all a file here may import.
 *
 * git's documentation warns that a conflicted merge may name no file, so
 * {@link BaseReading.clean} is read from the exit and never from an empty
 * list.
 */
import type { Reading } from './pit-readings.js';
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';

import { gitSaid } from '@open-tomato/rafa/core/git';

/** What the base is read for: three fields of the stretch's `stretch.json`, under its names. */
export interface BaseQuery {
  /**
   * The stretch branch, `stretch/<n>`, as git resolves it in the runner's
   * checkout: the local branch. {@link readBase} does not fetch it, so a
   * caller whose local branch may be behind reads through
   * {@link readPushedBase}.
   */
  readonly branch: string;
  /** The branch the stretch was started from, without its remote. */
  readonly defaultBranch: string;
  /** When the stretch started, as ISO 8601. */
  readonly startedAt: string;
}

/** Where the default branch stands against the stretch. */
export interface BaseReading {
  readonly defaultBranch: string;
  /** The full sha `origin/<default>` named after the fetch. */
  readonly sha: string;
  /** The full sha of the commit the stretch started at; see the module note. */
  readonly startSha: string;
  /** The commits the default branch gained since {@link startSha}. */
  readonly commits: number;
  /** Whether the stretch branch merges with the default branch without a conflict. */
  readonly clean: boolean;
  /** The conflicted files in git's order, each once; empty for a clean merge, and for a conflict git names no file of. */
  readonly conflicts: readonly string[];
}

/** The remote the default branch is read from. */
const REMOTE = 'origin';

/** The characters of a sha the line prints. */
const SHORT_SHA = 7;

/** The record separator of `-z` output. */
const NUL = '\0';

/** A full object id: 40 hex digits under SHA-1, 64 under SHA-256. */
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** A count as `git rev-list --count` writes it. */
const COUNT = /^\d+$/;

/** A git command the reading could not go past; its message is the reason. */
class BaseReadError extends Error {}

/** The reason `args` gave no reading: the command, and what git said on one line. */
function failed(args: readonly string[], result: GitResult): BaseReadError {
  const said = gitSaid(result).split(/\s*\n\s*/)
    .join(' ');
  const command = `git ${args.join(' ')} failed`;
  return new BaseReadError(said === ''
    ? command
    : `${command}: ${said}`);
}

/** The trimmed stdout of `args`, or a {@link BaseReadError}. */
function read(git: GitRunner, args: readonly string[]): string {
  const result = git(args);
  if (!result.ok) throw failed(args, result);
  return result.stdout.trim();
}

/**
 * The commit the stretch started at. `startedAt` is parsed here first,
 * since git reads a date it cannot parse as now and would answer the
 * branch's head.
 */
function startCommit(git: GitRunner, query: BaseQuery, sha: string): string {
  const at = Date.parse(query.startedAt);
  if (Number.isNaN(at)) throw new BaseReadError(`the stretch's startedAt "${query.startedAt}" is not a time`);
  const before = new Date(at).toISOString();
  const start = read(git, ['rev-list', '-1', '--first-parent', `--before=${before}`, sha]);
  if (start === '') {
    throw new BaseReadError(`${REMOTE}/${query.defaultBranch} has no commit from before the stretch started at ${before}`);
  }
  return start;
}

/** The number of commits from `start` to `sha`. */
function commitsSince(git: GitRunner, start: string, sha: string): number {
  const args = ['rev-list', '--count', `${start}..${sha}`];
  const count = read(git, args);
  if (!COUNT.test(count)) throw new BaseReadError(`git ${args.join(' ')} answered "${count}", expected a count`);
  return Number(count);
}

/** Whether `branch` merges with `sha`, and the files it conflicts on; see the module note. */
function readMerge(git: GitRunner, sha: string, branch: string): Pick<BaseReading, 'clean' | 'conflicts'> {
  const args = ['merge-tree', '--write-tree', '--name-only', '-z', sha, branch];
  const result = git(args);
  if (result.ok) return { clean: true, conflicts: [] };
  const [tree = '', ...records] = result.stdout.split(NUL);
  if (!OBJECT_ID.test(tree)) throw failed(args, result);
  // An empty record closes the file list; git's messages follow it.
  const end = records.indexOf('');
  return {
    clean: false,
    conflicts: end < 0
      ? records
      : records.slice(0, end),
  };
}

/**
 * Reads where the default branch stands against the stretch, through
 * `git`, a runner made for a checkout of the repository; see the module
 * note. A failed command, or a `startedAt` that is no time, is not read
 * with its reason, never a moved or unmoved base.
 */
export function readBase(git: GitRunner, query: BaseQuery): Reading<BaseReading> {
  const { branch, defaultBranch } = query;
  try {
    read(git, ['fetch', REMOTE, defaultBranch]);
    const sha = read(git, ['rev-parse', '--verify', `${REMOTE}/${defaultBranch}^{commit}`]);
    const startSha = startCommit(git, query, sha);
    const commits = commitsSince(git, startSha, sha);
    return { ok: true, value: { defaultBranch, sha, startSha, commits, ...readMerge(git, sha, branch) } };
  } catch (error) {
    if (error instanceof BaseReadError) return { ok: false, reason: error.message };
    throw error;
  }
}

/**
 * {@link readBase} over the stretch branch as origin holds it, fetched
 * first; the local branch is neither read nor moved. A failed fetch of it
 * is not read with its reason.
 */
export function readPushedBase(git: GitRunner, query: BaseQuery): Reading<BaseReading> {
  const args = ['fetch', REMOTE, query.branch];
  const fetched = git(args);
  if (!fetched.ok) return { ok: false, reason: failed(args, fetched).message };
  return readBase(git, { ...query, branch: `${REMOTE}/${query.branch}` });
}

/** How the merge half of the line reads. */
function mergeText({ clean, conflicts }: BaseReading): string {
  if (clean) return 'merges clean';
  return conflicts.length === 0
    ? 'conflicts, in no file git names'
    : `conflicts in ${conflicts.join(', ')}`;
}

/**
 * The line `rafa stretch item` prints for the base:
 * `Base: <default> at <short sha>, <k> commits since the stretch started; merges clean.`,
 * the same line ending `conflicts in <file>, <file>.`, or
 * `Base: not read, <reason>`.
 */
export function renderBase(reading: Reading<BaseReading>): string {
  if (!reading.ok) return `Base: not read, ${reading.reason}`;
  const { defaultBranch, sha, commits } = reading.value;
  const counted = commits === 1
    ? '1 commit'
    : `${String(commits)} commits`;
  return `Base: ${defaultBranch} at ${sha.slice(0, SHORT_SHA)}, ${counted} since the stretch started; ${mergeText(reading.value)}.`;
}
