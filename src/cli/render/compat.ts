/**
 * The type test that holds core's `Line` and the renderer's together.
 *
 * Core (`packages/rafa/src/ports/message.ts`) and `@open-tomato/terminal`
 * (`packages/terminal/src/types.ts`) each declare a `Line`, because the
 * package imports nothing from rafa and core imports no renderer. The
 * adapter hands one over as the other with no conversion, so each has to be
 * assignable to the other. When one of them gains a mark, a tone or a
 * required field the other lacks, or changes a field's type, this file
 * stops `bun run check-types`.
 *
 * It does not see an optional field that one side alone gains: TypeScript
 * takes both directions of that as assignable.
 *
 * The file holds types alone and nothing imports it. The package's types
 * come from its `src/types.ts` by a relative path, never from its name,
 * whose types are in a `dist/` no install builds, and never from its
 * `src/index.ts`, which reaches `.tsx` files the root `tsc` refuses.
 */
import type { Line as TerminalLine } from '../../../packages/terminal/src/types.js';
import type { Line as CoreLine } from '@open-tomato/rafa/ports';

/** `From`, which has to be assignable to `To`: the type does not compile where it is not. */
type AssignableTo<To, From extends To> = From;

/** Core's line, as one the renderer draws. */
export type CoreLineAsTerminal = AssignableTo<TerminalLine, CoreLine>;

/** The renderer's line, as one core reads. */
export type TerminalLineAsCore = AssignableTo<CoreLine, TerminalLine>;
