/**
 * The seat's outside world for tests: a clock that moves only when told, a
 * screen that writes down what is done to it, and a launcher whose quests
 * the test plays by hand.
 *
 * A method that returns a promise resolves once every promise that could
 * go on has gone on. Work that waits for a disk or a process is not
 * covered: a test waits for that by itself.
 */
import type { HostEvent, QuestEvent } from '../contract/events.js';
import type { Launcher, LaunchListeners, LaunchRequest, QuestProcess } from '../launcher/launcher.js';
import type { Clock } from '../seat/clock.js';
import type { Surface, WindowSize } from '../surface/surface.js';

import { setImmediate as nextTurn } from 'node:timers/promises';

/** The window of a fake surface that is given none. */
const DEFAULT_SIZE: WindowSize = { cols: 80, rows: 24 };

/** Lets promises settle, however long the chain: a turn of the event loop starts only when none can go on. */
async function settle(): Promise<void> {
  await nextTurn();
}

/** A clock that stands still between two calls of {@link FakeClock.advance}. */
export interface FakeClock extends Clock {
  /**
   * Moves the time on and runs the timers that come due, the earliest first
   * and those of one moment in the order they were set. Promises settle
   * before the first timer and after each one, so a timer set on the way
   * runs too when it comes due in time.
   *
   * @param ms - How many milliseconds to move on; 0 only settles promises
   *   and runs what is due now.
   */
  advance(ms: number): Promise<void>;
}

/** A surface that draws nothing and keeps what it was asked to do. */
export interface FakeSurface extends Surface {
  /**
   * The name of each method called, in order, `size` and `onResize`
   * included. Left out are `print`, whose lines go to `printed`,
   * `drawStrip`, whose text goes to `strip`, and `drawInput`, whose text
   * goes to `input`. A write to the quest's rows is kept as
   * `writeQuest:<text>`.
   */
  readonly calls: readonly string[];
  /** Every line printed. A line shows up at once, also while a quest is on the screen. */
  readonly printed: readonly string[];
  /** The last text drawn as the strip, empty before the first. Leaving the quest does not clear it. */
  readonly strip: string;
  /** The last text drawn as the line being typed, empty before the first. */
  readonly input: string;
  /** Types keys, which arrive as one chunk, then settles promises. Nobody hears them while the keyboard is not held. */
  press(keys: string): Promise<void>;
  /** Gives the window another size and reports it to the listeners. */
  resizeTo(cols: number, rows: number): void;
}

/** A quest the fake launcher started. The test plays its part. */
export interface FakeQuest {
  /** What the launcher was asked to start. */
  readonly request: LaunchRequest;
  /** The host's events, in order. */
  readonly sent: readonly HostEvent[];
  /** The keys typed into its terminal, one item a write. */
  readonly keys: readonly string[];
  /** The sizes its terminal was given after the start, in order. */
  readonly resizes: readonly WindowSize[];
  /** Whether its terminal was closed. The quest still runs until {@link FakeQuest.exit}. */
  readonly hungUp: boolean;
  /** Sends an event to the host, then settles promises. */
  emit(event: QuestEvent): Promise<void>;
  /** Writes text to its terminal. */
  output(text: string): void;
  /** Ends the quest: its pipes close, `exited` resolves to the code, and promises settle. */
  exit(code: number): Promise<void>;
}

/** A launcher that starts no process. */
export interface FakeLauncher extends Launcher {
  /** The quests started so far, in order. */
  readonly quests: readonly FakeQuest[];
}

/** One timer of the fake clock. */
interface Timer {
  readonly due: number;
  readonly run: () => void;
}

/**
 * Makes a clock that a test moves by hand.
 *
 * @param start - The time it starts at, in milliseconds; 0 when left out.
 * @returns The clock, with no timer set.
 */
export function createFakeClock(start: number = 0): FakeClock {
  let time = start;
  /** In the order they were set. */
  let timers: readonly Timer[] = [];

  const drop = (timer: Timer): void => {
    timers = timers.filter((kept) => kept !== timer);
  };
  /** The timer to run next, up to a time. Of two at one moment the one set first stays. */
  const nextUpTo = (end: number): Timer | undefined => timers
    .filter((timer) => timer.due <= end)
    .reduce<Timer | undefined>((first, timer) => first === undefined || timer.due < first.due
      ? timer
      : first, undefined);

  return {
    now: () => time,
    setTimeout(run: () => void, ms: number): () => void {
      // A time in the past is due now, as it is for the real timer.
      const timer: Timer = { due: time + Math.max(0, ms), run };
      timers = [...timers, timer];
      return () => drop(timer);
    },
    async advance(ms: number): Promise<void> {
      if (!(ms >= 0)) throw new Error(`a clock cannot be moved by ${ms} ms`);
      const end = time + ms;
      await settle();
      for (let timer = nextUpTo(end); timer !== undefined; timer = nextUpTo(end)) {
        drop(timer);
        time = timer.due;
        timer.run();
        await settle();
      }
      time = end;
    },
  };
}

/**
 * Makes a surface that writes down what is done to it.
 *
 * @param size - The window's size; 80 by 24 when left out.
 * @param isTerminal - What {@link Surface.isTerminal} says. When `false` the
 *   calls are still kept, so a test can tell that there were none.
 * @returns The surface, with nothing done to it yet.
 */
export function createFakeSurface(size: WindowSize = DEFAULT_SIZE, isTerminal: boolean = true): FakeSurface {
  let window = size;
  // Appended to, and copied when read: a day of redraws a second apart asks for the size 86,400 times.
  const calls: string[] = [];
  let printed: readonly string[] = [];
  let strip = '';
  let input = '';
  let onKeys: ((bytes: Uint8Array) => void) | undefined;
  let onSizes: readonly ((size: WindowSize) => void)[] = [];

  const record = (call: string): void => { calls.push(call); };

  return {
    isTerminal,
    get calls() { return [...calls]; },
    get printed() { return printed; },
    get strip() { return strip; },
    get input() { return input; },
    size(): WindowSize {
      record('size');
      return window;
    },
    onResize(listener: (size: WindowSize) => void): () => void {
      record('onResize');
      onSizes = [...onSizes, listener];
      return () => { onSizes = onSizes.filter((kept) => kept !== listener); };
    },
    holdKeyboard(listener: (bytes: Uint8Array) => void): void {
      record('holdKeyboard');
      onKeys = listener;
    },
    releaseKeyboard(): void {
      record('releaseKeyboard');
      onKeys = undefined;
    },
    enterQuest: () => record('enterQuest'),
    leaveQuest: () => record('leaveQuest'),
    drawStrip(text: string): void { strip = text; },
    writeQuest: (bytes) => record(`writeQuest:${new TextDecoder().decode(bytes)}`),
    print(lines: readonly string[]): void { printed = [...printed, ...lines]; },
    drawInput(text: string): void { input = text; },
    restore(): void {
      record('restore');
      onKeys = undefined;
    },
    async press(keys: string): Promise<void> {
      onKeys?.(new TextEncoder().encode(keys));
      await settle();
    },
    resizeTo(cols: number, rows: number): void {
      window = { cols, rows };
      onSizes.forEach((listener) => listener(window));
    },
  };
}

/** Both ends of a quest that is played: the test's and the host's. */
interface PlayedQuest {
  readonly quest: FakeQuest;
  readonly process: QuestProcess;
}

function playQuest(request: LaunchRequest, listeners: LaunchListeners): PlayedQuest {
  let sent: readonly HostEvent[] = [];
  let keys: readonly string[] = [];
  let resizes: readonly WindowSize[] = [];
  let hungUp = false;
  let gone = false;
  const { promise: exited, resolve } = Promise.withResolvers<number>();

  const requireRunning = (): void => {
    if (gone) throw new Error(`the quest has exited: ${request.command.join(' ')}`);
  };

  return {
    quest: {
      request,
      get sent() { return sent; },
      get keys() { return keys; },
      get resizes() { return resizes; },
      get hungUp() { return hungUp; },
      async emit(event: QuestEvent): Promise<void> {
        requireRunning();
        listeners.onEvent(event);
        await settle();
      },
      output(text: string): void {
        requireRunning();
        listeners.onOutput(new TextEncoder().encode(text));
      },
      async exit(code: number): Promise<void> {
        requireRunning();
        gone = true;
        listeners.onPipesClosed();
        resolve(code);
        await settle();
      },
    },
    // What comes after the quest is gone, or after its terminal is closed, is dropped as the real launcher drops it.
    process: {
      write(typed: Uint8Array | string): void {
        if (gone || hungUp) return;
        keys = [...keys, typeof typed === 'string'
          ? typed
          : new TextDecoder().decode(typed)];
      },
      send(event: HostEvent): void {
        if (!gone) sent = [...sent, event];
      },
      resize(cols: number, rows: number): void {
        if (!gone && !hungUp) resizes = [...resizes, { cols, rows }];
      },
      hangUp(): void { hungUp = true; },
      exited,
    },
  };
}

/**
 * Makes a launcher whose quests the test plays.
 *
 * @returns The launcher, with no quest started.
 */
export function createFakeLauncher(): FakeLauncher {
  let quests: readonly FakeQuest[] = [];

  return {
    get quests() { return quests; },
    launch(request: LaunchRequest, listeners: LaunchListeners): QuestProcess {
      const { quest, process } = playQuest(request, listeners);
      quests = [...quests, quest];
      return process;
    },
  };
}
