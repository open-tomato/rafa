/**
 * Why `rafa loop start` will not run on a store that is not joined to the
 * hub the checkout's `rafa.lock` requires: {@link refuseUnadoptedRun}.
 *
 * A loop writes each task's report and findings as it goes, and no later
 * collect can rebuild them from the session logs, so rows written before
 * the adoption would be a history the hub has not seen. The run is refused
 * before it makes anything: `start()` calls this right after the refusals
 * of its words and of `RAFA_EFFORT_DIR`, and so before the config is
 * loaded, the `--start-at` wait, the claim, the worktree, the session
 * record, the tracker and the store. It comes before `--runtime` too,
 * since the rafa a run is handed to may be one that asks for no adoption.
 *
 * What decides is `adoptionProblems` of the effort package, which reads the
 * lock and the store's record and asks no hub, so the answer is the same
 * offline. The line holds the hub's id and never its address.
 */
import { CommandExit } from '@open-tomato/rafa/core/command';
import { adoptionProblems } from '@open-tomato/rafa-effort';

/** What a refused run left undone, and why it cannot wait for a later collect. */
const RUN_STOPPED = 'no task was run.'
  + ' A loop\'s task reports and findings cannot be rebuilt by a later collect.';

/** The two folders of the project a run is started in. */
export interface AdoptionRefusalInput {
  /** The checkout the dispatcher found, which holds `rafa.lock`. */
  readonly checkout: string;
  /** The project's state root, which the store is under. */
  readonly stateRoot: string;
}

/**
 * Returns for a store joined to the hub `rafa.lock` requires and for a
 * checkout whose lock requires none; see the module note.
 *
 * @throws {CommandExit} With exit code 1 and one line, for a store that is
 *   not joined, a project with no store yet included, and for a lock that
 *   cannot be read, which may be one that requires a hub.
 * @throws SQLite's own error, under a lock, for a store file that cannot be
 *   read as a store.
 *
 * @example
 * refuseUnadoptedRun({ checkout: repoRoot, stateRoot });
 */
export function refuseUnadoptedRun(input: AdoptionRefusalInput): void {
  const [problem] = adoptionProblems(input, RUN_STOPPED);
  if (problem !== undefined) throw new CommandExit(1, `❌ ${problem}`);
}
