/**
 * What a quest leaves behind: its typed response, which goes to the store
 * and to the host's handler, and the question whether it can be resumed.
 */
import type { QuestEnd, QuestResult } from './quest-session.js';
import type { OrderedStore } from './run-record.js';
import type { ResponseHandlers } from '../handlers/dispatch.js';
import type { QuestRecord } from '../picker/records.js';

import { randomUUID } from 'node:crypto';

import { dispatchResponse } from '../handlers/dispatch.js';

/** Where a typed response goes. */
export interface ResponseParts {
  readonly records: OrderedStore;
  readonly handlers: ResponseHandlers;
  /** Told when the host's own handler threw or rejected. */
  readonly onFailed: (type: string) => void;
}

/** Stores a quest's response and hands it to the host's handler. Neither one waits for the other. */
export function passResponse(parts: ResponseParts, run: string, quest: string, result: QuestResult): void {
  const { type, typeVersion, outcome, summary, data } = result;
  const response = { id: randomUUID(), run, quest, type, typeVersion, outcome, summary, data };
  parts.records.write((store) => store.appendResponse(response));
  void dispatchResponse(parts.handlers, response).then((became) => {
    if (became === 'failed') parts.onFailed(type);
  });
}

/**
 * Whether there is something to go back to after a quest has ended: not once
 * it was closed, has answered that it is through, or was a plain program
 * that ended well or was stopped, since only the contract tells a quest
 * where to keep its state.
 */
export function isLeftToResume({ asked, result, code, isContract }: QuestEnd): boolean {
  if (asked !== undefined) return asked === 'stop' && isContract;
  if (result !== undefined) return result.outcome === 'stopped';
  return isContract || code !== 0;
}

/** What the person reads when a quest has ended. */
export function endLine({ name }: QuestRecord, end: QuestEnd): string {
  if (end.result !== undefined) return `${name} · ${end.result.summary}`;
  return isLeftToResume(end)
    ? 'side quest closed · state kept'
    : 'side quest closed';
}
