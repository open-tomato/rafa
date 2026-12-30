/**
 * One live quest: its process, whether it speaks the contract, and whether
 * it is on the screen.
 *
 * A quest that says `ready` in time speaks the contract. It gets `start`,
 * then every event sent since it was launched. Any other quest is a plain
 * program, which gets no event at all.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { HostEvent, QuestEvent } from '../contract/events.js';
import type { Launcher } from '../launcher/launcher.js';
import type { QuestRecord } from '../picker/records.js';
import type { Surface, WindowSize } from '../surface/surface.js';

/** How a quest is asked to end: with its state kept, or with its state dropped. */
export type EndRequest = 'stop' | 'close';

/** The typed response of a quest, as it sent it. */
export type QuestResult = Extract<QuestEvent, { readonly event: 'result' }>;

/** How a quest ended. */
export interface QuestEnd {
  /** The exit code. */
  readonly code: number;
  /** Whether it spoke the contract. */
  readonly isContract: boolean;
  /** Its typed response, when it sent one. */
  readonly result?: QuestResult;
  /** What it was asked, when it did not end by itself. */
  readonly asked?: EndRequest;
}

/** What a live quest is made from. */
export interface SessionParts {
  readonly record: QuestRecord;
  /** Sent once the quest says `ready`. */
  readonly start: HostEvent;
  /** The window, the strip's row counted. */
  readonly window: WindowSize;
  readonly surface: Surface;
  readonly launcher: Launcher;
  /** A clock whose timers may throw: the seat catches it. */
  readonly clock: Clock;
  readonly options: Pick<SeatOptions, 'graceMs' | 'readyWaitMs' | 'replayBytes'>;
  /** Runs what the quest's process calls, and catches what it throws. */
  readonly guard: (act: () => void) => void;
  /** Called each time the quest says whether it is busy. */
  readonly onState: () => void;
  /** Gets the typed response, the first one alone. */
  readonly onResult: (result: QuestResult) => void;
  /** Called once, when the process is gone and nothing comes from it any more. */
  readonly onEnd: (end: QuestEnd) => void;
}

/** A quest whose process runs. */
export interface QuestSession {
  readonly record: QuestRecord;
  /** Whether it is on the screen. */
  isShown(): boolean;
  /** Whether its time to say `ready` has passed: it reads no event. */
  isPlain(): boolean;
  /** Whether it was asked to end. */
  isEnding(): boolean;
  /** Whether its last `state` was `busy`: it asks not to be hidden now. */
  isBusy(): boolean;
  /**
   * Puts it on the screen. One that was there before is told so with
   * `resume` for this run. A plain program has what it wrote meanwhile
   * written again, and has to paint again.
   */
  show(run: string): void;
  /** Takes it off the screen. It keeps running, and the last `replayBytes` of what it writes meanwhile are kept. */
  hide(): void;
  /** Types keys into its terminal. */
  type(keys: Uint8Array): void;
  /** Sends an event, or keeps it until the quest says `ready`. A plain program gets none. */
  send(event: HostEvent): void;
  /** Takes the window's new size, the strip's row counted. */
  resize(window: WindowSize): void;
  /** Asks it to end, once, and hangs it up after the grace time. A plain program is hung up at once. */
  finish(how: EndRequest): void;
}

/** The part of the window that is the quest's: all but the strip's row, and never no row at all. */
function questSize({ cols, rows }: WindowSize): WindowSize {
  return { cols, rows: Math.max(1, rows - 1) };
}

/** The host's environment, which a quest runs in as well. */
function hostEnv(): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => value === undefined
    ? []
    : [[name, value]]));
}

/** The last bytes a quest wrote while it was hidden. */
interface HiddenOutput {
  readonly add: (bytes: Uint8Array) => void;
  /** Hands them out, once. */
  readonly take: () => Uint8Array;
}

function keepLast(limit: number): HiddenOutput {
  let kept: Uint8Array = new Uint8Array();

  return {
    add(bytes: Uint8Array): void {
      // Joining them copies the bytes, which may be the launcher's own buffer.
      const all = Buffer.concat([kept, bytes]);
      kept = all.subarray(Math.max(0, all.length - limit));
    },
    take(): Uint8Array {
      const taken = kept;
      kept = new Uint8Array();
      return taken;
    },
  };
}

/** The events of a quest that may not have said yet whether it reads any. */
interface EventLine {
  readonly isContract: () => boolean;
  readonly isPlain: () => boolean;
  readonly send: (event: HostEvent) => void;
  /** The quest said `ready`. It counts once, and only before the time was up. */
  readonly ready: () => void;
  readonly stopWaiting: () => void;
}

function createEventLine({ clock, options, start }: SessionParts, deliver: (event: HostEvent) => void): EventLine {
  let kind: 'contract' | 'plain' | 'unknown' = 'unknown';
  let early: readonly HostEvent[] = [];
  const stopWaiting = clock.setTimeout(() => {
    kind = 'plain';
    early = [];
  }, options.readyWaitMs);

  return {
    isContract: () => kind === 'contract',
    isPlain: () => kind === 'plain',
    send(event: HostEvent): void {
      if (kind === 'contract') deliver(event);
      if (kind === 'unknown') early = [...early, event];
    },
    ready(): void {
      if (kind !== 'unknown') return;
      kind = 'contract';
      stopWaiting();
      [start, ...early].forEach(deliver);
      early = [];
    },
    stopWaiting,
  };
}

/**
 * Launches a quest. It is not on the screen until {@link QuestSession.show}.
 *
 * @param parts - The quest, its window and who hears of it.
 * @returns The live quest.
 * @throws When the launcher cannot start it.
 */
export function launchQuest(parts: SessionParts): QuestSession {
  const { record, surface, clock, options, guard } = parts;
  let size = questSize(parts.window);
  let isShown = false;
  let wasShown = false;
  let isBusy = false;
  let result: QuestResult | undefined;
  let asked: EndRequest | undefined;
  let stopGrace = (): void => undefined;
  const hidden = keepLast(options.replayBytes);

  const onEvent = (event: QuestEvent): void => {
    if (event.event === 'ready') events.ready();
    if (event.event === 'state') {
      isBusy = event.state === 'busy';
      parts.onState();
    }
    if (event.event !== 'result' || result !== undefined) return;
    result = event;
    parts.onResult(event);
  };
  const quest = parts.launcher.launch({ command: record.command, ...size, env: hostEnv() }, {
    onOutput: (bytes) => guard(() => {
      if (isShown) surface.writeQuest(bytes);
      else hidden.add(bytes);
    }),
    onEvent: (event) => guard(() => onEvent(event)),
    // The exit follows, and it is what ends the session.
    onPipesClosed: () => undefined,
  });
  const events = createEventLine(parts, (event) => quest.send(event));

  void quest.exited.then((code) => guard(() => {
    events.stopWaiting();
    stopGrace();
    parts.onEnd({
      code,
      isContract: events.isContract(),
      ...(result !== undefined && { result }),
      ...(asked !== undefined && { asked }),
    });
  }));

  /** Makes a full-screen program paint again. The same size twice sends no signal, so it is made smaller first. */
  const askToPaint = (): void => {
    quest.resize(size.cols, Math.max(1, size.rows - 1));
    quest.resize(size.cols, size.rows);
  };

  /** Puts a plain program's picture back. A contract quest paints its own once it gets `resume`. */
  const repaint = (): void => {
    const written = hidden.take();
    if (events.isContract()) return;
    if (written.length > 0) surface.writeQuest(written);
    askToPaint();
  };

  return {
    record,
    isShown: () => isShown,
    isPlain: events.isPlain,
    isEnding: () => asked !== undefined,
    isBusy: () => isBusy,
    show(run: string): void {
      if (isShown) return;
      surface.enterQuest();
      isShown = true;
      if (wasShown) {
        repaint();
        events.send({ event: 'resume', run });
      }
      wasShown = true;
    },
    hide(): void {
      if (!isShown) return;
      isShown = false;
      surface.leaveQuest();
    },
    type: (keys) => quest.write(keys),
    send: events.send,
    resize(window: WindowSize): void {
      size = questSize(window);
      quest.resize(size.cols, size.rows);
    },
    finish(how: EndRequest): void {
      if (asked !== undefined) return;
      asked = how;
      if (!events.isContract()) {
        quest.hangUp();
        return;
      }
      events.send({ event: how, graceMs: options.graceMs });
      stopGrace = clock.setTimeout(() => quest.hangUp(), options.graceMs);
    },
  };
}
