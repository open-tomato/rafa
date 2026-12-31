/**
 * Tests for the rewriter registry (`rewriter.ts`): what a kind with a
 * rewriter and one without are answered, that a second rewriter of a kind
 * is refused, and that a registry is never changed in place.
 */
import type { MoveRewriter } from './rewriter.js';

import { describe, expect, it } from 'bun:test';

import { PATH_REWRITER } from './path-rewriter.js';
import { createRewriterRegistry } from './rewriter.js';

/** A rewriter of config keys, which rafa has none of. */
const KEYS: MoveRewriter = { kind: 'config-key', rewrite: (text, move) => text.replaceAll(move.old, move.new) };

describe('asking for the rewriter of a kind', () => {
  it('answers the one registered for it', () => {
    const registry = createRewriterRegistry().register(PATH_REWRITER)
      .register(KEYS);

    expect(registry.rewriterFor('path')).toEqual({ rewriter: PATH_REWRITER, problem: null });
    expect(registry.rewriterFor('config-key')).toEqual({ rewriter: KEYS, problem: null });
  });

  it('names a kind that has none', () => {
    const registry = createRewriterRegistry().register(PATH_REWRITER);

    expect(registry.rewriterFor('config-key')).toEqual({
      rewriter: null,
      problem: 'no rewriter is registered for moves of kind "config-key"',
    });
  });

  it('finds none in a registry nobody filled, though the path rewriter is imported', () => {
    expect(createRewriterRegistry().rewriterFor('path')).toEqual({
      rewriter: null,
      problem: 'no rewriter is registered for moves of kind "path"',
    });
  });
});

describe('registering a rewriter', () => {
  it('refuses a second one for a kind, naming the kind, and keeps the first', () => {
    const registry = createRewriterRegistry().register(PATH_REWRITER);

    expect(() => registry.register({ kind: 'path', rewrite: (text) => text })).toThrow(
      'a rewriter for moves of kind "path" is already registered',
    );
    expect(registry.rewriterFor('path').rewriter).toBe(PATH_REWRITER);
  });

  it('answers a new registry and leaves the one it was called on as it was', () => {
    const empty = createRewriterRegistry();
    const filled = empty.register(KEYS);

    expect(filled.rewriterFor('config-key').rewriter).toBe(KEYS);
    expect(empty.rewriterFor('config-key').rewriter).toBeNull();
  });
});
