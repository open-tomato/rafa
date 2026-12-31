/**
 * Who has the window: the main thread, or the one live quest.
 *
 * The person is away from the moment a quest gets the window until the main
 * thread gets it back. The menu covers the quest in between, on the normal
 * screen, and that does not bring the person back: what the host reports
 * under an open menu was not seen.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { EndRequest, QuestEnd, QuestSession } from './quest-session.js';
import type { OrderedStore } from './run-record.js';
import type { WaitState } from './wait.js';
import type { HostEvent } from '../contract/events.js';
import type { ResponseHandlers } from '../handlers/dispatch.js';
import type { Launcher } from '../launcher/launcher.js';
import type { QuestRecord } from '../picker/records.js';
import type { Surface, WindowSize } from '../surface/surface.js';

import { chordText } from './options.js';
import { endLine, isLeftToResume, passResponse } from './quest-end.js';
import { launchQuest } from './quest-session.js';
import { showReturnCell } from './run-record.js';
import { stripText } from './strip-text.js';
import { finishingNotice, lastCallLeft, lastCallNote, startEvent, waitStrip } from './wait.js';

/** How often the strip is drawn again while the times on it move. */
const STRIP_TICK_MS = 1_000;

/** What the stage is made from. */
export interface StageParts {
  readonly surface: Surface;
  readonly clock: Clock;
  readonly launcher: Launcher;
  readonly handlers: ResponseHandlers;
  readonly options: SeatOptions;
  readonly records: OrderedStore;
  /** The wait as it stands now; `undefined` before the first one. */
  readonly wait: () => WaitState | undefined;
  /** The window's size now. */
  readonly window: () => WindowSize;
  /** Prints lines on the normal screen. */
  readonly say: (...lines: readonly string[]) => void;
  /** Runs what a quest's process calls, and passes what it throws to `fail`. */
  readonly guard: (act: () => void) => void;
  /** Takes the error of something nobody waits for. */
  readonly fail: (error: unknown) => void;
  /** Closes the menu, or what it led to. */
  readonly closePrompt: () => void;
  /** The warning of a question that is on its way; `undefined` while there is none. */
  readonly warning: () => Warning | undefined;
  /** Called when the person came back by another way while there is a warning. */
  readonly onBack: () => void;
  /** Called when the live quest says `idle`. */
  readonly onIdle: () => void;
  /** Called when a quest was launched. */
  readonly onLaunch: () => void;
  /**
   * Called when a quest has ended or says whether it is busy, and when the
   * main thread gets the window after the host has ended.
   */
  readonly onChange: () => void;
}

/** What is said, at this moment, before a question of the host's takes the window. */
export interface Warning {
  /** For the person, on the strip. */
  readonly notice: string;
  /** For a contract quest. */
  readonly pause: HostEvent;
}

/** The window, and the one quest that may have it. */
export interface Stage {
  /** The live quest, shown or hidden; `undefined` once it was asked to end. */
  live(): QuestRecord | undefined;
  /** The quest to go back to: the live one, or one an earlier process left. */
  parked(): QuestRecord | undefined;
  /** Sets the quest an earlier process left. Ignored while one is live. */
  remember(record: QuestRecord | undefined): void;
  /** Whether the person is away from the main thread. */
  isAway(): boolean;
  /** Whether a quest is on the screen. */
  isShown(): boolean;
  /** Whether the quest on the screen asks not to be hidden now. */
  isBusy(): boolean;
  /** Whether the live quest, on the screen or not, said that it is busy. */
  isLiveBusy(): boolean;
  /** Whether a quest's process runs, one that was asked to end included. */
  hasProcess(): boolean;
  /** Starts a quest and gives it the window, once the quest before it is gone. */
  open(record: QuestRecord, note?: string): Promise<void>;
  /** Gives the live quest the window again. */
  show(): void;
  /** Takes the quest off the screen for the menu. */
  cover(): void;
  /** Ends what `cover` started: the quest is shown again, or the main thread when there is none. */
  back(): Promise<void>;
  /** Gives the main thread the window, and resolves once the return cell is printed. The quest keeps running. After the host has ended there is no cell. */
  toMain(): Promise<void>;
  /**
   * Gives the main thread the window for a question of the host's, or for
   * the end of the host, and resolves once the return cell is printed with
   * what waits for the person. It is printed whether or not the person was
   * away. The quest keeps running.
   */
  bringBack(waiting?: string): Promise<void>;
  /** Asks the live quest to end. */
  finish(how: EndRequest): void;
  /** Types keys into the quest's terminal. */
  type(keys: Uint8Array): void;
  /** Sends the live quest an event. */
  send(event: HostEvent): void;
  /** Draws the strip, now and every second, while a quest is on the screen. */
  redraw(): void;
  /** Passes the window's new size on. */
  resize(): void;
  /** Leaves the screen and stops the timers, after a failure. The quest keeps running. */
  abandon(): void;
}

/** A quest that was picked. */
interface Opening {
  readonly record: QuestRecord;
  readonly note?: string;
}

/** The line that offers a hidden quest. */
export function resumeLine(name: string, chord: string): string {
  return `resume ${name} · ${chord} r`;
}

/**
 * Makes the stage of a seat, with the main thread on it.
 *
 * @param parts - What it draws on and calls.
 * @returns The stage.
 */
export function createStage(parts: StageParts): Stage {
  const { surface, clock, launcher, handlers, options, records, say, guard } = parts;
  const responseParts = { records, handlers, onFailed: (type: string) => say(`the host's handler of ${type} failed`) };
  const chord = chordText(options.escapeKey);
  let session: QuestSession | undefined;
  let parked: Opening | undefined;
  let next: Opening | undefined;
  let isAway = false;
  let stopTick = (): void => undefined;

  const live = (): QuestRecord | undefined => session?.isEnding() === false
    ? session.record
    : undefined;

  const redraw = (): void => {
    stopTick();
    const wait = parts.wait();
    if (wait === undefined || session?.isShown() !== true) return;
    const now = clock.now();
    const warning = parts.warning();
    const leftMs = session.isPlain()
      ? lastCallLeft(wait, now, options.lastCallMs)
      : undefined;
    surface.drawStrip(stripText({
      ...waitStrip(wait, now, chord),
      ...(leftMs !== undefined && { note: lastCallNote(leftMs) }),
      ...(wait.isEnded && session.isBusy() && { notice: finishingNotice(session.record.name) }),
      ...(warning !== undefined && { notice: warning.notice }),
    }, parts.window().cols));
    if (warning !== undefined || !wait.isOver) stopTick = clock.setTimeout(redraw, STRIP_TICK_MS);
  };

  const cover = (): void => {
    session?.hide();
    redraw();
  };

  /** Prints the return cell, then the lines that belong under it. */
  const printCell = ({ info: { run, label, pending } }: WaitState, waiting: string | undefined, after: readonly string[]): Promise<void> => {
    const note = parked?.note;
    return records.ask((store) => showReturnCell(store, {
      run,
      label,
      ...(pending !== undefined && { pending }),
      ...(note !== undefined && { note }),
      ...(waiting !== undefined && { waiting }),
    }, (cell) => say(...cell, ...after)));
  };

  /** Ends the time away, unless a question is on its way: that one ends it, with the one return cell there is. */
  const comeBack = async (...after: readonly string[]): Promise<void> => {
    cover();
    next = undefined;
    const wait = parts.wait();
    if (!isAway || wait === undefined) return;
    if (parts.warning() !== undefined) {
      if (after.length > 0) say(...after);
      parts.onBack();
      return;
    }
    isAway = false;
    if (!wait.isEnded) {
      await printCell(wait, undefined, after);
      return;
    }
    say(...after);
    parts.onChange();
  };

  const show = (): void => {
    const wait = parts.wait();
    if (wait === undefined || live() === undefined) return;
    isAway = true;
    session?.show(wait.info.run);
    const warning = parts.warning();
    if (warning !== undefined) session?.send(warning.pause);
    redraw();
  };

  const onState = (): void => {
    redraw();
    if (session?.isBusy() === false) parts.onIdle();
    parts.onChange();
  };

  const launch = ({ record, note }: Opening, wait: WaitState, resumed: boolean): void => {
    session = launchQuest({
      record,
      start: startEvent(wait, records.stateFile(record.id), resumed),
      window: parts.window(),
      surface,
      launcher,
      clock,
      options,
      guard,
      onState,
      onResult: (result) => passResponse(responseParts, wait.info.run, record.id, result),
      onEnd: (end) => ended(record, end),
    });
    parked = { record, ...(note !== undefined && { note }) };
    records.write((store) => store.writeParked({ questId: record.id, ...(note !== undefined && { note }) }));
    parts.closePrompt();
    show();
    parts.onLaunch();
  };

  /** Launches the last quest picked, unless one is still alive: its end calls this again. */
  const launchNext = async (): Promise<void> => {
    const opening = next;
    if (opening === undefined || session !== undefined) return;
    const resumed = await records.ask((store) => store.hasState(opening.record.id));
    const wait = parts.wait();
    // Another pick, or a way back to the main thread, came in the meantime.
    if (next !== opening || session !== undefined || wait === undefined) return;
    next = undefined;
    launch(opening, wait, resumed);
  };

  const ended = (record: QuestRecord, end: QuestEnd): void => {
    const wasShown = session?.isShown() === true;
    const line = endLine(record, end);
    if (wasShown) comeBack(line).catch(parts.fail);
    else say(line);
    session = undefined;
    if (end.asked === 'close') records.write((store) => store.dropState(record.id));
    if (!isLeftToResume(end)) {
      parked = undefined;
      records.write((store) => store.writeParked(undefined));
    }
    launchNext().catch(parts.fail);
    parts.onChange();
  };

  return {
    live,
    parked: () => parked?.record,
    remember(record: QuestRecord | undefined): void {
      if (session !== undefined || record?.id === parked?.record.id) return;
      parked = record && { record };
    },
    isAway: () => isAway,
    isShown: () => session?.isShown() === true,
    isBusy: () => session?.isShown() === true && session.isBusy(),
    isLiveBusy: () => live() !== undefined && session?.isBusy() === true,
    hasProcess: () => session !== undefined,
    open(record: QuestRecord, note?: string): Promise<void> {
      next = { record, ...(note !== undefined && { note }) };
      if (session !== undefined) say(`${record.name} opens once ${session.record.name} has ended`);
      return launchNext();
    },
    show,
    cover,
    async back(): Promise<void> {
      if (!isAway) return;
      if (live() === undefined) await comeBack();
      else show();
    },
    toMain(): Promise<void> {
      const quest = live();
      // After a question the quest is offered anyway, and after the end of the host the person is asked about it.
      return quest === undefined || parts.warning() !== undefined || parts.wait()?.isEnded === true
        ? comeBack()
        : comeBack(resumeLine(quest.name, chord));
    },
    async bringBack(waiting?: string): Promise<void> {
      cover();
      next = undefined;
      isAway = false;
      const wait = parts.wait();
      if (wait !== undefined) await printCell(wait, waiting, []);
    },
    finish: (how) => session?.finish(how),
    type: (keys) => session?.type(keys),
    send: (event) => session?.send(event),
    redraw,
    resize(): void {
      session?.resize(parts.window());
      redraw();
    },
    abandon(): void {
      isAway = false;
      next = undefined;
      cover();
    },
  };
}
