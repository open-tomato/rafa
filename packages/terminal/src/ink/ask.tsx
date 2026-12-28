/**
 * Questions on the terminal of `stderr`, so output sent to a file holds none
 * of them. One stands below the output, and goes when it is answered. Two or
 * more follow each other on a screen of their own.
 */
import type { KeySignal, RaiseOptions } from './interrupt.js';
import type { Panel } from './panel.js';
import type { AskState } from '../questions.js';
import type { AskOutcome, Line, RendererOptions, ScreenKey } from '../types.js';

import { askOutcome, pressKey } from '../questions.js';

import { askRows } from './ask-rows.js';
import { isForeground } from './foreground.js';
import { createPanel } from './panel.js';

/** What a shell reports for a program that was interrupted. */
const INTERRUPTED = 130;

/** What {@link openQuestions} draws, and where. `giveBack` and `takeBack` are those of a panel. */
export interface OpenQuestionsOptions extends
  Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr'>,
  Pick<RaiseOptions, 'giveBack' | 'takeBack'> {
  /** The heading over them. */
  readonly title?: Line | undefined;
  /** The questions, the first of which is open. */
  readonly state: AskState;
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
}

/** Questions from the first to the last answer. In between they may leave the terminal and come back as they were. */
export interface OpenQuestions extends Pick<Panel, 'mount' | 'unmount'> {
  /** How they ended. It rejects with what a `when`, a `validate` or the function for a changed answer throws. */
  readonly outcome: Promise<AskOutcome>;
  /** Ends them as `unanswered`, if nothing else has ended them. */
  abandon(): void;
}

/** Ends the program for a Ctrl+C. The terminal is the shell's again by then. */
function exitOrKill(pid: number, signal: KeySignal): void {
  if (signal === 'SIGINT') process.exit(INTERRUPTED);
  process.kill(pid, signal);
}

class AskedQuestions implements OpenQuestions {
  readonly #panel: Panel;
  readonly #ended = Promise.withResolvers<AskOutcome>();
  #state: AskState;

  constructor({ title, state, paint, ...given }: OpenQuestionsOptions) {
    this.#state = state;
    this.#panel = createPanel({
      ...given,
      terminal: given.stderr,
      place: state.questions.length > 1
        ? 'screen'
        : 'inline',
      wrap: 'truncate-end',
      texts: (window) => askRows(this.#state, { ...window, title, paint }),
      pressed: this.#pressed,
      kill: exitOrKill,
    });
  }

  get outcome(): Promise<AskOutcome> {
    return this.#ended.promise;
  }

  mount(): void {
    if (isForeground()) this.#panel.mount();
    else this.abandon();
  }

  unmount(): void {
    this.#panel.unmount();
  }

  abandon(): void {
    const { open } = this.#state;
    if (open) this.#ended.resolve({ outcome: 'unanswered', question: open.question });
  }

  readonly #pressed = (key: ScreenKey): void => {
    try {
      const next = pressKey(this.#state, key);
      if (next === this.#state) return;
      this.#state = next;
      const outcome = askOutcome(next);
      if (outcome) this.#ended.resolve(outcome);
      else this.#panel.draw();
    } catch (error) {
      this.#ended.reject(error);
    }
  };
}

/**
 * Opens questions, which show once they are mounted.
 *
 * They hold the keyboard then, and keep the program running. A Ctrl+C gives
 * the terminal back and ends the program with 130. It raises no signal, so a
 * handler of the program's own for `SIGINT` does not run, and its listeners
 * for `exit` do. A Ctrl+Z suspends the program, as it does anywhere else.
 *
 * In the background, where the keys go to another program, they end as
 * `unanswered` in place of being drawn.
 */
export function openQuestions(options: OpenQuestionsOptions): OpenQuestions {
  return new AskedQuestions(options);
}
