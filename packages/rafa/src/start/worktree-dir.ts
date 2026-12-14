/**
 * The directory a loop adds its worktrees under: `loop.worktreeDir`,
 * `.rafa/worktrees` unless a layer names another, placed under the
 * project (`checkout.ts` says which directory that is).
 *
 * Handed the project's two roots, {@link worktreeDirAt} places the value
 * as `projectPath` (`core/config/scope.ts`) does: a relative value under
 * `.rafa/`, the default among them, is read from the STATE ROOT, and any
 * other relative value from the checkout's root, `../trees` included,
 * which puts the worktrees beside the repository. An absolute value is
 * taken as written. Handed one folder, it reads every relative value
 * from that folder, as `path.resolve` does.
 *
 * Never the process's working directory: a loop started from inside a
 * linked worktree that defers its state to the main checkout still adds
 * the next worktree under the main checkout's `.rafa/`, beside the
 * session records, so every worktree a project's loops made sits in one
 * directory whichever of them started it.
 *
 * Nothing here reads the disk or creates the directory: git creates it
 * when a worktree is added under it.
 *
 * {@link WORKTREES_SUBDIR} is a different directory: the one under the
 * HOME that `rafa pr triage --resolve` and `rafa epic close` add their
 * worktrees under, whatever `loop.worktreeDir` says.
 */
import type { ProjectFound } from '../core/config/scope.js';

import { join, resolve } from 'node:path';

import { projectPath } from '../core/config/scope.js';

/**
 * The directory under the home that `rafa pr triage --resolve` and
 * `rafa epic close` add their worktrees under; distinct from the
 * project's `loop.worktreeDir` {@link worktreeDirAt} resolves.
 */
export const WORKTREES_SUBDIR: string = join('.rafa', 'worktrees');

/**
 * `worktreeDir`, as `loop.worktreeDir` resolved it, placed under `at`:
 * a project's two roots, which place it as `projectPath` does, or one
 * folder every relative value is read from. See the module note.
 */
export function worktreeDirAt(at: string | Pick<ProjectFound, 'root' | 'stateRoot'>, worktreeDir: string): string {
  return typeof at === 'string'
    ? resolve(at, worktreeDir)
    : resolve(projectPath(at, worktreeDir));
}
