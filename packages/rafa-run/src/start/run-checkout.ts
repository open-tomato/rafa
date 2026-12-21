/**
 * Where a run works, settled once the plan file is known to exist: the
 * project root, the checkout (`./checkout.ts` says which is which) and
 * the branch the guard reads and the session record names.
 *
 * Two routes, chosen by the words of the run's line alone:
 *
 *  - Without `--as-worktree` the checkout is the working tree the run
 *    was started in ({@link resolveRunDirs}), and the branch is the one
 *    it stands on, or the plan's own once the offer made on `main`,
 *    `master` or the run's base, or with no branch checked out, has been
 *    taken ({@link resolveRunBranch}). It is null for a run started on no
 *    branch that took no offer, which the guard refuses next.
 *  - Under `--as-worktree` the plan's `feat/<stub>` is added as a linked
 *    worktree at `loop.worktreeDir/<stub>` ({@link addRunWorktree}), or
 *    the worktree an earlier start left there on that branch is reused,
 *    and THAT worktree is the checkout: every git command the loop runs, each
 *    task's commit, the wrap-up, the release and the CI gate, and every
 *    session the run spawns, run there. The branch is the worktree's.
 *    No offer is made and nothing is asked, since the flag is the answer,
 *    and the main checkout is never switched.
 *
 *    Once the worktree is there, added or reused, the command
 *    `loop.worktreeSetup` names runs in it ({@link runWorktreeSetup},
 *    `./worktree-setup.ts`), with the worktree as its `cwd` and the
 *    run's environment, before the settled checkout is answered: so
 *    before the branch guard, the preflight, the suite baseline and
 *    every session, all of which come after the settling. A null key,
 *    the default, runs nothing, and without the flag nothing runs
 *    whatever the key holds. A command that fails or reaches its limit
 *    refuses the run, and the worktree is left where it is for a rerun.
 *
 * The project root the run answers is the same on both routes: the
 * state root the dispatcher resolved, holding `.rafa/` (`./checkout.ts`).
 * So a worktree run still reads its plan, tracker and local config layer
 * there, writes its session record and its store rows there, and serves
 * each session from there — the run's served directory is
 * `.rafa/runs/<session-id>/served/` under the main checkout
 * (`./serving.ts`) — while the session itself starts in the worktree,
 * which holds no `.rafa/` of its own (`.rafa/` is gitignored, and a
 * tracked one refuses the flag first, `./run-setup.ts`). The found root,
 * `request.projectRoot`, is where the base is read with git and what a
 * relative `loop.worktreeDir` outside `.rafa/` is read from; a value
 * under `.rafa/`, the default among them, is read from the state root.
 *
 * ## The base
 *
 * Under `--as-worktree` the base the worktree's branch is cut from is
 * the run's base, `resolveBaseBranch` over git in the found root:
 * `pr.base` when it is set, else the branch `origin/HEAD` names, else
 * the default base. It is the reading the wrap-up makes for the pull
 * request (`./wrap-up-run.ts`), so the branch is cut from the base it
 * is later merged into. The reading is the `base` seam, and a run
 * without the flag makes the same one, on a branch and on a detached
 * HEAD alike.
 *
 * The branch checked out where the run was started is NOT the base. It
 * was once: a run started on a branch `origin` had not got then fetched
 * a ref that was not there, and one started on a detached HEAD handed
 * on the word `HEAD` as a branch (issues #864 and #595). The flag
 * switches nothing in the started checkout, so that checkout's branch
 * says nothing about where the plan's branch belongs. It is still read,
 * with `readCheckedOutBranch`, which answers null on a detached HEAD,
 * for one purpose: when it is not the base, one info line names the
 * base, where the base was read from and what the run was started on
 * ({@link baseLine}). Started on the base, nothing is printed. A
 * detached HEAD is therefore no case of its own on this route.
 *
 * A branch that already exists is not cut again: the base is fetched
 * and merged into it when it holds only claim commits, and a branch
 * with other work on it that is behind the base is only reported
 * (`./worktree.ts`).
 *
 * Without the flag the run's branch is that same `readCheckedOutBranch`
 * reading in the started checkout, and the run's base is read beside it,
 * as above, and handed to the offer as `runBase`. On a branch, the
 * branch is the one the offer is made on, and the offer is made when it
 * is `main`, `master` or that base: a project whose base is
 * `integration` is offered `feat/<stub>` there as one on `main` is
 * (#1506), where the offer once stood aside for any base but those two.
 * On a detached HEAD it answers null, never the word `HEAD`, and no
 * branch is treated like the default branch: the offer is handed the
 * run's base as its `base` and the `no-branch` standing, so
 * `feat/<stub>` is cut from the latest `origin/<base>` when the offer is
 * taken (`./branch.ts`). When it is not, the run is still on no branch
 * and the settled branch is null.
 *
 * Every refusal on the way — a checkout git could not read, a branch
 * offer that could not be taken, a worktree git would not add, a setup
 * command that failed — is the
 * `CommandExit` the module it comes from throws, passed through as is.
 */
import type { RunDirs, RunRoots } from './checkout.js';
import type { RunBranchRequest } from './run-setup.js';
import type { WorktreeSetupRequest } from './worktree-setup.js';
import type { WorktreeOutcome, WorktreeRequest } from './worktree.js';

import { createGitRunner } from '@open-tomato/rafa/core/git';
import { activeOutput } from '@open-tomato/rafa/core/output';
import { readCheckedOutBranch } from '@open-tomato/rafa/utils/git';

import { resolveBaseBranch } from '../cleanup/index.js';

import { resolveRunDirs } from './checkout.js';
import { AS_WORKTREE_FLAG, resolveRunBranch } from './run-setup.js';
import { runWorktreeSetup } from './worktree-setup.js';
import { addRunWorktree } from './worktree.js';

/** What the run settles its checkout from. */
export interface RunCheckoutRequest {
  /**
   * The root the dispatcher found (`ProjectFound.root`): the checkout
   * git reads the base in, and the run's checkout when the working
   * directory is in no working tree of its repository.
   */
  readonly projectRoot: string;
  /**
   * The state root the dispatcher resolved (`ProjectFound.stateRoot`),
   * which holds `.rafa/` and which the run answers as its project root;
   * {@link projectRoot} when left out.
   */
  readonly stateRoot?: string;
  /** `loop.worktreeDir` as the config holds it, read under `--as-worktree` only. */
  readonly worktreeDir: string;
  /**
   * `loop.worktreeSetup` as the config holds it, null when unset: the
   * command run in the worktree under `--as-worktree` only.
   */
  readonly worktreeSetup: string | null;
  /**
   * `pr.base` as the config holds it, null when unset: the run's base
   * when set, on every route.
   */
  readonly prBase: string | null;
  /** The plan's stub, or null when the plan path gave none. */
  readonly planStub: string | null;
  /** The words of the run's line. */
  readonly args: readonly string[];
  /**
   * `naming.branch`, the template the branch the run creates is named
   * from; `feat/{stub}` when left out.
   */
  readonly branchTemplate?: string;
}

/** The run's two directories and the branch its checkout is on. */
export interface RunCheckout extends RunDirs {
  /**
   * The branch the guard reads and, past it, the session record names:
   * null when the run was started on a detached HEAD and took no offer,
   * which the guard refuses.
   */
  readonly branch: string | null;
}

/** How the settling reaches git; each defaults to the module the run uses. */
export interface RunCheckoutSeams {
  /**
   * The run's directories before any worktree, from the found root and
   * the state root. `resolveRunDirs` over the two when absent.
   */
  readonly dirs?: (projectRoot: string, stateRoot: string) => RunDirs;
  /**
   * The branch checked out in a directory, null on a detached HEAD: the
   * run's own branch without `--as-worktree`, and under it read for the
   * base line alone. `readCheckedOutBranch` when absent.
   */
  readonly checkedOutBranch?: (dir: string) => string | null;
  /**
   * The run's base, from the project root and `pr.base`, read once on
   * every route: under `--as-worktree` for the worktree's branch, and
   * without it for the offer. `resolveBaseBranch` over git in that root
   * when absent.
   */
  readonly base?: (projectRoot: string, prBase: string | null) => string;
  /**
   * The branch offer, answering the branch the run is left on, null for
   * none. `resolveRunBranch` when absent.
   */
  readonly offer?: (request: RunBranchRequest) => Promise<string | null>;
  /** The worktree `--as-worktree` adds. `addRunWorktree` when absent. */
  readonly worktree?: (request: WorktreeRequest) => WorktreeOutcome;
  /**
   * The setup run in that worktree when `loop.worktreeSetup` is set.
   * `runWorktreeSetup` when absent.
   */
  readonly setup?: (request: WorktreeSetupRequest) => Promise<void>;
}

/** Where the base is read from when `pr.base` is unset, as the base line names it. */
const REMOTE_HEAD_SOURCE = 'origin/HEAD (the default when it names none)';

/** Where the base is read from when `pr.base` is set, as the base line names it. */
const PR_BASE_SOURCE = 'pr.base';

/** The run's directories as `resolveRunDirs` reads them from the two roots. */
function readRunDirs(projectRoot: string, stateRoot: string): RunDirs {
  return resolveRunDirs({ root: projectRoot, stateRoot });
}

/** The run's base as `resolveBaseBranch` reads it in the found root. */
function readBase(projectRoot: string, prBase: string | null): string {
  return resolveBaseBranch(createGitRunner(projectRoot), prBase);
}

/**
 * The line a worktree run prints when it was started somewhere other
 * than on its base: the base, where it was read from, and the branch the
 * run was started on, `startedOn`, null standing for a detached HEAD.
 */
function baseLine(base: string, prBase: string | null, startedOn: string | null): string {
  const source = prBase === null
    ? REMOTE_HEAD_SOURCE
    : PR_BASE_SOURCE;
  const started = startedOn ?? 'a detached HEAD';
  return `\n🌿 The worktree's base is ${base}, read from ${source}, not ${started}, which the run was started on.`;
}

/**
 * Settles where the run works: the checkout it was started in and the
 * branch it stands on or was offered, null when it stands on none and
 * took no offer, or, under `--as-worktree`, the worktree added for the
 * plan's branch, cut from the run's base, and that branch, once the
 * `loop.worktreeSetup` command, when set, has run in it. The project
 * root it answers is the state root either way. See the module note.
 */
export async function settleRunCheckout(
  request: RunCheckoutRequest,
  seams: RunCheckoutSeams = {},
): Promise<RunCheckout> {
  const { projectRoot, planStub, args } = request;
  const roots: RunRoots = { root: projectRoot, stateRoot: request.stateRoot ?? projectRoot };
  const started = (seams.dirs ?? readRunDirs)(roots.root, roots.stateRoot);
  const startedOn = (seams.checkedOutBranch ?? readCheckedOutBranch)(started.checkout);
  const runBase = (): string => (seams.base ?? readBase)(projectRoot, request.prBase);

  if (!args.includes(AS_WORKTREE_FLAG)) {
    const base = runBase();
    const stands: Pick<RunBranchRequest, 'base' | 'standing'> = startedOn === null
      ? { base, standing: 'no-branch' }
      : { base: startedOn };
    const branch = await (seams.offer ?? resolveRunBranch)({
      checkout: started.checkout,
      planStub,
      ...stands,
      args,
      branchTemplate: request.branchTemplate,
      runBase: base,
    });
    return Object.freeze({ projectRoot: started.projectRoot, checkout: started.checkout, branch });
  }

  const base = runBase();
  if (startedOn !== base) {
    activeOutput().info(baseLine(base, request.prBase, startedOn));
  }
  const worktree = (seams.worktree ?? addRunWorktree)({
    projectRoot,
    ...request.stateRoot === undefined
      ? {}
      : { stateRoot: request.stateRoot },
    worktreeDir: request.worktreeDir,
    planStub,
    base,
    branchTemplate: request.branchTemplate,
  });
  if (request.worktreeSetup !== null) {
    await (seams.setup ?? runWorktreeSetup)({
      command: request.worktreeSetup,
      worktree: worktree.path,
      env: process.env,
    });
  }
  return Object.freeze({ projectRoot: started.projectRoot, checkout: worktree.path, branch: worktree.branch });
}
