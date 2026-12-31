/**
 * The rewriter port, and the registry a caller finds a rewriter in.
 *
 * A {@link MoveRewriter} takes a text and one entry of a record of moves
 * and answers the text with the entry's old name replaced by its new one.
 * What a name looks like in a text depends on what was renamed, so there is
 * one rewriter per {@link MoveKind}. rafa has one for `path`
 * (`./path-rewriter.ts`) and none for `config-key`: a key is spelled one
 * way in YAML, another in TypeScript and a third in prose.
 *
 * A rewriter is a pure function of the two. It opens and writes no file,
 * and running it on its own answer changes nothing.
 *
 * ## The registry
 *
 * {@link createRewriterRegistry} answers an empty registry. The caller
 * fills it, and importing a module registers nothing:
 *
 *     const registry = createRewriterRegistry().register(PATH_REWRITER);
 *
 * A registry is a value. {@link RewriterRegistry.register} answers a new
 * one holding one more rewriter and leaves its own as it was, so what one
 * caller registers reaches no other.
 *
 * A kind has one rewriter: registering a second throws, since which of the
 * two rewrote a text would otherwise hang on the order they came in.
 * Asking for a kind that has none is no fault. It is answered with a
 * sentence naming the kind, for the caller to print beside the move it
 * could not rewrite.
 */
import type { MoveEntry, MoveKind } from '@open-tomato/rafa/core/config';

/** Rewrites texts for the moves of one kind; see the module note. */
export interface MoveRewriter {
  /** The kind of move it rewrites. */
  readonly kind: MoveKind;
  /** `text` with the old name of `move` replaced by the new one. Throws on a move it cannot rewrite. */
  readonly rewrite: (text: string, move: MoveEntry) => string;
}

/** What asking for the rewriter of a kind answers: the rewriter, or why there is none. */
export type RewriterReading =
  | { readonly rewriter: MoveRewriter; readonly problem: null }
  | { readonly rewriter: null; readonly problem: string };

/** The rewriters of one caller, by the kind each rewrites; see "The registry". */
export interface RewriterRegistry {
  /** A new registry holding `rewriter` too. Throws naming the kind when it already has one. */
  readonly register: (rewriter: MoveRewriter) => RewriterRegistry;
  /** The rewriter of `kind`, or a sentence naming the kind when it has none. */
  readonly rewriterFor: (kind: MoveKind) => RewriterReading;
}

/** The registry holding `held`. */
function registryOf(held: ReadonlyMap<MoveKind, MoveRewriter>): RewriterRegistry {
  return Object.freeze({
    register: (rewriter: MoveRewriter): RewriterRegistry => {
      if (held.has(rewriter.kind)) {
        throw new Error(`a rewriter for moves of kind "${rewriter.kind}" is already registered`);
      }
      return registryOf(new Map([...held, [rewriter.kind, rewriter]]));
    },
    rewriterFor: (kind: MoveKind): RewriterReading => {
      const rewriter = held.get(kind);
      return rewriter === undefined
        ? { rewriter: null, problem: `no rewriter is registered for moves of kind "${kind}"` }
        : { rewriter, problem: null };
    },
  });
}

/** A registry with no rewriter in it. */
export function createRewriterRegistry(): RewriterRegistry {
  return registryOf(new Map());
}
