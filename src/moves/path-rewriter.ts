/**
 * The rewriter of `path` moves: the old path of a file or a folder,
 * replaced in any text by the new one.
 *
 * The text is prose, code or config, and nothing here parses it. A path is
 * found by the characters around it. For a move of `docs/old` to
 * `docs/new`:
 *
 * | Text | Answer | Why |
 * |---|---|---|
 * | `docs/old`, `"docs/old"`, `docs/old.` | rewritten | it stands whole; a closing full stop is the sentence's |
 * | `docs/old/a.md`, `docs/old/` | rewritten | it is the leading folders of a longer path |
 * | `./docs/old/a.md` | `./docs/new/a.md` | `./` names the same place, and is kept |
 * | `docs/old-2`, `docs/old.md`, `my-docs/old` | left | a longer name that contains it |
 * | `app/docs/old`, `../docs/old`, `/docs/old` | left | the same name somewhere else |
 *
 * Both names of the entry are read normalised, so an entry written `./name`
 * or `name/` moves `name`. Letters are compared exactly, case included.
 *
 * ## What counts as a longer name
 *
 * A letter or a digit of any script, and `_ - . @ $ % + ~ *`, are read as
 * more of the name they touch. So is a brace that builds one, as in
 * `docs/old{,-2}` and `${prefix}docs/old`. Where this could be read both
 * ways, such as `docs/old*`, the text is left: a name left behind can still
 * be found, and one rewritten by mistake cannot. A space ends a name, so in
 * `docs/old copy` the first word is rewritten.
 *
 * ## A second run changes nothing
 *
 * Text at the new path is left even where the old path is part of it. A
 * move of `docs` to `docs/guide` leaves `docs/guide/a.md`, and rewrites
 * `docs/a.md`.
 *
 * A move up is the reverse, `docs/old` to `docs`. There `docs/old/old/a.md`
 * is left as it is: rewritten, it would read `docs/old/a.md`, an old path
 * again, which a second run would move once more.
 *
 * One case is out of reach. When a name of the entry holds a space, the
 * words around a rewritten one can complete the old name again: a move of
 * `a b` to `b` makes `a b` of `a a b`.
 *
 * ## What it refuses
 *
 * It throws on an entry of another kind, and on one whose old or new name
 * is the root of the project, `.`: every path is under the root and none
 * spells it, so there is no name to find or to put in.
 */
import type { MoveRewriter } from './rewriter.js';
import type { MoveEntry } from '@open-tomato/rafa/core/config';

import { posix } from 'node:path';

/** What is read as more of a name on either side of it, for a `u` character class. */
const NAME_CHARS = '\\p{L}\\p{M}\\p{N}_@$%+~*\\-';

/** Where a path can start: after no name and no folder, but for a `./` of its own. */
const STARTS = `(?<=(?:^|[^${NAME_CHARS}.}/\\\\])(?:\\./)*)`;

/** Where a name ends: before no more of it, with dots read as the sentence's unless a name goes on after them. */
const ENDS = `(?![${NAME_CHARS}{]|\\.+[${NAME_CHARS}{/])`;

/** `text` as a pattern that matches it and nothing else. */
function literal(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
}

/** `path` as it is compared and written: normalised, with no closing `/`. */
export function plainPath(path: string): string {
  return posix.normalize(path).replace(/(?<=.)\/$/, '');
}

/** What finds the names to look at when `from` moved to `to`: the old path and, to be left, the new one. */
function namesOf(from: string, to: string): RegExp {
  const names = from.startsWith(`${to}/`)
    ? `${literal(from)}(?!${literal(from.slice(to.length))}${ENDS})`
    : `(?:${literal(to)}|${literal(from)})`;
  return new RegExp(`${STARTS}${names}${ENDS}`, 'gu');
}

/** `text` with the old path of `move` replaced by the new one; see the module note. */
function rewritePath(text: string, move: MoveEntry): string {
  if (move.kind !== 'path') {
    throw new Error(`the path rewriter was given the move of ${move.old}, which is of kind "${move.kind}"`);
  }
  const from = plainPath(move.old);
  const to = plainPath(move.new);
  if (from === '.' || to === '.') {
    throw new Error(`the move of ${move.old} to ${move.new} cannot be rewritten: one of them is the root of the project`);
  }
  return text.replace(namesOf(from, to), (name) => name === from
    ? to
    : name);
}

/** The rewriter of moves of kind `path`; see the module note. */
export const PATH_REWRITER: MoveRewriter = Object.freeze({ kind: 'path', rewrite: rewritePath });
