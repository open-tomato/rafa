/**
 * Tests for the marked rows of help (`renderHelpLines` in `src/cli/help.ts`)
 * and for the wrapping under them (`src/cli/help-layout.ts`).
 *
 * The words, the order of the blocks and the frozen texts as `dispatch`
 * prints them are `help.test.ts`'s. Here each snapshot file is held to the
 * plain text of the rows, and the marks are read over a planted registry,
 * one whole level at a time. {@link shown} writes a `title` as `«Usage»`
 * and a `command` as `‹rafa loop›`, so a mark that is missing, too long or
 * on a space is red in the case that reads its level.
 *
 * The rules that hold for any text are read over the core registry, every
 * level of it, hidden commands included. Each has a control that breaks the
 * rule by hand and is found.
 */
import type { HelpRequest } from './route.js';
import type { CommandRegistry } from '@open-tomato/rafa/cli/registry';
import type { RafaCommand } from '@open-tomato/rafa/core/command';
import type { Line } from '@open-tomato/rafa/ports';

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'bun:test';

import { createCommandRegistry } from '@open-tomato/rafa/cli/registry';
import { commandSpelling, SPENDS_GLYPH } from '@open-tomato/rafa/core/command';
import { line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { CORE_REGISTRY } from '../commands/index.js';

import { hangWords, HELP_WIDTH, rows } from './help-layout.js';
import { renderHelp, renderHelpLines } from './help.js';
import { routeLine } from './route.js';

/** Where the frozen snapshots live. */
const SNAPSHOT_DIR = fileURLToPath(new URL('./testdata/help/', import.meta.url));

/** Each snapshot file, and the words after `rafa` its name spells: `rafa-loop-start.txt` is `loop start`. */
const SNAPSHOTS = readdirSync(SNAPSHOT_DIR).map((file) => ({
  file,
  words: file.replace(/\.txt$/, '').split('-')
    .slice(1),
}));

/** What the words of a line ask for over `registry`, with `--help` after them. */
function requestFor(registry: CommandRegistry, words: readonly string[]): HelpRequest {
  const route = routeLine(registry, [...words, '--help']);
  if (route.kind !== 'help') throw new Error(`expected rafa ${words.join(' ')} --help to ask for help, got ${route.kind}`);
  return route.request;
}

/** The rows of `rafa <typed> --help` over `registry`; the root's for no words. */
function linesFor(registry: CommandRegistry, typed: string): readonly Line[] {
  const words = typed === ''
    ? []
    : typed.split(' ');
  return renderHelpLines(requestFor(registry, words), registry);
}

/** The text of `lines` as `renderHelp` joins it. */
function textOf(lines: readonly Line[]): string {
  return `${lines.map(plainLine).join('\n')}\n`;
}

/** A row with its marks drawn: `«…»` around a title, `‹…›` around a command, the mark's name around any other. */
function shown(row: Line): string {
  return row.parts.map(({ text, mark }) => {
    if (mark === undefined) return text;
    if (mark === 'title') return `«${text}»`;
    return mark === 'command'
      ? `‹${text}›`
      : `${mark}(${text})`;
  }).join('');
}

/** The rows of the block under `heading`, drawn by {@link shown}. */
function blockOf(lines: readonly Line[], heading: string): string[] {
  const start = lines.findIndex((row) => plainLine(row) === `${heading}:`);
  if (start === -1) return [];
  const length = lines.slice(start).findIndex((row) => row.parts.length === 0);
  return lines.slice(start + 1, length === -1
    ? undefined
    : start + length).map(shown);
}

/** Every request the core registry answers: the root, each subject, and each command, hidden ones included. */
const CORE_REQUESTS: readonly HelpRequest[] = [
  { level: 'root' },
  ...CORE_REGISTRY.subjects().map((subject): HelpRequest => ({ level: 'subject', subject })),
  ...CORE_REGISTRY.commands({ includeHidden: true }).map((command): HelpRequest => ({
    level: 'action',
    command,
    spelling: commandSpelling(command),
    module: null,
  })),
];

/** Every row of every core help. */
const CORE_LINES: readonly Line[] = CORE_REQUESTS.flatMap((request) => renderHelpLines(request, CORE_REGISTRY));

/** A command with every field filled, under a subject and action. */
function command(subject: string, action: string, overrides: Partial<RafaCommand> = {}): RafaCommand {
  return {
    name: `${subject} ${action}`,
    subject,
    action,
    summary: `${action} things`,
    description: `Does ${action}.`,
    args: [],
    flags: [],
    examples: [{ cmd: `rafa ${subject} ${action}`, note: `runs ${action}` }],
    outputs: ['text'],
    run: async () => {},
    ...overrides,
  };
}

/** An example longer than the width, which is never wrapped. */
const LONG_CMD = `rafa plan list --name=${'x'.repeat(HELP_WIDTH)}`;

const PLANTED = createCommandRegistry({
  subjects: [
    { name: 'loop', summary: 'the loop' },
    { name: 'plan', summary: 'plans' },
  ],
  commands: [
    command('loop', 'start', {
      args: [{ name: 'stub', description: 'The stub.', type: 'string', required: true }],
      flags: [
        { name: 'plan', description: 'The plan.', type: 'string', aliases: ['p'] },
        { name: 'spec', description: 'The spec.', type: 'string', default: 'a b' },
      ],
      outputs: ['text', 'json'],
      spends: { when: 'with', flag: '--resolve', what: 'one session' },
    }),
    command('loop', 'status'),
    command('loop', 'old', { deprecated: { since: '0.2.0', use: 'loop start' } }),
    command('plan', 'list', { description: 'word '.repeat(HELP_WIDTH).trim(), examples: [{ cmd: LONG_CMD, note: 'one, two' }] }),
    command('next', 'next', { examples: [], spends: { when: 'through', what: 'when the step it runs spends' } }),
    command('doctor', 'doctor', { examples: [{ cmd: 'rafa doctor', note: 'checks' }] }),
  ],
});

describe('the plain text of the rows', () => {
  it('is read against a snapshot of each level', () => {
    expect(new Set(SNAPSHOTS.map(({ words }) => requestFor(CORE_REGISTRY, words).level))).toEqual(new Set(['root', 'subject', 'action']));
  });

  it.each(SNAPSHOTS)('equals testdata/help/$file', ({ file, words }) => {
    expect(textOf(renderHelpLines(requestFor(CORE_REGISTRY, words), CORE_REGISTRY))).toBe(readFileSync(join(SNAPSHOT_DIR, file), 'utf8'));
  });

  it.each(['', 'loop', 'loop start', 'plan list', 'next'])('is what renderHelp answers for rafa %s', (typed) => {
    expect(renderHelp(requestFor(PLANTED, typed.split(' ').filter(Boolean)), PLANTED)).toBe(textOf(linesFor(PLANTED, typed)));
  });
});

describe('the marks of the root help', () => {
  it('are title on each heading, and command on each spelling, example, subject and top-level name', () => {
    const text = linesFor(PLANTED, '').map(shown);

    expect(text.slice(0, text.indexOf('«Global flags»:') + 2)).toEqual([
      '‹rafa› — run a plan through the ralph loop, one task per session',
      '',
      '«Usage»:',
      '  ‹rafa› <subject> <action> [args] [flags]',
      '  ‹rafa› <subject> --help            actions for a subject',
      '  ‹rafa› <subject> <action> --help   arguments, flags, examples',
      '',
      '«Quick start»:',
      '  ‹rafa loop start›',
      `  ‹${LONG_CMD}›`,
      '  ‹rafa doctor›',
      '',
      '«Subjects»:',
      '  ‹loop›   the loop 🪙',
      '  ‹plan›   plans',
      '',
      '«Commands»:',
      '  ‹next› 🪙, ‹doctor›',
      '',
      '«Global flags»:',
      '  --output=json     NDJSON events instead of text (also RAFA_OUTPUT=json)',
    ]);
    expect(text.at(-1)).toBe('🪙  starts Claude Code sessions, which spend your Claude usage');
  });
});

describe('the marks of a subject help', () => {
  it('are title on each heading, and command on each spelling, action and example', () => {
    expect(linesFor(PLANTED, 'loop').map(shown)).toEqual([
      '‹rafa loop› — the loop',
      '',
      '«Usage»:',
      '  ‹rafa loop› <action> [args] [flags]',
      '  ‹rafa loop› <action> --help   arguments, flags, examples',
      '',
      '«Actions»:',
      '  ‹start›    start things 🪙 with --resolve',
      '  ‹status›   status things',
      '  ‹old›      old things',
      '',
      '«Examples»:',
      '  ‹rafa loop start›',
      '      runs start',
      '  ‹rafa loop status›',
      '      runs status',
    ]);
  });
});

describe('the marks of an action help', () => {
  it('are title on each heading, and command on each spelling, example and See also entry', () => {
    expect(linesFor(PLANTED, 'loop start').map(shown)).toEqual([
      '‹rafa loop start› — start things',
      '',
      '«Usage»:',
      '  ‹rafa loop start› <stub> [-p|--plan=<string>] [--spec=<string>]',
      '',
      '«Description»:',
      '  Does start.',
      '',
      '«Spends»:',
      '  🪙 with --resolve: one session',
      '',
      '«Arguments»:',
      '  stub   string, required',
      '      The stub.',
      '',
      '«Flags»:',
      '  -p, --plan   string',
      '      The plan.',
      '  --spec       string, default "a b"',
      '      The spec.',
      '',
      '«Examples»:',
      '  ‹rafa loop start›',
      '      runs start',
      '',
      '«Outputs»:',
      '  text, json',
      '',
      '«See also»:',
      '  ‹rafa loop status›, ‹rafa loop old›',
    ]);
  });

  it('leave the command a deprecation names unmarked', () => {
    expect(blockOf(linesFor(PLANTED, 'loop old'), 'Deprecated')).toEqual(['  since 0.2.0; use "rafa loop start"']);
  });

  it('are command on both rows of a See also entry that wraps', () => {
    const first = 'x'.repeat(HELP_WIDTH - '  rafa loop , rafa'.length);
    const registry = createCommandRegistry({
      subjects: [{ name: 'loop', summary: 'the loop' }],
      commands: [command('loop', 'start'), command('loop', first), command('loop', 'stop')],
    });
    const lines = linesFor(registry, 'loop start');

    expect(blockOf(lines, 'See also')).toEqual([`  ‹rafa loop ${first}›, ‹rafa›`, '  ‹loop stop›']);
  });

  it('are command on both rows of a usage spelling that wraps', () => {
    const [subject, action] = ['s'.repeat(40), 'a'.repeat(40)];
    const registry = createCommandRegistry({
      subjects: [{ name: subject, summary: 'long' }],
      commands: [command(subject, action, { flags: [{ name: 'dry', description: 'Dry.', type: 'boolean' }] })],
    });

    expect(blockOf(linesFor(registry, `${subject} ${action}`), 'Usage')).toEqual([`  ‹rafa ${subject}›`, `    ‹${action}› [--dry]`]);
  });
});

/** The marked parts of `lines` that hold what a mark never covers: a space at an end, a comma at the end, or the spend glyph. */
function overMarked(lines: readonly Line[]): string[] {
  return lines.flatMap((row) => row.parts)
    .filter(({ text, mark }) => mark !== undefined && (text !== text.trim() || text.endsWith(',') || text.includes(SPENDS_GLYPH)))
    .map(({ text }) => text);
}

/** The rows of `lines` past the width that hold more than an indent and one whole command. */
function tooWide(lines: readonly Line[]): string[] {
  const examples = new Set(CORE_REGISTRY.commands({ includeHidden: true }).flatMap((held) => held.examples.map(({ cmd }) => `  ‹${cmd}›`)));
  return lines.filter((row) => plainLine(row).length > HELP_WIDTH).map(shown)
    .filter((row) => !examples.has(row));
}

describe('every help of the core registry', () => {
  it('marks nothing but titles and commands, and has both', () => {
    expect(new Set(CORE_LINES.flatMap((row) => row.parts.map(({ mark }) => mark)))).toEqual(new Set([undefined, 'title', 'command']));
  });

  it('puts no mark on padding, on a comma after a name or on the spend mark', () => {
    expect(CORE_LINES.some((row) => plainLine(row).includes(SPENDS_GLYPH))).toBe(true);
    expect(overMarked(CORE_LINES)).toEqual([]);
  });

  it('would name a mark that covers one of them', () => {
    const planted = ['loop   ', '  loop', 'doctor,', `next ${SPENDS_GLYPH}`];

    expect(overMarked([line(...planted.map((text) => marked('command', text)), marked('command', 'rafa loop'))])).toEqual(planted);
  });

  it('has no row of prose past the width, an example\'s command alone being longer', () => {
    expect(CORE_LINES.some((row) => plainLine(row).length > HELP_WIDTH)).toBe(true);
    expect(tooWide(CORE_LINES)).toEqual([]);
  });

  it('would name a row of prose one column too wide', () => {
    const wide = 'x'.repeat(HELP_WIDTH + 1);

    expect(tooWide([line(wide), line(wide.slice(1))])).toEqual([wide]);
  });

  it('has no row ending in a space and no two blank rows together, and opens and closes on a row with text', () => {
    for (const request of CORE_REQUESTS) {
      const text = renderHelpLines(request, CORE_REGISTRY).map(plainLine);

      expect(text.filter((row) => row !== row.trimEnd())).toEqual([]);
      expect(text.filter((row, index) => row === '' && (text[index + 1] ?? '') === '')).toEqual([]);
      expect(text[0]).not.toBe('');
    }
  });
});

describe('the wrapping under help', () => {
  it('wraps a long description at the width, each row under the block\'s indent', () => {
    const description = blockOf(linesFor(PLANTED, 'plan list'), 'Description');

    expect(description.length).toBeGreaterThan(1);
    expect(description[0]).toBe(`  ${'word '.repeat(15).trim()}`);
    expect(description.every((row) => row.startsWith('  word') && row.length <= HELP_WIDTH)).toBe(true);
  });

  it('counts a marked word by its text, so a row of exactly the width is not broken', () => {
    const word = marked('command', 'x'.repeat(HELP_WIDTH - 'ab '.length));

    expect(hangWords('', ['ab', word], '').map(shown)).toEqual([`ab ‹${word.text}›`]);
    expect(hangWords(' ', ['ab', word], ' ').map(shown)).toEqual([' ab', ` ‹${word.text}›`]);
  });

  it('marks the space between two words only when both carry the same mark', () => {
    const words = [marked('command', 'rafa'), marked('command', 'loop'), 'and', marked('title', 'Usage'), marked('command', 'next')];

    expect(hangWords('', words, '').map(shown)).toEqual(['‹rafa loop› and «Usage» ‹next›']);
  });

  it('keeps a word holding a space whole, and lets a longer one than the width stand alone', () => {
    const long = 'x'.repeat(HELP_WIDTH + 1);

    expect(hangWords('', ['a'.repeat(HELP_WIDTH - 3), '🪙 with --resolve', long, 'b'], '').map(shown))
      .toEqual(['a'.repeat(HELP_WIDTH - 3), '🪙 with --resolve', long, 'b']);
  });

  it('aligns the right texts past the longest left that has one, and pads with no mark', () => {
    expect(rows([[marked('command', 'a'), 'one'], [marked('command', 'abc'), 'two', '🪙'], [marked('command', 'longest'), '']]).map(shown))
      .toEqual(['  ‹a›     one', '  ‹abc›   two 🪙', '  ‹longest›']);
  });
});
