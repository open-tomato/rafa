/**
 * Ctrl+C and Ctrl+Z while the keyboard is held. The terminal then sends them
 * to the program as characters and signals nobody, so the signal each one
 * stands for is raised from here, for everyone the terminal would have told:
 * the program, its children and whatever else runs in its process group.
 */

/** The signals a terminal raises by a key. */
export type KeySignal = 'SIGINT' | 'SIGTSTP';

const SIGNAL_OF_KEY: ReadonlyMap<string, KeySignal> = new Map([
  ['\u0003', 'SIGINT'],
  ['\u001a', 'SIGTSTP'],
]);

/** To `kill`, the process group of the program that calls it. */
const OWN_GROUP = 0;

/** What {@link raiseSignal} calls, in this order. */
export interface RaiseOptions {
  /** Takes everything off the terminal and lets go of the keyboard, both by the time it returns. */
  readonly giveBack: () => void;
  /**
   * Sends a signal to a process, or to the caller's whole group for `0`. It
   * is never filled in here: a test that left it out would interrupt the
   * test runner, and all that shares a group with it.
   */
  readonly kill: (pid: number, signal: KeySignal) => void;
  /** Draws again and holds the keyboard. Only a program that is still there gets to it. */
  readonly takeBack: () => void;
}

/** How whatever is drawn leaves the terminal to others, and has it again. */
export interface Handover extends Pick<RaiseOptions, 'giveBack' | 'takeBack'> {
  /** Is called when Ink has taken the drawing down by itself, which it does right before it ends the program. */
  readonly onLost: () => void;
}

/**
 * Finds the signal in what was typed.
 *
 * @param typed - One or more characters, as they came.
 * @returns The signal of the first key that stands for one, or `null`.
 */
export function signalIn(typed: string): KeySignal | null {
  const signals = Array.from(typed, (char) => SIGNAL_OF_KEY.get(char) ?? null);
  return signals.find((signal) => signal !== null) ?? null;
}

/**
 * Gives the terminal back, raises `signal` for the whole process group, and
 * takes the terminal again if the program goes on.
 *
 * A program that is suspended stops inside the call and goes on from there.
 * The terminal is taken a turn of the event loop later, stopped or not: the
 * kernel throws the suspend away where no shell is there to resume the
 * program, and the program would stay blank waiting for it. A handler of the
 * program's own runs in between, so it finds the terminal as the shell does.
 *
 * @param signal - What the key stands for.
 * @param options - The three steps.
 */
export function raiseSignal(signal: KeySignal, { giveBack, kill, takeBack }: RaiseOptions): void {
  giveBack();
  kill(OWN_GROUP, signal);
  setImmediate(takeBack);
}
