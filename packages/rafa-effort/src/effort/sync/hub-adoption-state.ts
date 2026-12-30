/**
 * Whether a project's effort store on this machine is joined to the hub
 * its repository requires: {@link readAdoptionState}, the one reading
 * behind the refusals of an unadopted store and the hub line of
 * `rafa status`.
 *
 * ## The states
 *
 * | `hub` section in the checkout's `rafa.lock` | Record in the store for that hub | State |
 * |---|---|---|
 * | no | not read | `no-lock` |
 * | yes | yes | `adopted` |
 * | yes | no | `unadopted` |
 *
 * A checkout with no lock, and one whose lock holds `rafa` or `project`
 * alone, are both `no-lock`, also when the store was joined to a hub. The
 * record is looked up by the lock's hub id, so a store joined to another
 * hub is `unadopted`. So is a project with no store yet, and a store an
 * older rafa left without the table the records are in.
 *
 * ## What is read
 *
 * Those two files and nothing else: no config, no hubs file and no hub, so
 * the answer is the same offline. The lock comes from the checkout and the
 * store from the state root, which differ in a linked worktree. The store
 * is opened for reading alone (`readHubAdoption` in core's
 * `hub-adoption.ts`): no migration runs, no origin is minted, and neither a
 * file nor a folder is made.
 *
 * A store file copied from an adopted one still holds the original's record
 * until its first write empties it, so until then the copy reads `adopted`.
 */
import { readProjectLock } from '@open-tomato/rafa/project/lock';
import { readHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath } from '@open-tomato/rafa/store/sqlite';

/** Where {@link readAdoptionState} reads. */
export interface AdoptionStateInput {
  /** The checkout's root, which holds `rafa.lock`; never the state root. */
  readonly checkout: string;
  /** The project's state root, which the store is under. */
  readonly stateRoot: string;
}

/** What {@link readAdoptionState} answers; see the module note for the states. */
export type AdoptionStateReading =
  | { readonly state: 'no-lock' }
  | {
    readonly state: 'adopted' | 'unadopted';
    /** The id of the hub the lock requires. */
    readonly hubId: string;
  };

/** The answer for a checkout that requires no hub. */
const NO_LOCK: AdoptionStateReading = Object.freeze({ state: 'no-lock' });

/**
 * Whether the store under `input.stateRoot` is joined to the hub the lock
 * in `input.checkout` requires, frozen; see the module note.
 *
 * @throws {ProjectLockError} For a lock that cannot be read. It is no
 *   evidence that the repository requires no hub.
 * @throws SQLite's own error, under a lock, for a store file that cannot be
 *   read as a store.
 *
 * @example
 * const reading = readAdoptionState({ checkout, stateRoot });
 * if (reading.state === 'unadopted') refuse(reading.hubId);
 */
export function readAdoptionState({ checkout, stateRoot }: AdoptionStateInput): AdoptionStateReading {
  const hubId = readProjectLock(checkout)?.hub?.id;
  if (hubId === undefined) return NO_LOCK;
  const adoption = readHubAdoption(sqliteStorePath(stateRoot), hubId);
  return Object.freeze({
    state: adoption === null
      ? 'unadopted'
      : 'adopted',
    hubId,
  });
}
