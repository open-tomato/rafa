/**
 * The question a host brings the person back for: when it is asked, how
 * long it waits for the person, and what can come of it.
 */
import type { Clock } from './clock.js';
import type { SeatOptions } from './options.js';
import type { OrderedStore, StoreCall } from './run-record.js';
import type { Stage } from './stage.js';
import type { WaitState } from './wait.js';
import type { Warner } from './warning.js';

/** A question of the host's that needs the person. */
export interface PullBack<A> {
  /** The question's name within the run: with the run it is the needs-you entry's identity. */
  readonly key: string;
  /** What the person is needed for, such as `checks green, merge?`. */
  readonly reason: string;
  /** What happens when nobody answers in time: the question stays open, a value is taken, or it is given up. The last when left out. */
  readonly afk?: { readonly after: 'hold' } | { readonly after: 'default'; readonly value: A } | { readonly after: 'release' };
  /**
   * Asks the question on the normal screen. The signal ends it unanswered.
   *
   * It reads its keys from the terminal itself, in raw mode, and passes over
   * those it does not know: the seat reads the same keys, and takes its
   * chord, the one key after it, and Ctrl+C.
   */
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

/** What a question of the seat's own adds to its {@link PullBack}. */
export interface OwnQuestion<A> {
  /** What the return cell says in place of the reason, read when the cell is printed. */
  readonly waiting: () => string;
  /** Taken as the answer when the warning was called off, so that nothing is asked. */
  readonly ifCalledOff: A;
}

/** The id of a run's needs-you entry. */
export function entryId(run: string, key: string): string {
  return `${run}:${key}`;
}

/** What the pull-backs are made from. */
export interface PullBackParts {
  readonly clock: Clock;
  readonly options: Pick<SeatOptions, 'afkTtlMs'>;
  readonly records: OrderedStore;
  readonly stage: Pick<Stage, 'bringBack' | 'isAway'>;
  readonly warner: Pick<Warner, 'hurry' | 'warn'>;
  /** The wait as it stands now; `undefined` before the first one. */
  readonly wait: () => WaitState | undefined;
  /** Whether the person has the menu open. */
  readonly isPrompting: () => boolean;
  /** Closes the menu. */
  readonly closePrompt: () => void;
  /** Called when a question was released: nobody was there. */
  readonly onReleased: () => void;
  /** Offers the quest that is hidden, once the question has settled. */
  readonly offerBack: () => void;
  /** Takes the error of something the question does not depend on. */
  readonly fail: (error: unknown) => void;
}

/** The pull-backs of a seat, one at a time. */
export interface PullBacks {
  /**
   * Brings the person back and asks, once the pull-back before it has settled.
   *
   * @param pullBack - The question.
   * @param own - Given for a question of the seat's own.
   * @returns What came of it. Rejects when there is no wait yet, or with the question's own error; its entry stays open then.
   */
  call<A>(pullBack: PullBack<A>, own?: OwnQuestion<A>): Promise<PullBackOutcome<A>>;
  /** Whether a pull-back has begun that has not settled. */
  isOpen(): boolean;
  /** Resolves once every pull-back called so far has settled. */
  settled(): Promise<void>;
  /**
   * Takes the chord before the menu does, and answers whether it did. The
   * chord ends the warning. It does nothing while the window changes hands:
   * a menu opened then could show a quest under the question.
   */
  takesChord(): boolean;
  /** Sets the open question aside; `undefined` while none is open. */
  later(): (() => void) | undefined;
}

/** What comes of a question nobody answered in time; `undefined` when it stays open. */
function unanswered<A>({ afk }: PullBack<A>, entry: string): PullBackOutcome<A> | undefined {
  if (afk?.after === 'hold') return undefined;
  return afk?.after === 'default'
    ? { kind: 'defaulted', value: afk.value }
    : { kind: 'released', entry };
}

/** What the outcome does to the entry. One that was released stays open. */
function closingCall(kind: PullBackOutcome<unknown>['kind'], entry: string): StoreCall<void> | undefined {
  if (kind === 'released') return undefined;
  return kind === 'parked'
    ? (store) => store.parkEntry(entry)
    : (store) => store.deleteEntry(entry);
}

/**
 * Makes the pull-backs of a seat.
 *
 * @param parts - The stage, the records, and what is told of a question.
 * @returns The pull-backs, none open.
 */
export function createPullBacks(parts: PullBackParts): PullBacks {
  const { clock, options, records, stage, fail } = parts;
  /** Settles when the last pull-back called does. */
  let last: Promise<void> | undefined;
  let setAside: (() => void) | undefined;

  /** A store that fails costs the entry, and neither the question nor its answer. */
  const keep = (call: StoreCall<void>): Promise<void> => records.ask(call).catch(fail);

  const ask = async <A>(pullBack: PullBack<A>, entry: string): Promise<PullBackOutcome<A>> => {
    const { promise, resolve, reject } = Promise.withResolvers<PullBackOutcome<A>>();
    const controller = new AbortController();
    const nobody = unanswered(pullBack, entry);
    const stopAfk = nobody === undefined
      ? (): void => undefined
      : clock.setTimeout(() => resolve(nobody), options.afkTtlMs);
    setAside = () => resolve({ kind: 'parked', entry });
    try {
      pullBack.ask(controller.signal).then((value) => resolve({ kind: 'answered', value }), reject);
      const outcome = await promise;
      if (outcome.kind !== 'answered') controller.abort();
      return outcome;
    } finally {
      stopAfk();
      setAside = undefined;
      parts.closePrompt();
    }
  };

  const settle = async <A>(pullBack: PullBack<A>, { info: { run, label } }: WaitState, own: OwnQuestion<A> | undefined): Promise<PullBackOutcome<A>> => {
    const { key, reason } = pullBack;
    const id = entryId(run, key);
    // Under the open menu the next key typed would be taken as the answer, so it is warned of too.
    const isSwitched = !(stage.isAway() || parts.isPrompting()) || await parts.warner.warn(run, reason);
    if (!isSwitched && own !== undefined) return { kind: 'answered', value: own.ifCalledOff };
    await stage.bringBack(own?.waiting() ?? reason).catch(fail);
    await keep((store) => store.openEntry({ id, run, key, label, reason, state: 'open' }));
    const outcome = await ask(pullBack, id);
    const closing = closingCall(outcome.kind, id);
    if (closing !== undefined) await keep(closing);
    if (outcome.kind === 'released') parts.onReleased();
    parts.offerBack();
    return outcome;
  };

  return {
    async call<A>(pullBack: PullBack<A>, own?: OwnQuestion<A>): Promise<PullBackOutcome<A>> {
      const wait = parts.wait();
      if (wait === undefined) throw new Error('there is no wait to come back from: call begin before needsYou');
      const before = last;
      const { promise: settled, resolve: settleThis } = Promise.withResolvers<void>();
      last = settled;
      try {
        // With none before it the warning starts at once, so that the next key typed finds it.
        if (before !== undefined) await before;
        return await settle(pullBack, wait, own);
      } finally {
        if (last === settled) last = undefined;
        settleThis();
      }
    },
    isOpen: () => last !== undefined,
    settled: async () => last,
    takesChord: () => parts.warner.hurry() || (last !== undefined && setAside === undefined),
    later: () => setAside,
  };
}
