/**
 * Why `rafa effort collect` will not run on a store that is not joined to
 * the hub the checkout's `rafa.lock` requires: {@link collectProblems},
 * over the reading of `hub-adoption-state.ts` beside this file.
 *
 * Rows written before the adoption would be a history the hub has not
 * seen, so the run stops before it reads a session log or makes a store.
 * Nothing is lost by it: Claude Code keeps the logs, and the first collect
 * after `rafa hub adopt` reads them. Claude Code deletes a log once it is
 * older than its `cleanupPeriodDays`, 30 by default, so the line says how
 * long that holds.
 *
 * No hub is asked and no config is read, so the answer is the same offline
 * and under any `effort.sync`. The line holds the hub's id, never its
 * address, which this reading does not know.
 */
import type { AdoptionStateInput } from './hub-adoption-state.js';

import { LOCK_FILE, ProjectLockError } from '@open-tomato/rafa/project/lock';

import { readAdoptionState } from './hub-adoption-state.js';

/** The days Claude Code keeps a session log when its settings name no `cleanupPeriodDays`. */
const LOG_RETENTION_DAYS = 30;

/** The line for a store not joined to the hub `hubId`, without the command's prefix. */
function unadoptedLine(hubId: string): string {
  return `${LOCK_FILE} requires the hub ${hubId}, and this project's effort store is not joined to it;`
    + ' no session log was read and nothing was stored.'
    + ' The first collect after adoption reads the waiting logs, within Claude Code\'s retention'
    + ` (${String(LOG_RETENTION_DAYS)} days by default).`
    + ' Next step: rafa hub login <url>, once per machine, then rafa hub adopt';
}

/**
 * What stops a collect from `input.checkout` into the store under
 * `input.stateRoot`, one line, or none for an adopted store and for a
 * checkout whose lock requires no hub. A lock that cannot be read stops it
 * too, in the lock's own words: it may be one that requires a hub.
 *
 * @throws SQLite's own error, under a lock, for a store file that cannot be
 *   read as a store: a fault, not a refusal.
 *
 * @example
 * const problems = collectProblems({ checkout, stateRoot });
 * if (problems.length > 0) refuse(problems);
 */
export function collectProblems(input: AdoptionStateInput): readonly string[] {
  try {
    const reading = readAdoptionState(input);
    return reading.state === 'unadopted'
      ? [unadoptedLine(reading.hubId)]
      : [];
  } catch (error) {
    if (!(error instanceof ProjectLockError)) throw error;
    return [error.message];
  }
}
