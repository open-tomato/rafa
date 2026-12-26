/**
 * Tests for the choice `createRenderer` makes. A choice of `ink` shows as
 * its named error, so a case that prints plainly has a control beside it: the
 * same options with the one reason taken away throw.
 */
import type { RendererOptions } from './types.js';

import { describe, expect, it } from 'bun:test';

import { createRenderer, InkRendererMissingError } from './create.js';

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
    ['ink where auto is plain', { kind: 'ink', isTTY: false, env: { CI: '1', TERM: 'dumb' } }],
  ];

  it.each(drawn)('throws the named error for %s', (_choice, setup) => {
    expect(() => outputOf(setup)).toThrow(InkRendererMissingError);
  });

  it('prints plainly for plain on a real terminal', () => {
    expect(outputOf({ kind: 'plain' })).toBe('hello\n');
  });

  it('names the error, and says what to pass instead', () => {
    const error = new InkRendererMissingError();

    expect(error.name).toBe('InkRendererMissingError');
    expect(error.message).toContain('kind: \'plain\'');
  });
});
