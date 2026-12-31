/**
 * The handlers a program hears keys through: those of a screen, and those of
 * the renderer for its live lines. They stand outside `src/ink/`, since a
 * program can add one before anything of that has loaded.
 */
import type { ScreenKey } from './types.js';

/** Who is to hear of the keys. */
export class KeyListeners {
  /** A handler added twice is here twice, so each stop ends its own. */
  readonly #listeners = new Set<{ readonly handler: (key: ScreenKey) => void }>();

  /**
   * Calls `handler` with each key from the next one on.
   *
   * @returns What stops it.
   */
  add(handler: (key: ScreenKey) => void): () => void {
    const listener = { handler };
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Ends every handler there is, also for a key that is being handed out. */
  clear(): void {
    this.#listeners.clear();
  }

  /** Hands `key` to each handler there is, but to none that another one adds or stops because of it. */
  tell(key: ScreenKey): void {
    for (const listener of Array.from(this.#listeners)) {
      if (this.#listeners.has(listener)) listener.handler(key);
    }
  }
}
