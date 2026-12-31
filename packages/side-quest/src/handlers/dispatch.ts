/**
 * A quest's typed response, and the map of host functions that act on it.
 *
 * The seat acts on no response itself: it looks the type up in the host's
 * map, and a type with no handler is only logged.
 */
import type { ResultOutcome } from '../contract/events.js';

/** A quest's `result` event, with the run and the quest it came from. */
export interface TypedResponse {
  /** The response's own id. */
  readonly id: string;
  /** The host run the quest was opened in. */
  readonly run: string;
  /** The id of the quest that answered. */
  readonly quest: string;
  /** The type name a handler is looked up by, such as `chore.done`. */
  readonly type: string;
  /** The version of the shape `data` has under that type. */
  readonly typeVersion: number;
  /** How the quest ended, by its own account. */
  readonly outcome: ResultOutcome;
  /** The response in one line for a person. */
  readonly summary: string;
  /** The facts a machine reads; the quest wrote them, so a handler checks them. */
  readonly data: Readonly<Record<string, unknown>>;
}

/** A host function that acts on one type of response. */
export type ResponseHandler = (response: TypedResponse) => void | Promise<void>;

/** The host's handlers, keyed by {@link TypedResponse.type}. */
export type ResponseHandlers = Readonly<Record<string, ResponseHandler>>;

/** What became of a response: a handler acted, there was none, or it threw. */
export type DispatchResult = 'handled' | 'logged' | 'failed';

/**
 * Hands a response to the handler of its type and waits for it to finish.
 * The type name comes from the quest, so only the map's own keys count: a
 * type called `constructor` finds nothing.
 *
 * @param handlers - The host's handlers.
 * @param response - The response to act on.
 * @returns What became of it. The promise never rejects: a handler that
 *   throws or rejects gives `failed`, and its error is not passed on.
 */
export async function dispatchResponse(handlers: ResponseHandlers, response: TypedResponse): Promise<DispatchResult> {
  const handler = Object.hasOwn(handlers, response.type)
    ? handlers[response.type]
    : undefined;
  if (handler === undefined) return 'logged';
  try {
    await handler(response);
    return 'handled';
  } catch {
    // The host's own fault must not end the seat: `failed` is how the caller learns of it.
    return 'failed';
  }
}
