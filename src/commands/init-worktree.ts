/**
 * The worktree refusal of `rafa init` (#1809): `init` typed in a linked
 * worktree by habit would make an ISLAND of it, a worktree with a
 * `.rafa/config.yaml` of its own whose plans, specs and effort no other
 * checkout reads. `./init.ts` runs {@link deferringWorktreeRefusal} once
 * the root is chosen and before anything is read for it or written.
 *
 * ## What is refused
 *
 * A root taken by `--yes` or at the prompt, when all three hold:
 *
 *   - it holds no `.rafa/config.yaml`. One that does is an island
 *     already, so a rerun there goes on as a rerun does anywhere, and no
 *     git runs;
 *   - it sits in a linked worktree: the main checkout of its repository
 *     (`mainCheckoutOf`) is another folder than its git toplevel;
 *   - the SAME RELATIVE folder of the main checkout is a rafa project,
 *     holding any of the three names `resolveScope` looks a project up
 *     by. The home is passed over there, as it is by every command.
 *
 * Whether the worktree tracks a `rafa.config.ts` decides nothing: with
 * one, its state root is that folder of the main checkout, and without
 * one, a project at the main checkout's top level is its project too
 * (`packages/rafa/src/project/scope.ts`).
 *
 * A main checkout holding no rafa config has no state to share, so
 * `init` sets the worktree up as it does any folder, and so does it in a
 * worktree of a bare repository, which has no main checkout.
 *
 * ## `--root` makes an island
 *
 * A root `--root` names is never refused here, and nothing is read for
 * it: naming the folder is how an island is made on purpose, and the
 * refusal prints that line beside the one to run in the main checkout.
 *
 * A git that cannot say whether the root sits in a linked worktree is a
 * refusal too, naming what git said, since going on could make the
 * island this module is here to stop. `--root` is the way past it.
 */
import type { ChosenRoot } from '../project/root-choice.js';
import type { GitToplevelProbe, RootsFileSystem } from '@open-tomato/rafa/project/roots';

import { join, relative } from 'node:path';

import { CONFIG_FILE, configFilePath } from '@open-tomato/rafa/core/config';
import { RootsError } from '@open-tomato/rafa/project/roots';
import { resolveScope, ScopeError } from '@open-tomato/rafa/project/scope';
import { mainCheckoutOf, WorktreeRootError } from '@open-tomato/rafa/project/worktree-root';
import { shellQuote } from '@open-tomato/rafa/utils/shell';

/** What the refusal reads beside the root chosen. */
export interface InitWorktreeSeams {
  /** The home directory, absolute; a main checkout that is the home marks no project. */
  readonly home: string;
  /** True when the line gave `--yes`, which the line to run in the main checkout repeats. */
  readonly yes: boolean;
  /** The filesystem the config names are looked up in. */
  readonly fs: RootsFileSystem;
  /** The git toplevel above a directory. */
  readonly gitToplevel: GitToplevelProbe;
  /** The main checkout of the repository holding a directory; `mainCheckoutOf` when left out. */
  readonly mainCheckout?: (dir: string) => string | null;
}

/** The project of the main checkout a worktree's folder would leave. */
interface MainProject {
  /** The same relative folder of the main checkout, a real path. */
  readonly dir: string;
  /** The rafa config found in it. */
  readonly configFile: string;
}

/** The main checkout's project at the folder `root` is in its linked worktree, or null; see the module note. */
function mainProjectOf(root: string, seams: InitWorktreeSeams): MainProject | null {
  const main = (seams.mainCheckout ?? mainCheckoutOf)(root);
  if (main === null) return null;
  const topLevel = seams.gitToplevel(root);
  if (topLevel === null || topLevel === main) return null;

  const inMain = join(main, relative(topLevel, root));
  if (!seams.fs.exists(inMain)) return null;
  const dir = seams.fs.realpath(inMain);
  const scope = resolveScope(dir, { home: seams.home, fs: seams.fs });
  return scope.found && scope.root === dir
    ? { dir, configFile: scope.project.configFile }
    : null;
}

/** The refusal's lines for a root in a linked worktree whose project `main` is. */
function islandLines(root: string, main: MainProject, yes: boolean): readonly string[] {
  const line = yes
    ? 'rafa init --yes'
    : 'rafa init';
  return [
    `rafa init: ${root} is in a linked worktree with no ${CONFIG_FILE} of its own,`
      + ` and the main checkout holds this project's config, ${main.configFile}.`,
    `Run \`rafa init\` in the main checkout: cd ${shellQuote(main.dir)} && ${line}`,
    'To make this worktree an island on purpose, with a .rafa/ of its own that no other checkout reads,'
      + ` name the folder: rafa init --root=${shellQuote(root)}`,
  ];
}

/** True for the errors a git that cannot answer reaches this module as. */
function isUnreadable(error: unknown): error is RootsError | ScopeError | WorktreeRootError {
  return error instanceof RootsError || error instanceof ScopeError || error instanceof WorktreeRootError;
}

/**
 * The lines refusing `root` as an island nobody asked for, or null when
 * `init` may go on: a root named by `--root`, one holding its own
 * `.rafa/config.yaml`, one in no linked worktree, and one whose folder in
 * the main checkout is no rafa project. See the module note.
 */
export function deferringWorktreeRefusal(root: ChosenRoot, seams: InitWorktreeSeams): readonly string[] | null {
  if (root.source === 'root-flag' || seams.fs.exists(configFilePath(root.path))) return null;
  try {
    const main = mainProjectOf(root.path, seams);
    return main === null
      ? null
      : islandLines(root.path, main, seams.yes);
  } catch (error) {
    if (!isUnreadable(error)) throw error;
    return [
      `rafa init: cannot tell whether ${root.path} is in a linked worktree: ${error.message}`,
      `To set it up whichever it is, name the folder: rafa init --root=${shellQuote(root.path)}`,
    ];
  }
}
