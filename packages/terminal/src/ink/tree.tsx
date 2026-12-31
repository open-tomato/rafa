/**
 * An Ink tree that has the terminal and its keyboard to itself: rows of text
 * (`panel.tsx`), or an element of the program's own (`view.tsx`). This is
 * what the two have in common: how it is mounted, what a Ctrl+C, a Ctrl+Z
 * and an error do to it, and how it ends.
 */
import type { Handover, RaiseOptions } from './interrupt.js';
import type { KeyReader } from './keys.js';
import type { RendererOptions } from '../types.js';
import type { Instance } from 'ink';
import type { ReactElement, ReactNode } from 'react';

import { render, useApp } from 'ink';
import { useLayoutEffect } from 'react';

import { raiseSignal, signalIn } from './interrupt.js';
import { holdKeyboard } from './keyboard.js';
import { followReflow } from './reflow.js';

/** What {@link Rooted} draws. */
interface RootedProps {
  readonly children: ReactNode;
  /** Is handed what erases the frame and gives the terminal back at once, before the first frame. */
  readonly onAccess: (suspend: () => void) => void;
  /** Is called once the tree is gone, as for the live lines. */
  readonly onGone: () => void;
}

function Rooted({ children, onAccess, onGone }: RootedProps): ReactNode {
  const { suspendTerminal } = useApp();
  useLayoutEffect(() => onAccess(() => void suspendTerminal()), [onAccess, suspendTerminal]);
  useLayoutEffect(() => onGone, [onGone]);
  return children;
}

/** Who the keys go to while a tree is mounted. */
export interface TreeKeys extends KeyReader {
  /** What Ink is given to read from. */
  readonly input: NodeJS.ReadStream;
}

/**
 * What {@link createTree} draws, and where.
 *
 * `giveBack` and `takeBack` are called around whatever may end the program:
 * the signal of a Ctrl+C or a Ctrl+Z, an error nobody caught, and the end
 * itself. The first unmounts the tree. The second mounts it again, if the
 * program goes on and still wants it. `onLost` is called when Ink took the
 * tree down by itself, and not at {@link Tree.unmount}.
 */
export interface TreeOptions extends Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr'>, RaiseOptions, Handover {
  /** The one of the streams that it is drawn on, a terminal. */
  readonly terminal: NodeJS.WriteStream;
  /**
   * `screen` puts it over the output, from the first row of the window on.
   * `inline` puts it below the output, where nothing of it stays.
   */
  readonly place: 'screen' | 'inline';
  /** Makes what the tree shows now. It is asked at each drawing, a resize included. */
  readonly content: () => ReactElement;
  /** Makes who takes the keys, anew each time the tree is mounted. It is handed all but the ones that raise a signal. */
  readonly openKeys: () => TreeKeys;
}

/** A tree from its opening to its end. In between it may leave the terminal and come back. */
export interface Tree {
  /** Puts it on the terminal and holds the keyboard. The program keeps running for as long. */
  mount(): void;
  /** Asks for its content again, if it is there. */
  draw(): void;
  /** Takes it off and gives the terminal and its keyboard back, all by the time it returns. */
  unmount(): void;
}

/** What there is while a tree is mounted. */
interface Mounted {
  readonly ink: Instance;
  readonly keys: TreeKeys;
  /** Is called once the tree is gone. It is one function for as long as the tree is there. */
  readonly onGone: () => void;
}

class TerminalTree implements Tree {
  readonly #options: TreeOptions;
  #mounted: Mounted | null = null;
  #suspend: () => void = () => undefined;

  constructor(options: TreeOptions) {
    this.#options = options;
  }

  mount(): void {
    const { terminal, place, stdout, stdin, stderr, openKeys, giveBack } = this.#options;
    const keys = openKeys();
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
    const ink = render(this.#rooted(onGone), {
      // A terminal cuts the rows of its alternate screen and wraps none.
      stdout: place === 'inline'
        ? followReflow(terminal)
        : terminal,
      stdin: keys.input,
      stderr,
      alternateScreen: place === 'screen',
      // Ink writes what `console` is told where it draws, and so to the
      // terminal what was meant for a file.
      patchConsole: Boolean(stdout.isTTY),
      exitOnCtrlC: false,
      interactive: true,
    });
    this.#mounted = { ink, keys, onGone };
  }

  draw(): void {
    if (this.#mounted) this.#mounted.ink.rerender(this.#rooted(this.#mounted.onGone));
  }

  unmount(): void {
    if (!this.#mounted) return;
    const { terminal, place, giveBack } = this.#options;
    const { ink, keys } = this.#mounted;
    this.#mounted = null;
    terminal.off('resize', this.#draw);
    process.off('exit', giveBack);
    process.off('uncaughtExceptionMonitor', this.#onUncaught);
    keys.stop();
    // Only unmounted, Ink leaves its last frame there.
    if (place === 'inline') this.#suspend();
    // Which also lets go of the keyboard, as wherever the tree goes.
    ink.unmount();
  }

  #rooted(onGone: () => void): ReactElement {
    return (
      <Rooted onAccess={this.#onAccess} onGone={onGone}>
        {this.#options.content()}
      </Rooted>
    );
  }

  readonly #draw = (): void => this.draw();

  readonly #onAccess = (suspend: () => void): void => {
    this.#suspend = suspend;
  };

  readonly #onTyped = (typed: string): void => {
    const signal = signalIn(typed);
    if (signal === null) this.#mounted?.keys.push(typed);
    else raiseSignal(signal, this.#options);
  };

  /**
   * bun is about to say what the error was, which would go with the tree.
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

/** Makes a tree, which shows once it is mounted. */
export function createTree(options: TreeOptions): Tree {
  return new TerminalTree(options);
}
