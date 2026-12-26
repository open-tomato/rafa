/**
 * Tells while a window is being dragged narrower.
 *
 * A row that no longer fits is wrapped, and the rows gained are erased
 * before the next write. In tmux each gained row also moves the top one of
 * the window into the history, where nothing can be erased. Rows as wide as
 * the window would be wrapped again at every step of a drag, reach the top
 * and leave a copy there for each step. So they are left out until the
 * window rests, and a whole drag wraps them once.
 */

/**
 * How long a window keeps its size until it counts as at rest. It is longer
 * than the 250 ms that tmux 3.6 lets pass between two words of a new size.
 */
export const REST_MS = 400;

/** What {@link followDrag} is told. */
export interface DragOptions {
  /** How wide the window is at the start. */
  readonly columns: number;
  /** Is called once the window rests. */
  readonly onRest: () => void;
}

/** Follows the sizes of one window. */
export interface Drag {
  /** Whether rows are to be left out now. */
  readonly active: () => boolean;
  /**
   * Hears of a resize.
   *
   * @param columns - How wide the window is now.
   * @param widest - How wide the widest row is before it is cut.
   */
  readonly resized: (columns: number, widest: number) => void;
  /** Forgets the drag, without a call of `onRest`. */
  readonly stop: () => void;
}

/**
 * Follows a window's width. A drag begins when it gets too narrow for a row,
 * and goes on with each resize until none has come for {@link REST_MS}. The
 * timer never keeps the program running.
 */
export function followDrag({ columns: first, onRest }: DragOptions): Drag {
  let known = first;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    active: () => timer !== null,
    resized: (columns, widest) => {
      const begins = columns < known && widest > columns;
      known = columns;
      if (timer === null && !begins) return;
      stop();
      timer = setTimeout(() => {
        timer = null;
        onRest();
      }, REST_MS);
      timer.unref();
    },
    stop,
  };
}
