/**
 * `@open-tomato/terminal/ink`: the Ink and the React the package was built
 * with, for a view written outside it, and `viewScreen`, which opens one.
 *
 * Two copies of React cannot share a tree, so such a view is built from what
 * this entry hands out, and never from a `react` or an `ink` beside it.
 * Importing this entry loads both, which the main entry does only once it
 * has something to draw.
 */
import type { Line, Renderer, ScreenView } from './types.js';
import type { ReactElement } from 'react';

import { viewOpenerOf } from './views.js';

export * from 'ink';
export { default as React } from 'react';

/**
 * Opens a screen of its own over the output that an Ink element draws, and
 * leaves one line behind.
 *
 * It is the screen of `Renderer.screen` in all but what draws it: the
 * keyboard is held, Ctrl+C and Ctrl+Z bring the output back and stay signals,
 * and what is printed meanwhile comes above the line it leaves. The keys
 * reach the element through Ink's `useInput`. With `stdin` no terminal, or a
 * program in the background, none does.
 *
 * With `fit: 'window'` the element stands in a column as tall as the window,
 * less a row for the title, so a `Box` with `flexGrow: 1` fills it.
 *
 * `element` is called each time the view is put on the terminal: when it
 * opens, and again after `Renderer.lend`, after a Ctrl+Z, after a Ctrl+C that
 * the program handles, and after a screen or a question that covered it. The
 * components are new each time, so what they hold in `useState` or `useRef`
 * is gone. State that has to survive lives outside the element, in variables
 * of the program, and is read from there when it is called.
 *
 * To run a child from a view use `Renderer.lend`, and to end it use `leave`.
 * Ink's own `suspendTerminal` leaves the keyboard held, and its `exit` ends
 * the view with an error.
 *
 * @param renderer - A renderer that draws, from `createRenderer` of the same copy of the package.
 * @param view - How the screen opens.
 * @param element - Makes what it shows. `leave` closes the screen, leaves the line and answers the value. It counts
 *   once: a later call does nothing.
 * @returns The value handed to `leave`. It rejects, with the screen closed first, with what the element throws while it
 *   is made or drawn, and with an error of its own when the renderer is closed meanwhile. It rejects at once, with
 *   nothing drawn, for a renderer that prints plainly, one whose `stdout` is no terminal, and one from another copy of
 *   the package.
 */
export async function viewScreen<T>(
  renderer: Renderer,
  view: ScreenView,
  element: (leave: (value: T, leaves: Line) => void) => ReactElement,
): Promise<T> {
  const open = viewOpenerOf(renderer);
  if (!open) {
    throw new Error('viewScreen cannot draw on this renderer. It prints plainly, its stdout is no terminal, or it was made by another copy of @open-tomato/terminal.');
  }
  return open(view, element);
}
