/**
 * Tests that the help renderer (`src/cli/help.ts`) spells none of its own
 * words: the headings and the fixed sentences are in
 * `src/output/messages.en.ts` under `help.` keys, and the renderer's source,
 * read as parsed syntax, holds none of them as a literal.
 *
 * Every rendered text is held to its bytes by `help.test.ts`, so a word
 * read from the catalogue and printed wrong is red there. The control here
 * is the same reading over a source that spells a heading, a sentence and
 * a filled pattern, which names all three.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'bun:test';
import ts from 'typescript';

import { MESSAGES_EN } from '../output/messages.en.js';

import { HELP_TAGLINE, SPENDS_LEGEND } from './help.js';

/** The renderer's source file. */
const HELP_SOURCE = fileURLToPath(new URL('./help.ts', import.meta.url));

/** What the key of a block's heading opens with. */
const HEADING_KEY = 'help.heading.';

/** The words between a pattern's slots, without the space around them. */
function piecesOf(pattern: string): string[] {
  return pattern.split(/\{\w+\}/).map((piece) => piece.trim())
    .filter((piece) => /[a-z]/i.test(piece));
}

/** Every fixed text of help: each pattern's pieces, a heading as it is spelled. */
const HELP_WORDS: readonly string[] = Object.entries(MESSAGES_EN)
  .filter(([key]) => key.startsWith('help.'))
  .flatMap(([, pattern]) => piecesOf(pattern));

/** The text of each string literal and template piece in `source`, comments left out. */
function literalsOf(source: string): string[] {
  const file = ts.createSourceFile('help.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The fixed texts of help a literal of `source` spells, a colon after one read as part of the heading. */
function spelledIn(source: string): string[] {
  const literals = new Set(literalsOf(source).map((text) => text.trim().replace(/:$/, '')));
  return HELP_WORDS.filter((word) => literals.has(word));
}

describe('the words of help', () => {
  it('are in the catalogue, the fourteen headings among them', () => {
    const headings = Object.entries(MESSAGES_EN).filter(([key]) => key.startsWith(HEADING_KEY));

    expect(headings.map(([, pattern]) => pattern).sort()).toEqual([
      'Actions',
      'Arguments',
      'Commands',
      'Deprecated',
      'Description',
      'Examples',
      'Flags',
      'Global flags',
      'Outputs',
      'Quick start',
      'See also',
      'Spends',
      'Subjects',
      'Usage',
    ]);
  });

  it('are spelled by no literal of src/cli/help.ts', () => {
    expect(spelledIn(readFileSync(HELP_SOURCE, 'utf8'))).toEqual([]);
  });

  it('are found in a source that spells a heading, a sentence and a filled pattern', () => {
    const planted = [
      '// \'See also\' in a comment is no literal.',
      'block(\'Quick start\', []);',
      'const heading = `Usage:`;',
      'const row = \'actions for a subject\';',
      'const fallback = `default ${value}`;',
    ].join('\n');

    expect(spelledIn(planted).sort()).toEqual(['Quick start', 'Usage', 'actions for a subject', 'default']);
  });
});

describe('the exported English words', () => {
  it('are the catalogue\'s', () => {
    expect(HELP_TAGLINE).toBe(MESSAGES_EN['help.tagline']);
    expect(SPENDS_LEGEND).toBe(`🪙  ${MESSAGES_EN['help.spends-legend']}`);
  });
});
