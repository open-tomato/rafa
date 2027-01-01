/**
 * The seat: what a host command calls while it waits, and the wiring of the
 * parts that make a side quest out of it.
 *
 * `begin`, `status` and `over` start their work and return at once, so the
 * host never waits for a quest; `end` alone does. A fault in that work puts
 * the terminal back and leaves the host running.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { PullBack, PullBackOutcome } from './pull-back.js';
import type { WaitInfo, WaitState } from './wait.js';
import type { SeatMessage } from '../contract/events.js';
import type { ResponseHandlers } from '../handlers/dispatch.js';
import type { Launcher } from '../launcher/launcher.js';
import type { QuestSource } from '../picker/records.js';
import type { NeedsYouEntry, SeatStore } from '../store/store.js';
import type { Surface, WindowSize } from '../surface/surface.js';

import { createBunLauncher } from '../launcher/launcher.js';
import { toPlainLine } from '../surface/width.js';

import { createSystemClock } from './clock.js';
import { createEnding } from './ending.js';
import { createFaults, guardClock } from './faults.js';
import { createKeyReader } from './keys.js';
import { createLastCall } from './last-call.js';
import { createMenu } from './menu.js';
import { createOffers } from './offer.js';
import { chordByte, chordText, DEFAULT_SEAT_OPTIONS } from './options.js';
import { createPullBacks } from './pull-back.js';
import { createKeyQuestion } from './question.js';
import { createOrderedStore, recordStatus } from './run-record.js';
import { createSilenceCheck } from './silence.js';
import { createStage, resumeLine } from './stage.js';
import { startWait, withEnd, withOver, withReport } from './wait.js';
import { createWarner } from './warning.js';

/** The fewest rows a window may have to offer a quest: the strip, and two for the quest. */
const MIN_ROWS = 3;

/** Raises the interrupt that raw mode keeps the terminal from sending. */
function raiseInterrupt(): void {
  process.kill(process.pid, 'SIGINT');
}

/** What a seat is built from. Every part is a port, so a test can replace it. */
export interface SeatParts {
  readonly surface: Surface;
  readonly store: SeatStore;
  readonly quests: QuestSource;
  /** Starts the quests; real processes when left out. */
  readonly launcher?: Launcher;
  /** The system's clock when left out. */
  readonly clock?: Clock;
  /** The host's functions that act on typed responses. */
  readonly handlers?: ResponseHandlers;
  /** What differs from {@link DEFAULT_SEAT_OPTIONS}. */
  readonly options?: Partial<SeatOptions>;
  /** Ctrl+C was typed while the main thread had the window. When left out, the process gets SIGINT, as it would without a seat. */
  readonly onInterrupt?: () => void;
}

/** What a host calls. Each method puts the terminal back before it throws. */
export interface Seat {
  /** A wait starts: the seat takes the keyboard and offers its quests. */
  begin(wait: WaitInfo): void;
  /** The host reports. Before the first {@link Seat.begin} there is no run to report on, and nothing happens. */
  status(message: SeatMessage): void;
  /**
   * The host needs the person: the main thread gets the window and the
   * question is asked. A second question waits for the first to settle.
   * Rejects before the first {@link Seat.begin}, after {@link Seat.end}, and with the question's own error.
   */
  needsYou<A>(call: PullBack<A>): Promise<PullBackOutcome<A>>;
  /** The wait is over and nobody is needed. A quest keeps the window. Silence is not checked any more, and there is no last call. */
  over(): void;
  /** What the person is still needed for, in every run of the store. */
  entries(): Promise<readonly NeedsYouEntry[]>;
  /**
   * The host command is done, after its last wait: nothing it reports later
   * is taken. Prints the return cell, asks about a quest that still runs,
   * offers the quests that had to wait, and gives the keyboard back.
   *
   * The one call that waits for a quest: it resolves once none runs any
   * more. After a question that was released it asks nothing.
   *
   * @param result - `finished` when the thing waited for is over: the run's
   *   record is deleted. Otherwise a later process goes on with it.
   */
  end(result: { readonly finished: boolean }): Promise<void>;
}

/**
 * Builds a seat. Nothing is drawn or read before the first {@link Seat.begin},
 * and nothing at all when the surface is no terminal.
 *
 * @param parts - The ports and the options.
 * @returns The seat.
 * @throws When `options.escapeKey` is no chord.
 */
export function createSeat(parts: SeatParts): Seat {
  const { surface, store, quests, launcher = createBunLauncher(), handlers = {}, onInterrupt = raiseInterrupt } = parts;
  const options: SeatOptions = { ...DEFAULT_SEAT_OPTIONS, ...parts.options };
  const chord = chordText(options.escapeKey);
  let wait: WaitState | undefined;
  let window: WindowSize = { cols: 0, rows: 0 };
  let watchedRun: string | undefined;
  let stopSizes: (() => void) | undefined;
  /** Whether a question was released and nothing was typed since. Never stored. */
  let isNobodyThere = false;
  /** The call of `end` that has not resolved. */
  let ending: Promise<void> | undefined;

  const say = (...lines: readonly string[]): void => surface.print(lines.map(toPlainLine));
  const faults = createFaults({
    surface,
    say,
    abandon: () => {
      keys.closePrompt();
      silence.stop();
      lastCall.stop();
      stage.abandon();
      warner.hurry();
      hostEnd.changed();
    },
  });
  const { attempt, attemptAsync, fail, guard } = faults;
  const clock = guardClock(parts.clock ?? createSystemClock(), guard);
  const records = createOrderedStore(store, fail);
  const hasRoom = (): boolean => window.rows >= MIN_ROWS;
  const currentWait = (): WaitState | undefined => wait;
  const isEnded = (): boolean => wait?.isEnded === true;

  const stage = createStage({
    surface,
    clock,
    launcher,
    handlers,
    options,
    records,
    say,
    guard,
    fail,
    wait: currentWait,
    window: () => window,
    closePrompt: () => keys.closePrompt(),
    warning: () => warner.current(),
    onBack: () => warner.hurry(),
    onIdle: () => warner.idle(),
    onLaunch: () => lastCall.launched(),
    onChange: () => hostEnd.changed(),
  });
  const lastCall = createLastCall({ clock, options, wait: currentWait, send: stage.send });
  const question = createKeyQuestion(say);
  const warner = createWarner({ clock, options, stage, chord, say, closePrompt: () => keys.closePrompt() });
  const keys = createKeyReader({
    chord: chordByte(options.escapeKey),
    isQuestShown: stage.isShown,
    onQuestKeys: stage.type,
    onMainKeys: question.push,
    // Once the host has ended there is no menu but the one over a quest.
    takesChord: () => pullBacks.takesChord() || (isEnded() && !stage.isAway()),
    onChord: () => {
      stage.cover();
      return openMenu();
    },
    onInterrupt,
    onError: fail,
  });
  const pullBacks = createPullBacks({
    clock,
    options,
    records,
    stage,
    warner,
    fail,
    wait: () => isEnded()
      ? undefined
      : wait,
    isPrompting: keys.isPrompting,
    closePrompt: keys.closePrompt,
    onReleased: () => { isNobodyThere = true; },
    offerBack: () => {
      const quest = stage.live();
      // With the seat off nobody reads the key the line names, and an answer may have shown the quest already.
      if (quest !== undefined && !stage.isAway() && !faults.isOff()) say(resumeLine(quest.name, chord));
    },
  });
  const silence = createSilenceCheck({ clock, options, records, pullBacks, question, warner, stage, hasRoom, say, fail });
  const offers = createOffers({
    quests,
    records,
    clock,
    stage,
    chord,
    autoStart: options.autoStart,
    wait: currentWait,
    hasRoom,
    isPrompting: () => keys.isPrompting() || pullBacks.isOpen(),
    say,
  });
  const openMenu = createMenu({
    stage,
    chord,
    load: offers.load,
    offersQuests: () => hasRoom() && !isEnded(),
    say,
    drawInput: (text) => surface.drawInput(text),
    isOpen: keys.isPrompting,
    later: pullBacks.later,
  });

  const stopWatching = (): void => {
    const run = watchedRun;
    if (run === undefined) return;
    const at = clock.now();
    records.write((to) => to.watchStopped(run, at));
    watchedRun = undefined;
  };
  const hostEnd = createEnding({
    clock,
    options,
    stage,
    question,
    load: offers.load,
    hasRoom,
    isOff: faults.isOff,
    isNobodyThere: () => isNobodyThere,
    onNobody: () => { isNobodyThere = true; },
    closePrompt: keys.closePrompt,
    say,
    fail,
  });

  /** Ends the run's part of the store once its return cell is printed. */
  const closeRun = async (run: string, finished: boolean): Promise<void> => {
    await stage.bringBack();
    stopWatching();
    if (finished) records.write((to) => to.forgetRun(run));
  };
  /** Leaves nothing behind that holds the terminal or keeps the process alive. */
  const letGo = async (): Promise<void> => {
    keys.closePrompt();
    stage.abandon();
    stopSizes?.();
    stopSizes = undefined;
    wait = undefined;
    await records.ask(async () => undefined);
    if (surface.isTerminal) surface.releaseKeyboard();
  };
  const endHost = async (finished: boolean): Promise<void> => {
    silence.heard();
    silence.stop();
    lastCall.stop();
    // The keys belong to an open question of the host's until it has settled.
    while (pullBacks.isOpen()) await pullBacks.settled();
    if (wait === undefined) return;
    wait = withEnd(wait);
    keys.closePrompt();
    try {
      await hostEnd.run(closeRun(wait.info.run, finished).catch(fail));
    } finally {
      await letGo();
    }
  };

  const onResize = (size: WindowSize): void => guard(() => {
    window = size;
    stage.resize();
  });
  /** A seat watches one run at a time, and a second wait of the same run goes on with the watch. */
  const watchRun = (run: string, at: number): void => {
    const before = watchedRun;
    if (before === run) return;
    stopWatching();
    records.write((to) => to.watchStarted(run, at));
    watchedRun = run;
  };

  return {
    begin: (info) => attempt(() => {
      const now = clock.now();
      wait = startWait(info, now);
      if (!surface.isTerminal) return;
      faults.reset();
      window = surface.size();
      stopSizes ??= surface.onResize(onResize);
      watchRun(info.run, now);
      silence.watch(info);
      lastCall.arm();
      surface.holdKeyboard((bytes) => guard(() => {
        isNobodyThere = false;
        keys.push(bytes);
      }));
      stage.redraw();
      if (!stage.isAway()) offers.announce(info).catch(fail);
    }),
    status: (message) => attempt(() => {
      if (wait === undefined || wait.isEnded || !surface.isTerminal) return;
      const at = clock.now();
      const { run } = wait.info;
      const isSeen = !stage.isAway();
      silence.heard();
      wait = withReport(wait, message.summary, at);
      records.write((to) => recordStatus(to, { run, at, message, isSeen }));
      stage.send({ event: 'status', run, message });
      stage.redraw();
    }),
    needsYou: (call) => attemptAsync(() => silence.during(() => pullBacks.call(call))),
    over: () => attempt(() => {
      if (wait === undefined) return;
      wait = withOver(wait);
      silence.heard();
      silence.stop();
      lastCall.stop();
      stage.redraw();
    }),
    entries: () => attemptAsync(() => records.ask((from) => from.listEntries())),
    end({ finished }): Promise<void> {
      ending ??= attemptAsync(() => endHost(finished)).finally(() => { ending = undefined; });
      return ending;
    },
  };
}
