/**
 * Rows of text that take the terminal and its keyboard for themselves: a
 * screen, or questions. This is what the two have in common, which is
 * everything but the rows and what the keys do.
 */
import type { Handover, RaiseOptions } from './interrupt.js';
import type { KeyReader } from './keys.js';
import type { RendererOptions, ScreenKey } from '../types.js';
import type { Instance } from 'ink';
import type { ReactElement } from 'react';

import { Box, Text, render, useApp } from 'ink';
import { useLayoutEffect } from 'react';

import { windowSize } from '../window.js';

import { raiseSignal, signalIn } from './interrupt.js';
import { holdKeyboard } from './keyboard.js';
import { readKeys } from './keys.js';
import { followReflow } from './reflow.js';

/** What {@link PanelRows} draws. */
interface PanelRowsProps {
  /** How tall the box around the rows is. Left out, it is as tall as they are. */
  readonly height: number | undefined;
  readonly wrap: PanelOptions['wrap'];
  readonly texts: readonly string[];
  /** Is handed what erases the frame and gives the terminal back at once, before the first frame. */
  readonly onAccess: (suspend: () => void) => void;
  /** Is called once the tree is gone, as for the live lines. */
  readonly onGone: () => void;
}

function PanelRows({ height, wrap, texts, onAccess, onGone }: PanelRowsProps): ReactElement {
  const { suspendTerminal } = useApp();
  useLayoutEffect(() => onAccess(() => void suspendTerminal()), [onAccess, suspendTerminal]);
  useLayoutEffect(() => onGone, [onGone]);

  return (
    <Box flexDirection="column" height={height}>
      {texts.map((text, index) => (
        <Box key={index} flexShrink={0}>
          {/* A blank for an empty line, since Ink gives a text of nothing no row. */}
          <Text wrap={wrap}>{text || ' '}</Text>
        </Box>
      ))}
    </Box>
  );
}

/**
 * What {@link createPanel} draws, and where.
 *
 * `giveBack` and `takeBack` are called around whatever may end the program:
 * the signal of a Ctrl+C or a Ctrl+Z, an error nobody caught, and the end
 * itself. The first unmounts the panel. The second mounts it again, if the
 * program goes on and still wants it. `onLost` is called when Ink took the
 * panel down by itself, and not at {@link Panel.unmount}.
 */
export interface PanelOptions extends Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr'>, RaiseOptions, Handover {
  /** The one of the streams that it is drawn on, a terminal. */
  readonly terminal: NodeJS.WriteStream;
  /**
   * `screen` puts it over the output, from the first row of the window on.
   * `inline` puts it below the output, where nothing of it stays.
   */
  readonly place: 'screen' | 'inline';
  /** What becomes of a row that is too long. */
  readonly wrap: 'wrap' | 'truncate-end';
  /** Makes the rows for a window as it is now, painted. What there is no `room` for is cut off. */
  readonly texts: (window: PanelRoom) => readonly string[];
  /** Is told of each key but the ones that raise a signal. */
  readonly pressed: (key: ScreenKey) => void;
}

/** How much a panel can show. */
export interface PanelRoom {
  readonly columns: number;
  /** How many rows there are for it, one at least. */
  readonly room: number;
}

/** A panel from its opening to its end. In between it may leave the terminal and come back as it was. */
export interface Panel {
  /** Puts it on the terminal and holds the keyboard. The program keeps running for as long. */
  mount(): void;
  /** Asks for its rows again, if it is there. */
  draw(): void;
  /** Takes it off and gives the terminal and its keyboard back, all by the time it returns. */
  unmount(): void;
}

/** What there is while a panel is mounted. */
interface Mounted {
  readonly ink: Instance;
  readonly reader: KeyReader;
  /** Is called once the tree is gone. It is one function for as long as the tree is there. */
  readonly onGone: () => void;
}

class TerminalPanel implements Panel {
  readonly #options: PanelOptions;
  #mounted: Mounted | null = null;
  #texts: readonly string[] = [];
  #suspend: () => void = () => undefined;

  constructor(options: PanelOptions) {
    this.#options = options;
  }

  mount(): void {
    const { terminal, place, stdout, stdin, stderr, pressed, giveBack } = this.#options;
    const reader = readKeys(pressed);
    const letGo = holdKeyboard(stdin, this.#onTyped, { keepsRunning: true });
    const onGone = (): void => {
      letGo();
      // `unmount` forgets the tree before it takes it down.
      if (this.#mounted) this.#options.onLost();
    };
    // Before Ink's own listener, which draws the rows it finds.
    terminal.on('resize', this.#draw);
    process.once('exit', giveBack);
    process.on('uncaughtExceptionMonitor', this.#onUncaught);
    const ink = render(this.#tree(onGone), {
      // A terminal cuts the rows of its alternate screen and wraps none.
      stdout: place === 'inline'
        ? followReflow(terminal)
        : terminal,
      stdin,
      stderr,
      alternateScreen: place === 'screen',
      // Ink writes what `console` is told where it draws, and so to the
      // terminal what was meant for a file.
      patchConsole: Boolean(stdout.isTTY),
      exitOnCtrlC: false,
      interactive: true,
    });
    this.#mounted = { ink, reader, onGone };
  }

  draw(): void {
    if (this.#mounted) this.#mounted.ink.rerender(this.#tree(this.#mounted.onGone));
  }

  unmount(): void {
    if (!this.#mounted) return;
    const { terminal, place, giveBack } = this.#options;
    const { ink, reader } = this.#mounted;
    this.#mounted = null;
    terminal.off('resize', this.#draw);
    process.off('exit', giveBack);
    process.off('uncaughtExceptionMonitor', this.#onUncaught);
    reader.stop();
    // Only unmounted, Ink leaves its last frame there.
    if (place === 'inline') this.#suspend();
    // Which also lets go of the keyboard, as wherever the tree goes.
    ink.unmount();
  }

  /**
   * The box of a screen is as tall as the window. Ink starts to draw where
   * the cursor was on the main screen, and only a frame of that height
   * pushes its own first row up to the top. Below the rows of an inline
   * panel, the cursor has a row of its own.
   */
  #tree(onGone: () => void): ReactElement {
    const { terminal, place, wrap, texts } = this.#options;
    const { columns, rows } = windowSize(terminal);
    const isScreen = place === 'screen';
    const room = isScreen
      ? rows
      : Math.max(rows - 1, 1);
    this.#texts = texts({ columns, room }).slice(0, room);
    return (
      <PanelRows
        height={isScreen
          ? rows
          : undefined}
        wrap={wrap}
        texts={this.#texts}
        onAccess={this.#onAccess}
        onGone={onGone}
      />
    );
  }

  readonly #draw = (): void => this.draw();

  readonly #onAccess = (suspend: () => void): void => {
    this.#suspend = suspend;
  };

  readonly #onTyped = (typed: string): void => {
    const signal = signalIn(typed);
    if (signal === null) this.#mounted?.reader.push(typed);
    else raiseSignal(signal, this.#options);
  };

  /**
   * bun is about to say what the error was, which would go with the panel.
   * The program may handle the error and go on. bun 1.3.14 announces no
   * promise that nobody caught in this way, so what it says of one is lost
   * on a screen.
   */
  readonly #onUncaught = (): void => {
    const { giveBack, takeBack } = this.#options;
    giveBack();
    setImmediate(takeBack);
  };
}

/** Makes a panel, which shows once it is mounted. */
export function createPanel(options: PanelOptions): Panel {
  return new TerminalPanel(options);
}
