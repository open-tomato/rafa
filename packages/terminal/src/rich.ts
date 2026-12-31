/**
 * The renderer that draws on a real terminal.
 *
 * Ink draws the live lines, the questions, the screens and the views of the
 * `/ink` entry, and nothing else. It is loaded at the first one, mounted while there is any, and taken down
 * after, so in between the terminal, its cursor and its keyboard are the
 * program's. A line that stays is written at once whenever Ink is not
 * mounted, also while it loads: none waits for it, and none is lost by a
 * program that ends before it has loaded.
 *
 * There is one tree at a time. The live lines make room for a question, a
 * screen or a view, and whatever is drawn makes room for a child that is lent the
 * terminal.
 */
import type { LiveApp } from './ink/mount.js';
import type { ViewElement } from './ink/view.js';
import type { AskOutcome, EffectsOfChange, Line, LiveState, Questionnaire, Renderer, RendererOptions, Screen, ScreenKey, ScreenView } from './types.js';

import { colourEnabled } from './colour.js';
import { EchoedText } from './echo.js';
import { KeyListeners } from './key-listeners.js';
import { paintLine } from './paint.js';
import { createPlainRenderer } from './plain.js';
import { openAsk } from './questions.js';
import { registerViews } from './views.js';
import { WindowTitle } from './window-title.js';
import { columnsNow, toOwnRow } from './window.js';

type InkModule = typeof import('./ink/mount.js');

/** What stands in the place of the live lines for a while: a screen, a view, or questions. It comes back as it was when it is mounted again. */
interface Cover {
  mount(): void;
  unmount(): void;
  /** Ends it from outside, for one that something waits for. */
  abandon?(): void;
}

/** Ends when the keyboard is the program's own again, which is a tick after the tree was taken down. */
async function keyboardReturned(): Promise<void> {
  await new Promise<void>((resolve) => process.nextTick(resolve));
}

/** Draws on `stdout`, which is a terminal, and its questions on `stderr`. {@link createSplitRenderer} uses it for the questions alone. */
class RichRenderer implements Renderer {
  readonly #options: RendererOptions;
  readonly #colour: boolean;
  /** What each live line shows while Ink is not mounted, in the order the lines came. */
  readonly #waiting = new Map<string, LiveState>();
  /** The mounted live lines, whose store holds them then. */
  #app: LiveApp | null = null;
  /** The screens whose body still runs, the views nobody has left and the questions with no answer yet. The last one to open is the one to see. */
  #covers: readonly Cover[] = [];
  /** The one that is mounted. While there is one nothing is written to the output. */
  #shown: Cover | null = null;
  readonly #echoed = new EchoedText();
  readonly #title: WindowTitle;
  /** Who hears the keys typed while the live lines are drawn. They are here and not in the tree, which comes and goes. */
  readonly #keys = new KeyListeners();
  /** How many screens, views and questions were asked for and are not open yet. */
  #opening = 0;
  /** How often it was closed. */
  #closes = 0;
  /** Each `lend` whose body still runs. While there is any the terminal is the child's: nothing is drawn or written. */
  readonly #lent = new Set<symbol>();
  /** What was to be written meanwhile. */
  #held = '';
  #ink: InkModule | null = null;
  #loading: Promise<InkModule> | null = null;

  constructor(options: RendererOptions) {
    this.#options = options;
    this.#colour = colourEnabled(options.env, true);
    this.#title = new WindowTitle(options);
    registerViews(this, (view, element) => this.#openView(view, element));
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

  async ask(questionnaire: Questionnaire, effects?: EffectsOfChange): Promise<AskOutcome> {
    const state = openAsk(questionnaire, effects);
    if (!state.open) return { outcome: 'answered', answers: {} };
    const { stdin, stderr } = this.#options;
    if (!stdin.isTTY || !stderr.isTTY) return { outcome: 'unanswered', question: state.open.question };
    const { openQuestions } = await this.#loadToOpen();
    const asked = openQuestions({ ...this.#options, ...this.#drawing(), title: questionnaire.title, state });
    return this.#cover(asked, () => asked.outcome);
  }

  async screen<T>(view: ScreenView, body: (screen: Screen) => Promise<{ value: T; leaves: Line }>): Promise<T> {
    const { openScreen } = await this.#loadToOpen();
    const screen = openScreen({ ...this.#options, ...this.#drawing(), view });
    return this.#cover(screen, async () => {
      const { value, leaves } = await body(screen.handle);
      // Held like all that is printed over a screen, so it comes after that.
      this.print(leaves);
      return value;
    });
  }

  echo(text: string): void {
    const lines = this.#echoed.take(text);
    if (lines === '') return;
    if (this.#app) this.#app.store.echo(lines);
    else this.#writeText(lines);
  }

  async lend<T>(body: () => Promise<T>): Promise<T> {
    const lent = Symbol('lent');
    this.#giveBack();
    this.#lent.add(lent);
    try {
      await keyboardReturned();
      return await body();
    } finally {
      // It is not there any more when `close` has taken the terminal back.
      if (this.#lent.delete(lent) && this.#lent.size === 0) {
        this.#writeAfterChild();
        this.#takeBack();
      }
    }
  }

  windowTitle(text: string | null): void {
    this.#title.set(text);
  }

  onKey(handler: (key: ScreenKey) => void): () => void {
    return this.#keys.add(handler);
  }

  async close(): Promise<void> {
    this.#closes += 1;
    this.#keys.clear();
    const covers = this.#covers;
    this.#covers = [];
    this.#takeDown();
    covers.forEach((cover) => cover.abandon?.());
    if (this.#lent.size > 0) {
      // The program may be about to end, and the child with it.
      this.#lent.clear();
      this.#writeAfterChild();
    }
    this.#writeText(this.#echoed.end());
    this.#waiting.forEach(({ line }) => this.#write(line));
    this.#waiting.clear();
    this.#title.close();
    await keyboardReturned();
  }

  #paint(line: Line): string {
    return paintLine(line, { colour: this.#colour, links: true });
  }

  #write(line: Line): void {
    this.#writeText(`${this.#paint(line)}\n`);
  }

  /** Writes whole lines, or keeps them for later while the terminal is a child's, a question's or a screen's. */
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

  /** Does so when the terminal was a child's, from a row of its own on. With `stdout` no terminal, only a question needs one. */
  #writeAfterChild(): void {
    const { stdout, stderr } = this.#options;
    if (stdout.isTTY) this.#held = `${toOwnRow(columnsNow(stdout))}${this.#held}`;
    else if (this.#covers.length > 0) stderr.write(toOwnRow(columnsNow(stderr)));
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

  /** Does so for a screen, a view or questions, which the keys are for from the call on. */
  async #loadToOpen(): Promise<InkModule> {
    this.#opening += 1;
    try {
      return await this.#load();
    } finally {
      this.#opening -= 1;
    }
  }

  /**
   * Hands a key typed at the live lines on. One that came in one piece with
   * the key that opens a screen is dropped: it was meant for the screen, and
   * must not open a second.
   */
  readonly #pressed = (key: ScreenKey): void => {
    if (this.#opening === 0) this.#keys.tell(key);
  };

  /** What every tree needs of the renderer. */
  #drawing(): Pick<Parameters<InkModule['mountLive']>[0], 'paint' | 'giveBack' | 'takeBack' | 'onLost'> {
    return {
      paint: (line) => this.#paint(line),
      giveBack: () => this.#giveBack(),
      takeBack: () => this.#takeBack(),
      onLost: () => this.#title.giveBack(),
    };
  }

  /**
   * Leaves the terminal to others: a child, or whoever a signal lets on to
   * it. The title goes here and not in `#takeDown`, which
   * also makes room for a question or a screen.
   */
  #giveBack(): void {
    this.#title.giveBack();
    this.#takeDown();
  }

  /** Has the terminal again, unless a child has it by now. */
  #takeBack(): void {
    if (this.#lent.size > 0) return;
    this.#title.takeBack();
    this.#draw();
  }

  /**
   * Draws what there is to draw, if it is not drawn yet: the last cover to
   * open, or else the live lines. While the terminal is a child's, or Ink is
   * not there, they go on waiting.
   */
  #draw(): void {
    if (!this.#ink || this.#lent.size > 0 || this.#shown || this.#app) return;
    const cover = this.#covers.at(-1);
    if (cover) {
      this.#shown = cover;
      cover.mount();
    } else if (this.#waiting.size > 0) {
      this.#app = this.#ink.mountLive({ ...this.#options, ...this.#drawing(), live: this.#waiting, pressed: this.#pressed });
      this.#waiting.clear();
    }
  }

  /** Takes Ink off the terminal, if it is there. A cover, too, comes back as it was when it is drawn again. */
  #takeDown(): void {
    this.#takeDownLines();
    if (!this.#shown) return;
    const cover = this.#shown;
    this.#shown = null;
    cover.unmount();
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

  /** Opens a view, for `viewScreen` alone. It answers what the view leaves with, and prints its line. */
  async #openView<T>(view: ScreenView, element: ViewElement<T>): Promise<T> {
    const closes = this.#closes;
    const { openView } = await this.#loadToOpen();
    const opened = openView({ ...this.#options, ...this.#drawing(), view, element });
    const body = async (): Promise<T> => {
      const { value, leaves } = await opened.left;
      // Held, as the line of a screen is.
      this.print(leaves);
      return value;
    };
    if (this.#closes === closes) return this.#cover(opened, body);
    // `close` came while Ink loaded and found no view to end.
    opened.abandon();
    return body();
  }

  /** Opens a cover for as long as `body` runs. */
  async #cover<T>(cover: Cover, body: () => Promise<T>): Promise<T> {
    this.#takeDown();
    this.#covers = [...this.#covers, cover];
    try {
      this.#draw();
      return await body();
    } finally {
      // Wherever it is among those that are open.
      this.#covers = this.#covers.filter((other) => other !== cover);
      if (this.#shown === cover) this.#takeDown();
      this.#draw();
      await keyboardReturned();
    }
  }
}

/**
 * Prints plainly on a `stdout` that is no terminal, and draws its questions
 * on `stderr`. They make room for a child that is lent the terminal, and
 * nothing that is printed waits for them.
 */
function createSplitRenderer(options: RendererOptions): Renderer {
  const plain = createPlainRenderer(options);
  const asking = new RichRenderer(options);
  return {
    print: (line) => plain.print(line),
    live: (id, state) => plain.live(id, state),
    settle: (id, line) => plain.settle(id, line),
    ask: (questions, effects) => asking.ask(questions, effects),
    screen: (view, body) => plain.screen(view, body),
    echo: (text) => plain.echo(text),
    lend: (body) => asking.lend(() => plain.lend(body)),
    windowTitle: (text) => plain.windowTitle(text),
    onKey: (handler) => plain.onKey(handler),
    close: async () => {
      await asking.close();
      await plain.close();
    },
  };
}

/**
 * Makes the renderer that draws on a terminal.
 *
 * - `live` draws its line on one row, cut to the window, with a spinner in
 *   front unless `motion` is `none`, and a bar behind when it has `progress`.
 *   The spinner of a `quiet` line stands still until an update without the mark.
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
 * - `windowTitle` sets the title at once, also while a question or a screen is
 *   open, which leaves it alone. The earlier title is back while the terminal
 *   is lent, before the signal of a Ctrl+C or a Ctrl+Z is raised, at `close`
 *   and at the end of the program. If the program goes on, its own is set
 *   again. With nothing drawn no key is held, so a Ctrl+C that no handler
 *   takes ends the program with its title left there. In CI and on a `dumb`
 *   terminal nothing is written.
 * - `close` keeps the last words of each line still live, with no spinner
 *   and no bar. It takes a lent terminal back at once.
 * - While a line is live the keyboard is held: what is typed shows nowhere,
 *   and is dropped but for the listeners of `onKey`. Ctrl+C and Ctrl+Z take
 *   what is drawn away and then reach the program and its children as signals.
 *   It is drawn again if the program goes on, and when it is resumed. A
 *   program in the background, or with `stdin` no terminal, draws without the
 *   keyboard.
 * - `onKey` hears those keys, by name as a screen does, and never a Ctrl+C or
 *   a Ctrl+Z. A listener can be added at any time, and loads no Ink. It hears
 *   nothing with no line live, nor while a question or a screen is open or the
 *   terminal is lent, and hears again once the live lines are back. It may
 *   open any of these from inside its call. `close` ends every listener.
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
 * - `ask` draws on `stderr`: one question below the output, and two or more
 *   on a `content` screen. Its last row names the keys. Nothing of it stays
 *   once it has ended, so a program prints the line it wants kept. Meanwhile
 *   the live lines are away, the keyboard is held, and what is printed,
 *   echoed or settled waits, all as for a screen.
 * - With a second argument, `ask` lists what a changed answer takes away
 *   before it does, in the place of the question. The list is cut to the
 *   window, and its last row then counts what is left out.
 * - Ctrl+C in a question gives the terminal back and ends the program with
 *   130. It is no signal there: a handler of the program's own does not run,
 *   and its `exit` listeners do. Ctrl+Z suspends the program as elsewhere.
 * - `ask` answers `unanswered` at once with no terminal on `stdin` or on
 *   `stderr`, and for a program in the background. `close` ends an open
 *   question so too. When every `when` says no, nothing is drawn and the
 *   answer is `answered`, with no answers.
 *
 * With `stdout` sent to a file or a pipe there is nothing to draw on, and
 * lines, live lines and screens are those of the plain renderer. A question
 * is still drawn on `stderr`, so the file holds none of it, and what is
 * printed meanwhile does not wait.
 *
 * @param options - The streams, the environment and whether a spinner turns.
 * @returns The renderer.
 */
export function createRichRenderer(options: RendererOptions): Renderer {
  return options.stdout.isTTY
    ? new RichRenderer(options)
    : createSplitRenderer(options);
}
