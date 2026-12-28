/**
 * The two directories a loop run works in, never confused.
 *
 *   - The PROJECT ROOT holds the `.rafa/` the run reads and writes: the
 *     plans and their trackers, the session records under `.rafa/runs`,
 *     the effort store, the triage trackers and the local config layer
 *     `.rafa/config.yaml`. It is the STATE ROOT the dispatcher resolved
 *     (`ProjectFound.stateRoot`, `project/scope.ts`), so {@link RunDirs}
 *     names it `projectRoot`: in a main checkout it is the checkout
 *     itself, and from a linked worktree that holds the tracked module
 *     config and no `.rafa/config.yaml` of its own it is the same
 *     relative folder in the main checkout, so a run started there reads
 *     and writes the main checkout's `.rafa/`. A worktree holding its own
 *     `.rafa/config.yaml` is an island, and its state root is itself.
 *   - The CHECKOUT is the working tree the loop's git commands and its
 *     `claude -p` sessions run in: the branch is read, offered and
 *     guarded there, each task session edits it, each task's work is
 *     committed in it, and the wrap-up, the release and the CI repair
 *     sessions run in it too. Its tracked files, `.changes/` and the
 *     module config `rafa.config.ts` among them, are the checkout's own.
 *
 * {@link resolveRunDirs} answers both, once, before the run reads its
 * branch, from the project's two roots: `root`, the checkout the walk
 * found, and `stateRoot`. Handed one folder, it takes it as both. Under
 * `--as-worktree` the checkout it answers is only where the base is
 * read: `run-checkout.ts` then adds the plan's worktree and makes THAT
 * the run's checkout, with the same state root.
 *
 * ## Which checkout
 *
 * The checkout is the working tree the loop was started in: the git
 * toplevel of the process's working directory. That is the found root
 * itself for a loop started anywhere in the main checkout, which is
 * where every loop ran before a worktree could be its checkout. It is a
 * linked worktree's own directory for a loop started in that worktree,
 * whether it sits beside the repository or under it (a Claude Code
 * worktree under `.claude/worktrees`, say): a run that took the state
 * root, the main checkout, as its checkout too would switch, edit and
 * commit the main checkout while the person who started it stood in the
 * worktree.
 *
 * So the toplevel is taken only when it belongs to the project's own
 * repository: the same directory as the found root, or a working tree
 * whose main checkout (`project/worktree-root.ts`) is the found root's
 * main checkout. Anything else — a working directory in no repository,
 * or in a repository nested inside the project that is not one of its
 * worktrees — answers the found root, as a run did before this module.
 * The state root never decides the checkout: it is where `.rafa/` is,
 * never where git runs.
 *
 * ## Refusals
 *
 * A git that cannot answer, which `gitToplevel` and `mainCheckoutOf`
 * throw for rather than answer "no repository", refuses the run with
 * exit code 1 and the reading's own message, as every refusal before the
 * session record is thrown (`core/command/command.ts`).
 */
import type { GitToplevelProbe } from '@open-tomato/rafa/project/roots';
import type { ProjectFound } from '@open-tomato/rafa/project/scope';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { activeOutput, sayTo } from '@open-tomato/rafa/core/output';
import { gitToplevel } from '@open-tomato/rafa/project/roots';
import { mainCheckoutOf } from '@open-tomato/rafa/project/worktree-root';

import { loopCheckoutNamed } from '../output/messages.js';
import { opensRun } from '../output/milestone.js';

/**
 * The project's two roots as the dispatcher found them: `root`, the
 * checkout the walk found, and `stateRoot`, the folder whose `.rafa/`
 * is the project scope.
 */
export type RunRoots = Pick<ProjectFound, 'root' | 'stateRoot'>;

/** The two directories of one run; see the module note. */
export interface RunDirs {
  /** The state root: the directory holding the `.rafa/` the run reads and writes. */
  readonly projectRoot: string;
  /** The working tree git runs in and every session is spawned in. */
  readonly checkout: string;
}

/** What {@link resolveRunDirs} reads beside the project's roots. */
export interface RunDirsSeams {
  /** The directory the loop was started in. `process.cwd()` when absent. */
  readonly cwd?: string;
  /** The git toplevel above a directory. `gitToplevel` when absent. */
  readonly toplevel?: GitToplevelProbe;
  /** The main checkout of a directory's repository. `mainCheckoutOf` when absent. */
  readonly mainCheckout?: (dir: string) => string | null;
}

/** `at` as the project's two roots: one folder stands for both. */
export function runRootsOf(at: string | RunRoots): RunRoots {
  return typeof at === 'string'
    ? { root: at, stateRoot: at }
    : at;
}

/** Whether `toplevel` is a working tree of the repository `root` is in. */
function sameRepository(toplevel: string, root: string, mainCheckout: (dir: string) => string | null): boolean {
  if (toplevel === root) return true;
  const main = mainCheckout(toplevel);
  return main !== null && main === mainCheckout(root);
}

/**
 * The run's state root, answered as its `projectRoot`, and its
 * checkout: the git toplevel of the working directory when that is a
 * working tree of the found root's repository, else the found root.
 * `project` is the project's two roots, or one folder standing for
 * both. Throws a {@link CommandExit} with exit code 1 when git cannot
 * answer. See the module note.
 */
export function resolveRunDirs(project: string | RunRoots, seams: RunDirsSeams = {}): RunDirs {
  const { root, stateRoot } = runRootsOf(project);
  const cwd = seams.cwd ?? process.cwd();
  const readToplevel = seams.toplevel ?? gitToplevel;
  const mainCheckout = seams.mainCheckout ?? mainCheckoutOf;
  try {
    const toplevel = readToplevel(cwd);
    const checkout = toplevel !== null && sameRepository(toplevel, root, mainCheckout)
      ? toplevel
      : root;
    return { projectRoot: stateRoot, checkout };
  } catch (error) {
    throw new CommandExit(1, `❌ Refusing to start: the checkout the loop would run in could not be read from ${cwd}: ${messageOf(error)}`);
  }
}

/**
 * Names the checkout when it is not the state root, so a run started
 * in a linked worktree says where it commits and where `.rafa/` is read.
 * Prints nothing when the two are one directory.
 */
export function announceRunDirs(dirs: RunDirs): void {
  if (dirs.checkout === dirs.projectRoot) return;
  sayTo(activeOutput(), opensRun(loopCheckoutNamed({ checkout: dirs.checkout, stateRoot: dirs.projectRoot })));
}
