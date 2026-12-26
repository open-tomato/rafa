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
import { paintLine } from './paint.js';
import { createPlainRenderer } from './plain.js';

/** The error of a member this version of the package only has in its plain renderer. */
function notDrawnYet(member: keyof Renderer): Error {
  return new Error(`This version of @open-tomato/terminal has no \`${member}\` on a terminal yet. Pass \`kind: 'plain'\` for one that only prints.`);
}

/** Draws on `stdout`, which is a terminal. */
class RichRenderer implements Renderer {
  readonly #options: RendererOptions;
  readonly #colour: boolean;
  /** What each live line shows while Ink is not mounted, in the order the lines came. */
  readonly #waiting = new Map<string, LiveState>();
  /** The mounted tree, whose store holds the live lines then. */
  #app: LiveApp | null = null;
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

  echo(): void {
    throw notDrawnYet('echo');
  }

  async lend<T>(): Promise<T> {
    throw notDrawnYet('lend');
  }

  async close(): Promise<void> {
    this.#takeDown();
    this.#waiting.forEach(({ line }) => this.#write(line));
    this.#waiting.clear();
    // The keyboard is the program's own again from the next tick on.
    await new Promise<void>((resolve) => process.nextTick(resolve));
  }

  #paint(line: Line): string {
    return paintLine(line, { colour: this.#colour, links: true });
  }

  #write(line: Line): void {
    this.#options.stdout.write(`${this.#paint(line)}\n`);
  }

  /** Mounts Ink over the waiting lines, or loads it first and mounts it if any waits then. */
  #draw(): void {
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
 * - `close` keeps the last words of each line still live, with no spinner
 *   and no bar.
 * - While a line is live the keyboard is held: what is typed shows nowhere
 *   and is dropped. Ctrl+C and Ctrl+Z take the live lines away and then reach
 *   the program and its children as signals. The lines are drawn again if the
 *   program goes on, and when it is resumed. A program in the background, or
 *   with `stdin` no terminal, draws without the keyboard.
 * - `ask`, `screen`, `echo` and `lend` are not written yet, and throw.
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
