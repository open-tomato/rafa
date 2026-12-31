/**
 * The renderer for everywhere that is not a real terminal: a pipe, a file,
 * a log of CI. It appends lines and never moves the cursor, so what it
 * writes reads the same in a file as it did on the way there.
 *
 * It never counts its stream as a terminal that shows colour, so its lines
 * hold no escape sequence unless `FORCE_COLOR` asks for colour, and never a
 * link.
 */
import type { AskOutcome, Line, LiveState, Questionnaire, Renderer, RendererOptions, Screen, ScreenView } from './types.js';

import { colourEnabled } from './colour.js';
import { paintLine } from './paint.js';
import { windowSize } from './window.js';

/** The values of `CI` that say the run is not one. */
const CI_OFF: readonly string[] = ['', '0', 'false'];

/** The `TERM` of a terminal that can only append text. */
const DUMB_TERMINAL = 'dumb';

/**
 * Says whether what is written there can only be appended.
 *
 * @param options - Where lines are written, and the environment, read for `CI` and `TERM`.
 * @returns `true` when `stdout` is no terminal, the run is in CI, or the terminal is a dumb one.
 */
export function canOnlyAppend({ stdout, env }: Pick<RendererOptions, 'stdout' | 'env'>): boolean {
  return !stdout.isTTY
    || !CI_OFF.includes((env.CI ?? '').trim().toLowerCase())
    || env.TERM === DUMB_TERMINAL;
}

/** Appends lines to `stdout`, one row each. */
class PlainRenderer implements Renderer {
  readonly #stdout: NodeJS.WriteStream;
  readonly #colour: boolean;
  /** The words each live line showed last, so the same ones are not printed twice. */
  readonly #shown = new Map<string, string>();
  /** Whether echoed text stopped in the middle of a row. */
  #rowOpen = false;

  constructor({ stdout, env }: Pick<RendererOptions, 'stdout' | 'env'>) {
    this.#stdout = stdout;
    this.#colour = colourEnabled(env, false);
  }

  print(line: Line): void {
    this.#endOpenRow();
    this.#stdout.write(`${paintLine(line, { colour: this.#colour, links: false })}\n`);
  }

  live(id: string, { line }: LiveState): void {
    const words = paintLine(line, { colour: false, links: false });
    if (this.#shown.get(id) === words) return;
    this.#shown.set(id, words);
    this.print(line);
  }

  settle(id: string, line: Line): void {
    this.#shown.delete(id);
    this.print(line);
  }

  async ask({ questions }: Questionnaire): Promise<AskOutcome> {
    const question = questions.find(({ when }) => when?.({}) ?? true);
    return question
      ? { outcome: 'unanswered', question }
      : { outcome: 'answered', answers: {} };
  }

  async screen<T>(_view: ScreenView, body: (screen: Screen) => Promise<{ value: T; leaves: Line }>): Promise<T> {
    const { value, leaves } = await body({
      show: () => undefined,
      size: () => windowSize(this.#stdout),
      onKey: () => () => undefined,
    });
    this.print(leaves);
    return value;
  }

  echo(text: string): void {
    this.#stdout.write(text);
    // A colour code after the newline shows nothing, so it opens no row.
    const visible = Bun.stripANSI(text);
    if (visible !== '') this.#rowOpen = !visible.endsWith('\n');
  }

  async lend<T>(body: () => Promise<T>): Promise<T> {
    this.#endOpenRow();
    return body();
  }

  windowTitle(): void {
    // A file has no title, and a log of CI would keep the code for one.
  }

  onKey(): () => void {
    return () => undefined;
  }

  async close(): Promise<void> {
    this.#shown.clear();
  }

  /** Ends a row that echoed text left unfinished, so what comes next starts on one of its own. */
  #endOpenRow(): void {
    if (!this.#rowOpen) return;
    this.#rowOpen = false;
    this.#stdout.write('\n');
  }
}

/**
 * Makes the renderer that prints lines alone.
 *
 * - `live` appends its line once for each change of its words, and a change
 *   of `progress` or `quiet` alone prints nothing. `settle` always appends, and `close`
 *   prints nothing, since the last words of each live line are out already.
 * - `ask` answers `unanswered` at once, with the first question that needs
 *   an answer, and `answered` when no question does. No answer is ever
 *   changed, so it doesn't call the function in its second argument.
 * - `screen` runs its body with a screen that shows nothing and sends no
 *   key, then prints the line in `leaves` alone.
 * - `echo` writes its text untouched. When it stops in the middle of a row,
 *   the next line or lent terminal starts on a new one.
 * - `windowTitle` writes nothing, and `onKey` hears nothing.
 *
 * @param options - Where lines are written, and the environment, read for `FORCE_COLOR`.
 * @returns The renderer.
 */
export function createPlainRenderer(options: Pick<RendererOptions, 'stdout' | 'env'>): Renderer {
  return new PlainRenderer(options);
}
