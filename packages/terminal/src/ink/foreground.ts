/**
 * Whether the program is the one its terminal listens to. A shell starts a
 * program with `&` in the background, where the terminal's keys go to
 * another one. Setting how the terminal behaves from there stops the program.
 */
import { readFileSync } from 'node:fs';

/** Two process groups, by their numbers. */
export interface Groups {
  /** The one the program is in. */
  readonly own: number;
  /** The one that has the terminal, below 1 for a program with no terminal of its own. */
  readonly foreground: number;
}

/** What Linux says about the program that reads it. */
const STATUS_FILE = '/proc/self/stat';

function groupsOf(own: string | undefined, foreground: string | undefined): Groups | null {
  const groups = { own: Number(own), foreground: Number(foreground) };
  return own && foreground && Number.isInteger(groups.own) && Number.isInteger(groups.foreground)
    ? groups
    : null;
}

/**
 * Reads the groups off Linux's own table, which takes no time to speak of.
 *
 * @param file - The table. Left out, it is the program's own.
 * @returns The groups, or `null` where there is no such table, as on macOS.
 */
export function groupsFromStatus(file: string = STATUS_FILE): Groups | null {
  try {
    const status = readFileSync(file, 'utf8');
    // The second field is the program's name in brackets, which may hold
    // blanks and brackets. After it: state, parent, own group, session,
    // terminal, foreground group.
    const [, , own, , , foreground] = status.slice(status.lastIndexOf(')') + 2).split(' ');
    return groupsOf(own, foreground);
  } catch {
    return null;
  }
}

/**
 * Asks `ps` for the groups, which takes some milliseconds and works on any Unix.
 *
 * @param command - The program to ask.
 * @returns The groups, or `null` when it cannot say.
 */
export function groupsFromPs(command: string = 'ps'): Groups | null {
  try {
    const { stdout } = Bun.spawnSync([command, '-o', 'pgid=', '-o', 'tpgid=', '-p', `${process.pid}`]);
    const [own, foreground] = stdout.toString().trim()
      .split(/\s+/);
    return groupsOf(own, foreground);
  } catch {
    return null;
  }
}

/**
 * Says whether the program is in the foreground of its terminal now.
 *
 * @returns `false` too when nothing can tell: a keyboard that is not held
 * costs a stray line, and a program that is stopped does nothing more.
 */
export function isForeground(): boolean {
  const groups = groupsFromStatus() ?? groupsFromPs();
  return groups !== null && groups.own === groups.foreground;
}
