/**
 * Whether a checkout is locked to a hub, for the config's cross-key checks:
 * the one reading of `rafa.lock` (`project/lock.ts`) a config load makes.
 *
 * `loadConfig` hands it to `resolveConfig` unread, as
 * `ConfigLayers.hubLocked`, and a check calls it only when the answer
 * decides something. So a load that no check asks opens no lock, and a lock
 * that cannot be read stops the commands that need its answer and no other:
 * `rafa update current`, which refuses such a lock itself, still loads its
 * config.
 *
 * `project/lock.ts` imports nothing from this folder, so reading it here
 * closes no import cycle.
 */
import { ProjectLockError, readProjectLock } from '../../project/lock.js';

import { ConfigError } from './config.js';

/**
 * Whether the `rafa.lock` under `root` has a `hub` section. False for no
 * lock and for a lock holding other sections alone.
 *
 * @param root - The checkout's root, never the state root.
 * @returns True when the lock requires adoption by a hub.
 * @throws {ConfigError} For a lock that cannot be read, in the sentence
 *   {@link ProjectLockError} gives it: a caller that prints a config's
 *   refusal prints this one.
 */
export function isHubLocked(root: string): boolean {
  try {
    return (readProjectLock(root)?.hub ?? null) !== null;
  } catch (error) {
    if (!(error instanceof ProjectLockError)) throw error;
    throw new ConfigError([error.message], { cause: error });
  }
}
