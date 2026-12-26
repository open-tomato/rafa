/**
 * What the Ink tree shows: the lines that stay and the ones that are live.
 * The store knows nothing of React, so it is tested without a terminal.
 */
import type { Line, LiveState } from '../types.js';

/** Everything the tree draws at one moment. A change makes a new one and leaves this one as it was. */
export interface LiveView {
  /** The lines that stay, oldest first. They only ever grow, since one that was drawn is never drawn again. */
  readonly kept: readonly Line[];
  /** What each live line shows under its id, in the order the lines came. */
  readonly live: ReadonlyMap<string, LiveState>;
}

/** Holds the {@link LiveView} and tells its listeners of each change. */
export class LiveStore {
  #view: LiveView;
  readonly #listeners = new Set<() => void>();
  readonly #echoListeners = new Set<(text: string) => void>();

  /** @param live - The lines that are live from the start, under their ids. */
  constructor(live: Iterable<readonly [string, LiveState]> = []) {
    this.#view = { kept: [], live: new Map(live) };
  }

  /** What to draw now. It is the same object until something changes. */
  read(): LiveView {
    return this.#view;
  }

  /**
   * Calls `listener` after each change.
   *
   * @returns What stops it.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Calls `listener` with each text that is echoed.
   *
   * @returns What stops it.
   */
  onEcho(listener: (text: string) => void): () => void {
    this.#echoListeners.add(listener);
    return () => {
      this.#echoListeners.delete(listener);
    };
  }

  /**
   * Hands whole lines of a child's text on, each with its newline. They are
   * no part of the {@link LiveView}: Ink writes the codes of what it draws
   * anew, and a child's text stays as it is.
   */
  echo(lines: string): void {
    this.#echoListeners.forEach((listener) => listener(lines));
  }

  /** Adds a line that stays. */
  print(line: Line): void {
    this.#change({ kept: [...this.#view.kept, line] });
  }

  /** Shows `state` under `id`: on the row it has, or on a new one below the others. */
  live(id: string, state: LiveState): void {
    this.#change({ live: new Map(this.#view.live).set(id, state) });
  }

  /** Takes the live line `id` away and keeps `line`, in one change. An id that is not live only adds the line. */
  settle(id: string, line: Line): void {
    const { kept, live } = this.#view;
    this.#change({
      kept: [...kept, line],
      live: new Map([...live].filter(([other]) => other !== id)),
    });
  }

  #change(part: Partial<LiveView>): void {
    this.#view = { ...this.#view, ...part };
    this.#listeners.forEach((listener) => listener());
  }
}
