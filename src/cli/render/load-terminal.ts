/**
 * Loading the renderer, `@open-tomato/terminal`, at the moment a terminal
 * needs drawing and never before.
 *
 * The renderer is in one of two places ({@link TerminalPlaces}):
 *
 *   - **beside the running file**, at `./terminal/index.js`. An installed
 *     rafa is its `dist/` folder alone, with no `node_modules` to find a
 *     package in, so it can only draw with a renderer in that folder. This
 *     place is used whenever the file exists, and a file there that does
 *     not load is not passed over for the package;
 *   - **the package by its name**, for a rafa run from its source. The
 *     name reaches `import()` as a value, so the bundler cannot follow it
 *     into `dist/cli.js`. The package's entry is in its own `dist/`, which
 *     no install builds, so in a checkout where nobody built it the load
 *     answers null.
 *
 * Null means "write plain text": {@link loadTerminal} never throws, since
 * a renderer that cannot load must not fail the command that asked for it.
 */
import type { Renderer, RendererOptions } from '../../../packages/terminal/src/types.js';

/** What rafa uses of the renderer's module. */
export interface TerminalModule {
  /** Makes the renderer that draws on the streams it is given. */
  readonly createRenderer: (options: RendererOptions) => Renderer;
}

/** The two places the renderer is looked for. */
export interface TerminalPlaces {
  /** The file imported when it exists. */
  readonly bundled: URL;
  /** The specifier imported when {@link TerminalPlaces.bundled} is not there. */
  readonly specifier: string;
}

/** Where a running rafa looks: beside its own file, then the package. */
export const TERMINAL_PLACES: TerminalPlaces = {
  bundled: new URL('./terminal/index.js', import.meta.url),
  specifier: '@open-tomato/terminal',
};

/** Whether `loaded` holds a `createRenderer` that can be called. */
function isTerminalModule(loaded: unknown): loaded is TerminalModule {
  return typeof loaded === 'object'
    && loaded !== null
    && 'createRenderer' in loaded
    && typeof loaded.createRenderer === 'function';
}

/**
 * Loads the renderer's module.
 *
 * @param places - Where to look. A test names files of its own; every other caller leaves it out.
 * @returns The module, or null when it does not load or holds no `createRenderer` function.
 */
export async function loadTerminal(places: TerminalPlaces = TERMINAL_PLACES): Promise<TerminalModule | null> {
  try {
    const specifier = await Bun.file(places.bundled).exists()
      ? places.bundled.href
      : places.specifier;
    const loaded: unknown = await import(specifier);
    return isTerminalModule(loaded)
      ? loaded
      : null;
  } catch {
    // Null is the whole answer: the caller writes plain text and says so in a debug line.
    return null;
  }
}
