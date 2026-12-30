/**
 * The contract between a host and a quest: the events each side sends, one
 * JSON object per line. The host writes {@link HostEvent} lines to the
 * quest's pipe 4 and reads {@link QuestEvent} lines from its pipe 3.
 *
 * This module holds the shapes alone; `codec.ts` turns them into lines and
 * back. No field says when the person looked, answered or came back.
 */

/** The version of the contract, sent in `start` and in `ready`. */
export const PROTOCOL = 1;

/** The quest's end of the pipe it writes its events to. */
export const QUEST_EVENTS_FD = 3;

/** The quest's end of the pipe it reads the host's events from. */
export const HOST_EVENTS_FD = 4;

/** The most bytes of UTF-8 one event line may hold, its newline not counted. */
export const MAX_EVENT_LINE_BYTES = 65_536;

/** What the host knows of the wait a quest runs in. */
export interface WaitFacts {
  /** The wait's name, as the strip shows it. */
  readonly label: string;
  /** How long the host expects the wait to take; left out when it has no estimate. */
  readonly expectedMs?: number;
  /** How often the host means to report; left out when it promises no rhythm. */
  readonly rhythmMs?: number;
}

/** One report of the host's about its own run. */
export interface SeatMessage {
  /** The message's type name, such as `ci.check`. */
  readonly name: string;
  /** The facts a machine reads. */
  readonly data: Readonly<Record<string, unknown>>;
  /** The same facts in one line for a person. */
  readonly summary: string;
  /** How it went; the return cell keeps a `fail`. Left out when the message judges nothing. */
  readonly mark?: 'ok' | 'warn' | 'fail';
}

/** How a quest ended, by its own account. */
export type ResultOutcome = 'done' | 'stopped' | 'failed';

/** An event the host sends to a quest. */
export type HostEvent =
  /** The quest opens. `resumed` says a state file from an earlier seat exists. */
  | { readonly event: 'start'; readonly protocol: number; readonly run: string; readonly wait: WaitFacts; readonly pending?: string; readonly stateFile: string; readonly resumed: boolean }
  /** The host reported on its run. */
  | { readonly event: 'status'; readonly run: string; readonly message: SeatMessage }
  /** The wait is about to end. */
  | { readonly event: 'last-call'; readonly run: string; readonly remainingMs: number }
  /** The main thread needs the person; the quest is hidden in `inMs`. */
  | { readonly event: 'pause'; readonly run: string; readonly reason: string; readonly inMs: number }
  /** The quest is shown again, or the pause it was told of is called off. */
  | { readonly event: 'resume'; readonly run: string }
  /** Save and exit; the state file is kept. */
  | { readonly event: 'stop'; readonly graceMs: number }
  /** Exit; the state file is removed afterwards. */
  | { readonly event: 'close'; readonly graceMs: number };

/** An event a quest sends to the host. */
export type QuestEvent =
  /** The quest speaks the contract. */
  | { readonly event: 'ready'; readonly protocol: number }
  /** `busy` asks not to be hidden now; `idle` takes that back. */
  | { readonly event: 'state'; readonly state: 'busy' | 'idle' }
  /** The typed response, sent once, before the quest exits. */
  | { readonly event: 'result'; readonly type: string; readonly typeVersion: number; readonly outcome: ResultOutcome; readonly summary: string; readonly data: Readonly<Record<string, unknown>> };
