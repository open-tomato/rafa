/**
 * The help rafa prints, at three levels, rendered from the `RafaCommand`
 * declarations of the dispatcher's registry.
 *
 * The CLI surface spec asks for one renderer for all three levels, fed
 * from `RafaCommand` and tested with snapshots. {@link renderHelpLines} is
 * that renderer, and answers the rows as `Line`s that say which texts are
 * headings and which are commands. {@link renderHelp} is the plain text of
 * those lines. `src/rafa.ts` hands both to `dispatch`, which draws the
 * lines on a terminal and writes the text anywhere else. Both read the
 * request and the registry they are handed and nothing else: no roster of
 * their own, no file and no environment. So every command a level names is
 * one the same registry dispatches.
 *
 * ## The three levels
 *
 *   - `rafa --help`: the tagline, the usage lines, a quick start, each
 *     subject with its summary, the top-level commands by name, the
 *     global flags, and the spend legend.
 *   - `rafa <subject> --help`: the subject's summary, its usage lines,
 *     each action with its summary, and two examples across the subject.
 *   - `rafa <subject> <action> --help`: the action's summary, its
 *     deprecation when it declares one, a usage line built from its
 *     `args` and `flags`, its description, what it spends when it
 *     declares `spends`, a table of its arguments and one of its flags,
 *     its examples, its outputs, and the other actions of its subject
 *     under `See also`.
 *
 * Each level opens with a title line, `<spelling> — <summary>`, and every
 * other block is a heading line ending in `:` with its lines indented
 * under it. A block with nothing to list is left out: no `Arguments` for
 * a command declaring none, no `See also` for a top-level command.
 *
 * ## What is derived rather than drawn
 *
 * The spec draws the root help by hand, quick start included. Here the
 * quick start is derived, so it cannot name a command that does not
 * dispatch. It is the first example of each subject's first action, in
 * roster order, then the first example of each top-level command. A
 * subject's two examples are taken across its actions: the first example
 * of each action in roster order, then the second of each, until two are
 * taken.
 *
 * The global flags are {@link GLOBAL_FLAGS}, held in
 * `packages/rafa/src/core/command/global-flags.ts`: the two
 * `assembleContext` reads for every command, and `--version`, which
 * routing reads and which takes no subject beside it (`route.ts`). The
 * spec's `--runtime=<v>` is left out: `loop start` alone reads it, and declares it, since a flag
 * typed ahead of the subject never reaches the words a wrapped command is
 * handed.
 *
 * A hidden action is in no roster. It is left out of its subject's
 * actions and examples, the quick start, the top-level commands and every
 * `See also`. Its own help still renders, since it still dispatches.
 *
 * ## The spend mark
 *
 * A command declaring `spends` (`./spends.ts`) carries a mark at the END
 * of its roster line, after its summary, so the column the summaries
 * align on is untouched by the glyph's two columns. An action's line in
 * its subject's help, and a top-level command's name in the root
 * `Commands:` list, carry `spendsMark`: the bare `🪙` for `always` and
 * `through`, and `🪙 with --resolve` or `🪙 unless --no-model` for a
 * form naming a flag. A subject's line in the root help carries the bare
 * mark when any visible action of the subject declares `spends`; a hidden
 * one does not mark it. The root help closes on {@link SPENDS_LEGEND},
 * after the global flags, when any visible command declares `spends`.
 *
 * The mark is wrapped as ONE word: its space is never a break, so a
 * summary that wraps carries `🪙 with --resolve` whole onto the next line
 * rather than leaving the glyph behind its condition. `🪙` is two UTF-16
 * units wide and two terminal columns, so the width counted by `length`
 * is the width printed.
 *
 * An action's own help carries a `Spends:` block after its description,
 * one line wrapped at the block's indent: the mark, then `what`. For a
 * form naming a flag the mark ends in a colon, `🪙 with --resolve: runs a
 * small fixed plan through the loop`, and for `always` and `through` it
 * is the bare glyph, `🪙 one planning session`. The mark is one word here
 * too. An action declaring nothing has no `Spends:` block.
 *
 * ## Words
 *
 * The headings, the tagline, the spend legend, the notes beside the usage
 * lines, the deprecation sentence, `required` and `default` are in
 * `src/output/messages.en.ts` under `help.` keys. They are read through a
 * translator while a level is rendered, so they follow the output language
 * of the scope {@link renderHelpLines} is called in. {@link HELP_TAGLINE} and
 * {@link SPENDS_LEGEND} are the English words in any scope. A placeholder
 * such as `<subject>`, a type's name and the colon after a heading are
 * syntax and stay here. What a command declares about itself, its summary
 * and its notes among them, is printed as it is declared.
 *
 * ## The usage line and the tables
 *
 * A required argument is `<name>` and an optional one `[name]`. A flag
 * taking a value is `--name=<type>`, sitting in `[]` unless it is
 * required. A boolean flag takes no value, and one defaulting to true is
 * spelled `--no-<name>`, the one spelling that changes it. Each alias
 * comes ahead of the name, joined by `|`: an alias of one letter as `-p`
 * and a longer one as `--pl`. `parseArgs` reads a word typed with one
 * dash or two as the same flag.
 *
 * A table row is the argument's name, or the flag's spellings joined by
 * `, `, then its type, `required` when it is, and its default, with the
 * description wrapped on the lines below. A string default is quoted.
 *
 * ## Marks
 *
 * A block's heading is marked `title`. Marked `command` are the spelling in
 * a title line and in a usage line, an example's command whole, each
 * subject, action and top-level command a roster names, and each entry of
 * `See also`. The spelling is the words that name the command, such as
 * `rafa loop start`: the placeholders, arguments and flags after it in a
 * usage line carry no mark. Nothing else does, the colon after a heading,
 * a comma, a spend mark and the command a deprecation names among them.
 *
 * ## Layout
 *
 * `./help-layout.ts` wraps the prose and aligns the columns. Prose is
 * wrapped on spaces at {@link HELP_WIDTH} columns, counted on plain text,
 * so a mark moves no break. An example's command is never wrapped, so it is
 * copied whole, and a word longer than the width stands alone on its line.
 * No line ends in a space, no two blank lines are adjacent, and the text
 * ends in one newline.
 *
 * ## Snapshots
 *
 * `src/cli/testdata/help/` holds what `rafa --help`, `rafa loop --help`,
 * `rafa loop start --help`, `rafa loop wait --help`, `rafa next --help`,
 * `rafa issue ready --help`, `rafa issue edit --help`,
 * `rafa issue unblock --help`, `rafa release tag --help`,
 * `rafa stretch base --help` and `rafa stretch item --help` print over the
 * core registry, and `help.test.ts` holds this renderer to them. They are
 * written afresh only when `RAFA_UPDATE_HELP_SNAPSHOTS=1` is set, so a
 * change to a core command's declaration, or to a default it reads from
 * a constant, goes red until they are regenerated and the diff read.
 */
import type { Row, TableRow } from './help-layout.js';
import type { HelpRequest } from './route.js';
import type { CommandRegistry, SubjectSpec } from '@open-tomato/rafa/cli/registry';
import type { ArgSpec, FlagSpec , CommandExample, RafaCommand } from '@open-tomato/rafa/core/command';
import type { LineInput } from '@open-tomato/rafa/core/output';
import type { Line, LinePart } from '@open-tomato/rafa/ports';

import { mountKey } from '@open-tomato/rafa/cli/registry';
import { GLOBAL_FLAGS, isTopLevel , SPENDS_GLYPH, spendsCondition, spendsMark } from '@open-tomato/rafa/core/command';
import { createTranslator, line, marked, plainLine } from '@open-tomato/rafa/core/output';

import { MESSAGES_EN } from '../output/messages.en.js';

import { hang, hangWords, INDENT, note, rows, table, wordsOf } from './help-layout.js';

export { HELP_WIDTH } from './help-layout.js';

/** What rafa is, in English: the root help's title line after `rafa — `. */
export const HELP_TAGLINE: string = MESSAGES_EN['help.tagline'];

/** How many examples a subject's help lists. */
export const SUBJECT_EXAMPLES = 2;

/** The root help's closing line in English, saying what the spend mark means. */
export const SPENDS_LEGEND: string = `${SPENDS_GLYPH}  ${MESSAGES_EN['help.spends-legend']}`;

/** Fills one pattern of the words, in the language of the scope it is called in. */
const translate = createTranslator(MESSAGES_EN);

/** The indent a wrapped usage line continues at. */
const USAGE_CONTINUATION = '    ';

/** A help request for one action. */
type ActionRequest = Extract<HelpRequest, { level: 'action' }>;

/** The text of a pattern {@link translate} filled. */
function textOf(parts: ReturnType<typeof translate>): string {
  return plainLine(line(parts));
}

/** `text`, which names a command or is one, marked as a command. */
function asCommand(text: string): LinePart {
  return marked('command', text);
}

/** The words of a command's spelling, each marked, so a spelling that wraps keeps its mark on both rows. */
function commandWords(spelling: string): LinePart[] {
  return wordsOf(spelling).map(asCommand);
}

/** `items` as the words of one list, a comma after each but the last. */
function listed(items: readonly (readonly LineInput[])[]): LineInput[] {
  return items.flatMap((words, item) => words.map((word, index) => (
    item < items.length - 1 && index === words.length - 1
      ? line(word, ',').parts
      : word)));
}

/** The mark ending a command's roster line, or null for one declaring no `spends`. */
function markOf(command: RafaCommand): string | null {
  return command.spends === undefined
    ? null
    : spendsMark(command.spends);
}

/** The bare mark on a subject's line when any visible action of it spends, or null. */
function subjectMark(subject: SubjectSpec, registry: CommandRegistry): string | null {
  return registry.actionsOf(subject.name).some((action) => action.spends !== undefined)
    ? SPENDS_GLYPH
    : null;
}

/** A top-level command as the root `Commands:` list names it: one word, its name and then its mark. */
function topLevelWord(command: RafaCommand): LineInput {
  const mark = markOf(command);
  return mark === null
    ? asCommand(command.subject)
    : line(asCommand(command.subject), ` ${mark}`).parts;
}

/**
 * The lines of an action's `Spends:` block: its mark, a colon after a
 * condition, then `what`; none for an action declaring nothing.
 */
function spendsLines({ spends }: RafaCommand): Line[] {
  if (spends === undefined) return [];
  const mark = spendsCondition(spends) === null
    ? SPENDS_GLYPH
    : `${spendsMark(spends)}:`;
  return hangWords(INDENT, [mark, ...wordsOf(spends.what)], INDENT);
}

/** The part of a key of the words that names a block's heading. */
type Heading = keyof typeof MESSAGES_EN extends infer K
  ? K extends `help.heading.${infer N}`
    ? N
    : never
  : never;

/** A heading and its lines, or nothing when there are no lines. */
function block(heading: Heading, lines: readonly Line[]): readonly Line[] {
  return lines.length === 0
    ? []
    : [line(marked('title', textOf(translate(`help.heading.${heading}`))), ':'), ...lines];
}

/** A level's title line: the spelling, and the summary after a dash. */
function title(spelling: string, summary: string): Line[] {
  return summary.trim() === ''
    ? [line(asCommand(spelling))]
    : hangWords(line(asCommand(spelling), ' — ').parts, wordsOf(summary), INDENT);
}

/** An example's command, whole on one line. */
function exampleCommand(example: CommandExample): Line {
  return line(INDENT, asCommand(example.cmd));
}

/** An example: its command whole, and its note wrapped below. */
function exampleLines(example: CommandExample): Line[] {
  return [exampleCommand(example), ...note(example.note)];
}

/** The blocks of a level that hold a line, one blank line between each two. */
function joinBlocks(blocks: readonly (readonly Line[])[]): Line[] {
  return blocks.filter((lines) => lines.length > 0).flatMap((lines, index) => (index === 0
    ? lines
    : [line(), ...lines]));
}

/** True when a value is not undefined. */
function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

/** A usage line of a roster level: the spelling marked, what is typed after it, and the note beside it. */
function usageRow(spelling: string, rest: string, beside: string): Row {
  return [line(asCommand(spelling), ` ${rest}`).parts, beside];
}

/** The root help; see the module note. */
function renderRoot(registry: CommandRegistry): Line[] {
  const subjects = registry.subjects();
  const topLevel = registry.commands().filter(isTopLevel);
  const quickStart = [
    ...subjects.map((subject) => registry.actionsOf(subject.name)[0]?.examples[0]),
    ...topLevel.map((command) => command.examples[0]),
  ].filter(isDefined);
  return joinBlocks([
    title('rafa', textOf(translate('help.tagline'))),
    block('usage', rows([
      usageRow('rafa', '<subject> <action> [args] [flags]', ''),
      usageRow('rafa', '<subject> --help', textOf(translate('help.usage.subject'))),
      usageRow('rafa', '<subject> <action> --help', textOf(translate('help.usage.action'))),
    ])),
    block('quick-start', quickStart.map(exampleCommand)),
    block('subjects', rows(subjects.map((subject) => [asCommand(subject.name), subject.summary, subjectMark(subject, registry)]))),
    block('commands', hangWords(INDENT, listed(topLevel.map((command) => [topLevelWord(command)])), INDENT)),
    block('global-flags', rows(GLOBAL_FLAGS.map((flag) => [flag.spelling, flag.note]))),
    registry.commands().some((command) => command.spends !== undefined)
      ? [line(`${SPENDS_GLYPH}  `, translate('help.spends-legend'))]
      : [],
  ]);
}

/**
 * Up to `count` examples taken across `actions`: the first of each in
 * order, then the second of each, and so on.
 */
function examplesAcross(actions: readonly RafaCommand[], count: number): CommandExample[] {
  const depth = Math.max(0, ...actions.map((action) => action.examples.length));
  const rounds = Array.from({ length: depth }, (_, round) => actions.flatMap((action) => action.examples.slice(round, round + 1)));
  return rounds.flat().slice(0, count);
}

/** A subject's help; see the module note. */
function renderSubject(subject: SubjectSpec, registry: CommandRegistry): Line[] {
  const actions = registry.actionsOf(subject.name);
  const spelling = `rafa ${subject.name}`;
  return joinBlocks([
    title(spelling, subject.summary),
    block('usage', rows([
      usageRow(spelling, '<action> [args] [flags]', ''),
      usageRow(spelling, '<action> --help', textOf(translate('help.usage.action'))),
    ])),
    block('actions', rows(actions.map((action) => [asCommand(action.action), action.summary, markOf(action)]))),
    block('examples', examplesAcross(actions, SUBJECT_EXAMPLES).flatMap(exampleLines)),
  ]);
}

/** A flag's spellings, its aliases ahead of its name: `-p` for a one-letter alias, `--` before any other. */
function spellingsOf(flag: FlagSpec, negated: boolean): string[] {
  return [...(flag.aliases ?? []), flag.name].map((word) => {
    if (negated) return `--no-${word}`;
    return word.length === 1
      ? `-${word}`
      : `--${word}`;
  });
}

/** How the usage line spells a flag; see the module note. */
function flagUsage(flag: FlagSpec): string {
  const negated = flag.type === 'boolean' && flag.default === true;
  const spelled = spellingsOf(flag, negated).join('|');
  const typed = flag.type === 'boolean'
    ? spelled
    : `${spelled}=<${flag.type}>`;
  return flag.required === true
    ? typed
    : `[${typed}]`;
}

/** How the usage line spells an argument: `<name>` when required, `[name]` otherwise. */
function argUsage(arg: ArgSpec): string {
  return arg.required === true
    ? `<${arg.name}>`
    : `[${arg.name}]`;
}

/** A default as a table row shows it: a string quoted, anything else as it reads. */
function defaultText(value: string | boolean | number): string {
  return typeof value === 'string'
    ? JSON.stringify(value)
    : String(value);
}

/** A table row's attributes: the type, `required` when it is, and the default. */
function attributesOf(spec: ArgSpec | FlagSpec): string {
  const required = spec.required === true
    ? [textOf(translate('help.required'))]
    : [];
  const fallback = spec.default === undefined
    ? []
    : [textOf(translate('help.default', { value: defaultText(spec.default) }))];
  return [spec.type, ...required, ...fallback].join(', ');
}

/** An argument's table row: its name, its attributes and its description. */
function argRow(arg: ArgSpec): TableRow {
  return [arg.name, attributesOf(arg), arg.description];
}

/** A flag's table row: its spellings, its attributes and its description. */
function flagRow(flag: FlagSpec): TableRow {
  return [spellingsOf(flag, false).join(', '), attributesOf(flag), flag.description];
}

/**
 * The other actions of the action's subject or mount, each as it is typed.
 * None for a top-level command: `actionsOf` answers no top-level command
 * under a subject's name.
 */
function seeAlso(request: ActionRequest, registry: CommandRegistry): string[] {
  const { command, spelling, module } = request;
  const holder = module === null
    ? command.subject
    : mountKey(module.name);
  const words = spelling.split(' ');
  const prefix = words.slice(0, -1).join(' ');
  return registry.actionsOf(holder)
    .filter((other) => other.action !== command.action)
    .map((other) => `rafa ${prefix} ${other.action}`);
}

/** An action's help; see the module note. */
function renderAction(request: ActionRequest, registry: CommandRegistry): Line[] {
  const { command, spelling } = request;
  const { deprecated } = command;
  const typed = [...command.args.map(argUsage), ...command.flags.map(flagUsage)].join(' ');
  const usage = [...commandWords(`rafa ${spelling}`), ...wordsOf(typed)];
  return joinBlocks([
    title(`rafa ${spelling}`, command.summary),
    block('deprecated', deprecated === undefined
      ? []
      : hang(INDENT, textOf(translate('help.deprecated', { since: deprecated.since, spelling: `rafa ${deprecated.use}` })))),
    block('usage', hangWords(INDENT, usage, USAGE_CONTINUATION)),
    block('description', hang(INDENT, command.description)),
    block('spends', spendsLines(command)),
    block('arguments', table(command.args.map(argRow))),
    block('flags', table(command.flags.map(flagRow))),
    block('examples', command.examples.flatMap(exampleLines)),
    block('outputs', hang(INDENT, command.outputs.join(', '))),
    block('see-also', hangWords(INDENT, listed(seeAlso(request, registry).map(commandWords)), INDENT)),
  ]);
}

/**
 * The help for a request as rows, rendered from `registry`: headings are
 * marked `title` and commands `command`, and a blank row is a line with no
 * parts. See the module note.
 *
 * @param request - The level asked for, and the subject or command of it.
 * @param registry - The commands and subjects the level reads.
 * @returns The rows, top to bottom, the last one never blank.
 */
export function renderHelpLines(request: HelpRequest, registry: CommandRegistry): readonly Line[] {
  switch (request.level) {
    case 'root':
      return renderRoot(registry);
    case 'subject':
      return renderSubject(request.subject, registry);
    case 'action':
      return renderAction(request, registry);
  }
}

/**
 * The help text for a request: the plain text of {@link renderHelpLines},
 * one row to a line and ending in one newline. It is the `HelpRenderer`
 * `src/rafa.ts` hands `dispatch`.
 */
export function renderHelp(request: HelpRequest, registry: CommandRegistry): string {
  return `${renderHelpLines(request, registry).map(plainLine)
    .join('\n')}\n`;
}
