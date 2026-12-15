/**
 * The read-time filter: board text as an agent may read it, with what
 * the page hides stripped and every link to a host on no list held.
 *
 * `./trust.ts` answers who WROTE a body; a trusted author can still
 * carry hidden text or a link to anywhere, through a compromised
 * account or a careless paste. So every reader that hands board text to
 * an agent runs {@link filterBoardText} on it AFTER the author gate,
 * and the gate and the filter run in one place
 * (`.rafa/specs/rafa-1635-spec-one-trust-policy.md`). Structured readers
 * (`rafa:refs`, `rafa:pr-triage`, `rafa:spec-review`, roadmap lines)
 * parse the RAW body; the filter runs on the text that goes on to a
 * prompt or a printed body.
 *
 * The filter is two steps and adds no rule of its own:
 *
 *  1. `./hidden-text.ts`'s {@link scanHiddenText}, which strips and
 *     counts every hidden shape, so a link inside an HTML comment or a
 *     collapsed `<details>` is gone before step 2 reads it.
 *  2. The link step: every link whose target fails `./link-hosts.ts`'s
 *     {@link checkLink} is replaced with {@link heldLinkMarker}'s
 *     `[link held: <host> is not on the trust.linkHosts list]`. The host
 *     stays readable and the link no longer works.
 *
 * ## The link shapes
 *
 *  - A Markdown inline link or image, `[text](target "title")`: the
 *    whole link, text and target, becomes the marker, so a held link
 *    with a badge image inside it goes whole. A link that passes keeps
 *    its text, and the shapes inside the text are read on their own.
 *  - An autolink, `<scheme:…>`. An email autolink is no link to follow
 *    and is kept.
 *  - A bare URL: a `scheme://` (the slashes either way round, escaped or
 *    not) and the extended `www.` form GitHub links, each ending as
 *    GitHub ends it, before trailing punctuation and an unbalanced `)`,
 *    and at a square bracket, which no host may hold.
 *  - An HTML `href` or `src` attribute, read anywhere rather than only
 *    inside a well-formed tag, so a tag the reader would mis-parse
 *    still has its target checked. Its value becomes the marker, in
 *    double quotes; the element stays.
 *
 * A target is checked only when it names a host or a scheme. One built
 * only of path characters (`#heading`, `../pulls`, `/owner/repo`,
 * `docs/x.md`) resolves against the page it is on and is kept. One
 * opening with two slashes, either way round, is scheme-relative and is
 * checked as the `https:` link GitHub makes of it, so its host is named.
 *
 * Code is NOT exempt, unlike in the hidden-text scan. A URL in a code
 * span or a fenced block is not a link on the page, but the agent reads
 * the raw text and can fetch it from there all the same, so the shapes
 * are read the same way inside code; the backticks stay.
 *
 * ## Every reading of a target
 *
 * A target is read the ways a renderer or a reader could read it: as
 * written, with Markdown's backslash escapes removed (CommonMark reads
 * `https://github.com\@evil.example` as a link to `evil.example`, where
 * the URL parser reads the backslash as a slash), and with HTML's
 * character references decoded (`&#64;` is `@`). It passes only when
 * every reading passes; the first refused reading names the host. A
 * named character reference other than `&amp;` is not decoded but
 * refused, since a target whose meaning this filter cannot read is not
 * one it can vouch for.
 *
 * A held target with no host (`javascript:alert(1)`, an unreadable
 * one) is named by its scheme, `javascript:`, or {@link NO_HOST_LABEL}.
 *
 * ## Until nothing changes
 *
 * Replacing a link can join what is left into a new one:
 * `[a](https://evil.example)(//other.example)` holds the first link and
 * leaves `[link held: …](//other.example)`. So the link step runs again
 * on its own answer until a pass changes nothing. A marker is never
 * read as a target, so the passes end: each one consumes a target and
 * writes none.
 *
 * {@link filterBoardText} is pure and deterministic: no network, no
 * config read, no clock. The caller resolves the lists and reads the
 * issue templates.
 */

import type { HiddenShape, HiddenTextOptions } from './hidden-text.js';
import type { LinkHostLists, LinkHostVerdict } from './link-hosts.js';

import { HIDDEN_SHAPES, scanHiddenText } from './hidden-text.js';
import { checkLink } from './link-hosts.js';

/** What {@link filterBoardText} reads beside the body. */
export interface BoardTextOptions extends HiddenTextOptions {
  /** The three `trust.linkHosts` lists, as the config layers resolved them. */
  readonly lists: LinkHostLists;
}

/** What {@link filterBoardText} held and stripped. */
export interface BoardTextReport {
  /**
   * Each host a held marker in the text names, once, in the order first
   * written: the normalised host, the scheme for a hostless target, or
   * {@link NO_HOST_LABEL}. A link inside a held link goes with it and
   * is not named.
   */
  readonly heldHosts: readonly string[];
  /** How many of each hidden shape the scan stripped; 0 for a shape not found. */
  readonly stripped: Readonly<Record<HiddenShape, number>>;
}

/** The answer of {@link filterBoardText}. */
export interface FilteredBoardText {
  /** The body with hidden text stripped and every refused link held. */
  readonly text: string;
  readonly report: BoardTextReport;
}

/** The name a held marker gives a target with neither a host nor a scheme. */
export const NO_HOST_LABEL = '(no host)';

/** The text a held link is replaced with. */
export function heldLinkMarker(host: string): string {
  return `[link held: ${host} is not on the trust.linkHosts list]`;
}

/** A whole value that is a held marker, which is never read as a target. */
const HELD_MARKER = /^\[link held: .+ is not on the trust\.linkHosts list\]$/;

/** The pass count past which the link step is taken to be looping, which the module note rules out. */
const MAX_PASSES = 64;

/** The bracketed text of a link or image, one level of nested brackets allowed. */
const LINK_TEXT = String.raw`\[(?:[^[\]\\]|\\[\s\S]|\[(?:[^[\]\\]|\\[\s\S])*\])*\]`;

/** A bare inline destination: escapes, and one level of balanced parentheses. */
const BARE_DESTINATION = String.raw`(?:\\.|[^\s()<>\\]|\((?:\\.|[^\s()<>\\])*\))*`;

/** An inline link title in any of its three quotings. */
const TITLE = String.raw`(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\((?:[^()\\]|\\[\s\S])*\))`;

/** A Markdown inline link or image: the angle-bracket target, or the bare one. */
const MARKDOWN_LINK = new RegExp(
  String.raw`!?${LINK_TEXT}\(\s*(?:<([^<>\n]*)>|(${BARE_DESTINATION}))\s*(?:${TITLE}\s*)?\)`,
  'g',
);

/** An autolink: a scheme of two to thirty-two characters, a colon, and no space or angle bracket. */
const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/g;

/** An `href` or `src` attribute and its raw value, wherever it is written. */
const URL_ATTRIBUTE = /(?<=[\s"'/])(href|src)\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi;

/** A bare URL with a scheme, starting where its scheme starts. */
const BARE_URL = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:(?:\\?[/\\]){2}[^\s<>"`[\]]*/g;

/** A bare `www.` URL, never the host a held marker names. */
const WWW_URL = /(?<![\w.+-]|\[link held: )www\.[^\s<>"`[\]]*/gi;

/** The punctuation GitHub leaves off the end of a bare URL. */
const TRAILING_PUNCTUATION = new Set(['?', '!', '.', ',', ':', ';', '*', '_', '~', '\'', '"']);

/** A target built only of path characters, which resolves against its page. */
const PATH_ONLY = /^(?![/\\]{2})[\w.~%/#?=+-]*$/;

/** A character reference: hexadecimal, decimal or named. */
const CHARACTER_REFERENCE = /&(?:#[xX]([0-9A-Fa-f]+)|#(\d+)|([A-Za-z][A-Za-z0-9]*));/g;

/** A Markdown backslash escape of ASCII punctuation. */
const MARKDOWN_ESCAPE = /\\([!-/:-@[-`{-~])/g;

/** Two slashes, either way round, opening a scheme-relative target. */
const SCHEME_RELATIVE = /^[/\\]{2}/;

/** The scheme a scheme-relative target is read with: the one GitHub serves its pages over. */
const PAGE_SCHEME = 'https:';

/** The scheme a target opens with. */
const SCHEME = /^\s*([A-Za-z][A-Za-z0-9+.-]*):/;

/** The highest code point a numeric character reference may name. */
const MAX_CODE_POINT = 0x10FFFF;

/** What a numeric character reference past the code space decodes to. */
const REPLACEMENT_CHARACTER = '�';

/** The prefix a `www.` URL is read with. */
const WWW_SCHEME = 'http://';

/** One held link in one pass: its span, what replaces it, and the host it names. */
interface Held {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly host: string;
}

/** The text with its character references decoded, or `undefined` when a named one other than `&amp;` is in it. */
function decodeReferences(text: string): string | undefined {
  let readable = true;
  const decoded = text.replace(CHARACTER_REFERENCE, (_reference: string, hex?: string, decimal?: string, name?: string) => {
    if (name !== undefined) {
      readable &&= name.toLowerCase() === 'amp';
      return '&';
    }
    const code = hex === undefined
      ? Number.parseInt(decimal ?? '', 10)
      : Number.parseInt(hex, 16);
    return code > MAX_CODE_POINT
      ? REPLACEMENT_CHARACTER
      : String.fromCodePoint(code);
  });
  return readable
    ? decoded
    : undefined;
}

function unescapeMarkdown(text: string): string {
  return text.replace(MARKDOWN_ESCAPE, '$1');
}

/** Every reading of a target (module note), the decoded ones first; `undefined` when one cannot be read. */
function readingsOf(target: string): readonly string[] | undefined {
  const unescaped = unescapeMarkdown(target);
  const decoded = decodeReferences(target);
  const unescapedDecoded = decodeReferences(unescaped);
  if (decoded === undefined || unescapedDecoded === undefined) {
    return undefined;
  }
  return [...new Set([unescapedDecoded, unescapeMarkdown(decoded), decoded, unescaped, target])];
}

function labelOf(verdict: LinkHostVerdict, target: string): string {
  if (verdict.host !== undefined) {
    return verdict.host;
  }
  const scheme = SCHEME.exec(target)?.[1];
  return scheme === undefined
    ? NO_HOST_LABEL
    : `${scheme.toLowerCase()}:`;
}

/** The host a refused target names, or `undefined` when the target passes or resolves against its page. */
function refusedHost(written: string, lists: LinkHostLists): string | undefined {
  if (PATH_ONLY.test(written)) {
    return undefined;
  }
  const target = SCHEME_RELATIVE.test(written)
    ? `${PAGE_SCHEME}${written}`
    : written;
  const readings = readingsOf(target);
  if (readings === undefined) {
    return labelOf(checkLink(target, lists), target);
  }
  for (const reading of readings) {
    const verdict = checkLink(reading, lists);
    if (!verdict.passes) {
      return labelOf(verdict, reading);
    }
  }
  return undefined;
}

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

/** A bare URL without the trailing punctuation and unbalanced `)` GitHub leaves off it. */
function trimBareUrl(url: string): string {
  let end = url.length;
  for (;;) {
    const last = url[end - 1] ?? '';
    const kept = url.slice(0, end);
    const unbalanced = last === ')' && count(kept, ')') > count(kept, '(');
    if (!TRAILING_PUNCTUATION.has(last) && !unbalanced) {
      return kept;
    }
    end -= 1;
  }
}

/**
 * Every match of a global `pattern`, each one tried from the character
 * after the last one OPENED rather than after it ended, so a match
 * inside another (an image inside a link's text) is found as well.
 */
function overlappingMatches(text: string, pattern: RegExp): RegExpExecArray[] {
  const matches: RegExpExecArray[] = [];
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    matches.push(match);
    pattern.lastIndex = match.index + 1;
  }
  return matches;
}

/** Each match whose target is refused, held whole or as `replace` writes it. */
function heldMatches(
  matches: Iterable<RegExpExecArray>,
  lists: LinkHostLists,
  read: (match: RegExpExecArray) => { readonly target: string; readonly length: number } | undefined,
  replace: (marker: string, match: RegExpExecArray) => string = (marker) => marker,
): Held[] {
  const held: Held[] = [];
  for (const match of matches) {
    const found = read(match);
    const host = found === undefined
      ? undefined
      : refusedHost(found.target, lists);
    if (found !== undefined && host !== undefined) {
      held.push({ start: match.index, end: match.index + found.length, replacement: replace(heldLinkMarker(host), match), host });
    }
  }
  return held;
}

function unquote(value: string): string {
  return value.startsWith('"') || value.startsWith('\'')
    ? value.slice(1, -1)
    : value;
}

/** Every refused link in the text, by shape, before overlaps are settled. */
function refusedLinks(text: string, lists: LinkHostLists): Held[] {
  const wholeMatch = (target: string, match: RegExpExecArray): { target: string; length: number } => ({ target, length: match[0].length });
  return [
    ...heldMatches(overlappingMatches(text, MARKDOWN_LINK), lists, (match) => wholeMatch(match[1] ?? match[2] ?? '', match)),
    ...heldMatches(text.matchAll(AUTOLINK), lists, (match) => wholeMatch(match[1] ?? '', match)),
    ...heldMatches(text.matchAll(URL_ATTRIBUTE), lists, (match) => {
      const value = unquote(match[2] ?? '').trim();
      return HELD_MARKER.test(value)
        ? undefined
        : wholeMatch(value, match);
    }, (marker, match) => `${match[1] ?? ''}="${marker}"`),
    ...heldMatches(text.matchAll(BARE_URL), lists, (match) => {
      const url = trimBareUrl(match[0]);
      return { target: url, length: url.length };
    }),
    ...heldMatches(text.matchAll(WWW_URL), lists, (match) => {
      const url = trimBareUrl(match[0]);
      return { target: `${WWW_SCHEME}${url}`, length: url.length };
    }),
  ];
}

/**
 * One pass of the link step: the text with each refused link held, the
 * leftmost and then the longest first, one inside a link already held
 * going with it; and the host each marker written names.
 */
function holdLinksOnce(text: string, lists: LinkHostLists): { readonly text: string; readonly hosts: readonly string[] } {
  const refused = refusedLinks(text, lists).sort((a, b) => a.start - b.start || b.end - a.end);
  const hosts: string[] = [];
  let filtered = '';
  let at = 0;
  for (const link of refused) {
    if (link.start < at) {
      continue;
    }
    filtered += text.slice(at, link.start) + link.replacement;
    hosts.push(link.host);
    at = link.end;
  }
  return { text: filtered + text.slice(at), hosts };
}

/**
 * Filter a raw board body for an agent: the hidden-text scan, then the
 * link step until it changes nothing (see the module note). Answers the
 * filtered text and a report of the hosts held and the shapes stripped.
 * A body with nothing hidden and no refused link comes back unchanged,
 * with an empty report.
 */
export function filterBoardText(body: string, options: BoardTextOptions): FilteredBoardText {
  const scan = scanHiddenText(body, options.templateTexts === undefined
    ? {}
    : { templateTexts: options.templateTexts });
  const hosts: string[] = [];
  let text = scan.text;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const next = holdLinksOnce(text, options.lists);
    hosts.push(...next.hosts);
    if (next.text === text) {
      return { text, report: { heldHosts: [...new Set(hosts)], stripped: scan.counts } };
    }
    text = next.text;
  }
  throw new Error(`filterBoardText: the link step still changed the text after ${MAX_PASSES} passes`);
}

/** Whether a report holds nothing: no host held and no shape stripped. */
export function boardTextReportIsEmpty(report: BoardTextReport): boolean {
  return report.heldHosts.length === 0 && HIDDEN_SHAPES.every((shape) => report.stripped[shape] === 0);
}
