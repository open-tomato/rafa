/**
 * The renderer that draws on a real terminal.
 *
 * Ink draws the live lines and the screens, and nothing else. It is loaded
 * at the first one, mounted while a screen is open or any line is live, and
 * taken down after, so in between the terminal, its cursor and its keyboard
 * are the program's. A line that stays is written at once whenever Ink is
 * not mounted, also while it loads: none waits for it, and none is lost by a
 * program that ends before it has loaded.
 *
 * There is one tree at a time. The live lines make room for a screen, and
 * whatever is drawn makes room for a child that is lent the terminal.
 */
import type { LiveApp } from './ink/mount.js';
import type { OpenScreen } from './ink/screen.js';
import type { AskOutcome, Line, LiveState, Renderer, RendererOptions, Screen, ScreenView } from './types.js';

import { colourEnabled } from './colour.js';
import { EchoedText } from './echo.js';
import { paintLine } from './paint.js';
import { createPlainRenderer } from './plain.js';
import { columnsNow, toOwnRow } from './window.js';

type InkModule = typeof import('./ink/mount.js');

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
  /** The mounted live lines, whose store holds them then. */
  #app: LiveApp | null = null;
  /** The screens whose body still runs. The last one to open is the one to see. */
  #screens: readonly OpenScreen[] = [];
  /** The one that is mounted. While there is one the output is out of sight, and nothing is written to it. */
  #shown: OpenScreen | null = null;
  readonly #echoed = new EchoedText();
  /** Each `lend` whose body still runs. While there is any the terminal is the child's: nothing is drawn or written. */
  readonly #lent = new Set<symbol>();
  /** What was to be written meanwhile. */
  #held = '';
  #ink: InkModule | null = null;
  #loading: Promise<InkModule> | null = null;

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
    if (this.#ink) this.#draw();
    else if (!this.#loading) void this.#load().then(() => this.#draw());
  }

  settle(id: string, line: Line): void {
    if (this.#app && Array.from(this.#app.store.read().live.keys()).some((other) => other !== id)) {
      this.#app.store.settle(id, line);
      return;
    }
    this.#takeDownLines();
    this.#waiting.delete(id);
    this.#write(line);
  }

  async ask(): Promise<AskOutcome> {
    throw notDrawnYet('ask');
  }

  async screen<T>(view: ScreenView, body: (screen: Screen) => Promise<{ value: T; leaves: Line }>): Promise<T> {
    const { openScreen } = await this.#load();
    const screen = openScreen({ ...this.#options, ...this.#drawing(), view });
    this.#takeDown();
    this.#screens = [...this.#screens, screen];
    try {
      this.#draw();
      const { value, leaves } = await body(screen.handle);
      // Held like all that is printed over a screen, so it comes after that.
      this.print(leaves);
      return value;
    } finally {
      this.#leave(screen);
      this.#draw();
      await keyboardReturned();
    }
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
        this.#writeAfterChild();
        this.#draw();
      }
    }
  }

  async close(): Promise<void> {
    this.#screens = [];
    this.#takeDown();
    if (this.#lent.size > 0) {
      // The program may be about to end, and the child with it.
      this.#lent.clear();
      this.#writeAfterChild();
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

  /** Writes whole lines, or keeps them for later while the terminal is a child's or a screen's. */
  #writeText(lines: string): void {
    if (this.#lent.size > 0 || this.#shown) this.#held += lines;
    else if (lines !== '') this.#options.stdout.write(lines);
  }

  /** Writes what was held, once the output can be seen again. */
  #writeHeld(): void {
    const held = this.#held;
    this.#held = '';
    this.#writeText(held);
  }

  /** Does so when the terminal was a child's, from a row of its own on. */
  #writeAfterChild(): void {
    this.#held = `${toOwnRow(columnsNow(this.#options.stdout))}${this.#held}`;
    this.#writeHeld();
  }

  /** Loads Ink, once. */
  #load(): Promise<InkModule> {
    this.#loading ??= import('./ink/mount.js').then((ink) => {
      this.#ink = ink;
      return ink;
    });
    return this.#loading;
  }

  /** What every tree needs of the renderer. */
  #drawing(): Pick<Parameters<InkModule['mountLive']>[0], 'paint' | 'giveBack' | 'takeBack'> {
    return {
      paint: (line) => this.#paint(line),
      giveBack: () => this.#takeDown(),
      takeBack: () => this.#draw(),
    };
  }

  /**
   * Draws what there is to draw, if it is not drawn yet: the last screen to
   * open, or else the live lines. While the terminal is a child's, or Ink is
   * not there, they go on waiting.
   */
  #draw(): void {
    if (!this.#ink || this.#lent.size > 0 || this.#shown || this.#app) return;
    const screen = this.#screens.at(-1);
    if (screen) {
      this.#shown = screen;
      screen.mount();
    } else if (this.#waiting.size > 0) {
      this.#app = this.#ink.mountLive({ ...this.#options, ...this.#drawing(), live: this.#waiting });
      this.#waiting.clear();
    }
  }

  /** Takes Ink off the terminal, if it is there. A screen, too, comes back as it was when it is drawn again. */
  #takeDown(): void {
    this.#takeDownLines();
    if (!this.#shown) return;
    const screen = this.#shown;
    this.#shown = null;
    screen.unmount();
    this.#writeHeld();
  }

  /** Takes the live lines off, if they are drawn. They wait until they are drawn again or settled. */
  #takeDownLines(): void {
    if (!this.#app) return;
    const app = this.#app;
    this.#app = null;
    app.unmount();
    app.store.read().live.forEach((state, id) => this.#waiting.set(id, state));
  }

  /** Ends a screen, wherever it is among those that are open. */
  #leave(screen: OpenScreen): void {
    this.#screens = this.#screens.filter((other) => other !== screen);
    if (this.#shown === screen) this.#takeDown();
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
 *   and is dropped. Ctrl+C and Ctrl+Z take what is drawn away and then reach
 *   the program and its children as signals. It is drawn again if the
 *   program goes on, and when it is resumed. A program in the background, or
 *   with `stdin` no terminal, draws without the keyboard.
 * - `screen` opens over the output, and brings it back as it was with the
 *   line the body leaves below. The body's lines start at the first row of
 *   the window, under the title. On a `content` screen a long one wraps, so
 *   the view is as tall as its content. On a `window` one each line has a
 *   row to itself and is cut to the width, so a body that shows as many as
 *   {@link Screen.size} has rows fills the window. What is below the last
 *   row is cut off for both.
 * - While a screen is open the keyboard is held as for a live line, and the
 *   program keeps running. What is printed, echoed or settled meanwhile is
 *   written when the output comes back, above the line the screen leaves. A
 *   screen opened from another covers it, and `lend` puts both away for as
 *   long as its body runs. `close` ends them all: a body that still runs
 *   shows nothing more. What the program says through `console` while a
 *   screen is open is lost.
 * - `ask` is not written yet, and throws.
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
