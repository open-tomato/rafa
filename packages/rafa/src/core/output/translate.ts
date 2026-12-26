/**
 * Reading a module's words out of its catalogue, in the language this
 * process speaks.
 *
 * A {@link Catalogue} is one file of a module's words: a key for each
 * line, and a {@link Pattern} with a `{slot}` where a value goes.
 * {@link createTranslator} takes the English catalogue and answers a
 * function that fills one pattern and answers its parts, which `line` in
 * `line.ts` takes as they are.
 *
 * ## English is the source
 *
 * The type of a translator comes from the English catalogue alone, so a
 * key it does not hold, or a slot a call leaves out, fails the type check.
 * The other languages are partial: a key the chosen language lacks is
 * read from English, and its plural form is picked by English's rule and
 * not by the chosen language's.
 *
 * ## Slots
 *
 * A pattern is split into words and slots once, before any value is put
 * in, so a value that holds braces, such as an issue's title, is printed
 * as it is. A value that is a part keeps its mark, tone and link. A slot
 * name is letters, digits and underscores. A slot no value was given for
 * prints as the pattern spells it, `{name}`: the types rule that out for
 * English, and nothing checks the slots of another language's pattern.
 *
 * ## Counts
 *
 * A pattern with a `one` and an `other` form asks for a `count`, and
 * `Intl.PluralRules` picks the form for the pattern's language. Any form
 * it names but `one` reads `other`, so English prints `0 issues`,
 * `1 issue` and `2 issues`.
 *
 * ## The language
 *
 * {@link runWithOutputLanguage} runs a function with a language in an
 * async scope of its own, an `AsyncLocalStorage`, as `active.ts` holds a
 * run's output, so two runs that overlap in one process each read their
 * own. There is no module-level value: outside every scope the language
 * is English. A translator reads the language on each call, so one made
 * when its module loads follows the scope it is called in. The note in
 * `active.ts` on what reads outside a scope holds here as well.
 */
import type { LinePart } from '../../ports/message.js';

import { AsyncLocalStorage } from 'node:async_hooks';

/** The words of one line: one text, or a text for one thing and a text for any other count. */
export type Pattern = string | { readonly one: string; readonly other: string };

/** A module's words in one language, by key. */
export type Catalogue = Readonly<Record<string, Pattern>>;

/** What a slot takes: a value printed as it is, or a part that keeps its mark. */
export type Slot = string | number | LinePart;

/** The slot names a text spells between braces. */
type Names<P extends string> = P extends `${string}{${infer N}}${infer R}`
  ? N | Names<R>
  : never;

/** The slots a pattern asks for. One with two forms names them in `other`, and asks for `count` always. */
type SlotsOf<P extends Pattern> = P extends string
  ? Names<P>
  : P extends { readonly other: infer O extends string }
    ? Names<O> | 'count'
    : never;

/** What a call hands in after the key: the slots, or nothing for a pattern without any. */
type Args<P extends Pattern> = [SlotsOf<P>] extends [never]
  ? []
  : [slots: { readonly [N in SlotsOf<P>]: N extends 'count' ? number : Slot }];

/** Fills the pattern under `key` with `slots` and answers its parts, left to right. */
export type Translate<C extends Catalogue> =
  <K extends keyof C & string>(key: K, ...slots: Args<C[K]>) => readonly LinePart[];

/** The language of the source catalogue, read where no other is set. */
const ENGLISH = 'en';

/** A slot in a pattern. Splitting on it leaves each slot's name between the words around it. */
const SLOT = /\{(\w+)\}/;

/** The language of each run {@link runWithOutputLanguage} has in flight, by async scope. */
const languages = new AsyncLocalStorage<string>();

/** The text of `pattern` for `count`, by the plural rule of `language`. */
function formOf(pattern: Pattern, language: string, count: Slot | undefined): string {
  if (typeof pattern === 'string') return pattern;
  const isOne = typeof count === 'number' && new Intl.PluralRules(language).select(count) === 'one';
  return isOne
    ? pattern.one
    : pattern.other;
}

/** The part a slot prints as: the value's own, or its text with no mark. */
function slotPart(name: string, value: Slot | undefined): LinePart {
  if (value === undefined) return { text: `{${name}}` };
  return typeof value === 'object'
    ? value
    : { text: String(value) };
}

/** The parts of `text`, each slot filled from `slots`, with no part for empty words. */
function fill(text: string, slots: Readonly<Record<string, Slot>>): readonly LinePart[] {
  return text.split(SLOT).flatMap((piece, index) => {
    // The odd pieces are the slot names `SLOT` captured.
    if (index % 2 === 1) return [slotPart(piece, slots[piece])];
    return piece === ''
      ? []
      : [{ text: piece }];
  });
}

/**
 * Makes the translator of one module's words.
 *
 * @param english - The source catalogue, which gives the translator its
 *   keys and slots.
 * @param others - The other languages' words, by the language
 *   {@link outputLanguage} answers, such as `es`. A key one of them lacks
 *   is read from `english`.
 * @returns The function that fills a pattern, in the language of the scope
 *   it is called in.
 *
 * @example
 * const translate = createTranslator({
 *   'issues.found': { one: '{count} issue on {branch}', other: '{count} issues on {branch}' },
 * });
 * plainLine(line(translate('issues.found', { count: 2, branch: marked('branch', 'main') }))); // '2 issues on main'
 */
export function createTranslator<const C extends Catalogue>(
  english: C,
  others?: Readonly<Record<string, Partial<Record<keyof C, Pattern>>>>,
): Translate<C> {
  // Read by its own keys, where each holds a pattern, and not by any string.
  const source: Readonly<Record<keyof C, Pattern>> = english;
  return (key, ...args) => {
    const slots: Readonly<Record<string, Slot>> = args[0] ?? {};
    const chosen = outputLanguage();
    const translated = others?.[chosen]?.[key];
    const text = translated === undefined
      ? formOf(source[key], ENGLISH, slots.count)
      : formOf(translated, chosen, slots.count);
    return fill(text, slots);
  };
}

/** The language to print in: the one of the scope this is read in, else `en`. */
export function outputLanguage(): string {
  return languages.getStore() ?? ENGLISH;
}

/**
 * Runs `run` with `language` as the output language, in an async scope of
 * its own, and answers what `run` answers. The language is read inside
 * `run` and whatever it awaits, and nowhere after it.
 */
export function runWithOutputLanguage<T>(language: string, run: () => T): T {
  return languages.run(language, run);
}
