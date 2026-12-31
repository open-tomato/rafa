/**
 * The translation reports: one generated `I18N.md` for each package that
 * holds a catalogue, saying how much of its output can be translated, and
 * the script that writes them.
 *
 * A package gets a report when it holds a catalogue, a file named
 * `messages*.<language>.ts`, whether or not it has an `output` folder. The
 * root's `I18N.md` covers `src/`, and `packages/<name>/I18N.md` covers that
 * package. A path under `addons/` belongs to none. The list is read from
 * the tree, never written down.
 *
 * What is counted in a file is `i18n-count.ts`'s to say. The files read are
 * the ones `listInfoLineFiles` (`info-lines.ts`) lists, so a new catalogue
 * is seen once it is staged. The info lines are the ratchet's stored
 * counts, so that script's `--write` runs before this one's.
 *
 * ## The shares
 *
 * A language's share is its keys over English's. A key English does not
 * hold is left out, since no message asks for it. A key is one per folder:
 * the catalogues of one folder are read as one, however each language
 * splits them, and two folders that spell the same key hold two.
 *
 * The package's share is `said / (said + infoLines + declared)`. Every
 * share is rounded down, so 100% always means all. With nothing to count,
 * the report says so in place of a percentage. The text names no date and
 * no commit, which would make it stale on each commit.
 *
 * Usage:
 *
 *   bun scripts/output/i18n-report.ts --write
 *
 * `--write` writes each report that is missing or stale. It removes an
 * `I18N.md` at the root or in a package's folder when that package holds
 * no catalogue. It changes nothing when every file matches the tree.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';

import { catalogueKeys, catalogueLanguage, countDeclared, countSaid, packageOf } from './i18n-count';
import {
  INFO_LINES_FILE,
  listInfoLineFiles,
  readStoredInfoLines,
  WRITE_COMMAND as WRITE_INFO_LINES_COMMAND,
} from './info-lines';

/** What one report is written from. */
export interface I18nInput {
  /** The number of English's keys each language holds, by language, English itself among them. */
  readonly languages: ReadonlyMap<string, number>;
  /** The number of keys English holds. */
  readonly keys: number;
  /** The calls that speak through the translator. */
  readonly said: number;
  /** The lines still printed as a plain string: the ratchet's stored counts. */
  readonly infoLines: number;
  /** The summaries and descriptions its command declarations spell. */
  readonly declared: number;
}

/** One report file that is not what the tree gives. */
export interface I18nReportChange {
  /** The file, repository-relative. */
  readonly file: string;
  /** Whether it is not there, holds another text, or belongs to a package with no catalogue. */
  readonly state: 'left-behind' | 'missing' | 'stale';
  /** The text it should hold, or null when it should not be there. */
  readonly text: string | null;
}

/** The name of a report, in the folder of the package it covers. */
export const I18N_REPORT_NAME = 'I18N.md';

/** The command that writes the reports. */
export const WRITE_COMMAND = 'bun scripts/output/i18n-report.ts --write';

/** The language the keys of every other one are read against. */
const SOURCE_LANGUAGE = 'en';

/** What a change's state means, as {@link i18nReportChangeLine} tells it. */
const STATE_WORDS: Readonly<Record<I18nReportChange['state'], string>> = {
  'left-behind': 'left behind, its package holds no catalogue',
  'missing': 'missing',
  'stale': 'stale, the tree gives another report',
};

/** A share as a whole percentage, rounded down, or null when there is nothing to share. */
function percentage(part: number, whole: number): string | null {
  return whole === 0
    ? null
    : `${Math.floor((part * 100) / whole)}%`;
}

/** The rows of the languages, English first and the rest by code. */
function languageRows({ keys, languages }: I18nInput): readonly string[] {
  const others = [...languages.keys()].filter((language) => language !== SOURCE_LANGUAGE).sort();
  return [SOURCE_LANGUAGE, ...others].map((language) => {
    const held = languages.get(language) ?? 0;
    return `| ${language} | ${held} of ${keys} | ${percentage(held, keys) ?? 'no English key yet'} |`;
  });
}

/**
 * Writes one package's report. See the module note for the two shares.
 *
 * @param input - The counts it is written from.
 * @returns The Markdown text, ending in one newline.
 */
export function i18nReport(input: I18nInput): string {
  const { declared, infoLines, said } = input;
  const share = percentage(said, said + infoLines + declared);
  return `${[
    '# Translation coverage',
    '',
    `Generated: run \`${WRITE_COMMAND}\` and do not edit it by hand.`,
    '',
    '## Languages',
    '',
    '| Language | Keys | Share |',
    '|---|---|---|',
    ...languageRows(input),
    '',
    '## Output that can be translated',
    '',
    '| Share | Said | Info lines | Declared |',
    '|---|---|---|---|',
    `| ${share ?? 'nothing to count yet'} | ${said} | ${infoLines} | ${declared} |`,
    '',
    'The share is said over the three counts together: said counts the calls that',
    'speak through the translator, info lines counts the lines still printed as a',
    'plain string, and declared counts the summaries and descriptions of commands,',
    'arguments and flags, which stay in English.',
  ].join('\n')}\n`;
}

/** The keys of the catalogues among `sources` in one language, each named with its folder. */
function keysIn(language: string, sources: ReadonlyMap<string, string>): ReadonlySet<string> {
  return new Set([...sources]
    .filter(([path]) => catalogueLanguage(path) === language)
    .flatMap(([path, text]) => catalogueKeys(path, text).map((key) => `${posix.dirname(path)}/${key}`)));
}

/** The number of English's keys that each language of the catalogues among `sources` holds. */
function countLanguages(sources: ReadonlyMap<string, string>): Pick<I18nInput, 'keys' | 'languages'> {
  const english = keysIn(SOURCE_LANGUAGE, sources);
  const languages = new Set([...sources.keys()].flatMap((path) => catalogueLanguage(path) ?? []));
  const heldBy = (language: string): number => [...keysIn(language, sources)].filter((key) => english.has(key)).length;
  return { keys: english.size, languages: new Map([...languages].map((language) => [language, heldBy(language)])) };
}

/** The sum of `countOf` over a package's files. */
function total(sources: ReadonlyMap<string, string>, countOf: (path: string, text: string) => number): number {
  return [...sources].reduce((sum, [path, text]) => sum + countOf(path, text), 0);
}

/**
 * Reads the tree into what each report is written from. See the module
 * note for which packages have one and which files are read.
 *
 * @param root - The repository's root folder.
 * @returns The input of each package that holds a catalogue, by the
 *   package's folder as `packageOf` names it, sorted.
 * @throws When `git ls-files` exits non-zero, when a catalogue exports no
 *   object of words, or when there are no stored info lines, which would
 *   otherwise read as a package that prints none.
 */
export function readI18nInputs(root: string): ReadonlyMap<string, I18nInput> {
  const stored = readStoredInfoLines(root);
  if (stored === null) {
    throw new Error(`${INFO_LINES_FILE} does not exist: run \`${WRITE_INFO_LINES_COMMAND} --first\``);
  }
  const paths = listInfoLineFiles(root);
  const folders = new Set(paths
    .filter((path) => catalogueLanguage(path) !== null)
    .flatMap((path) => packageOf(path) ?? []));
  const readPackage = (folder: string): I18nInput => {
    const sources = new Map(paths
      .filter((path) => packageOf(path) === folder)
      .map((path) => [path, readFileSync(join(root, path), 'utf8')]));
    const infoLines = Object.entries(stored)
      .filter(([path]) => packageOf(path) === folder)
      .reduce((sum, [, count]) => sum + count, 0);
    return { ...countLanguages(sources), declared: total(sources, countDeclared), infoLines, said: total(sources, countSaid) };
  };
  return new Map([...folders].sort().map((folder) => [folder, readPackage(folder)]));
}

/** The report files on disk, at the root and in each package's folder, repository-relative. */
function listReportFiles(root: string): readonly string[] {
  return [I18N_REPORT_NAME, `packages/*/${I18N_REPORT_NAME}`]
    .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: root })]);
}

/**
 * Compares the report files on disk with the ones the tree gives.
 *
 * @param root - The repository's root folder.
 * @returns Each file that is missing, stale or left behind, sorted by path.
 * @throws As {@link readI18nInputs} does.
 */
export function compareI18nReports(root: string): readonly I18nReportChange[] {
  const reports = new Map([...readI18nInputs(root)]
    .map(([folder, input]) => [posix.join(folder, I18N_REPORT_NAME), i18nReport(input)]));
  return [...new Set([...reports.keys(), ...listReportFiles(root)])]
    .sort()
    .flatMap((file): I18nReportChange[] => {
      const text = reports.get(file);
      if (text === undefined) {
        return [{ file, state: 'left-behind', text: null }];
      }
      const path = join(root, file);
      if (!existsSync(path)) {
        return [{ file, state: 'missing', text }];
      }
      return readFileSync(path, 'utf8') === text
        ? []
        : [{ file, state: 'stale', text }];
    });
}

/**
 * The line a change is told as: the file and what is wrong with it.
 *
 * @param change - The change.
 * @returns One line, with no newline.
 */
export function i18nReportChangeLine({ file, state }: I18nReportChange): string {
  return `${file}: ${STATE_WORDS[state]}`;
}

/**
 * The command. See the module note.
 *
 * @param args - The arguments after the script path.
 * @param root - The repository's root folder.
 * @param write - Where each line goes.
 * @returns The exit code: 0 when every file matches the tree, 1 when the arguments were refused.
 * @throws As {@link readI18nInputs} does, with no file changed.
 */
export function main(args: readonly string[], root: string, write: (line: string) => void): number {
  if (args.length !== 1 || args[0] !== '--write') {
    write(`Usage: ${WRITE_COMMAND}`);
    return 1;
  }
  const changes = compareI18nReports(root);
  if (changes.length === 0) {
    write(`Every ${I18N_REPORT_NAME} matches the tree already.`);
    return 0;
  }
  for (const { file, text } of changes) {
    if (text === null) {
      rmSync(join(root, file));
      write(`Removed ${file}: its package holds no catalogue.`);
    } else {
      writeFileSync(join(root, file), text);
      write(`Wrote ${file}.`);
    }
  }
  return 0;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2), resolve(import.meta.dir, '..', '..'), (line) => console.log(line)));
}
