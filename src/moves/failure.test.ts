/**
 * Tests for the shared failure message (`failure.ts`), each over the whole
 * text a person reads. The quoted command is also run through a real
 * shell, which is what the quoting is for.
 */
import type { OldNameFacts } from './failure.js';
import type { MoveEntry } from '@open-tomato/rafa/core/config';

import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'bun:test';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';

import { oldNameMet } from './failure.js';

const COMMIT = '1f0c5be2a6d14f1b8f1f3e0b7f6f0c9d2a3b4c5d';

const WARN_ONLY = 'To be warned instead of stopped, set in the rafa config: dangerous: { movesWarnOnly: true }';

function moveOf(from: string, to: string, kind: MoveEntry['kind'] = 'path'): MoveEntry {
  return {
    old: from,
    new: to,
    kind,
    validFrom: '0.1.0',
    validTo: '0.2.0',
    owner: '@acme/docs',
    expires: '1.0.0',
    stage: null,
  };
}

/** The lines a person reads for `move`. */
function textOf(move: MoveEntry, facts: OldNameFacts = { commit: null }): readonly string[] {
  return messageLines(oldNameMet(move, facts)).map(plainLine);
}

/** The words a shell makes of the command on the fixing line of `move`, after `git mv`. */
function wordsOfFix(move: MoveEntry): readonly string[] {
  const command = oldNameMet(move, { commit: null }).data.fix.replace('To fix it, run: git mv ', '');
  const { stdout } = spawnSync('sh', ['-c', `printf '%s\\0' ${command}`], { encoding: 'utf8' });
  return stdout.split('\0').slice(0, -1);
}

describe('the text for a path', () => {
  it('names the move, its commit, the fix and the setting, in that order', () => {
    expect(textOf(moveOf('docs/old', 'docs/new'), { commit: COMMIT })).toEqual([
      'The path "docs/old" moved to "docs/new".',
      `Moved in commit ${COMMIT}`,
      'To fix it, run: git mv docs/old docs/new',
      WARN_ONLY,
    ]);
  });

  it('leaves the commit line out when there is none', () => {
    expect(textOf(moveOf('docs/old', 'docs/new'))).toEqual([
      'The path "docs/old" moved to "docs/new".',
      'To fix it, run: git mv docs/old docs/new',
      WARN_ONLY,
    ]);
  });

  it('quotes a path that holds a space', () => {
    expect(textOf(moveOf('docs/my old', 'docs/new'), { commit: COMMIT })).toEqual([
      'The path "docs/my old" moved to "docs/new".',
      `Moved in commit ${COMMIT}`,
      'To fix it, run: git mv \'docs/my old\' docs/new',
      WARN_ONLY,
    ]);
  });

  it('gives the command the check passes, as it is, in place of the default', () => {
    expect(textOf(moveOf('docs/old', 'docs/new'), { commit: null, fixCommand: 'acme migrate "a b"' })).toEqual([
      'The path "docs/old" moved to "docs/new".',
      'To fix it, run: acme migrate "a b"',
      WARN_ONLY,
    ]);
  });
});

describe('the text for a config key', () => {
  it('says which key to rename', () => {
    expect(textOf(moveOf('plan.folder', 'plan.dir', 'config-key'))).toEqual([
      'The config key "plan.folder" was renamed to "plan.dir".',
      'To fix it, rename the key "plan.folder" to "plan.dir" in the rafa config.',
      WARN_ONLY,
    ]);
  });

  it('gives the command the check passes', () => {
    const move = moveOf('plan.folder', 'plan.dir', 'config-key');

    expect(textOf(move, { commit: null, fixCommand: 'acme migrate' })[1]).toBe('To fix it, run: acme migrate');
  });
});

describe('the default command', () => {
  it.each([
    ['a space', 'my old', 'my new'],
    ['a quote and a variable', 'it\'s $HOME', 'a`b`;c'],
  ])('reaches a shell with both paths whole: %s', (_, from, to) => {
    expect(wordsOfFix(moveOf(from, to))).toEqual([from, to]);
  });

  it('keeps a path that opens with a dash from being read as an option', () => {
    expect(wordsOfFix(moveOf('-old', 'new'))).toEqual(['--', '-old', 'new']);
    expect(wordsOfFix(moveOf('old', '-new'))).toEqual(['--', 'old', '-new']);
  });
});

describe('the message', () => {
  it('holds the same facts for a program, with the first line as its summary', () => {
    const { name, data, summary } = oldNameMet(moveOf('docs/old', 'docs/new'), { commit: COMMIT });

    expect({ name, data, summary }).toEqual({
      name: 'moves.old-name',
      data: {
        old: 'docs/old',
        new: 'docs/new',
        kind: 'path',
        commit: COMMIT,
        fix: 'To fix it, run: git mv docs/old docs/new',
      },
      summary: 'The path "docs/old" moved to "docs/new".',
    });
  });

  it.each([['a\nb', 'c'], ['c', 'a\rb']])('says what to rename, with no command, for a name with a line break: %j to %j', (from, to) => {
    const names = `${JSON.stringify(from)} to ${JSON.stringify(to)}`;

    expect(textOf(moveOf(from, to))).toEqual([
      `The path ${names.replace(' to ', ' moved to ')}.`,
      `To fix it, rename ${names}.`,
      WARN_ONLY,
    ]);
  });
});
