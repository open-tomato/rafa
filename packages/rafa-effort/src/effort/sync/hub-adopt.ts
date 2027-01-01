/**
 * Joining a project's effort store to its hub: {@link adoptHub}, the steps
 * `rafa hub adopt` runs over the `Sync` that `selectProjectSync`
 * (`select.ts`) answered for the project.
 *
 * ## The order
 *
 * One order, whatever `effort.syncMerge` says, which no step reads:
 *
 *   1. **Status.** The hub's status is read, and the hub has to answer an
 *      id. In a checkout locked to a hub it has to be that hub's
 *      (`hub-id-check.ts`).
 *   2. **Cursors.** A store with no record for this hub id has its cursors
 *      for the hub's address started over. They are kept by address alone,
 *      so a new hub at an old one's address would be sent only the rows
 *      past the old cursor. A write open settles whose store the file is
 *      before the record is read: a copy still holds the original's record
 *      until its first write.
 *   3. **Pull**, page by page, so the hub's rows are here before any of
 *      this store's go and win by origin pair.
 *   4. **Sort.** The refs seen public are recorded as `rafa effort collect`
 *      records them (`record-public-refs.ts`). The strategy's push sorts by
 *      them, and lists each row it holds back.
 *   5. **Push**, page by page under the hub's cap, until no shared row
 *      waits.
 *   6. **Record.** The adoption is written into the store.
 *
 * ## What the push sends
 *
 * Every shared row, of every origin. It does not leave out the rows
 * `merge_conflicts` names, as a sync under `ff-only` does: a merge of two
 * stores on this machine names rows there too, and the hub may hold no copy
 * of those. Of a row the hub does hold, it keeps its own copy.
 *
 * ## What stops it
 *
 * A step that fails ends the run, and {@link adoptHub} answers which one
 * with the error itself. It writes no line for it: the contact's own line
 * for a hub out of reach says the command went on with the local store,
 * which an adoption does not. The record is written last, so none is
 * written after a push that was refused, failed or sent a part. These count
 * as a part:
 *
 *   - a later page that was refused or failed;
 *   - shared rows still waiting after the push, or a count of them that
 *     answers no number;
 *   - git failing while rows were held, since those may be shared.
 *
 * Pull requests that cannot be read stop nothing. The rows on their branches
 * are held, and a later push sends them.
 *
 * A run that stopped is run again whole. With no record yet it starts the
 * cursors over and sends every row again, and the hub skips each row whose
 * origin pair it holds.
 *
 * ## What the caller sees to
 *
 * The store: with no file there is nothing to pull into or push, so the run
 * stops at the push and makes none. Whether the hub lists the project: a
 * strategy's status does not say.
 */
import type { HubSyncLineFacts } from './contact-readings.js';
import type { RecordPublicRefsInput } from './record-public-refs.js';
import type { SelectedSync } from './select.js';
import type { Sync, SyncPullRequest, SyncPullResult } from '@open-tomato/rafa/ports';
import type { HubAdoptionWrite } from '@open-tomato/rafa/store';

import { readHubAdoption, recordHubAdoption } from '@open-tomato/rafa/store';
import { sqliteStorePath, writeSqliteStore } from '@open-tomato/rafa/store/sqlite';

import { firstLine } from './contact-attempt.js';
import { capOf, conflictsOf, countOf, gitProblemOf, hubFactsOf, memberOf, pulledOf } from './contact-facts.js';
import { pagedPull, splitPush } from './contact-pages.js';
import { noticeOf } from './contact.js';
import { checkedHubId, hubIdOf, HubIdRefused } from './hub-id-check.js';
import { recordPublicRefs } from './record-public-refs.js';

/** What {@link adoptHub} runs over: the project as the refs are recorded for it, and its strategy. */
export interface HubAdoptionInput extends RecordPublicRefsInput {
  /** The project's strategy and the hub it reaches, as `selectProjectSync` answers them. */
  readonly selected: SelectedSync;
  /** The name on the hub of the key the strategy sends, never its value; null when this machine does not know it. */
  readonly keyName: string | null;
}

/** The steps that can stop an adoption, in their order; the sort is part of the push. */
export type HubAdoptionStep = 'status' | 'cursors' | 'pull' | 'push' | 'record';

/** What an adoption came to. */
export type HubAdoptionReading =
  | {
    readonly outcome: 'adopted';
    /** The record as it was written. */
    readonly adoption: HubAdoptionWrite;
    /** The hub line's facts, with the rows the pull found in conflict. */
    readonly facts: HubSyncLineFacts;
  }
  | {
    /** Nothing was recorded; running it again starts from the first step. */
    readonly outcome: 'stopped';
    readonly step: HubAdoptionStep;
    /** What the step was refused or failed with, as it was thrown. */
    readonly error: unknown;
  };

/** The pull of an adoption: the strategy reaches the hub itself, and no loop run makes it. */
const WHOLE_PULL: SyncPullRequest = Object.freeze({ from: null, dryRun: false });

/** The hub that answered. */
interface AnsweringHub {
  readonly hubId: string;
  /** The project the strategy pushes and pulls as. */
  readonly project: string;
  /** Its whole status answer. */
  readonly status: unknown;
}

/** Reads the hub's status, refusing a hub with no id or with another than `rafa.lock` requires. */
async function answeringHub({ sync, address }: SelectedSync): Promise<AnsweringHub> {
  const status = await memberOf(sync, 'hubStatus')?.();
  const hubId = hubIdOf(status);
  if (hubId === null) {
    const hub = address.url === null
      ? 'the hub'
      : `the hub at ${address.url}`;
    throw new HubIdRefused(`${hub} answers no id, so it is older than adoption; nothing was sent or merged.`
      + ` Next step: upgrade ${hub}, then rafa hub adopt`);
  }
  checkedHubId(status, address);
  const project = hubFactsOf(status).projectId;
  if (project === null) throw new Error('the sync module names no project, so there is none to record; nothing was sent or merged');
  return { hubId, project, status };
}

/** Starts the cursors over for a store at `path` that has no record for `hubId`; see the module note. */
async function startOver(sync: Sync, path: string, hubId: string): Promise<void> {
  writeSqliteStore(path, 0, undefined, () => undefined);
  if (readHubAdoption(path, hubId) !== null) return;
  const restart = memberOf(sync, 'restartCursors');
  if (restart === null) {
    throw new Error('the sync module cannot start its cursors over, so rows this hub lacks could be passed by;'
      + ' nothing was sent or merged. Next step: update the module effort.sync loads');
  }
  await restart();
}

/** Pushes every shared row, or rejects; see the module note for what counts as a part. */
async function pushEveryRow(sync: Sync, cap: number | null): Promise<void> {
  const result = await splitPush(sync, cap);
  if (result.status !== 'pushed') throw new Error('the push found no store to send');
  const problem = gitProblemOf(result);
  if (problem !== null) {
    throw new Error(`git could not say what is on origin (${firstLine(problem)}), so rows that may be shared were not sent`);
  }
  const pending = memberOf(sync, 'pendingPush');
  if (pending === null) return;
  const left = countOf(await pending());
  if (left === null) throw new Error('the sync module could not count the rows still waiting after the push');
  if (left > 0) throw new Error(`${String(left)} shared rows still wait after the push`);
}

/** The facts of the hub line, off the status and the pull. */
function factsOf(status: unknown, pull: SyncPullResult): HubSyncLineFacts {
  return Object.freeze({ ...hubFactsOf(status), ...pulledOf(pull), conflicts: conflictsOf(pull) });
}

/**
 * Joins the store under `input.stateRoot` to the hub `input.selected`
 * reaches, step by step, and records the adoption once the hub took every
 * shared row; see the module note.
 *
 * Never rejects: a step that fails is the answer's `error`. What a pull has
 * to say, and a failure to record the public refs, go through `input.warn`.
 *
 * @example
 * const reading = await adoptHub({ selected, stateRoot, checkout, config, listHeads, keyName, warn });
 * if (reading.outcome === 'stopped') throw hubRefusal('rafa hub adopt', messageOf(reading.error));
 */
export async function adoptHub(input: HubAdoptionInput): Promise<HubAdoptionReading> {
  const { selected, stateRoot, keyName, warn, now = () => new Date() } = input;
  const { sync } = selected;
  const path = sqliteStorePath(stateRoot);
  let step: HubAdoptionStep = 'status';
  try {
    const { hubId, project, status } = await answeringHub(selected);
    const cap = capOf(status);

    step = 'cursors';
    await startOver(sync, path, hubId);

    step = 'pull';
    const pull = await pagedPull(sync, WHOLE_PULL, cap, (page) => {
      const notice = noticeOf(page);
      if (notice !== null) warn(notice);
    });

    step = 'push';
    await recordPublicRefs(input);
    await pushEveryRow(sync, cap);

    step = 'record';
    const adoption: HubAdoptionWrite = Object.freeze({ hubId, project, keyName, adoptedAt: now() });
    recordHubAdoption(path, adoption);
    return Object.freeze({ outcome: 'adopted', adoption, facts: factsOf(status, pull) });
  } catch (error) {
    return Object.freeze({ outcome: 'stopped', step, error });
  }
}
