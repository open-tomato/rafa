/**
 * The refusals of a `rafa stretch` line run in a linked worktree, shared
 * by `./item-resume.ts`, `./start.ts` and `./end.ts`. Each caller hands
 * its command's name, the reason it belongs in the main checkout and the
 * words of the line, and both refusals end with exit code 1 on the line
 * to run there, the caller's own flags after it ({@link WorktreeLine}).
 *
 * ## Any linked worktree
 *
 * {@link refuseLinkedWorktree} (#1772) is what `stretch item` runs, and
 * it refuses an island too. {@link readLinkedWorktree} asks git for
 * `--git-dir` and `--git-common-dir`, both `--path-format=absolute`; the
 * checkout is a linked worktree when the two differ, and its main
 * checkout is the common dir's parent. A git that does not answer, as
 * outside a repository, reads as no linked worktree. When the common
 * dir's parent holds no `.rafa/stretch/` folder, as for a worktree of a
 * bare repository, the refusal says the main checkout could not be found.
 *
 * ## A deferring worktree
 *
 * {@link refuseDeferringWorktree} (#1809) is what `stretch start` and
 * `stretch end` run. A deferring worktree is a linked worktree with no
 * `.rafa/config.yaml` of its own, whose project scope is the main
 * checkout's: its `ProjectFound.stateRoot` differs from its `root`. An
 * island, a linked worktree holding that file, keeps its own stretches,
 * so there and in a main checkout the two are one folder and nothing is
 * refused. The state root is the project's folder in the main checkout,
 * so the line to run is named from it: git is not asked, and a project
 * whose first stretch has no `.rafa/stretch/` folder yet is named too.
 */
import type { ProjectFound } from '@open-tomato/rafa/core/config';
import type { GitRunner } from '@open-tomato/rafa/core/git';

import { realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { CommandExit } from '@open-tomato/rafa/core/command';

import { STRETCH_DIR } from '../../stretch/folder.js';
import { lineText } from '../../stretch/launch.js';

/** The exit code of a refusal. */
const REFUSED_EXIT = 1;

/** A linked worktree as git names it, and the main checkout its common dir's parent is. */
export interface LinkedWorktree {
  /** `git rev-parse --path-format=absolute --git-dir`, its links resolved. */
  readonly gitDir: string;
  /** `git rev-parse --path-format=absolute --git-common-dir`, its links resolved. */
  readonly commonDir: string;
  /** The common dir's parent. */
  readonly mainCheckout: string;
  /** Whether the common dir's parent holds a `.rafa/stretch/` folder. */
  readonly found: boolean;
}

/** What a worktree refusal says of the command and repeats of its line. */
export interface WorktreeLine {
  /** The command's spelling, such as `rafa stretch item`. */
  readonly command: string;
  /** Why the line belongs in the main checkout, as a clause with no full stop. */
  readonly reason: string;
  /** The words after the command, before its flags. */
  readonly words: readonly string[];
  /** The line's flags by name, as the dispatcher read them. */
  readonly flags: Readonly<Record<string, string | boolean>>;
  /** The names of the flags the refusal repeats, in the order it prints them. */
  readonly names: readonly string[];
}

/** `path` with its links resolved, or resolved alone when it cannot be. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** The absolute path `git rev-parse --path-format=absolute <option>` prints, or null when git does not answer. */
function gitPath(git: GitRunner, option: string): string | null {
  const result = git(['rev-parse', '--path-format=absolute', option]);
  const path = result.stdout.trim();
  return result.ok && path !== ''
    ? realPath(path)
    : null;
}

/** The linked worktree `git` runs in, or null for a main checkout or a git that does not answer; see the module note. */
export function readLinkedWorktree(git: GitRunner): LinkedWorktree | null {
  const gitDir = gitPath(git, '--git-dir');
  const commonDir = gitPath(git, '--git-common-dir');
  if (gitDir === null || commonDir === null || gitDir === commonDir) return null;
  const mainCheckout = dirname(commonDir);
  const found = statSync(join(mainCheckout, STRETCH_DIR), { throwIfNoEntry: false })?.isDirectory() === true;
  return { gitDir, commonDir, mainCheckout, found };
}

/** The line's flags of `names`, in that order: `--<name>` for a bare one, `--<name>=<value>` for one with a value. */
function flagWords(flags: WorktreeLine['flags'], names: readonly string[]): string[] {
  return names.flatMap((name) => {
    const value = flags[name];
    if (value === true) return [`--${name}`];
    return typeof value === 'string'
      ? [`--${name}=${value}`]
      : [];
  });
}

/** The line as typed again: the command, its words and its flags. */
function commandText(line: WorktreeLine): string {
  return lineText([...line.command.split(' '), ...line.words, ...flagWords(line.flags, line.names)]);
}

/** A refusal with exit code 1 naming `why`. */
function refusal(line: WorktreeLine, why: string): CommandExit {
  return new CommandExit(REFUSED_EXIT, `❌ ${line.command}: ${why}`);
}

/** The closing sentence naming the line to run from `mainCheckout`. */
function runThere(line: WorktreeLine, mainCheckout: string): string {
  return `Nothing was run; run it from the main checkout: cd ${lineText([mainCheckout])} && ${commandText(line)}`;
}

/** Refuses a line whose `root` is any linked worktree, an island included; see the module note. */
export function refuseLinkedWorktree(git: GitRunner, root: string, line: WorktreeLine): void {
  const linked = readLinkedWorktree(git);
  if (linked === null) return;
  const why = `${root} is a linked worktree (git dir ${linked.gitDir}), and ${line.reason}.`;
  if (!linked.found) {
    throw refusal(line, `${why} The main checkout could not be found: ${linked.mainCheckout}, the parent of git's common dir`
      + ` ${linked.commonDir}, holds no ${STRETCH_DIR}/ folder. Run ${commandText(line)} from the main checkout. Nothing was run.`);
  }
  throw refusal(line, `${why} ${runThere(line, linked.mainCheckout)}`);
}

/** Refuses a line run in a deferring worktree, and passes an island and a main checkout; see the module note. */
export function refuseDeferringWorktree(project: Pick<ProjectFound, 'root' | 'stateRoot'>, line: WorktreeLine): void {
  if (project.stateRoot === project.root) return;
  throw refusal(line, `${project.root} is a linked worktree with no .rafa/config.yaml of its own, and ${line.reason}.`
    + ` ${runThere(line, project.stateRoot)}`);
}
