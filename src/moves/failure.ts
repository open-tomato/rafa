/**
 * The message a check prints when it meets an old name: the one text all
 * of them share, so a rename reads the same wherever it is found.
 *
 * {@link oldNameMet} answers a typed message of up to four lines, in this
 * order:
 *
 *   1. the entry, old name to new name;
 *   2. the commit that made the move, left out when none is known;
 *   3. the one command or action that fixes it;
 *   4. the config line that turns the refusal into a warning. It reads the
 *      same in YAML and in TypeScript.
 *
 *     The path "docs/old" moved to "docs/new".
 *     Moved in commit 1f0c5be2a6d14f1b8f1f3e0b7f6f0c9d2a3b4c5d
 *     To fix it, run: git mv docs/old docs/new
 *     To be warned instead of stopped, set in the rafa config: dangerous: { movesWarnOnly: true }
 *
 * A check says it with `sayTo`, or takes the lines from `messageLines`
 * when it needs them as text. The summary is the first line alone; a
 * program reads the rest from the data.
 *
 * ## The fix
 *
 * It is the check's to pass, since only the check knows what it looked at.
 * Without one, a path is fixed by `git mv <old> <new>`, run in the root of
 * the project, with each path quoted for a shell. A path that opens with
 * `-` gets a `--` before it, or git would read it as an option. That
 * command renames what stands at the old path; it creates no parent folder
 * of the new one.
 *
 * Two entries get no command, and the line says what to rename: a config
 * key, and a path that holds a line break. A `Line` prints a line break as
 * a space, so the command would name another path.
 *
 * This module runs no git. The commit comes from `./move-commit.ts`.
 */
import type { MoveEntry, MoveKind } from '@open-tomato/rafa/core/config';
import type { Line, Message } from '@open-tomato/rafa/ports';

import { createTranslator, line, marked, plainLine } from '@open-tomato/rafa/core/output';
import { shellQuote } from '@open-tomato/rafa/utils/shell';

import { MESSAGES_EN } from './messages.en.js';

/** The config line that makes a refused old name a warning, in YAML and in TypeScript alike. */
const WARN_ONLY_SETTING = 'dangerous: { movesWarnOnly: true }';

/** What a `Line` cannot print as it is. */
const LINE_BREAK = /[\r\n]/;

const words = createTranslator(MESSAGES_EN);

/** What a check knows beyond the entry. */
export interface OldNameFacts {
  /** The commit that made the move, or null when none is known. */
  readonly commit: string | null;
  /** The command that fixes it, already quoted for a shell. Left out, the default of the module note. */
  readonly fixCommand?: string;
}

/** The message {@link oldNameMet} answers. `fix` is its fixing line. */
export type OldNameMessage = Message<'moves.old-name', {
  readonly old: string;
  readonly new: string;
  readonly kind: MoveKind;
  readonly commit: string | null;
  readonly fix: string;
}>;

/** The command that renames the old path of `move` to the new one. */
function renameCommand(move: MoveEntry): string {
  const paths = [move.old, move.new];
  const ending = paths.some((path) => path.startsWith('-'))
    ? ['--']
    : [];
  return ['git', 'mv', ...ending, ...paths.map(shellQuote)].join(' ');
}

/** The line naming the one command to run. */
function commandLine(command: string): Line {
  return line(words('old-name.fix-command', { command: marked('command', command) }));
}

/** The line that says how to fix it; see "The fix". */
function fixLine(move: MoveEntry, names: { readonly old: string; readonly new: string }, command?: string): Line {
  if (command !== undefined) return commandLine(command);
  if (move.kind === 'config-key') return line(words('old-name.fix-config-key', names));
  return LINE_BREAK.test(move.old + move.new)
    ? line(words('old-name.fix-path', names))
    : commandLine(renameCommand(move));
}

/** The message for a check that met the old name of `move`; see the module note. */
export function oldNameMet(move: MoveEntry, { commit, fixCommand }: OldNameFacts): OldNameMessage {
  // As JSON strings, so a line break or a quote in a name shows and the line stays one.
  const names = { old: JSON.stringify(move.old), new: JSON.stringify(move.new) };
  const entry = line(words(`old-name.${move.kind}`, names));
  const fix = fixLine(move, names, fixCommand);
  const made = commit === null
    ? []
    : [line(words('old-name.commit', { commit }))];
  return {
    name: 'moves.old-name',
    data: { old: move.old, new: move.new, kind: move.kind, commit, fix: plainLine(fix) },
    summary: plainLine(entry),
    text: () => [entry, ...made, fix, line(words('old-name.warn-only', { setting: WARN_ONLY_SETTING }))],
  };
}
