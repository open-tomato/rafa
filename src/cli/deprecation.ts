/**
 * The deprecation reading of a routed line: the one stderr line a
 * deprecated command, alias or flag writes, and the line with each
 * deprecated flag replaced by the spelling it is deprecated for.
 *
 * Nothing here writes. The dispatcher (`dispatch.ts`) assembles the
 * context from the line read here and writes the lines, once the project
 * is resolved and ahead of the command.
 *
 * ## Deprecation lines
 *
 * A command reached through one of its aliases, or declaring
 * `deprecated`, writes one line to stderr before it runs, in either
 * mode: `rafa: "rafa start" is deprecated; use "rafa loop start"`. A
 * lasting alias writes none: the route carries no `alias` for it
 * (`route.ts`), so `rafa epics` runs `epic show` silently. The line has
 * ` since <version>` after `deprecated` and the declared `use` when the
 * command declares one. A help request names a command without running
 * it, and prints none.
 *
 * A flag declaring `deprecated` (`packages/rafa/src/core/command/command.ts`) is read
 * as its `use` when it is typed bare ahead of any `--`, spelled
 * `--<name>` or `-<name>`, or so for one of its aliases, which
 * `parseArgs` reads alike. The words of
 * `use` take the typed word's place in the line the context is assembled
 * from, so `rafa effort report --json` runs in json mode, as
 * `rafa effort report --output=json` does, and the command's `argv` keeps
 * the words as typed. Such a flag writes one line to stderr before the
 * command runs, after the command's own and however often it is typed:
 *
 *   rafa: "rafa effort report --json" is deprecated; use "rafa effort report --output=json"
 */
import type { CommandRoute } from './route.js';
import type { RafaFlagSpec } from '@open-tomato/rafa/core/command';

/** The line a command's deprecation writes, or null when it has none; see the module note. */
export function deprecationLine(route: CommandRoute): string | null {
  const { command: { deprecated }, alias, label } = route;
  if (alias === null && deprecated === undefined) return null;
  const since = deprecated === undefined
    ? ''
    : ` since ${deprecated.since}`;
  return `rafa: "rafa ${alias ?? label}" is deprecated${since}; use "rafa ${deprecated?.use ?? label}"`;
}

/** A deprecated flag a line typed: the word as typed, and the spelling it is deprecated for. */
export interface DeprecatedFlagTyped {
  readonly typed: string;
  readonly use: string;
}

/** A command route's line as the context reads it, and the deprecated flags typed in it. */
export interface DeprecatedFlagReading {
  /** The line, each deprecated flag typed replaced by the words of its `use`. */
  readonly line: readonly string[];
  /** Each deprecated flag typed, once, in the order first typed. */
  readonly typed: readonly DeprecatedFlagTyped[];
}

/** Each spelling `parseArgs` reads a deprecated flag of `flags` by, mapped to the flag. */
function deprecatedSpellings(flags: readonly RafaFlagSpec[]): ReadonlyMap<string, RafaFlagSpec> {
  const spellings = new Map<string, RafaFlagSpec>();
  for (const flag of flags.filter((declared) => declared.deprecated !== undefined)) {
    for (const word of [flag.name, ...(flag.aliases ?? [])]) {
      spellings.set(`-${word}`, flag);
      spellings.set(`--${word}`, flag);
    }
  }
  return spellings;
}

/** A command route's line read for its deprecated flags; see the module note. */
export function readDeprecatedFlags(route: CommandRoute): DeprecatedFlagReading {
  const spellings = deprecatedSpellings(route.command.flags);
  const line: string[] = [];
  const typed = new Map<string, DeprecatedFlagTyped>();
  let flagsEnded = false;
  for (const word of route.line) {
    flagsEnded = flagsEnded || word === '--';
    const flag = flagsEnded
      ? undefined
      : spellings.get(word);
    if (flag?.deprecated === undefined) {
      line.push(word);
      continue;
    }
    line.push(...flag.deprecated.use.split(' '));
    if (!typed.has(flag.name)) typed.set(flag.name, { typed: word, use: flag.deprecated.use });
  }
  return { line, typed: [...typed.values()] };
}

/** The line a deprecated flag typed writes to stderr; see the module note. */
export function deprecatedFlagLine(route: CommandRoute, flag: DeprecatedFlagTyped): string {
  return `rafa: "rafa ${route.label} ${flag.typed}" is deprecated; use "rafa ${route.label} ${flag.use}"`;
}
