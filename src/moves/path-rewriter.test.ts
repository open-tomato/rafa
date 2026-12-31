/**
 * Tests for the path rewriter (`path-rewriter.ts`): where the old path is
 * replaced, where it is left, and that a second run changes nothing.
 *
 * {@link rewritten} runs the rewriter twice and holds the second answer to
 * the first, so every case below is a second-run case too. Where a text is
 * left, the same text around a name that does move is the control: each
 * such case is read beside a plain `docs/old`, which the same call must
 * rewrite.
 */
import type { MoveEntry } from '@open-tomato/rafa/core/config';

import { describe, expect, it } from 'bun:test';

import { PATH_REWRITER } from './path-rewriter.js';

function moveOf(from: string, to: string): MoveEntry {
  return {
    old: from,
    new: to,
    kind: 'path',
    validFrom: '0.1.0',
    validTo: '0.2.0',
    owner: '@acme/docs',
    expires: '1.0.0',
    stage: null,
  };
}

const MOVE = moveOf('docs/old', 'docs/new');

/** `text` rewritten for `move`, once a second run has been seen to change nothing. */
function rewritten(text: string, move: MoveEntry = MOVE): string {
  const once = PATH_REWRITER.rewrite(text, move);
  expect(PATH_REWRITER.rewrite(once, move)).toBe(once);
  return once;
}

describe('the old path', () => {
  it.each([
    ['alone', 'docs/old', 'docs/new'],
    ['in quotes', 'dir: "docs/old"', 'dir: "docs/new"'],
    ['in backticks, before a possessive', '`docs/old`\'s pages', '`docs/new`\'s pages'],
    ['in brackets, before an anchor', '[page](docs/old#top)', '[page](docs/new#top)'],
    ['before a line number', 'docs/old:12', 'docs/new:12'],
    ['at the end of a sentence', 'Read docs/old.', 'Read docs/new.'],
    ['before an ellipsis', 'docs/old... and', 'docs/new... and'],
    ['at the start of a line', 'a\ndocs/old\nb', 'a\ndocs/new\nb'],
  ])('is replaced where it stands whole: %s', (_, text, answer) => {
    expect(rewritten(text)).toBe(answer);
  });

  it.each([
    ['a file in it', 'docs/old/a.md', 'docs/new/a.md'],
    ['a deeper one', 'docs/old/a/b.md', 'docs/new/a/b.md'],
    ['a closing slash', 'docs/old/', 'docs/new/'],
    ['a glob', '!docs/old/**/*.md', '!docs/new/**/*.md'],
    ['a folder of its own name', 'docs/old/docs/old', 'docs/new/docs/old'],
  ])('is replaced as the leading folders of a longer path: %s', (_, text, answer) => {
    expect(rewritten(text)).toBe(answer);
  });

  it('is replaced every time it is named', () => {
    expect(rewritten('docs/old docs/old,docs/old/a')).toBe('docs/new docs/new,docs/new/a');
  });

  it('is replaced after a leading ./, which stays', () => {
    expect(rewritten('./docs/old/a.md')).toBe('./docs/new/a.md');
    expect(rewritten('from "././docs/old"')).toBe('from "././docs/new"');
  });

  it('is replaced for an entry written with a leading ./ and a closing slash', () => {
    const move = moveOf('./docs/old/', './docs/new/');

    expect(rewritten('docs/old ./docs/old/a.md docs/old/', move)).toBe('docs/new ./docs/new/a.md docs/new/');
  });
});

describe('what is left', () => {
  it.each([
    ['a longer last folder', 'docs/old-2/a.md'],
    ['a longer word', 'docs/older'],
    ['a letter outside ASCII', 'docs/oldé'],
    ['an extension', 'docs/old.md'],
    ['a glob of extensions', 'docs/old.*'],
    ['a glob of names', 'docs/old*'],
    ['braces that build a name', 'docs/old{,-2}'],
    ['a variable after it', 'docs/old${suffix}'],
    ['a variable before it', '${prefix}docs/old'],
    ['a longer first folder', 'my-docs/old'],
    ['a dot before it', '.docs/old'],
    ['another case', 'Docs/Old'],
  ])('is a longer or another name: %s', (_, text) => {
    expect(rewritten(`${text} docs/old`)).toBe(`${text} docs/new`);
  });

  it.each([
    ['under another folder', 'app/docs/old/a.md'],
    ['under another folder, through ./', 'app/./docs/old'],
    ['under a folder with a dot at its end', 'app./docs/old'],
    ['under the parent folder', '../docs/old'],
    ['at the root of the disk', '/docs/old'],
    ['in an address', 'https://example.com/docs/old'],
    ['under a Windows folder', 'app\\docs/old'],
  ])('is the same name nested somewhere else: %s', (_, text) => {
    expect(rewritten(`${text} docs/old`)).toBe(`${text} docs/new`);
  });

  it('is text already at the new path', () => {
    expect(rewritten('docs/new docs/new/a.md docs/old')).toBe('docs/new docs/new/a.md docs/new');
  });
});

describe('a new path that shares its folders with the old one', () => {
  it('starts with it: the new path is left, and what is beside it moves', () => {
    const move = moveOf('docs', 'docs/guide');

    expect(rewritten('docs docs/a.md ./docs/a.md', move)).toBe('docs/guide docs/guide/a.md ./docs/guide/a.md');
    expect(rewritten('docs/guide docs/guide/a.md ./docs/guide', move)).toBe('docs/guide docs/guide/a.md ./docs/guide');
    expect(rewritten('docs/guide-2 docs/guide.md', move)).toBe('docs/guide/guide-2 docs/guide/guide.md');
  });

  it('starts or ends with it as a word, in a name with a space', () => {
    expect(rewritten('"docs/old" "docs/old files/a.md"', moveOf('docs/old', 'docs/old files')))
      .toBe('"docs/old files" "docs/old files/a.md"');
    expect(rewritten('"notes" "my notes/a.md"', moveOf('notes', 'my notes'))).toBe('"my notes" "my notes/a.md"');
  });

  it('ends with it: only the old path standing first moves', () => {
    expect(rewritten('old/a.md archive/old/a.md', moveOf('old', 'archive/old'))).toBe('archive/old/a.md archive/old/a.md');
  });

  it('is its parent folder: a path that would read as an old one again is left', () => {
    const move = moveOf('docs/old', 'docs');

    expect(rewritten('docs/old docs/old/a.md docs/a.md', move)).toBe('docs docs/a.md docs/a.md');
    expect(rewritten('docs/old/old/a.md docs/old/older.md', move)).toBe('docs/old/old/a.md docs/older.md');
  });
});

describe('a name with characters of a regular expression', () => {
  it('is matched as written and nothing else', () => {
    const move = moveOf('.a+b(c)[d]|e^f?{g}', 'plain');

    expect(rewritten('.a+b(c)[d]|e^f?{g}/x', move)).toBe('plain/x');
    expect(rewritten('xa+b(c)[d]|e^f?{g} e', move)).toBe('xa+b(c)[d]|e^f?{g} e');
    expect(rewritten('v1x2 v1.2', moveOf('v1.2', 'v2'))).toBe('v1x2 v2');
  });

  it('is written as given, a replacement pattern included', () => {
    expect(rewritten('docs/old/a.md', moveOf('docs/old', '$&/$1/$$'))).toBe('$&/$1/$$/a.md');
  });
});

describe('an entry it cannot rewrite', () => {
  it('throws on another kind, naming it', () => {
    expect(() => PATH_REWRITER.rewrite('docs/old', { ...MOVE, kind: 'config-key' })).toThrow(
      'the path rewriter was given the move of docs/old, which is of kind "config-key"',
    );
  });

  it.each([['./', 'app'], ['app', '.']])('throws on a move of %s to %s, one of them the root', (from, to) => {
    expect(() => PATH_REWRITER.rewrite('app/a.md', moveOf(from, to))).toThrow('one of them is the root of the project');
  });
});
