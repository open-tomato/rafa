/**
 * The screen a quest is shown on, as the seat knows it.
 *
 * The first row is the strip's and the rows below it are the quest's. The
 * normal screen, with its scrollback, stays the host's own.
 */

/** The size of a window in character cells. */
export interface WindowSize {
  /** The width in columns. */
  readonly cols: number;
  /** The height in rows, the strip's row counted. */
  readonly rows: number;
}

/** Where the seat draws, and where it reads keys from. */
export interface Surface {
  /** Whether a terminal shows the output. When `false`, nothing is drawn, and `print` still prints. */
  readonly isTerminal: boolean;
  /** The window's size now. */
  size(): WindowSize;
  /**
   * Reports each change of the window's size.
   *
   * @returns Stops the reports to this listener.
   */
  onResize(listener: (size: WindowSize) => void): () => void;
  /** Turns raw mode on and hands every key typed to the listener. */
  holdKeyboard(listener: (bytes: Uint8Array) => void): void;
  /** Turns raw mode off and stops the listener of {@link Surface.holdKeyboard}. */
  releaseKeyboard(): void;
  /** Goes to the alternate screen, where the rows below the first are the quest's. */
  enterQuest(): void;
  /** Goes back to the normal screen. */
  leaveQuest(): void;
  /** Writes the strip on the first row, cut to the window's width. */
  drawStrip(text: string): void;
  /** Writes a quest's output below the strip. The bytes may be cut anywhere. */
  writeQuest(bytes: Uint8Array): void;
  /**
   * Prints lines on the normal screen, where they stay in the scrollback.
   * While a quest is shown they wait until it is left.
   */
  print(lines: readonly string[]): void;
  /**
   * Writes a line on the normal screen that the person is still typing, cut
   * to the window's width. Each call replaces the line of the one before,
   * and the next `print` starts below it. While a quest is shown it does
   * nothing.
   */
  drawInput(text: string): void;
  /** Undoes everything the surface did to the terminal. Safe to call twice. */
  restore(): void;
}
