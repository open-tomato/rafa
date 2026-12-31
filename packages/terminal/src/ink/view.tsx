/**
 * A screen of its own that an Ink element draws, for a view written outside
 * the package. It covers the output as a screen of lines does, and ends when
 * the element says so.
 */
import type { Handover } from './interrupt.js';
import type { Tree } from './tree.js';
import type { Line, RendererOptions, ScreenView } from '../types.js';
import type { ReactElement, ReactNode } from 'react';

import { Box, Text } from 'ink';
import { Component } from 'react';

import { windowSize } from '../window.js';

import { createStandIn } from './stand-in.js';
import { createTree } from './tree.js';

/**
 * Makes the element of a view.
 *
 * `leave` ends the view with a value and the line that stays. It counts once,
 * and a later call does nothing.
 */
export type ViewElement<T> = (leave: (value: T, leaves: Line) => void) => ReactElement;

/** How a view ended by itself. */
export interface ViewLeft<T> {
  readonly value: T;
  readonly leaves: Line;
}

/** What {@link openView} draws, and where. The {@link Handover} is that of a tree. */
export interface OpenViewOptions<T> extends
  Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr'>,
  Handover {
  readonly view: ScreenView;
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
  readonly element: ViewElement<T>;
}

/** A view from its opening to its end. */
export interface OpenView<T> extends Pick<Tree, 'mount' | 'unmount'> {
  /** How it ended. It rejects with what the element throws while it is made or drawn, and when the view ends without `leave`. */
  readonly left: Promise<ViewLeft<T>>;
  /** Ends it because the renderer was closed, if nothing else has ended it. */
  abandon(): void;
}

/** What {@link Guard} draws. */
interface GuardProps {
  readonly children: ReactNode;
  /** Is told what a component threw while it was drawn, or in an effect. */
  readonly onError: (error: unknown) => void;
}

/** Shows nothing in the place of children that threw. Ink's own shows the error on the screen, which is about to go. */
class Guard extends Component<GuardProps, { readonly failed: boolean }> {
  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override readonly state: { readonly failed: boolean } = { failed: false };

  override componentDidCatch(error: unknown): void {
    this.props.onError(error);
  }

  override render(): ReactNode {
    return this.state.failed
      ? null
      : this.props.children;
  }
}

/** What {@link Framed} draws. */
interface FramedProps {
  readonly fit: ScreenView['fit'];
  /** The heading, painted. */
  readonly title: string | null;
  /** How tall the window is. */
  readonly rows: number;
  readonly children: ReactNode;
}

/**
 * The title and the element below it, in a box as tall as the window, for
 * the reason a panel's is. With `window` the element is given every row
 * left. With `content` it is as tall as it is, and what the window has no
 * row for is cut off.
 */
function Framed({ fit, title, rows, children }: FramedProps): ReactElement {
  const isWindow = fit === 'window';
  return (
    <Box flexDirection="column" height={rows}>
      {title !== null && (
        <Box flexShrink={0}>
          <Text
            wrap={isWindow
              ? 'truncate-end'
              : 'wrap'}
          >
            {title || ' '}
          </Text>
        </Box>
      )}
      <Box
        flexDirection="column"
        flexShrink={0}
        height={isWindow
          ? Math.max(rows - (title === null
            ? 0
            : 1), 0)
          : undefined}
      >
        {children}
      </Box>
    </Box>
  );
}

class TerminalView<T> implements OpenView<T> {
  readonly #options: OpenViewOptions<T>;
  readonly #title: string | null;
  readonly #tree: Tree;
  readonly #ended = Promise.withResolvers<ViewLeft<T>>();
  /** The element as it was made for this time on the terminal. */
  #element: ReactElement | null = null;

  constructor(options: OpenViewOptions<T>) {
    const { view: { title }, paint, stdout } = options;
    this.#options = options;
    this.#title = title
      ? paint(title)
      : null;
    this.#tree = createTree({
      ...options,
      terminal: stdout,
      place: 'screen',
      content: () => this.#content(),
      openKeys: createStandIn,
      kill: (pid, signal) => process.kill(pid, signal),
      onLost: this.#onLost,
    });
  }

  get left(): Promise<ViewLeft<T>> {
    return this.#ended.promise;
  }

  mount(): void {
    try {
      this.#element = this.#options.element(this.#leave);
    } catch (error) {
      this.#ended.reject(error);
      return;
    }
    this.#tree.mount();
  }

  unmount(): void {
    this.#tree.unmount();
  }

  abandon(): void {
    this.#ended.reject(new Error('The renderer was closed while the view was open, so it was left with no value.'));
  }

  #content(): ReactElement {
    const { view: { fit }, stdout } = this.#options;
    const title = this.#title;
    const { reject } = this.#ended;
    return (
      <Framed fit={fit} title={title} rows={windowSize(stdout).rows}>
        <Guard onError={reject}>{this.#element}</Guard>
      </Framed>
    );
  }

  readonly #leave = (value: T, leaves: Line): void => this.#ended.resolve({ value, leaves });

  /**
   * Ink takes a tree down right before a signal ends the program, and when a
   * component calls the `exit` of `useApp`. Only after the second does the
   * program go on, and has its title again.
   */
  readonly #onLost = (): void => {
    const { onLost, takeBack } = this.#options;
    onLost();
    this.#ended.reject(new Error('The view ended through Ink\'s exit(), which carries no value and no line. It has to call leave(value, line).'));
    setImmediate(takeBack);
  };
}

/**
 * Makes a view, which shows once it is mounted.
 *
 * It holds the keyboard then as a screen does, and its Ink hears every key
 * but Ctrl+C and Ctrl+Z, which bring the output back and then reach the
 * program and its children as signals.
 */
export function openView<T>(options: OpenViewOptions<T>): OpenView<T> {
  return new TerminalView(options);
}
