/**
 * The quest's side of the contract, for a quest written in TypeScript: it
 * writes the quest's events to pipe 3 and reads the host's from pipe 4.
 */
import type { LineDecoder } from '../contract/codec.js';
import type { HostEvent, QuestEvent } from '../contract/events.js';

import { writeSync } from 'node:fs';

import { createLineDecoder, encodeEvent, parseHostEvent } from '../contract/codec.js';
import { HOST_EVENTS_FD, PROTOCOL, QUEST_EVENTS_FD } from '../contract/events.js';

/** A quest's connection to the seat it runs in. */
export interface QuestClient {
  /**
   * Sends an event. It is in the pipe when this call returns, so the quest
   * may exit right after. It is dropped after {@link QuestClient.close},
   * and when the host is gone.
   */
  send(event: QuestEvent): void;
  /**
   * Hears each event of the host's. The first call starts the reading, and
   * what the host sent before it is kept until then. The reading keeps the
   * process alive until {@link QuestClient.close} or `process.exit`.
   *
   * @param listener - Called once per event, in the order they were sent.
   * @returns Stops calling this listener. It does not end the reading.
   */
  onEvent(listener: (event: HostEvent) => void): () => void;
  /** Ends the reading, so the quest can exit by itself. A second call does nothing. */
  close(): void;
}

/** A registered listener. Its own object tells two registrations of one function apart. */
interface Registration {
  readonly listener: (event: HostEvent) => void;
}

/** Writes an event to the host, or drops it when nobody can read it. */
function writeEvent(event: QuestEvent): void {
  const bytes = new TextEncoder().encode(encodeEvent(event));
  try {
    for (let written = 0; written < bytes.length;) written += writeSync(QUEST_EVENTS_FD, bytes, written);
  } catch {
    // The host closed its end. A quest goes on without it until its terminal is closed.
    return;
  }
}

/** The part of a stream's reader that is used here. */
interface ChunkReader {
  /** The next bytes; no `value` at the end. */
  read(): Promise<{ readonly value?: Uint8Array | undefined }>;
  cancel(): Promise<void>;
}

/**
 * Opens the pipe the host writes to; `undefined` when it is not there. A
 * program started by a quest may inherit the environment and not the pipes.
 */
function openHostPipe(): ChunkReader | undefined {
  try {
    return Bun.file(HOST_EVENTS_FD).stream()
      .getReader();
  } catch {
    // No pipe is no host: the quest hears nothing, as after the host is gone.
    return undefined;
  }
}

/** Reads the host's events until the pipe ends, and answers how to stop before that. */
function readHostEvents(onEvent: (event: HostEvent) => void): () => void {
  const reader = openHostPipe();
  if (reader === undefined) return () => undefined;
  const text = new TextDecoder();
  const lines: LineDecoder<HostEvent> = createLineDecoder(parseHostEvent);

  // A pipe that cannot be read is one that no event comes from any more.
  const nextChunk = (): Promise<Uint8Array | undefined> => reader.read().then((read) => read.value, () => undefined);

  const readAll = async (): Promise<void> => {
    for (let chunk = await nextChunk(); chunk !== undefined; chunk = await nextChunk()) {
      lines.push(text.decode(chunk, { stream: true })).forEach(onEvent);
    }
  };
  void readAll();

  return () => { reader.cancel().catch(() => undefined); };
}

/**
 * Connects a quest to the seat it runs in. A process connects once: the
 * two pipes are its own, and a second reader would take events from the
 * first.
 *
 * @param env - The quest's environment; the process's own when left out.
 * @returns The connection, or `undefined` outside a seat, where the pipes are not there.
 */
export function connectQuest(env: Readonly<Record<string, string | undefined>> = process.env): QuestClient | undefined {
  if (env.SIDE_QUEST_PROTOCOL !== String(PROTOCOL)) return undefined;
  let registrations: readonly Registration[] = [];
  let isClosed = false;
  let stopReading: (() => void) | undefined;

  const deliver = (event: HostEvent): void => {
    // Read at each call: a listener may close the client or take another one off.
    registrations.forEach((registration) => {
      if (!isClosed && registrations.includes(registration)) registration.listener(event);
    });
  };

  return {
    send(event: QuestEvent): void {
      if (!isClosed) writeEvent(event);
    },
    onEvent(listener: (event: HostEvent) => void): () => void {
      const registration: Registration = { listener };
      registrations = [...registrations, registration];
      if (!isClosed) stopReading ??= readHostEvents(deliver);
      return () => { registrations = registrations.filter((other) => other !== registration); };
    },
    close(): void {
      isClosed = true;
      stopReading?.();
    },
  };
}
