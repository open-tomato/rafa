/**
 * Screens of their own over the output, as an editor opens one: the output
 * is out of sight meanwhile, and stands there as it was when the screen
 * goes. This is the terminal's alternate screen.
 */
import type { RaiseOptions } from './interrupt.js';
import type { Panel } from './panel.js';
import type { Line, RendererOptions, Screen, ScreenView } from '../types.js';

import { windowSize } from '../window.js';

import { KeyListeners } from './keys.js';
import { createPanel } from './panel.js';

/** What {@link openScreen} draws, and where. `giveBack` and `takeBack` are those of a panel. */
export interface OpenScreenOptions extends
  Pick<RendererOptions, 'stdout' | 'stdin' | 'stderr'>,
  Pick<RaiseOptions, 'giveBack' | 'takeBack'> {
  readonly view: ScreenView;
  /** Turns a line into the text the terminal shows. */
  readonly paint: (line: Line) => string;
}

/** A screen from its opening to its end. */
export interface OpenScreen extends Pick<Panel, 'mount' | 'unmount'> {
  /** What the program draws with and hears of keys through. It works at any time, and shows while the screen is mounted. */
  readonly handle: Screen;
}

/**
 * Makes a screen, which shows once it is mounted.
 *
 * It holds the keyboard then, as live lines do: Ctrl+C and Ctrl+Z bring the
 * output back and then reach the program and its children as signals.
 */
export function openScreen({ view: { fit, title }, paint, ...given }: OpenScreenOptions): OpenScreen {
  const { stdout } = given;
  const heading = title
    ? [paint(title)]
    : [];
  const listeners = new KeyListeners();
  let texts: readonly string[] = [];
  const panel = createPanel({
    ...given,
    terminal: stdout,
    place: 'screen',
    wrap: fit === 'window'
      ? 'truncate-end'
      : 'wrap',
    texts: () => [...heading, ...texts],
    pressed: (key) => listeners.tell(key),
    kill: (pid, signal) => process.kill(pid, signal),
  });

  return {
    handle: {
      show: (lines) => {
        texts = lines.map(paint);
        panel.draw();
      },
      size: () => windowSize(stdout),
      onKey: (handler) => listeners.add(handler),
    },
    mount: () => panel.mount(),
    unmount: () => panel.unmount(),
  };
}
