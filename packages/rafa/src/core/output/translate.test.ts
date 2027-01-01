/**
 * Tests for `translate.ts`: what a filled pattern holds, which language it
 * is read in, and what the types of a translator refuse.
 *
 * French is the second language here because its plural rule is not
 * English's: it reads 0 as `one`. A count of 0 therefore tells a pattern
 * read by the wrong language's rule from one read by its own, where 1 and
 * 2 would agree either way.
 *
 * Bun runs a test without checking its types, so the claims about types
 * are compiled as probes with the TypeScript compiler API, under the
 * options the root tsconfig gives `check-types`, as
 * `src/tests/core-coupled/ports/index.test.ts` does. The probes are written
 * to a temporary directory outside the repository and import the module by
 * absolute path. One probe holds calls the types allow and compiles clean,
 * and every other changes one thing and is held to exactly one diagnostic,
 * its code and a message naming the change.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import ts from 'typescript';

import { issueRef, line, marked, plainLine } from './line.js';
import { createTranslator, outputLanguage, runWithOutputLanguage } from './translate.js';

const ENGLISH = {
  'done': 'All done.',
  'merged': 'Merged {pull} into {base}',
  'issues': { one: '{count} issue', other: '{count} issues' },
  'problems': { one: '{count} problem', other: '{count} problems' },
} as const;

const translate = createTranslator(ENGLISH, {
  fr: {
    done: 'Terminé.',
    merged: '{base} a reçu {pull}',
    problems: { one: '{count} problème', other: '{count} problèmes' },
  },
});

describe('a filled pattern', () => {
  it('keeps a marked slot as a marked part, and leaves the words around it plain', () => {
    const parts = translate('merged', { pull: issueRef(13, 'pr'), base: marked('branch', 'main') });

    expect(parts).toEqual([
      { text: 'Merged ' },
      { text: '#13', mark: 'issue', tone: 'pr' },
      { text: ' into ' },
      { text: 'main', mark: 'branch' },
    ]);
    expect(plainLine(line(parts))).toBe('Merged #13 into main');
  });

  it('prints a slot value that spells a slot as it is', () => {
    const parts = translate('merged', { pull: '{base}', base: 'main' });

    expect(plainLine(line(parts))).toBe('Merged {base} into main');
  });

  it('takes no slots for a pattern without any', () => {
    expect(translate('done')).toEqual([{ text: 'All done.' }]);
  });

  it('fills a slot the pattern spells twice, both times', () => {
    const twice = createTranslator({ renamed: '{name} was {name}' });

    expect(plainLine(line(twice('renamed', { name: 'a' })))).toBe('a was a');
  });

  it('prints a slot only the other language names as its pattern spells it', () => {
    const uneven = createTranslator({ done: 'Done.' }, { es: { done: 'Hecho por {name}.' } });

    const parts = runWithOutputLanguage('es', () => uneven('done'));

    expect(plainLine(line(parts))).toBe('Hecho por {name}.');
  });

  it.each([
    [0, '0 issues'],
    [1, '1 issue'],
    [2, '2 issues'],
  ])('reads a count of %i as "%s"', (count, expected) => {
    expect(plainLine(line(translate('issues', { count })))).toBe(expected);
  });
});

describe('the output language', () => {
  it('is en when none is set', () => {
    expect(outputLanguage()).toBe('en');
  });

  it('is the one set inside its scope, and en again after it', () => {
    const inside = runWithOutputLanguage('fr', () => outputLanguage());

    expect(inside).toBe('fr');
    expect(outputLanguage()).toBe('en');
  });

  it('is each scope\'s own when two overlap', async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();

    // Each scope reads while the other is open or just ended, never alone.
    const french = runWithOutputLanguage('fr', async () => {
      await first.promise;
      const read = [outputLanguage(), plainLine(line(translate('done')))];
      second.resolve();
      return read;
    });
    const english = runWithOutputLanguage('en', async () => {
      first.resolve();
      await second.promise;
      return [outputLanguage(), plainLine(line(translate('done')))];
    });

    expect(await Promise.all([french, english])).toEqual([['fr', 'Terminé.'], ['en', 'All done.']]);
  });
});

describe('a translator in a chosen language', () => {
  it('reads that language\'s pattern, with its slots in the order it spells them', () => {
    const parts = runWithOutputLanguage('fr', () => translate('merged', { pull: issueRef(13, 'pr'), base: 'main' }));

    expect(plainLine(line(parts))).toBe('main a reçu #13');
  });

  it.each([
    [0, '0 problème'],
    [1, '1 problème'],
    [2, '2 problèmes'],
  ])('picks its form by that language\'s rule, a count of %i reading "%s"', (count, expected) => {
    const parts = runWithOutputLanguage('fr', () => translate('problems', { count }));

    expect(plainLine(line(parts))).toBe(expected);
  });

  it.each([
    [0, '0 issues'],
    [1, '1 issue'],
    [2, '2 issues'],
  ])('reads a key it lacks from English by English\'s rule, a count of %i reading "%s"', (count, expected) => {
    const parts = runWithOutputLanguage('fr', () => translate('issues', { count }));

    expect(plainLine(line(parts))).toBe(expected);
  });

  it('reads English for a language no catalogue holds', () => {
    const parts = runWithOutputLanguage('xx', () => translate('done'));

    expect(parts).toEqual([{ text: 'All done.' }]);
  });
});

/** The repository root, whose tsconfig the probes compile under. */
const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

/** The module under test, as a probe imports it. */
const MODULE = JSON.stringify(fileURLToPath(new URL('./translate.js', import.meta.url)));

/** A probe's source: a translator over a small catalogue, then the lines given. */
function probeSource(...lines: string[]): string {
  return [
    `import { createTranslator } from ${MODULE};`,
    'const translate = createTranslator({',
    '  "done": "All done.",',
    '  "merged": "Merged {pull} into {base}",',
    '  "issues": { one: "{count} issue in {repo}", other: "{count} issues in {repo}" },',
    '});',
    ...lines,
    '',
  ].join('\n');
}

/** The probe of calls the types allow. */
const ALLOWED = {
  file: 'allowed.ts',
  source: probeSource(
    'translate("done");',
    'translate("merged", { pull: { text: "#13", mark: "issue", tone: "pr" }, base: "main" });',
    'translate("issues", { count: 2, repo: "rafa" });',
  ),
};

/** One probe changing one thing: the call it makes, and the one diagnostic it draws. */
const REFUSALS = [
  {
    title: 'a key the catalogue lacks',
    file: 'missing-key.ts',
    source: probeSource('translate("closed", { pull: "#13", base: "main" });'),
    code: 2345,
    names: '\'"closed"\' is not assignable',
  },
  {
    // The compiler counts the arguments before it reads the key, so this is
    // refused for its count, the catalogue holding patterns with slots.
    title: 'a key the catalogue lacks, with no slots',
    file: 'missing-key-no-slots.ts',
    source: probeSource('translate("closed");'),
    code: 2554,
    names: 'Expected 2 arguments',
  },
  {
    title: 'a call that leaves one slot out',
    file: 'missing-slot.ts',
    source: probeSource('translate("merged", { pull: "#13" });'),
    code: 2345,
    names: 'Property \'base\' is missing',
  },
  {
    title: 'a call that hands in no slots at all',
    file: 'no-slots.ts',
    source: probeSource('translate("merged");'),
    code: 2554,
    names: 'Expected 2 arguments',
  },
  {
    title: 'a pattern with two forms and no count',
    file: 'missing-count.ts',
    source: probeSource('translate("issues", { repo: "rafa" });'),
    code: 2345,
    names: 'Property \'count\' is missing',
  },
] as const;

/** One diagnostic of one probe. */
interface Reading {
  readonly code: number;
  readonly message: string;
}

describe('a translator\'s types, compiled', () => {
  let tempDir = '';
  let readings: Readonly<Record<string, readonly Reading[]>> = {};

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'rafa-translate-'));
    const probes = [ALLOWED, ...REFUSALS];
    for (const { file, source } of probes) writeFileSync(join(tempDir, file), source);

    const configPath = join(REPO_ROOT, 'tsconfig.json');
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, REPO_ROOT, undefined, configPath);
    const program = ts.createProgram({
      rootNames: probes.map(({ file }) => join(tempDir, file)),
      options: parsed.options,
    });

    readings = Object.fromEntries(probes.map(({ file }) => {
      const source = program.getSourceFile(join(tempDir, file));
      if (source === undefined) throw new Error(`the probe ${file} is not in the compile`);
      const found = ts.getPreEmitDiagnostics(program, source).map((diagnostic) => ({
        code: diagnostic.code,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      }));
      return [file, found];
    }));
  }, 30_000);

  afterAll(() => {
    if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
  });

  it('allow a call with each slot its pattern names, and none for a pattern without any', () => {
    expect(readings[ALLOWED.file]).toEqual([]);
  });

  it.each(REFUSALS)('refuse $title with one diagnostic naming it', ({ file, code, names }) => {
    const found = readings[file] ?? [];

    expect(found.map((reading) => reading.code)).toEqual([code]);
    expect(found[0]?.message).toContain(names);
  });
});
