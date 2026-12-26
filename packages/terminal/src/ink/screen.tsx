/**
 * Screens of their own over the output, as an editor opens one: the output
 * is out of sight meanwhile, and stands there as it was when the screen
 * goes. This is the terminal's alternate screen.
 */
import type { RaiseOptions } from './interrupt.js';
import type { KeyReader } from './keys.js';
import type { Line, RendererOptions, Screen, ScreenView } from '../types.js';
import type { Instance } from 'ink';
import type { ReactElement } from 'react';

import { Box, Text, render } from 'ink';
import { useLayoutEffect } from 'react';

import { windowSize } from '../window.js';

import { raiseSignal, signalIn } from './interrupt.js';
import { holdKeyboard } from './keyboard.js';
import { KeyListeners, readKeys } from './keys.js';

/** What {@link ScreenRows} draws. */
interface ScreenRowsProps {
  readonly fit: ScreenView['fit'];
  /** The height of the window. */
  readonly rows: number;
  /** The lines, painted, with the title in front. */
  readonly texts: readonly string[];
  /** Is called once the tree is gone, as for the live lines. */
  readonly onGone: () => void;
}

/**
 * Draws the lines from the first row of the window on.
 *
 * The box is as tall as the window for either fit. Ink starts to draw where
 * the cursor was on the main screen, and only a frame of that height pushes
 * its own first row up to the top. What does not fit below is cut off.
 */
function ScreenRows({ fit, rows, texts, onGone }: ScreenRowsProps): ReactElement {
  useLayoutEffect(() => onGone, [onGone]);
  const wrap = fit === 'window'
    ? 'truncate-end'
    : 'wrap';

  return (
    <Box flexDirection="column" height={rows}>
      {texts.slice(0, rows).map((text, index) => (
        <Box key={index} flexShrink={0}>
          {/* A blank for an empty line, since Ink gives a text of nothing no row. */}
          <Text wrap={wrap}>{text || ' '}</Text>
        </Box>
      ))}
    </Box>
  );
}

/**
 * What {@link openScreen} draws, and where.
 *
 * `giveBack` and `takeBack` are called around whatever may end the program:
 * the signal of a Ctrl+C or a Ctrl+Z, an error nobody caught, and the end
 * itself. The first unmounts the screen. The second mounts it again, if the
 * program goes on and still wants it.
 */
export interface OpenScreenOptions extends
  Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr'>,
  Pick<RaiseOptions, 'giveBack' | 'takeBack'> {
  readonly view: ScreenView;
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
}

/** A screen from its opening to its end. In between it may leave the terminal and come back as it was. */
export interface OpenScreen {
  /** What the program draws with and hears of keys through. It works at any time, and shows while the screen is mounted. */
  readonly handle: Screen;
  /** Puts it over the output and holds the keyboard. The program keeps running for as long. */
  mount(): void;
  /** Brings the output back and gives the terminal and its keyboard back, all by the time it returns. */
  unmount(): void;
}

/** What there is while a screen is mounted. */
interface Mounted {
  readonly ink: Instance;
  readonly reader: KeyReader;
  readonly letGo: () => void;
}

class AlternateScreen implements OpenScreen {
  readonly handle: Screen;
  readonly #options: OpenScreenOptions;
  readonly #title: readonly string[];
  readonly #listeners = new KeyListeners();
  #texts: readonly string[] = [];
  #mounted: Mounted | null = null;

  constructor(options: OpenScreenOptions) {
    const { view: { title }, stdout, paint } = options;
    this.#options = options;
    this.#title = title
      ? [paint(title)]
      : [];
    this.handle = {
      show: (lines) => {
        this.#texts = lines.map(paint);
        this.#draw();
      },
      size: () => windowSize(stdout),
      onKey: (handler) => this.#listeners.add(handler),
    };
  }

  mount(): void {
    const { stdout, stdin, stderr } = this.#options;
    const reader = readKeys((key) => this.#listeners.tell(key));
    const letGo = holdKeyboard(stdin, this.#onTyped, { keepsRunning: true });
    // Before Ink's own listener, which draws the rows it finds.
    stdout.on('resize', this.#draw);
    process.once('exit', this.#options.giveBack);
    process.on('uncaughtExceptionMonitor', this.#onUncaught);
    const ink = render(this.#tree(letGo), {
      stdout,
      stdin,
      stderr,
      alternateScreen: true,
      exitOnCtrlC: false,
      interactive: true,
    });
    this.#mounted = { ink, reader, letGo };
  }

  unmount(): void {
    if (!this.#mounted) return;
    const { ink, reader } = this.#mounted;
    this.#mounted = null;
    this.#options.stdout.off('resize', this.#draw);
    process.off('exit', this.#options.giveBack);
    process.off('uncaughtExceptionMonitor', this.#onUncaught);
    reader.stop();
    // Which also lets go of the keyboard, as wherever the tree goes.
    ink.unmount();
  }

  #tree(letGo: () => void): ReactElement {
    const { view: { fit }, stdout } = this.#options;
    return (
      <ScreenRows
        fit={fit}
        rows={windowSize(stdout).rows}
        texts={[...this.#title, ...this.#texts]}
        onGone={letGo}
      />
    );
  }

  readonly #draw = (): void => {
    if (this.#mounted) this.#mounted.ink.rerender(this.#tree(this.#mounted.letGo));
  };

  readonly #onTyped = (typed: string): void => {
    const signal = signalIn(typed);
    if (signal === null) {
      this.#mounted?.reader.push(typed);
      return;
    }
    const { giveBack, takeBack } = this.#options;
    raiseSignal(signal, { giveBack, kill: (pid, sent) => process.kill(pid, sent), takeBack });
  };

  /**
   * bun is about to say what the error was, which would go with the screen.
   * The program may handle the error and go on. bun 1.3.14 announces no
   * promise that nobody caught in this way, so what it says of one is lost.
   */
  readonly #onUncaught = (): void => {
    const { giveBack, takeBack } = this.#options;
    giveBack();
    setImmediate(takeBack);
  };
}

/**
 * Makes a screen, which shows once it is mounted.
 *
 * It holds the keyboard then, as live lines do: Ctrl+C and Ctrl+Z bring the
 * output back and then reach the program and its children as signals.
 */
export function openScreen(options: OpenScreenOptions): OpenScreen {
  return new AlternateScreen(options);
}
