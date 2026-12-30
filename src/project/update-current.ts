/**
 * What `rafa update current` changes in a project, read first and
 * applied second (#714). The command (`src/commands/update/current.ts`)
 * prints the reading, asks, and hands it back here to apply.
 *
 * ## The steps, in order
 *
 *   1. **Folders.** The folders of `.rafa/` that `rafa init` writes and
 *      the project lacks ({@link PROJECT_TREE}), written through
 *      `writeProjectScope`, which writes only what is missing. They sit
 *      under the state root (`ProjectFound.stateRoot`), the main
 *      checkout's folder in a linked worktree deferring its state.
 *   2. **Board labels.** The board labels the repository does not carry
 *      (`missingBoardLabels`), created through `setUpLabels`, on a `gh`
 *      board alone. A listing that fails skips the step with its reason
 *      and changes nothing else.
 *   3. **Deprecations.** The step a deprecated feature's own migration
 *      will run in (#718). None is registered yet, so it reads empty.
 *   4. **The lock.** `rafa.lock`, written at the installed version
 *      unless it already records it. The write takes the lock's `rafa`
 *      section alone, so a `hub` or `project` section keeps its bytes.
 *      It sits at the top level of the
 *      checkout the command runs in, which is the project root in the
 *      main checkout and the worktree in a linked one: the lock is
 *      tracked, so it belongs to the branch checked out where the person
 *      runs it, while `.rafa/` stays the main checkout's.
 *
 * A step that throws stops the apply there as an {@link UpdateStepError}
 * naming the step and what was already written, which stays written:
 * labels on GitHub cannot be taken back.
 *
 * Each step changes only what is missing, so a rerun at the same version
 * is safe, and it is how a label refused the first time gets made.
 * Effort store migrations are not a step: the store applies them itself
 * whenever a command opens it.
 */
import type { CurrentRange } from './update-range.js';
import type { BoardPart, GhRunner } from '@open-tomato/rafa-board';

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { listBoardLabels, missingBoardLabels, setUpLabels } from '@open-tomato/rafa-board';
import { LOCK_FILE, writeLockSection } from '@open-tomato/rafa-release';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { SCOPE_DIR } from '@open-tomato/rafa/project/scope';

import { PROJECT_TREE, writeProjectScope } from './scaffold.js';

/** A deprecation a project is moved off on update (#718). None is registered yet. */
export interface Deprecation {
  /** What is deprecated, in one line. */
  readonly what: string;
}

/** The deprecations `update current` runs; empty until #718 defines them. */
export const DEPRECATIONS: readonly Deprecation[] = Object.freeze([]);

/** The board step as read: the labels to create, or why it does not run. */
export type BoardReading =
  | { readonly kind: 'labels'; readonly missing: readonly string[] }
  | { readonly kind: 'skipped'; readonly reason: string };

/** What the lock step does; `added` puts the version into a lock that records none, such as one holding `hub` alone. */
export type LockChange = 'created' | 'added' | 'updated' | 'unchanged';

/** Everything `update current` would change, read before anything is written. */
export interface UpdatePlan {
  /** The checkout the project was found in. */
  readonly root: string;
  /**
   * The folder whose `.rafa/` the folders step writes under,
   * `ProjectFound.stateRoot`: the main checkout's folder in a linked
   * worktree deferring its state, `root` otherwise.
   */
  readonly stateRoot: string;
  /** The directory `rafa.lock` is read from and written to; see the module note. */
  readonly lockRoot: string;
  /** The version the lock records, null when there is no lock or it holds no `rafa` section. */
  readonly from: string | null;
  /** The installed version the project is brought to. */
  readonly to: string;
  /** The `.rafa/` folders to create, relative to the state root. */
  readonly folders: readonly string[];
  readonly board: BoardReading;
  readonly deprecations: readonly Deprecation[];
  readonly lock: LockChange;
}

/** A range that was not refused. */
export type AllowedRange = Exclude<CurrentRange, { readonly kind: 'refused' }>;

/** How the plan reaches the board; null when the project has no `gh` board. */
export interface BoardAccess {
  readonly gh: GhRunner | null;
  /** Why there is no board, when `gh` is null. */
  readonly reason: string;
}

/** The `.rafa/` folders under `root` that are missing, relative to it. */
export function missingFolders(root: string): readonly string[] {
  return PROJECT_TREE
    .map((name) => join(SCOPE_DIR, name))
    .filter((relative) => !existsSync(join(root, relative)));
}

async function readBoard(access: BoardAccess): Promise<BoardReading> {
  if (access.gh === null) return { kind: 'skipped', reason: access.reason };
  try {
    const held = await listBoardLabels(access.gh);
    return { kind: 'labels', missing: missingBoardLabels(held).map((label) => label.name) };
  } catch (error) {
    return { kind: 'skipped', reason: messageOf(error) };
  }
}

function lockChangeOf(range: AllowedRange, lockRoot: string): LockChange {
  if (range.kind === 'adopt') {
    return existsSync(join(lockRoot, LOCK_FILE))
      ? 'added'
      : 'created';
  }
  return range.kind === 'same'
    ? 'unchanged'
    : 'updated';
}

/** The version the lock records, as the range read it. */
function fromOf(range: AllowedRange): string | null {
  if (range.kind === 'patch' || range.kind === 'minor') return range.from;
  if (range.kind === 'same') return range.to;
  return null;
}

/**
 * Reads what `update current` would change: the folders under
 * `roots.stateRoot` (`roots.root` when left out), the lock under
 * `roots.lockRoot`; writes nothing.
 */
export async function readUpdatePlan(
  roots: { readonly root: string; readonly stateRoot?: string; readonly lockRoot: string },
  range: AllowedRange,
  board: BoardAccess,
): Promise<UpdatePlan> {
  const { root, stateRoot = root, lockRoot } = roots;
  return {
    root,
    stateRoot,
    lockRoot,
    from: fromOf(range),
    to: range.to,
    folders: missingFolders(stateRoot),
    board: await readBoard(board),
    deprecations: DEPRECATIONS,
    lock: lockChangeOf(range, lockRoot),
  };
}

/** True when applying `plan` would write anything. */
export function planChanges(plan: UpdatePlan): boolean {
  const labels = plan.board.kind === 'labels'
    ? plan.board.missing.length
    : 0;
  return plan.folders.length > 0 || labels > 0 || plan.deprecations.length > 0 || plan.lock !== 'unchanged';
}

/** What applying a plan did. */
export interface UpdateApplied {
  /** The `.rafa/` paths written. */
  readonly folders: readonly string[];
  /** One part per board label, as `setUpLabels` answers them; empty when the step was skipped. */
  readonly labels: readonly BoardPart[];
  readonly lock: LockChange;
}

/** The steps an apply can stop at. */
export type UpdateStep = 'folders' | 'lock';

/** An apply that stopped at `step`, after writing `written`, which stays. */
export class UpdateStepError extends Error {
  readonly step: UpdateStep;
  readonly written: readonly string[];
  override readonly name = 'UpdateStepError';

  constructor(step: UpdateStep, message: string, written: readonly string[]) {
    super(message);
    this.step = step;
    this.written = written;
  }
}

/** The planned folders that are there now, for a folder step that stopped part-way. */
function foldersNowThere(plan: UpdatePlan): readonly string[] {
  return plan.folders.filter((relative) => existsSync(join(plan.stateRoot, relative)));
}

function writeFolders(plan: UpdatePlan): readonly string[] {
  if (plan.folders.length === 0) return [];
  try {
    return writeProjectScope(plan.stateRoot)
      .filter((write) => write.change === 'created')
      .map((write) => write.path);
  } catch (error) {
    throw new UpdateStepError('folders', messageOf(error), foldersNowThere(plan));
  }
}

/** The labels `parts` says were created, as written entries. */
function createdLabels(parts: readonly BoardPart[]): readonly string[] {
  return parts.filter((part) => part.outcome === 'created').map((part) => `label ${part.name}`);
}

/**
 * Applies `plan`: the folders, the labels through `gh`, then the lock.
 * A label `gh` refuses is answered as a refused part, never thrown, and
 * the lock is still written, so a rerun makes the label.
 *
 * @throws UpdateStepError when a folder or the lock cannot be written;
 * nothing after that step is applied.
 */
export async function applyUpdatePlan(plan: UpdatePlan, gh: GhRunner | null): Promise<UpdateApplied> {
  const folders = writeFolders(plan);
  const labels = gh !== null && plan.board.kind === 'labels' && plan.board.missing.length > 0
    ? await setUpLabels(gh)
    : [];
  if (plan.lock !== 'unchanged') {
    try {
      writeLockSection(plan.lockRoot, 'rafa', plan.to);
    } catch (error) {
      throw new UpdateStepError('lock', messageOf(error), [...folders, ...createdLabels(labels)]);
    }
  }
  return { folders, labels, lock: plan.lock };
}
