/** The time as the seat knows it, so that a test can run its timer rules without waiting. */

/** Tells the time and runs things later. */
export interface Clock {
  /** The time now, in milliseconds. */
  now(): number;
  /**
   * Runs something once, after a time.
   *
   * @param run - What to run.
   * @param ms - How many milliseconds from now.
   * @returns Calls it off. It does nothing once `run` has run.
   */
  setTimeout(run: () => void, ms: number): () => void;
}
