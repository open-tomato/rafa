/**
 * How `viewScreen` of the `/ink` entry reaches the renderer it is handed.
 *
 * `Renderer` has no member for a view, since that would bring a type of
 * React's into the main entry. A renderer that draws registers itself here
 * instead. Both entries import this module, and built together they share it,
 * so a renderer made by one copy of the package is not found by another.
 */
import type { ViewElement } from './ink/view.js';
import type { Renderer, ScreenView } from './types.js';

/** Opens a view on one renderer, and ends when the view has. */
export type ViewOpener = <T>(view: ScreenView, element: ViewElement<T>) => Promise<T>;

/** Holds no renderer that the program has let go of. */
const openers = new WeakMap<Renderer, ViewOpener>();

/** Makes `open` what opens a view on `renderer`. */
export function registerViews(renderer: Renderer, open: ViewOpener): void {
  openers.set(renderer, open);
}

/**
 * Finds what opens a view on `renderer`.
 *
 * @returns It, or `undefined` for a renderer that did not register itself: one that prints plainly, or one from another
 *   copy of the package.
 */
export function viewOpenerOf(renderer: Renderer): ViewOpener | undefined {
  return openers.get(renderer);
}
