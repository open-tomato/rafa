/** The question a host brings the person back for, and what can come of it. */

/** A question of the host's that needs the person. */
export interface PullBack<A> {
  /** The question's name within the run: with the run it is the needs-you entry's identity. */
  readonly key: string;
  /** What the person is needed for, such as `checks green, merge?`. */
  readonly reason: string;
  /** What happens when nobody answers in time: the question stays open, a value is taken, or it is given up. The last when left out. */
  readonly afk?: { readonly after: 'hold' } | { readonly after: 'default'; readonly value: A } | { readonly after: 'release' };
  /** Asks the question on the normal screen. The signal ends it unanswered. */
  readonly ask: (signal: AbortSignal) => Promise<A>;
}

/** What came of a {@link PullBack}. */
export type PullBackOutcome<A> =
  /** The person answered. */
  | { readonly kind: 'answered'; readonly value: A }
  /** Nobody answered in time, and the host's own value was taken. */
  | { readonly kind: 'defaulted'; readonly value: A }
  /** The person chose "later". */
  | { readonly kind: 'parked'; readonly entry: string }
  /** Nobody answered in time. */
  | { readonly kind: 'released'; readonly entry: string };
