/**
 * How a quest is started: under a pseudo-terminal of its own, with two
 * pipes for the events beside it.
 *
 * The seat knows {@link Launcher} alone. {@link createBunLauncher} is the
 * one that starts a real process, through `Bun.Terminal`, on macOS and
 * Linux.
 */
import type { LineDecoder } from '../contract/codec.js';
import type { HostEvent, QuestEvent } from '../contract/events.js';

import { setImmediate as nextTurn } from 'node:timers/promises';

import { createLineDecoder, encodeEvent, parseQuestEvent } from '../contract/codec.js';
import { PROTOCOL } from '../contract/events.js';

/** The quest's end of the pipe it writes its events to. */
const QUEST_EVENTS_FD = 3;

/** The quest's end of the pipe it reads the host's events from. */
const HOST_EVENTS_FD = 4;

/**
 * How many turns of the event loop a quest that exited is given for its
 * last bytes to arrive. They are in the kernel's buffers by then, so this
 * is no wait: it only ends the reading when a process the quest left
 * behind keeps a pipe open.
 */
const LAST_BYTES_TURNS = 32;

/**
 * Runs its arguments once a line comes on pipe 4. A quest that prints and
 * exits before bun watches it blocks `Bun.spawn` for good on macOS (bun
 * 1.3.14): the exit waits for its output to be read, and bun waits for the
 * exit without reading. So no quest runs before `Bun.spawn` has returned.
 * The shell takes that one line off the pipe and becomes the quest.
 */
const GATE: readonly string[] = ['/bin/sh', '-c', `IFS= read -r go <&${HOST_EVENTS_FD} && unset go && exec "$@"`, 'sh'];

/** The line that lets a quest through its {@link GATE}. */
const GO = '\n';

/** What to start, and the window it starts in. */
export interface LaunchRequest {
  /** The program, looked up on the `PATH` of `env`, and its arguments; no shell expands them. */
  readonly command: readonly string[];
  /** The window's width in columns. */
  readonly cols: number;
  /** The window's height in rows. */
  readonly rows: number;
  /** The quest's environment, not merged with the host's. The launcher adds `SIDE_QUEST_PROTOCOL`. */
  readonly env: Readonly<Record<string, string>>;
  /** The folder it runs in; the host's own when left out. */
  readonly cwd?: string;
}

/** What the host hears of a running quest. */
export interface LaunchListeners {
  /** The quest wrote to its terminal. The bytes may be cut inside a character. */
  onOutput(bytes: Uint8Array): void;
  /** The quest sent an event. */
  onEvent(event: QuestEvent): void;
  /** No event comes any more: called once, at the quest's exit at the latest. */
  onPipesClosed(): void;
}

/** A quest that was started. No method throws once the quest is gone. */
export interface QuestProcess {
  /** Types keys into the quest's terminal. */
  write(keys: Uint8Array | string): void;
  /** Sends an event on the quest's pipe 4. It is dropped when nobody can read it. */
  send(event: HostEvent): void;
  /** Gives the quest's terminal another size, which signals the quest. */
  resize(cols: number, rows: number): void;
  /** Closes the quest's terminal, as closing its window would. */
  hangUp(): void;
  /**
   * The quest's exit code. It resolves after the last output, the last
   * event and `onPipesClosed` were delivered, and never rejects.
   */
  readonly exited: Promise<number>;
}

/** Starts quests. */
export interface Launcher {
  /**
   * @param request - What to start.
   * @param listeners - Who hears of it, never before this call returned.
   * @returns The running quest.
   * @throws When the command cannot be started.
   */
  launch(request: LaunchRequest, listeners: LaunchListeners): QuestProcess;
}

/** The reading end of a quest's events. */
interface EventReader {
  /** Whether `onPipesClosed` was called. */
  readonly closed: () => boolean;
  /** Stops the reading, even with the pipe still open elsewhere, and reports it closed. */
  readonly close: () => void;
}

/** Reads events off a pipe until it ends, then reports it closed. */
function readEvents(fd: number, listeners: LaunchListeners): EventReader {
  const reader = Bun.file(fd).stream()
    .getReader();
  const text = new TextDecoder();
  const lines: LineDecoder<QuestEvent> = createLineDecoder(parseQuestEvent);
  let closed = false;

  // A pipe that cannot be read is one that no event comes from any more.
  const nextChunk = (): Promise<Uint8Array | undefined> => reader.read().then((read) => read.value, () => undefined);

  const reportClosed = (): void => {
    if (closed) return;
    closed = true;
    listeners.onPipesClosed();
  };

  const readAll = async (): Promise<void> => {
    for (let chunk = await nextChunk(); chunk !== undefined && !closed; chunk = await nextChunk()) {
      lines.push(text.decode(chunk, { stream: true })).forEach((event) => listeners.onEvent(event));
    }
    reportClosed();
  };
  void readAll();

  return {
    closed: () => closed,
    close: () => {
      // Not awaited, so no process that still holds the pipe can hold up the caller.
      reader.cancel().catch(() => undefined);
      reportClosed();
    },
  };
}

/** The writing end of the host's events. */
interface LineSender {
  /** Writes one line, or drops it when nobody can read it. */
  readonly send: (line: string) => void;
  readonly close: () => void;
}

/** Writes lines to a pipe. A quest that does not read them is no fault of the host's. */
function createSender(fd: number): LineSender {
  const sink = Bun.file(fd).writer();

  // The sink throws or rejects when the quest closed its end: the line has no reader, so it is dropped.
  const attempt = (act: () => unknown): void => {
    try {
      Promise.resolve(act()).catch(() => undefined);
    } catch {
      return;
    }
  };

  return {
    send: (line) => {
      attempt(() => sink.write(line));
      attempt(() => sink.flush());
    },
    close: () => attempt(() => sink.end()),
  };
}

/** Finds the quest's program, since a shell behind the gate could only report a missing one as an exit code. */
function resolveCommand({ command, env, cwd }: LaunchRequest): readonly string[] {
  const [name = '', ...args] = command;
  const program = Bun.which(name, { PATH: env.PATH ?? '', ...(cwd !== undefined && { cwd }) });
  if (program === null) throw new Error(`No program to start the quest with: ${JSON.stringify(name)}`);
  return [program, ...args];
}

/** Lets the event loop turn until both ends are closed, for {@link LAST_BYTES_TURNS} turns at most. */
async function lastBytes(closed: () => boolean): Promise<void> {
  for (let turn = 0; turn < LAST_BYTES_TURNS && !closed(); turn += 1) await nextTurn();
}

function launchUnderBun(request: LaunchRequest, listeners: LaunchListeners): QuestProcess {
  let outputEnded = false;
  const child = Bun.spawn([...GATE, ...resolveCommand(request)], {
    env: { ...request.env, SIDE_QUEST_PROTOCOL: String(PROTOCOL) },
    ...(request.cwd !== undefined && { cwd: request.cwd }),
    terminal: {
      cols: request.cols,
      rows: request.rows,
      data: (_terminal, bytes) => listeners.onOutput(bytes),
      exit: () => { outputEnded = true; },
    },
    stdio: [undefined, undefined, undefined, 'pipe', 'pipe'],
  });
  const { terminal } = child;
  const eventsFd = child.stdio[QUEST_EVENTS_FD];
  const hostFd = child.stdio[HOST_EVENTS_FD];
  if (terminal === undefined || typeof eventsFd !== 'number' || typeof hostFd !== 'number') {
    child.kill();
    throw new Error('Bun started the quest without its terminal or its event pipes');
  }

  // The reader and the sender each work on a copy of their descriptor. The two
  // originals are not closed here: bun 1.3.14 closes them by number when it
  // collects `child`, and by then a closed number may belong to another file.
  const events = readEvents(eventsFd, listeners);
  const sender = createSender(hostFd);
  sender.send(GO);
  let gone = false;

  const finish = async (): Promise<number> => {
    const code = await child.exited;
    gone = true;
    sender.close();
    await lastBytes(() => outputEnded && events.closed());
    events.close();
    terminal.close();
    return code;
  };

  return {
    write: (keys) => { if (!terminal.closed) terminal.write(keys); },
    send: (event) => { if (!gone) sender.send(encodeEvent(event)); },
    resize: (cols, rows) => { if (!terminal.closed) terminal.resize(cols, rows); },
    hangUp: () => terminal.close(),
    exited: finish(),
  };
}

/**
 * Makes the launcher that starts real processes. The quest's standard
 * input, output and error are its pseudo-terminal, its descriptor 3 takes
 * its events and its descriptor 4 gives it the host's.
 *
 * @returns The launcher. It holds nothing between two launches.
 */
export function createBunLauncher(): Launcher {
  return { launch: launchUnderBun };
}
