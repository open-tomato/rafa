import type { I18nInput } from './i18n-report';

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { git, plant } from '../survey/test-index-scratch';

import {
  compareI18nReports,
  i18nReport,
  i18nReportChangeLine,
  main,
  readI18nInputs,
} from './i18n-report';
import { INFO_LINES_FILE } from './info-lines';

const roots: string[] = [];

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { force: true, recursive: true }));
});

/** Plants a repository whose files are all staged, its stored info lines `{}` unless `files` holds them. */
function plantRepository(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'i18n-report-'));
  roots.push(root);
  git(root, ['init', '--quiet']);
  for (const [path, text] of Object.entries({ [INFO_LINES_FILE]: '{}', ...files })) {
    plant(root, path, text);
  }
  git(root, ['add', '-A']);
  return root;
}

/** A catalogue's text, spelling `keys`. */
function catalogue(...keys: string[]): string {
  return `export const MESSAGES = {\n${keys.map((key) => `  '${key}': 'words',\n`).join('')}} as const;\n`;
}

/** The files of a repository with two packages and a root that each hold a catalogue. */
const THREE_CATALOGUES: Readonly<Record<string, string>> = {
  'packages/one/src/output/messages.en.ts': catalogue('a', 'b'),
  'packages/two/src/output/messages.en.ts': catalogue('a'),
  'src/output/messages.en.ts': catalogue('a', 'b', 'c'),
};

/** Runs the command in-process and answers its exit code and lines. */
function run(root: string, ...args: string[]): { code: number; lines: string[] } {
  const lines: string[] = [];
  const code = main(args, root, (line) => lines.push(line));
  return { code, lines };
}

/** The lines of every change a repository holds. */
function changeLines(root: string): readonly string[] {
  return compareI18nReports(root).map(i18nReportChangeLine);
}

/** An input with one English key and nothing counted, but for `fields`. */
function input(fields: Partial<I18nInput>): I18nInput {
  return { declared: 0, infoLines: 0, keys: 1, languages: new Map([['en', 1]]), said: 0, ...fields };
}

/** The table rows of a report, without the two headings and their rules. */
function rows(report: string): readonly string[] {
  return report.split('\n').filter((line) => /^\| (?!Language|Share)/.test(line));
}

describe('i18nReport', () => {
  test('writes the whole report', () => {
    expect(i18nReport({ declared: 2, infoLines: 1, keys: 4, languages: new Map([['en', 4], ['es', 3]]), said: 3 })).toBe([
      '# Translation coverage',
      '',
      'Generated: run `bun scripts/output/i18n-report.ts --write` and do not edit it by hand.',
      '',
      '## Languages',
      '',
      '| Language | Keys | Share |',
      '|---|---|---|',
      '| en | 4 of 4 | 100% |',
      '| es | 3 of 4 | 75% |',
      '',
      '## Output that can be translated',
      '',
      '| Share | Said | Info lines | Declared |',
      '|---|---|---|---|',
      '| 50% | 3 | 1 | 2 |',
      '',
      'The share is said over the three counts together: said counts the calls that',
      'speak through the translator, info lines counts the lines still printed as a',
      'plain string, and declared counts the summaries and descriptions of commands,',
      'arguments and flags, which stay in English.',
      '',
    ].join('\n'));
  });

  test('reads English alone as 100%', () => {
    expect(rows(i18nReport(input({ keys: 4, languages: new Map([['en', 4]]) })))[0]).toBe('| en | 4 of 4 | 100% |');
  });

  test('reads a language with 3 of 4 keys as 75%', () => {
    const report = i18nReport(input({ keys: 4, languages: new Map([['en', 4], ['es', 3]]) }));

    expect(rows(report)[1]).toBe('| es | 3 of 4 | 75% |');
  });

  test('lists English first and the others by code, whatever order they come in', () => {
    const report = i18nReport(input({ languages: new Map([['fr', 1], ['de', 1], ['en', 1], ['es', 1]]) }));

    expect(rows(report).slice(0, 4)
      .map((row) => row.split(' ')[1])).toEqual(['en', 'de', 'es', 'fr']);
  });

  test.each([
    ['3 said beside 1 info line as 75%', { infoLines: 1, said: 3 }, '| 75% | 3 | 1 | 0 |'],
    ['3 said, 1 info line and 2 declared as 50%', { declared: 2, infoLines: 1, said: 3 }, '| 50% | 3 | 1 | 2 |'],
    ['3 said beside 1 declared as 75%', { declared: 1, said: 3 }, '| 75% | 3 | 0 | 1 |'],
    ['everything said as 100%', { said: 3 }, '| 100% | 3 | 0 | 0 |'],
    ['nothing said as 0%', { declared: 1 }, '| 0% | 0 | 0 | 1 |'],
    ['a share just short of all as 99%, rounded down', { infoLines: 1, said: 999 }, '| 99% | 999 | 1 | 0 |'],
    ['nothing to count in words', {}, '| nothing to count yet | 0 | 0 | 0 |'],
  ])('reads %s', (_name, fields, row) => {
    expect(rows(i18nReport(input(fields))).at(-1)).toBe(row);
  });

  test('rounds a language\'s share down, so one missing key is never 100%', () => {
    const report = i18nReport(input({ keys: 1000, languages: new Map([['en', 1000], ['es', 999]]) }));

    expect(rows(report)[1]).toBe('| es | 999 of 1000 | 99% |');
  });

  test('says in words that English holds no key', () => {
    const report = i18nReport(input({ keys: 0, languages: new Map([['es', 0]]) }));

    expect(rows(report).slice(0, 2)).toEqual(['| en | 0 of 0 | no English key yet |', '| es | 0 of 0 | no English key yet |']);
  });
});

describe('readI18nInputs', () => {
  test('reads one input per package that holds a catalogue, sorted', () => {
    expect([...readI18nInputs(plantRepository(THREE_CATALOGUES)).keys()]).toEqual(['.', 'packages/one', 'packages/two']);
  });

  test('sums each count over the package\'s own files', () => {
    const root = plantRepository({
      ...THREE_CATALOGUES,
      [INFO_LINES_FILE]: '{ "addons/x/src/a.ts": 7, "packages/one/src/a.ts": 2, "packages/one/src/b.ts": 3, "src/a.ts": 1 }',
      'packages/one/src/a.ts': 'sayTo(out, a);\nconst F: RafaFlagSpec = { description: \'a\' };\n',
      'packages/one/src/b.ts': 'sayTo(out, a);\nsayTo(out, b);\nconst S: SubjectSpec = { summary: \'a\' };\n',
      'packages/one/src/b.test.ts': 'sayTo(out, a);\n',
      'packages/two/src/a.ts': 'sayTo(out, a);\n',
    });

    const inputs = readI18nInputs(root);

    expect(inputs.get('packages/one')).toEqual({ declared: 2, infoLines: 5, keys: 2, languages: new Map([['en', 2]]), said: 3 });
    expect(inputs.get('packages/two')).toEqual({ declared: 0, infoLines: 0, keys: 1, languages: new Map([['en', 1]]), said: 1 });
    expect(inputs.get('.')).toEqual({ declared: 0, infoLines: 1, keys: 3, languages: new Map([['en', 3]]), said: 0 });
  });

  test('sums the keys of several catalogues, and a spread adds none', () => {
    const root = plantRepository({
      'packages/one/src/output/messages-setup.en.ts': catalogue('setup.a', 'setup.b'),
      'packages/one/src/output/messages-task.en.ts': catalogue('task.a'),
      'packages/one/src/output/messages.en.ts': 'export const MESSAGES = { ...SETUP, ...TASK, \'own\': \'words\' };\n',
    });

    expect(readI18nInputs(root).get('packages/one')?.keys).toBe(4);
  });

  test('counts a key two folders spell twice, and translates each on its own', () => {
    const root = plantRepository({
      'src/moves/messages.en.ts': catalogue('done'),
      'src/output/messages.en.ts': catalogue('done'),
      'src/output/messages.es.ts': catalogue('done'),
    });

    expect(readI18nInputs(root).get('.')).toMatchObject({ keys: 2, languages: new Map([['en', 2], ['es', 1]]) });
  });

  test('reads a folder\'s catalogues as one, however a language splits them', () => {
    const root = plantRepository({
      'src/output/messages-task.en.ts': catalogue('task.a', 'task.b'),
      'src/output/messages.en.ts': catalogue('own'),
      'src/output/messages.es.ts': catalogue('own', 'task.a'),
    });

    expect(readI18nInputs(root).get('.')).toMatchObject({ keys: 3, languages: new Map([['en', 3], ['es', 2]]) });
  });

  test('leaves out a key English does not hold', () => {
    const root = plantRepository({
      'src/output/messages.en.ts': catalogue('a', 'b'),
      'src/output/messages.es.ts': catalogue('a', 'gone', 'old'),
    });

    expect(readI18nInputs(root).get('.')?.languages.get('es')).toBe(1);
  });

  test('refuses a tree with no stored info lines, naming the command that writes them', () => {
    const root = plantRepository(THREE_CATALOGUES);
    rmSync(join(root, INFO_LINES_FILE));

    expect(() => readI18nInputs(root)).toThrow('bun scripts/output/info-lines.ts --write --first');
  });
});

describe('compareI18nReports', () => {
  test('names each missing file', () => {
    expect(changeLines(plantRepository(THREE_CATALOGUES))).toEqual([
      'I18N.md: missing',
      'packages/one/I18N.md: missing',
      'packages/two/I18N.md: missing',
    ]);
  });

  test('names only the package whose catalogue gained a key', () => {
    const root = plantRepository(THREE_CATALOGUES);
    run(root, '--write');
    expect(changeLines(root)).toEqual([]);

    plant(root, 'packages/one/src/output/messages.en.ts', catalogue('a', 'b', 'added'));

    expect(changeLines(root)).toEqual(['packages/one/I18N.md: stale, the tree gives another report']);
  });

  test('names a file left behind by a package with no catalogue, at the root and in a folder', () => {
    const root = plantRepository({
      'I18N.md': 'old\n',
      'packages/none/I18N.md': 'old\n',
      'packages/none/src/output/index.ts': 'export {};\n',
      'packages/one/src/output/messages.en.ts': catalogue('a'),
    });

    expect(changeLines(root)).toEqual([
      'I18N.md: left behind, its package holds no catalogue',
      'packages/none/I18N.md: left behind, its package holds no catalogue',
      'packages/one/I18N.md: missing',
    ]);
  });
});

describe('--write', () => {
  test('writes each report beside its package, and a second run changes nothing', () => {
    const root = plantRepository(THREE_CATALOGUES);

    expect(run(root, '--write')).toEqual({
      code: 0,
      lines: ['Wrote I18N.md.', 'Wrote packages/one/I18N.md.', 'Wrote packages/two/I18N.md.'],
    });
    expect(readFileSync(join(root, 'packages/one/I18N.md'), 'utf8')).toContain('| en | 2 of 2 | 100% |');

    git(root, ['add', '-A']);
    expect(run(root, '--write')).toEqual({ code: 0, lines: ['Every I18N.md matches the tree already.'] });
    expect(git(root, ['diff', '--name-only'])).toBe('');
  });

  test('gives no file to a package with an output folder and no catalogue, nor to an addon with one', () => {
    const root = plantRepository({
      ...THREE_CATALOGUES,
      'addons/rafa-d2c/src/output/messages.en.ts': catalogue('a'),
      'packages/none/src/output/index.ts': 'export {};\n',
      'packages/none/src/output/messages.test.ts': 'export {};\n',
      'packages/none/src/output/messages.ts': 'export {};\n',
    });

    run(root, '--write');

    expect(git(root, ['ls-files', '--others']).trim()
      .split('\n')).toEqual(['I18N.md', 'packages/one/I18N.md', 'packages/two/I18N.md']);
  });

  test('rewrites a stale file and removes one left behind', () => {
    const root = plantRepository({
      'packages/none/I18N.md': 'old\n',
      'packages/one/I18N.md': 'old\n',
      'packages/one/src/output/messages.en.ts': catalogue('a'),
    });

    expect(run(root, '--write')).toEqual({
      code: 0,
      lines: ['Removed packages/none/I18N.md: its package holds no catalogue.', 'Wrote packages/one/I18N.md.'],
    });
    expect(existsSync(join(root, 'packages/none/I18N.md'))).toBe(false);
    expect(changeLines(root)).toEqual([]);
  });

  test('changes nothing when a catalogue cannot be read', () => {
    const root = plantRepository({ ...THREE_CATALOGUES, 'src/moves/messages.en.ts': 'export {};\n' });

    expect(() => run(root, '--write')).toThrow('src/moves/messages.en.ts');
    expect(git(root, ['ls-files', '--others'])).toBe('');
  });
});

describe('the arguments', () => {
  test.each([[[]], [['--wirte']], [['--write', '--first']]])('prints the usage and writes nothing for %j', (args) => {
    const root = plantRepository(THREE_CATALOGUES);

    expect(run(root, ...args)).toEqual({ code: 1, lines: ['Usage: bun scripts/output/i18n-report.ts --write'] });
    expect(git(root, ['ls-files', '--others'])).toBe('');
  });
});
