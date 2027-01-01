/**
 * Tests for the deprecation reading of a routed line
 * (`src/cli/deprecation.ts`), over routes the real router gives.
 *
 * What reaches stderr, and when, is the dispatcher's and is tested in
 * `dispatch.test.ts`. Each reading that answers nothing sits beside one
 * that differs in one thing and answers a line.
 */
import type { CommandRoute } from './route.js';
import type { RafaCommand } from '@open-tomato/rafa/core/command';

import { describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';

import { deprecatedFlagLine, deprecationLine, readDeprecatedFlags } from './deprecation.js';
import * as dispatcher from './dispatch.js';
import { routeLine } from './route.js';

/** The route of `line` over one command, `effort report`, with `parts` set on it. */
function routeOf(line: readonly string[], parts: Partial<RafaCommand>): CommandRoute {
  const command: RafaCommand = {
    name: 'effort report',
    subject: 'effort',
    action: 'report',
    summary: 'Reports.',
    description: 'Reports.',
    args: [],
    flags: [],
    examples: [{ cmd: 'rafa effort report', note: 'Reports.' }],
    outputs: ['text', 'json'],
    run: async () => {},
    ...parts,
  };
  const route = routeLine(createCommandRegistry({
    subjects: [{ name: 'effort', summary: 'Effort.' }],
    commands: [command],
  }), line);
  if (route.kind !== 'command') throw new Error(`expected a command route, read ${route.kind}`);
  return route;
}

/** A flag deprecated for two words, with an alias, beside one that is not deprecated. */
const FLAGS: RafaCommand['flags'] = [
  { name: 'json', description: 'Old.', type: 'boolean', aliases: ['j'], deprecated: { use: '--output=json --full' } },
  { name: 'full', description: 'Whole.', type: 'boolean' },
];

describe('deprecationLine', () => {
  it('answers null for the canonical spelling and a line for an alias', () => {
    const parts = { aliases: ['rep'] };

    expect(deprecationLine(routeOf(['effort', 'report'], parts))).toBeNull();
    expect(deprecationLine(routeOf(['rep'], parts))).toBe('rafa: "rafa rep" is deprecated; use "rafa effort report"');
  });

  it('answers null for a lasting alias', () => {
    expect(deprecationLine(routeOf(['rep'], { aliases: ['rep'], lastingAliases: ['rep'] }))).toBeNull();
  });

  it('names the version and the declared use of a deprecated command', () => {
    expect(deprecationLine(routeOf(['effort', 'report'], { deprecated: { since: '0.2.0', use: 'effort show' } })))
      .toBe('rafa: "rafa effort report" is deprecated since 0.2.0; use "rafa effort show"');
  });
});

describe('readDeprecatedFlags', () => {
  it.each(['--json', '-json', '--j', '-j'])('puts the words of its use in the place of %s', (word) => {
    const { line, typed } = readDeprecatedFlags(routeOf(['effort', 'report', word, 'last'], { flags: FLAGS }));

    expect(line.slice(-3)).toEqual(['--output=json', '--full', 'last']);
    expect(typed).toEqual([{ typed: word, use: '--output=json --full' }]);
  });

  it('names a flag typed twice once, as first typed, and replaces both', () => {
    const { line, typed } = readDeprecatedFlags(routeOf(['effort', 'report', '-j', '--json'], { flags: FLAGS }));

    expect(line.filter((word) => word === '--output=json')).toHaveLength(2);
    expect(typed.map((flag) => flag.typed)).toEqual(['-j']);
  });

  it.each([
    ['typed after a --', ['--', '--json']],
    ['typed with a value', ['--json=true']],
    ['that is not deprecated', ['--full']],
  ])('leaves a flag %s as typed, and the route it read untouched', (_title, words) => {
    const route = routeOf(['effort', 'report', ...words], { flags: FLAGS });

    expect(readDeprecatedFlags(route)).toEqual({ line: route.line, typed: [] });
  });
});

describe('deprecatedFlagLine', () => {
  it('spells the command by its label, with the word as typed and the use', () => {
    const route = routeOf(['rep', '-j'], { aliases: ['rep'], flags: FLAGS });

    expect(deprecatedFlagLine(route, { typed: '-j', use: '--output=json' }))
      .toBe('rafa: "rafa effort report -j" is deprecated; use "rafa effort report --output=json"');
  });
});

describe('the dispatcher', () => {
  it('exports each function again as the one here', () => {
    expect(dispatcher.deprecationLine).toBe(deprecationLine);
    expect(dispatcher.readDeprecatedFlags).toBe(readDeprecatedFlags);
    expect(dispatcher.deprecatedFlagLine).toBe(deprecatedFlagLine);
  });
});
