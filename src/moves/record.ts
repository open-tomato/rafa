/**
 * rafa's own record of moves, `rafa-moves.json` beside this file, read
 * once as {@link RAFA_MOVES}.
 *
 * The record holds every rename rafa has made of a name a project spells
 * in its own files: today the two folders `plan.dir` and `specs.dir`
 * default to. It is the one production file that spells their old names;
 * `src/tests/default-plan-dirs.sweep.test.ts` refuses them in every other,
 * this one included. A project keeps a record of its own in its config,
 * in the same format.
 *
 * The entries go through core's reader, `moveEntries`, which says what a
 * usable entry is. The config answers a bad entry of a project as a
 * problem; a bad entry here is a fault of rafa, so
 * {@link readRafaMoves} throws on any problem, naming all of them, and
 * no command runs on half a record.
 *
 * The JSON is imported, not read from disk, so `bun build` inlines it and
 * an installed rafa needs no file beside its bundle.
 */
import type { MoveEntry } from '@open-tomato/rafa/core/config';

import { normalize } from 'node:path';

import { moveEntries } from '@open-tomato/rafa/core/config';

import rafaMoves from './rafa-moves.json';

/** Where rafa's record is, from the root of this repository. */
export const RAFA_MOVES_FILE = 'src/moves/rafa-moves.json';

/**
 * The entries of `raw`, the content of {@link RAFA_MOVES_FILE}, in its
 * order. Throws naming every problem core's reader finds.
 */
export function readRafaMoves(raw: unknown): readonly MoveEntry[] {
  const { value, problems } = moveEntries(raw, { label: 'moves', key: 'moves' });
  if (value === undefined || problems.length > 0) {
    throw new Error(`rafa's record of moves, ${RAFA_MOVES_FILE}, cannot be used:\n${problems.join('\n')}`);
  }
  return value;
}

/** Every rename rafa has made; see the module note. */
export const RAFA_MOVES: readonly MoveEntry[] = readRafaMoves(rafaMoves);

/**
 * The old name of the path now called `current`: the one of the first
 * `path` entry of `moves` whose new name is `current`, both compared as
 * this platform spells them. Throws naming `current` when no entry has it.
 */
export function oldPathOf(current: string, moves: readonly MoveEntry[] = RAFA_MOVES): string {
  const move = moves.find((entry) => entry.kind === 'path' && normalize(entry.new) === normalize(current));
  if (move === undefined) {
    throw new Error(`no path entry of ${RAFA_MOVES_FILE} has the new name ${current}`);
  }
  return move.old;
}
