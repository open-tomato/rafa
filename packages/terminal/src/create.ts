/** Chooses the renderer a program draws with. */
import type { Renderer, RendererOptions } from './types.js';

import { canOnlyAppend, createPlainRenderer } from './plain.js';
import { createRichRenderer } from './rich.js';

/**
 * Makes the renderer a program draws with.
 *
 * `auto` prints plainly when `stdout` is no terminal, when `CI` is set to
 * anything but nothing, `0` or `false`, and when `TERM` is `dumb`. On any
 * other terminal it draws, as `ink` does wherever `stdout` is a terminal.
 *
 * @param options - The kind of renderer, the streams it uses and the environment.
 * @returns The renderer.
 */
export function createRenderer(options: RendererOptions): Renderer {
  return options.kind === 'plain' || (options.kind === 'auto' && canOnlyAppend(options))
    ? createPlainRenderer(options)
    : createRichRenderer(options);
}
