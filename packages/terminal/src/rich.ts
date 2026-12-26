/**
 * The renderer that draws on a real terminal.
 *
 * Ink draws the live lines and nothing else. It is loaded at the first one,
 * mounted while any is live and taken down when the last one settles, so in
 * between the terminal, its cursor and its keyboard are the program's. A
 * line that stays is written at once whenever Ink is not mounted, also while
 * it loads: none waits for it, and none is lost by a program that ends
 * before it has loaded.
 */
import type { LiveApp, mountLive } from './ink/mount.js';
import type { AskOutcome, Line, LiveState, Renderer, RendererOptions } from './types.js';

import { colourEnabled } from './colour.js';
import { EchoedText } from './echo.js';
import { paintLine } from './paint.js';
import { createPlainRenderer } from './plain.js';
import { columnsNow, toOwnRow } from './window.js';

/** The error of a member this version of the package only has in its plain renderer. */
function notDrawnYet(member: keyof Renderer): Error {
  return new Error(`This version of @open-tomato/terminal has no \`${member}\` on a terminal yet. Pass \`kind: 'plain'\` for one that only prints.`);
}

/** Ends when the keyboard is the program's own again, which is a tick after the tree was taken down. */
async function keyboardReturned(): Promise<void> {
  await new Promise<void>((resolve) => process.nextTick(resolve));
}

/** Draws on `stdout`, which is a terminal. */
class RichRenderer implements Renderer {
  readonly #options: RendererOptions;
  readonly #colour: boolean;
  /** What each live line shows while Ink is not mounted, in the order the lines came. */
  readonly #waiting = new Map<string, LiveState>();
  /** The mounted tree, whose store holds the live lines then. */
  #app: LiveApp | null = null;
  readonly #echoed = new EchoedText();
  /** Each `lend` whose body still runs. While there is any the terminal is the child's: nothing is drawn or written. */
  readonly #lent = new Set<symbol>();
  /** What was to be written meanwhile. */
  #held = '';
  #loading = false;
  #mount: typeof mountLive | null = null;

  constructor(options: RendererOptions) {
    this.#options = options;
    this.#colour = colourEnabled(options.env, true);
  }

  print(line: Line): void {
    if (this.#app) this.#app.store.print(line);
    else this.#write(line);
  }

  live(id: string, state: LiveState): void {
    if (this.#app) {
      this.#app.store.live(id, state);
      return;
    }
    this.#waiting.set(id, state);
    this.#draw();
  }

  settle(id: string, line: Line): void {
    if (this.#app && Array.from(this.#app.store.read().live.keys()).some((other) => other !== id)) {
      this.#app.store.settle(id, line);
      return;
    }
    this.#takeDown();
    this.#waiting.delete(id);
    this.#write(line);
  }

  async ask(): Promise<AskOutcome> {
    throw notDrawnYet('ask');
  }

  async screen<T>(): Promise<T> {
    throw notDrawnYet('screen');
  }

  echo(text: string): void {
    const lines = this.#echoed.take(text);
    if (lines === '') return;
    if (this.#app) this.#app.store.echo(lines);
    else this.#writeText(lines);
  }

  async lend<T>(body: () => Promise<T>): Promise<T> {
    const lent = Symbol('lent');
    this.#takeDown();
    this.#lent.add(lent);
    try {
      await keyboardReturned();
      return await body();
    } finally {
      // It is not there any more when `close` has taken the terminal back.
      if (this.#lent.delete(lent) && this.#lent.size === 0) {
        this.#writeHeld();
        this.#drawWaiting();
      }
    }
  }

  async close(): Promise<void> {
    this.#takeDown();
    if (this.#lent.size > 0) {
      // The program may be about to end, and the child with it.
      this.#lent.clear();
      this.#writeHeld();
    }
    this.#writeText(this.#echoed.end());
    this.#waiting.forEach(({ line }) => this.#write(line));
    this.#waiting.clear();
    await keyboardReturned();
  }

  #paint(line: Line): string {
    return paintLine(line, { colour: this.#colour, links: true });
  }

  #write(line: Line): void {
    this.#writeText(`${this.#paint(line)}\n`);
  }

  /** Writes whole lines, or keeps them for later while the terminal is a child's. */
  #writeText(lines: string): void {
    if (this.#lent.size > 0) this.#held += lines;
    else if (lines !== '') this.#options.stdout.write(lines);
  }

  /** Writes what was held while the terminal was a child's, from a row of its own on. */
  #writeHeld(): void {
    const { stdout } = this.#options;
    stdout.write(`${toOwnRow(columnsNow(stdout))}${this.#held}`);
    this.#held = '';
  }

  /** Mounts Ink over the waiting lines, or loads it first and mounts it if any waits then. While the terminal is a child's they go on waiting. */
  #draw(): void {
    if (this.#lent.size > 0) return;
    if (!this.#mount) {
      if (!this.#loading) void this.#load();
      return;
    }
    this.#app = this.#mount({
      ...this.#options,
      live: this.#waiting,
      paint: (line) => this.#paint(line),
      giveBack: () => this.#takeDown(),
      takeBack: () => this.#drawWaiting(),
    });
    this.#waiting.clear();
  }

  /** Draws the waiting lines, if there are any and they are not drawn yet. */
  #drawWaiting(): void {
    if (!this.#app && this.#waiting.size > 0) this.#draw();
  }

  async #load(): Promise<void> {
    this.#loading = true;
    const ink = await import('./ink/mount.js');
    this.#mount = ink.mountLive;
    this.#drawWaiting();
  }

  /** Takes Ink off the terminal, if it is there. What was live waits until it is drawn again or settled. */
  #takeDown(): void {
    if (!this.#app) return;
    const app = this.#app;
    this.#app = null;
    app.unmount();
    app.store.read().live.forEach((state, id) => this.#waiting.set(id, state));
  }
}

/**
 * Makes the renderer that draws on a terminal.
 *
 * - `live` draws its line on one row, cut to the window, with a spinner in
 *   front unless `motion` is `none`, and a bar behind when it has `progress`.
 *   When more lines are live than the window has rows, the last row counts
 *   the ones it leaves out.
 * - `settle` and `print` leave their line above every line still live, in
 *   the order of the calls.
 * - `echo` writes a child's text above every line still live, a line at a
 *   time: one with no newline yet is held until it comes, or until `close`.
 *   A colour the text leaves on is turned off for what the renderer draws.
 * - `lend` takes the live lines and the keyboard away while its body runs,
 *   and draws them again below what the child wrote. What is printed, echoed
 *   or settled meanwhile is written after the child's text, in the order of
 *   the calls. With nothing live it only runs its body, and loads no Ink.
 * - `close` keeps the last words of each line still live, with no spinner
 *   and no bar. It takes a lent terminal back at once.
 * - While a line is live the keyboard is held: what is typed shows nowhere
 *   and is dropped. Ctrl+C and Ctrl+Z take the live lines away and then reach
 *   the program and its children as signals. The lines are drawn again if the
 *   program goes on, and when it is resumed. A program in the background, or
 *   with `stdin` no terminal, draws without the keyboard.
 * - `ask` and `screen` are not written yet, and throw.
 *
 * With `stdout` sent to a file or a pipe there is nothing to draw on, and
 * the answer is the plain renderer.
 *
 * @param options - The streams, the environment and whether a spinner turns.
 * @returns The renderer.
 */
export function createRichRenderer(options: RendererOptions): Renderer {
  return options.stdout.isTTY
    ? new RichRenderer(options)
    : createPlainRenderer(options);
}
