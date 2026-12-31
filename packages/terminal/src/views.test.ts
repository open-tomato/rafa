/**
 * Tests for the map between a renderer and what opens a view on it, and for
 * what `viewScreen` answers with nothing drawn. The views themselves are in
 * `test/view.integration.test.ts`, on a pseudo-terminal.
 */
import type { Renderer, RendererOptions } from './types.js';
import type { ViewOpener } from './views.js';

import { describe, expect, it } from 'bun:test';

import { createRenderer } from './create.js';
import * as inkEntry from './ink-entry.js';
import { registerViews, viewOpenerOf } from './views.js';

// A namespace, not named imports: bundled with packages external, as the import cycle
// sweep does, bun cannot tell which names the entry's `export * from 'ink'` holds.
const { React, Text, viewScreen } = inkEntry;

interface Setup {
  readonly kind?: RendererOptions['kind'];
  readonly isTTY?: boolean;
}

/** A renderer and what it has written so far. */
function setup({ kind = 'ink', isTTY = true }: Setup = {}): { readonly renderer: Renderer; readonly written: () => string } {
  const chunks: string[] = [];
  const write = (text: string): boolean => chunks.push(text) > 0;
  const renderer = createRenderer({
    kind,
    stdout: { isTTY, columns: 20, rows: 5, write } as unknown as NodeJS.WriteStream,
    stdin: { isTTY: false } as unknown as NodeJS.ReadStream,
    stderr: { isTTY, columns: 20, rows: 5, write } as unknown as NodeJS.WriteStream,
    env: { NO_COLOR: '1' },
  });
  return { renderer, written: () => chunks.join('') };
}

/** An element that would be drawn, and how often it was asked for. */
function elementOf(): { readonly element: () => React.ReactElement; readonly asked: () => number } {
  let asked = 0;
  return {
    element: () => {
      asked += 1;
      return React.createElement(Text, null, 'shown');
    },
    asked: () => asked,
  };
}

const REFUSED: readonly (readonly [string, Setup])[] = [
  ['prints plainly', { kind: 'plain' }],
  ['is asked for ink with stdout no terminal', { isTTY: false }],
];

describe('viewOpenerOf', () => {
  it('finds what was registered for a renderer, and for no other', () => {
    const [mine, other] = [setup({ kind: 'plain' }).renderer, setup({ kind: 'plain' }).renderer];
    const open: ViewOpener = () => Promise.reject(new Error('not called'));
    registerViews(mine, open);

    expect(viewOpenerOf(mine)).toBe(open);
    expect(viewOpenerOf(other)).toBeUndefined();
  });

  it('finds one for a renderer that draws, which has no member for it', () => {
    const { renderer } = setup();

    expect(viewOpenerOf(renderer)).toBeFunction();
    expect(Object.keys(renderer)).toEqual([]);
  });

  it.each(REFUSED)('finds none for a renderer that %s', (_what, given) => {
    expect(viewOpenerOf(setup(given).renderer)).toBeUndefined();
  });
});

describe('viewScreen', () => {
  it.each(REFUSED)('rejects with the reasons, and asks for no element, when the renderer %s', async (_what, given) => {
    const { renderer, written } = setup(given);
    const { element, asked } = elementOf();

    await expect(viewScreen(renderer, { fit: 'content' }, element)).rejects.toThrow('It prints plainly, its stdout is no terminal, or it was made by another copy');
    expect(asked()).toBe(0);
    expect(written()).toBe('');
  });

  it('rejects, and draws nothing, when the renderer is closed before the view has opened', async () => {
    const { renderer, written } = setup();
    const { element, asked } = elementOf();
    const viewed = viewScreen(renderer, { fit: 'content' }, element);
    const closed = renderer.close();

    await expect(viewed).rejects.toThrow('The renderer was closed while the view was open');
    await closed;
    expect(asked()).toBe(0);
    expect(written()).toBe('');
  });
});
