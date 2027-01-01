/**
 * The ratchet on `info(` lines: how many calls that print a plain string
 * each source file still holds, and the script that stores those counts.
 *
 * A module says what happened as a typed message, `sayTo(output, message)`.
 * The lines still printed as a string with `info` are counted per file and
 * stored in {@link INFO_LINES_FILE}, and the stored counts only go down.
 * `src/tests/info-lines.sweep.test.ts` compares them with the tree.
 *
 * What counts is a call whose callee is a property access named `info` and
 * whose receiver is not `console`: `out.info(…)`, `out?.info(…)` and
 * `activeOutput().info(…)`. The text is parsed with TypeScript, so a call
 * inside a comment or a string is none. A logger's `info` has the same
 * shape and is counted too.
 *
 * The files read are the code files `git ls-files` holds under
 * {@link INFO_LINE_ROOTS} that `classifyFile` (`scripts/survey/files.ts`)
 * answers `source` for, so a test, a fixture or a fake is left out. Each is
 * read as it stands in the working tree. A file git does not track yet is
 * not read: a new file is seen once it is staged.
 *
 * Usage:
 *
 *   bun scripts/output/info-lines.ts --write [--first]
 *
 * `--write` stores the counts of the tree, sorted by path. It stores
 * nothing and exits 1 when a file's count rose or a file with no entry
 * holds a call. A renamed file reads as a new one: its entry is moved to
 * the new path by hand. `--write --first` writes the first counts, and
 * exits 1 when the file exists.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import ts from 'typescript';

import { classifyFile } from '../survey/files';

/** The count of `info(` calls of each file that holds one, by repository-relative path. */
export type InfoLines = Readonly<Record<string, number>>;

/** One file whose live count is not the stored one. */
export interface InfoLinesChange {
  /** The file, repository-relative. */
  readonly file: string;
  /** The count stored for it, 0 when it has no entry. */
  readonly stored: number;
  /** The count the tree holds, 0 when it holds none or the file is gone. */
  readonly live: number;
}

/** The folders whose code files are read, relative to the root. */
export const INFO_LINE_ROOTS: readonly string[] = ['src', 'packages', 'addons/rafa-d2c', 'addons/atlas/rafa-atlas'];

/** The file the counts are stored in, relative to the root. */
export const INFO_LINES_FILE = 'src/tests/testdata/info-lines.json';

/** The command that stores a lower count. */
export const WRITE_COMMAND = 'bun scripts/output/info-lines.ts --write';

const CODE_EXTENSION = /\.(?:ts|tsx|mts|js|mjs)$/;

/** Whether a node is a call of `<receiver>.info` whose receiver is not `console`. */
function isInfoCall(node: ts.Node): boolean {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
    return false;
  }
  const { expression: receiver, name } = node.expression;
  return name.text === 'info' && !(ts.isIdentifier(receiver) && receiver.text === 'console');
}

/**
 * Counts the `info(` calls of one source text. See the module note for
 * what counts.
 *
 * @param file - The file's path; its extension picks the syntax it is parsed as.
 * @param text - Its source text.
 * @returns The number of calls.
 */
export function countInfoLines(file: string, text: string): number {
  const countIn = (node: ts.Node): number => {
    let count = isInfoCall(node)
      ? 1
      : 0;
    ts.forEachChild(node, (child) => {
      count += countIn(child);
    });
    return count;
  };
  return countIn(ts.createSourceFile(file, text, ts.ScriptTarget.Latest));
}

/**
 * Lists the files whose calls are counted: the tracked code files under
 * {@link INFO_LINE_ROOTS} that are neither a test nor test support. A
 * tracked file missing from the working tree is left out.
 *
 * @param root - The repository's root folder.
 * @returns The paths, repository-relative, sorted.
 * @throws When `git ls-files` exits non-zero.
 */
export function listInfoLineFiles(root: string): readonly string[] {
  const result = Bun.spawnSync(['git', 'ls-files', '-z', '--', ...INFO_LINE_ROOTS], {
    cwd: root,
    stderr: 'pipe',
    stdout: 'pipe',
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ls-files failed in ${root} (exit ${result.exitCode}): ${result.stderr.toString().trim()}`);
  }
  const paths = new Set(result.stdout.toString().split('\0'));
  return [...paths]
    .filter((path) => CODE_EXTENSION.test(path) && classifyFile(path) === 'source' && existsSync(join(root, path)))
    .sort();
}

/**
 * Counts the `info(` calls of every file {@link listInfoLineFiles} lists.
 *
 * @param root - The repository's root folder.
 * @returns The counts, sorted by path; files with none are left out.
 * @throws When `git ls-files` exits non-zero.
 */
export function readInfoLines(root: string): InfoLines {
  const counts = listInfoLineFiles(root)
    .map((path): [string, number] => [path, countInfoLines(path, readFileSync(join(root, path), 'utf8'))]);
  return Object.fromEntries(counts.filter(([, count]) => count > 0));
}

/**
 * Reads the stored counts.
 *
 * @param root - The repository's root folder.
 * @returns The counts of {@link INFO_LINES_FILE}, or null when there is no such file.
 * @throws When the file is not a JSON object of whole numbers above 0.
 */
export function readStoredInfoLines(root: string): InfoLines | null {
  const path = join(root, INFO_LINES_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    throw new Error(`${INFO_LINES_FILE} must hold one JSON object of counts by path`);
  }
  for (const [file, count] of Object.entries(stored)) {
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`${INFO_LINES_FILE}: the count of ${file} must be a whole number above 0`);
    }
  }
  return stored as InfoLines;
}

/**
 * Compares stored counts with live ones.
 *
 * @param stored - The stored counts.
 * @param live - The counts of the tree.
 * @returns Each file whose two counts differ, sorted by path.
 */
export function compareInfoLines(stored: InfoLines, live: InfoLines): readonly InfoLinesChange[] {
  return [...new Set([...Object.keys(stored), ...Object.keys(live)])]
    .sort()
    .map((file) => ({ file, live: live[file] ?? 0, stored: stored[file] ?? 0 }))
    .filter((change) => change.live !== change.stored);
}

/**
 * The line a change is told as: the file, both counts and what they mean.
 *
 * @param change - The change.
 * @returns One line, with no newline.
 */
export function infoLinesChangeLine(change: InfoLinesChange): string {
  const { file, live, stored } = change;
  if (stored === 0) {
    return `${file}: ${live} live, none stored (a new file, or one that held none)`;
  }
  return live > stored
    ? `${file}: ${live} live, ${stored} stored (the count rose)`
    : `${file}: ${live} live, ${stored} stored (the count fell)`;
}

/** Writes the counts, sorted by path as {@link readInfoLines} answers them, and says so. */
function store(root: string, live: InfoLines, write: (line: string) => void): number {
  const path = join(root, INFO_LINES_FILE);
  const counts = Object.values(live);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(live, null, 2)}\n`);
  write(`Wrote ${INFO_LINES_FILE}: ${counts.reduce((sum, count) => sum + count, 0)} info( calls in ${counts.length} files.`);
  return 0;
}

/**
 * The command. See the module note.
 *
 * @param args - The arguments after the script path.
 * @param root - The repository's root folder.
 * @param write - Where each line goes.
 * @returns The exit code: 0 when the counts were stored, 1 when they were refused.
 */
export function main(args: readonly string[], root: string, write: (line: string) => void): number {
  const isFirst = args.includes('--first');
  if (!args.includes('--write') || args.some((arg) => arg !== '--write' && arg !== '--first')) {
    write(`Usage: ${WRITE_COMMAND} [--first]`);
    return 1;
  }
  const stored = readStoredInfoLines(root);
  if (isFirst && stored !== null) {
    write(`${INFO_LINES_FILE} exists, so --first is refused: run \`${WRITE_COMMAND}\`.`);
    return 1;
  }
  if (!isFirst && stored === null) {
    write(`${INFO_LINES_FILE} does not exist: run \`${WRITE_COMMAND} --first\`.`);
    return 1;
  }
  const live = readInfoLines(root);
  const risen = stored === null
    ? []
    : compareInfoLines(stored, live).filter((change) => change.live > change.stored);
  if (risen.length === 0) {
    return store(root, live, write);
  }
  write(`Refused, ${INFO_LINES_FILE} is unchanged. The stored counts only go down:`);
  risen.forEach((change) => write(`  ${infoLinesChangeLine(change)}`));
  write('Say a new line as a typed message with sayTo. For a renamed file, move its entry to the new path by hand.');
  return 1;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2), resolve(import.meta.dir, '..', '..'), (line) => console.log(line)));
}
