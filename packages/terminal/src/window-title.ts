/**
 * The title of the terminal's window or tab, for as long as a program wants
 * one of its own. Nothing of it takes a row or moves the cursor, so it may be
 * written at any time, also while Ink draws.
 *
 * No terminal says reliably whether it can bring a title back. So one that is
 * set over an earlier one is preceded by a save, and putting the earlier one
 * back is a clear and then a restore. A terminal that keeps saved titles
 * shows the earlier one again, and any other is left with none.
 */
import type { RendererOptions } from './types.js';

import { canOnlyAppend } from './plain.js';

/** Saves the title, and that of the icon, on top of those saved before. */
const SAVE = '\u001b[22;0t';

/** Brings back the ones saved last. */
const RESTORE = '\u001b[23;0t';

const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/g;

/** What a terminal may act on: the characters below the blank, the one of the delete key, and those from U+0080 to U+009F. */
const CONTROL = /\p{Cc}/gu;

/** Makes the code that sets the title. `text` holds no control character, so nothing in it ends the code early. */
function codeOf(text: string): string {
  return `\u001b]0;${text}\u0007`;
}

/**
 * Makes one line of `text` that a terminal can only read as words.
 *
 * @param text - The title as the program gave it.
 * @returns The title with a blank for each line break, and without any other control character. Of an escape sequence
 *   the visible characters stay.
 */
export function titleText(text: string): string {
  return text.replace(LINE_BREAK, ' ').replace(CONTROL, '');
}

/**
 * The title one renderer sets, and puts back.
 *
 * It writes nothing where the terminal can only append text, which is the
 * rule of {@link canOnlyAppend}. An end of the program puts the earlier title
 * back by itself, but for a signal, of which it hears nothing.
 */
export class WindowTitle {
  readonly #stdout: NodeJS.WriteStream;
  readonly #silent: boolean;
  /** What the program wants, or `null` for the earlier title. */
  #wanted: string | null = null;
  /** What the terminal was told last, or `null` while it has the earlier title. */
  #shown: string | null = null;
  /** Whether the terminal is somebody else's for now. */
  #away = false;

  constructor(options: Pick<RendererOptions, 'stdout' | 'env'>) {
    this.#stdout = options.stdout;
    this.#silent = canOnlyAppend(options);
  }

  /**
   * Sets the title, or with `null` puts the earlier one back. While the
   * terminal is given back it is kept until {@link WindowTitle.takeBack}.
   */
  set(text: string | null): void {
    this.#wanted = text === null
      ? null
      : titleText(text);
    this.#follow();
  }

  /** Puts the earlier title back for a while. By the time it returns the terminal has been told. */
  giveBack(): void {
    this.#away = true;
    this.#follow();
  }

  /** Sets the title again that the program wants by now, if it wants one. */
  takeBack(): void {
    this.#away = false;
    this.#follow();
  }

  /** Puts the earlier title back for good, also where {@link WindowTitle.takeBack} is still to come. */
  close(): void {
    this.#wanted = null;
    this.takeBack();
  }

  /** Tells the terminal what it does not show yet. */
  #follow(): void {
    const next = this.#away
      ? null
      : this.#wanted;
    if (this.#silent || next === this.#shown) return;
    const before = this.#shown;
    this.#shown = next;
    if (next === null) {
      process.off('exit', this.#onExit);
      this.#stdout.write(`${codeOf('')}${RESTORE}`);
    } else if (before === null) {
      process.once('exit', this.#onExit);
      this.#stdout.write(`${SAVE}${codeOf(next)}`);
    } else {
      this.#stdout.write(codeOf(next));
    }
  }

  readonly #onExit = (): void => this.giveBack();
}
