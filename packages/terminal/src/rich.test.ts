/**
 * Tests for what the rich renderer does without Ink: everything up to the
 * first live line, and all that is called while Ink loads. What it draws is
 * in `test/live.integration.test.ts`, on a pseudo-terminal.
 */
import type { Line, Renderer, RendererOptions } from './types.js';

import { describe, expect, it } from 'bun:test';

import { createRichRenderer } from './rich.js';

interface Setup {
  readonly isTTY?: boolean;
  readonly env?: RendererOptions['env'];
}

/** A renderer and what it has written so far, on a terminal without colour when nothing else is asked for. */
function setup({ isTTY = true, env = { NO_COLOR: '1' } }: Setup = {}): { renderer: Renderer; written: () => string } {
  const chunks: string[] = [];
  const stdout = { isTTY, write: (text: string) => chunks.push(text) > 0 } as unknown as NodeJS.WriteStream;
  const renderer = createRichRenderer({ kind: 'ink', stdout, stdin: process.stdin, stderr: process.stderr, env });
  return { renderer, written: () => chunks.join('') };
}

function line(text: string): Line {
  return { parts: [{ text }] };
}

const LINKED: Line = { parts: [{ text: '#12', mark: 'issue', href: 'https://example.com/12' }] };

describe('createRichRenderer', () => {
  it('writes a line at once when nothing is live, coloured and linked', () => {
    const { renderer, written } = setup({ env: {} });
    renderer.print(LINKED);

    expect(written()).toBe('\u001b]8;;https://example.com/12\u001b\\\u001b[36m#12\u001b[0m\u001b]8;;\u001b\\\n');
  });

  it('writes no sequence with NO_COLOR set', () => {
    const { renderer, written } = setup();
    renderer.print(LINKED);

    expect(written()).toBe('#12\n');
  });

  it('writes the lines that stay at once and in order while Ink loads, and nothing for a live one', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    renderer.print(line('one'));
    renderer.live('b', { line: line('building b') });
    renderer.settle('a', line('built a'));
    renderer.live('c', { line: line('building c') });
    renderer.live('b', { line: line('still building b') });
    expect(written()).toBe('one\nbuilt a\n');

    await renderer.close();

    expect(written()).toBe('one\nbuilt a\nstill building b\nbuilding c\n');
  });

  it('draws nothing once Ink has loaded, when every live line has settled by then', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    renderer.settle('a', line('built a'));
    await import('./ink/mount.js');
    await Bun.sleep(0);

    expect(written()).toBe('built a\n');
  });

  it('keeps nothing twice when it is closed twice', async () => {
    const { renderer, written } = setup();
    renderer.live('a', { line: line('building a') });
    await renderer.close();
    await renderer.close();

    expect(written()).toBe('building a\n');
  });

  it('is the plain renderer when stdout is no terminal', () => {
    const { renderer, written } = setup({ isTTY: false, env: {} });
    renderer.live('a', { line: LINKED });

    expect(written()).toBe('#12\n');
  });
});

describe('the members that are not drawn yet', () => {
  const calls: readonly (readonly [string, (renderer: Renderer) => unknown])[] = [
    ['ask', (renderer) => renderer.ask({ questions: [] })],
    ['screen', (renderer) => renderer.screen({ fit: 'window' }, async () => ({ value: 1, leaves: line('left') }))],
    ['echo', (renderer) => renderer.echo('text')],
    ['lend', (renderer) => renderer.lend(async () => 1)],
  ];

  it.each(calls)('%s says so by its name', async (name, call) => {
    const { renderer } = setup();

    await expect((async () => call(renderer))()).rejects.toThrow(`has no \`${name}\` on a terminal yet`);
  });
});
