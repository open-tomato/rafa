/**
 * Mounts the Ink tree of the live lines, and takes it down again. This is
 * the module the renderer loads at the first live line, question, screen or
 * view, and with it Ink, React, {@link openQuestions}, {@link openScreen} and
 * {@link openView}.
 */
import type { TerminalAccess } from './app.js';
import type { Drag } from './drag.js';
import type { Handover } from './interrupt.js';
import type { KeyReader } from './keys.js';
import type { Line, LiveState, RendererOptions, ScreenKey } from '../types.js';
import type { Instance } from 'ink';

import { render } from 'ink';
import { createElement } from 'react';

import { windowSize } from '../window.js';

import { LiveLines } from './app.js';
import { followDrag } from './drag.js';
import { raiseSignal, signalIn } from './interrupt.js';
import { holdKeyboard } from './keyboard.js';
import { readKeys } from './keys.js';
import { followReflow } from './reflow.js';
import { liveRows, widthOf } from './rows.js';
import { LiveStore } from './store.js';

export { openQuestions } from './ask.js';
export { openScreen } from './screen.js';
export { openView } from './view.js';

/** How long the spinner shows each of its frames. */
const TURN_MS = 80;

const SHOW_CURSOR = '\u001b[?25h';
const HIDE_CURSOR = '\u001b[?25l';

/**
 * What {@link mountLive} draws, and where.
 *
 * `giveBack` and `takeBack` are called around the signal of a Ctrl+C or a
 * Ctrl+Z. The first unmounts the tree. The second mounts another, if there
 * is still something to draw. `onLost` is called when Ink took the tree down
 * by itself, and not at {@link LiveApp.unmount}.
 */
export interface MountOptions extends
  Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr' | 'motion'>,
  Handover {
  /** The lines that are live from the start, under their ids. */
  readonly live: Iterable<readonly [string, LiveState]>;
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
  /** Is told of each key but the ones that raise a signal, until the tree is gone. It may take the tree down itself. */
  readonly pressed: (key: ScreenKey) => void;
}

/** The mounted tree. */
export interface LiveApp {
  /** What it draws. A line that stays, or is echoed, is written by the time the call that adds it returns. */
  readonly store: LiveStore;
  /** Erases the live lines and gives the terminal and its keyboard back, all by the time it returns. The lines that stay, stay. */
  unmount(): void;
}

/** Runs `turn` every {@link TURN_MS} until the answer is called. The timer never keeps the program running. */
function startSpinner(turn: () => void): () => void {
  const timer = setInterval(turn, TURN_MS);
  timer.unref();
  return () => clearInterval(timer);
}

class MountedLines implements LiveApp {
  readonly store: LiveStore;
  readonly #options: MountOptions;
  readonly #ink: Instance;
  /** `stdout` as Ink writes to it. */
  readonly #stream: NodeJS.WriteStream;
  readonly #drag: Drag;
  readonly #stops: readonly (() => void)[];
  readonly #reader: KeyReader;
  readonly #letGo: () => void;
  /** Whether the renderer is taking the tree down, and not Ink by itself. */
  #leaving = false;
  /** How many times the spinner has turned, or `null` for lines that keep still. */
  #turn: number | null;
  /** The live rows of the tree as it was made last. */
  #rows: readonly Line[] = [];
  #access: TerminalAccess = { suspend: () => undefined, write: () => undefined };

  constructor(options: MountOptions) {
    const { stdout, stdin, stderr, motion = 'full', live, pressed } = options;
    this.store = new LiveStore(live);
    this.#options = options;
    this.#turn = motion === 'full'
      ? 0
      : null;
    this.#drag = followDrag({ columns: windowSize(stdout).columns, onRest: () => this.#draw() });
    this.#reader = readKeys(pressed);
    // Before the first row is there to be pushed down by an Enter.
    this.#letGo = holdKeyboard(stdin, this.#onTyped);
    // Before Ink's own listener, which draws the rows it finds: a lower
    // window has room for fewer.
    stdout.on('resize', this.#onResize);
    this.#stream = followReflow(stdout);
    this.#ink = render(this.#tree(), {
      stdout: this.#stream,
      stdin,
      stderr,
      exitOnCtrlC: false,
      interactive: true,
    });
    process.once('exit', this.#restore);
    // Once: on a terminal that is gone, what it writes is such an error too.
    process.once('uncaughtExceptionMonitor', this.#onUncaught);
    this.#stops = [
      this.store.subscribe(this.#draw),
      this.store.onEcho(this.#echo),
      ...(this.#turn === null
        ? []
        : [startSpinner(this.#turnSpinner)]),
    ];
  }

  unmount(): void {
    this.#leaving = true;
    this.#stops.forEach((stop) => stop());
    this.#options.stdout.off('resize', this.#onResize);
    this.#drag.stop();
    process.off('exit', this.#restore);
    process.off('uncaughtExceptionMonitor', this.#onUncaught);
    // Suspended first: only unmounted, Ink leaves its last frame there.
    this.#access.suspend();
    // Which also lets go of the keyboard and ends its keys, as wherever the tree goes.
    this.#ink.unmount();
  }

  #tree(): ReturnType<typeof createElement> {
    const { kept, live } = this.store.read();
    const { paint, stdout } = this.#options;
    // The cursor has the row below the last one.
    const room = Math.max(windowSize(stdout).rows - 1, 1);
    this.#rows = this.#drag.active()
      ? []
      : liveRows(live, { turn: this.#turn, room });
    return createElement(LiveLines, {
      kept,
      rows: this.#rows,
      paint,
      onAccess: this.#onAccess,
      onGone: this.#onGone,
    });
  }

  readonly #draw = (): void => this.#ink.rerender(this.#tree());

  readonly #onResize = (): void => {
    this.#drag.resized(windowSize(this.#options.stdout).columns, Math.max(0, ...this.#rows.map(widthOf)));
    this.#draw();
  };

  readonly #turnSpinner = (): void => {
    this.#turn = (this.#turn ?? 0) + 1;
    this.#draw();
  };

  readonly #onAccess = (access: TerminalAccess): void => {
    this.#access = access;
  };

  readonly #onGone = (): void => {
    this.#reader.stop();
    this.#letGo();
    if (!this.#leaving) this.#options.onLost();
  };

  readonly #echo = (lines: string): void => this.#access.write(lines);

  readonly #onTyped = (typed: string): void => {
    const signal = signalIn(typed);
    if (signal === null) {
      this.#reader.push(typed);
      return;
    }
    const { giveBack, takeBack } = this.#options;
    raiseSignal(signal, { giveBack, kill: (pid, sent) => process.kill(pid, sent), takeBack });
  };

  /**
   * Ink takes its tree down at `process.exit()` and at a signal, but not when
   * bun ends a program that threw or has nothing left to do. The last frame
   * stays then, above whatever bun says about the error.
   *
   * The stream takes the cursor below that frame before it shows it.
   *
   * bun 1.3.14 lets go of the keyboard at these ends too, so no test can tell
   * whether this did. The cursor it leaves hidden.
   */
  readonly #restore = (): void => {
    this.#letGo();
    this.#stream.write(SHOW_CURSOR);
  };

  /**
   * bun is about to say what the error was, below the last frame. The
   * program may handle the error and go on, so nothing is taken down.
   */
  readonly #onUncaught = (): void => void this.#stream.write(`${SHOW_CURSOR}${HIDE_CURSOR}`);
}

/**
 * Draws live lines on `options.stdout` until {@link LiveApp.unmount} is
 * called. Neither the spinner nor the keyboard keeps the program running.
 *
 * It holds the keyboard meanwhile, so nothing typed shows, and tells
 * `options.pressed` of each key but two. Ctrl+C and Ctrl+Z take the lines off
 * the terminal and then reach the program and its children as the signals they
 * are anywhere else.
 *
 * What the program says through `console` meanwhile goes above the live
 * lines too, since Ink takes it over.
 *
 * Ink is told that a person looks at the terminal, since it decides
 * otherwise by itself when `CI` is set. It is not told of any key.
 */
export function mountLive(options: MountOptions): LiveApp {
  return new MountedLines(options);
}
