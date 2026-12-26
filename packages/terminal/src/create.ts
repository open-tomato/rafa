/** Chooses the renderer a program draws with. */
import type { Renderer, RendererOptions } from './types.js';

import { createPlainRenderer } from './plain.js';
import { createRichRenderer } from './rich.js';

/** The values of `CI` that say the run is not one. */
const CI_OFF: readonly string[] = ['', '0', 'false'];

/** The `TERM` of a terminal that can only append text. */
const DUMB_TERMINAL = 'dumb';

/** Whether `auto` prints plainly: `stdout` is no terminal, the run is in CI, or the terminal can only append. */
function autoIsPlain({ stdout, env }: RendererOptions): boolean {
  return !stdout.isTTY
    || !CI_OFF.includes((env.CI ?? '').trim().toLowerCase())
    || env.TERM === DUMB_TERMINAL;
}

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
  return options.kind === 'plain' || (options.kind === 'auto' && autoIsPlain(options))
    ? createPlainRenderer(options)
    : createRichRenderer(options);
}
