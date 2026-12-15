/**
 * One scope's paths, and the project the dispatcher resolved: the
 * shapes `resolveScope` answers in `packages/rafa/src/project/scope.ts`,
 * {@link scopeAt}, which builds a scope from its state base and its config
 * file, and {@link projectPath}, which places a configured path under the
 * root or the state root.
 *
 * The walk itself, `resolveScope` with its refusals and its hint, stays
 * in `packages/rafa/src/project/scope.ts`, which imports these names from the config
 * barrel and re-exports them under the same names. Core holds the
 * shapes alone, so `RafaContext` can name the project a command runs in
 * and the session store can find a project's `.rafa` directory without
 * importing a file above core.
 */
import type { ConfigRoots } from './config-load.js';

import { isAbsolute, join, normalize, sep } from 'node:path';

import { configFilePath } from './config.js';
import { SCOPE_DIR } from './core-section.js';

/** One scope's paths: its `.rafa` directory and its config file. */
export interface Scope {
  /** `<base>/.rafa`, with `base` the state base: a project's `stateRoot`, or the home. */
  readonly dir: string;
  /**
   * The config file. For a project found, the first of
   * {@link CONFIG_LOOKUP} its root holds, which need not sit under `dir`'s
   * base; otherwise, and for the user scope, `<base>/.rafa/config.yaml`,
   * the file `rafa init` writes.
   */
  readonly configFile: string;
}

/**
 * The walk found a project. The answer is the `ConfigRoots` for
 * `loadConfig`: `root` is the project root, a real path, and `home` is
 * the home as the caller gave it.
 *
 * `root` is the checkout the walk found, the base for git, gh, tracked
 * files and the module config file. `stateRoot` is the folder whose
 * `.rafa/` is the project scope. The two are the same folder in a main
 * checkout and outside any repository; in a linked worktree `stateRoot`
 * may name the same relative folder in the main checkout.
 */
export interface ProjectFound extends ConfigRoots {
  readonly found: true;
  /** The folder whose `.rafa/` is the project scope, a real path; `root` unless a linked worktree defers its state. */
  readonly stateRoot: string;
  /** The project scope: `dir` is `<stateRoot>/.rafa`, `configFile` the file the walk found under `root`. */
  readonly project: Scope;
  /** The user scope, under `home`. */
  readonly user: Scope;
}

/**
 * The scope whose state sits under `base`: `base` is a project's state
 * root or a home directory, and `dir` is `<base>/.rafa`. `configFile` is
 * `file` when given, which may sit under another folder than `base` (a
 * project's module config file under its `root`), and
 * `<base>/.rafa/config.yaml` otherwise.
 */
export function scopeAt(base: string, file: string = configFilePath(base)): Scope {
  return { dir: join(base, SCOPE_DIR), configFile: file };
}

/**
 * Where a path a project configures sits on disk. An absolute path is
 * answered as written. A relative path whose first segment is `.rafa`,
 * once normalised (`./.rafa/x` is `.rafa/x`, and `.rafa/../x` is `x`), is
 * project state and resolves against `stateRoot`; any other relative
 * path resolves against `root`.
 */
export function projectPath(found: Pick<ProjectFound, 'root' | 'stateRoot'>, configured: string): string {
  if (isAbsolute(configured)) return configured;
  const first = normalize(configured).split(sep)[0];
  const base = first === SCOPE_DIR
    ? found.stateRoot
    : found.root;
  return join(base, configured);
}
