/**
 * Tests for the choice `createRenderer` makes, read off one printed line:
 * the renderer that draws colours it on a terminal, and the plain one never
 * does. So a case that prints plainly has a control beside it: the same
 * options with the one reason taken away print in colour.
 */
import type { RendererOptions } from './types.js';

import { describe, expect, it } from 'bun:test';

import { createRenderer } from './create.js';

/** The line as the renderer that draws writes it: in bold, since it is a title. */
const DRAWN = '\u001b[1mhello\u001b[0m\n';

interface Setup {
  readonly kind?: RendererOptions['kind'];
  readonly isTTY?: boolean;
  readonly env?: RendererOptions['env'];
}

/** What a renderer of these options writes to `stdout` for one line. On its own, a setup is `auto` on a real terminal. */
function outputOf({ kind = 'auto', isTTY = true, env = { TERM: 'xterm-256color' } }: Setup = {}): string {
  const written: string[] = [];
  const stdout = { isTTY, write: (text: string) => written.push(text) > 0 } as unknown as NodeJS.WriteStream;
  createRenderer({ kind, stdout, stdin: process.stdin, stderr: process.stderr, env })
    .print({ parts: [{ text: 'hello', mark: 'title' }] });
  return written.join('');
}

describe('createRenderer', () => {
  const plain: readonly (readonly [string, Setup])[] = [
    ['stdout is no terminal', { isTTY: false }],
    ['CI is set', { env: { TERM: 'xterm-256color', CI: 'true' } }],
    ['CI is 1', { env: { CI: '1' } }],
    ['TERM is dumb', { env: { TERM: 'dumb' } }],
  ];

  it.each(plain)('prints plainly for auto when %s', (_reason, setup) => {
    expect(outputOf(setup)).toBe('hello\n');
  });

  const drawn: readonly (readonly [string, Setup])[] = [
    ['auto on a real terminal', {}],
    ['auto with CI empty', { env: { CI: '' } }],
    ['auto with CI 0', { env: { CI: '0' } }],
    ['auto with CI false', { env: { CI: 'false' } }],
    ['ink', { kind: 'ink' }],
    ['ink on a terminal where auto is plain', { kind: 'ink', env: { CI: '1', TERM: 'dumb' } }],
  ];

  it.each(drawn)('chooses the renderer that draws for %s', (_choice, setup) => {
    expect(outputOf(setup)).toBe(DRAWN);
  });

  it('prints plainly for ink when stdout is no terminal, since there is nothing to draw on', () => {
    expect(outputOf({ kind: 'ink', isTTY: false })).toBe('hello\n');
  });

  it('prints plainly for plain on a real terminal', () => {
    expect(outputOf({ kind: 'plain' })).toBe('hello\n');
  });
});
