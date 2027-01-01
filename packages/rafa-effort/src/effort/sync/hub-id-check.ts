/**
 * The hub id check a contact (`contact.ts` beside this file) makes before
 * it moves a row: whether the hub that answers is the one the checkout's
 * `rafa.lock` requires.
 *
 * ## When it is made
 *
 * `resolveHubAddress` (`hub-address.ts`) answers the lock's hub id as
 * `hubId`, null for a project that is not locked. Under a lock the address
 * alone does not say which hub answers there, whether it came from the hubs
 * file or from the person's own `hub.url`, so every contact asks. For a
 * project that is not locked nothing is checked and no status is read for it.
 *
 * The id is read off the strategy's `hubStatus()` answer by shape
 * ({@link hubIdOf}), since core's `Sync` names no such method. The check is
 * part of the status read itself ({@link statusOnce}): under a lock that read
 * rejects for a hub that is not the required one, so a run that asked it holds
 * no answer to go on with, and the read is still made once per run.
 *
 * ## What it refuses
 *
 * An error named {@link HUB_ID_REFUSED}, its message one line:
 *
 *   - a hub answering another id, the line naming both ids;
 *   - a hub answering no id, which is one older than the id, the line naming
 *     the upgrade. A strategy with no `hubStatus()`, or one answering an id
 *     that is no text, answers none.
 *
 * A status read that rejects, as an unreachable hub's does, rejects with its
 * own error, so the contact writes the line it always wrote for it.
 */
import type { HubContactDirection, HubContactReading, HubContactStep } from './contact-readings.js';
import type { HubAddress } from './hub-address.js';
import type { Sync } from '@open-tomato/rafa/ports';

import { LOCK_FILE } from '@open-tomato/rafa/project/lock';

import { memberOf, OPENING, textOf } from './contact-facts.js';

/** The `name` an error carries when the hub is not the one `rafa.lock` requires, or answers no id. */
export const HUB_ID_REFUSED = 'HubIdRefused';

/** The hub that answered is not the one `rafa.lock` requires, or answers no id; see the module note. */
export class HubIdRefused extends Error {
  override readonly name: 'HubIdRefused' = HUB_ID_REFUSED;
}

/** A run's one read of the hub's status: asked the first time it is called, its answer kept for the run. */
export type StatusRead = () => Promise<unknown>;

/** The hub's own id a `hubStatus()` answer carries as `hubId`, read by shape; null for an answer naming none. */
export function hubIdOf(answer: unknown): string | null {
  return typeof answer === 'object' && answer !== null
    ? textOf((answer as { readonly hubId?: unknown }).hubId)
    : null;
}

/**
 * `answer` itself, when the hub that gave it is the one `address` requires,
 * and for a project that requires none.
 *
 * @throws {HubIdRefused} For a hub answering another id, or none, under a lock.
 */
export function checkedHubId(answer: unknown, address: HubAddress): unknown {
  const { hubId: required, url } = address;
  if (required === null) return answer;
  const answered = hubIdOf(answer);
  if (answered === required) return answer;
  const hub = url === null
    ? 'the hub'
    : `the hub at ${url}`;
  const opening = `${OPENING}: ${LOCK_FILE} requires the hub ${required}, and ${hub}`;
  throw new HubIdRefused(answered === null
    ? `${opening} answers no id, so it is an older one; nothing was sent or merged.`
      + ` Next step: upgrade ${hub}, then rafa effort sync`
    : `${opening} is ${answered}; nothing was sent or merged.`
      + ' Next step: name the address of the required hub, with rafa hub login <url> or in a hub.url of your own');
}

/**
 * `sync`'s `hubStatus()` as a run's {@link StatusRead}, checked against the
 * hub `address` requires: asked once, its answer or rejection kept. Null for
 * a strategy with no `hubStatus()` in a project that is not locked, where a
 * call that threw before answering is also asked again.
 */
export function statusOnce(sync: Sync, address: HubAddress): StatusRead | null {
  const member = memberOf(sync, 'hubStatus');
  if (member === null && address.hubId === null) return null;
  const ask = member ?? (() => Promise.resolve(null));
  const read = address.hubId === null
    ? ask
    : async () => checkedHubId(await ask(), address);
  let asked: Promise<unknown> | undefined;
  return () => {
    asked ??= read();
    return asked;
  };
}

/** The steps of a contacted run. */
type Steps = Pick<Extract<HubContactReading, { readonly state: 'contacted' }>, 'push' | 'pull'>;

/** What a run in `direction` that ended at the check did: its first step came to `step`, and the other was not run. */
export function endedAtCheck(direction: HubContactDirection, step: Exclude<HubContactStep<unknown>, { readonly outcome: 'done' }>): Steps {
  const skipped = { outcome: 'skipped' } as const;
  if (direction === 'push-then-pull') return { push: step, pull: skipped };
  return { push: direction === 'pull'
    ? null
    : skipped, pull: step };
}
