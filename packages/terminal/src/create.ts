/** Chooses the renderer a program draws with. */
import type { Renderer, RendererOptions } from './types.js';

import { createPlainRenderer } from './plain.js';

/** The values of `CI` that say the run is not one. */
const CI_OFF: readonly string[] = ['', '0', 'false'];

/** The `TERM` of a terminal that can only append text. */
const DUMB_TERMINAL = 'dumb';

/** Thrown when the renderer that draws is chosen, while this version of the package holds the plain one alone. */
export class InkRendererMissingError extends Error {
  override readonly name = 'InkRendererMissingError';

  constructor() {
    super('This version of @open-tomato/terminal cannot draw on a terminal yet. Pass `kind: \'plain\'` to print lines alone.');
  }
}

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
 * other terminal it chooses the same renderer as `ink`.
 *
 * @param options - The kind of renderer, the streams it uses and the environment.
 * @returns The renderer.
 * @throws InkRendererMissingError when the choice falls on `ink`, which is not written yet.
 */
export function createRenderer(options: RendererOptions): Renderer {
  if (options.kind === 'plain' || (options.kind === 'auto' && autoIsPlain(options))) return createPlainRenderer(options);
  throw new InkRendererMissingError();
}
