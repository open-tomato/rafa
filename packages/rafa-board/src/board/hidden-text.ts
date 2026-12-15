/**
 * The hidden-text scan: what a raw board body carries that a person
 * reading the rendered page does not see, stripped and counted by shape.
 *
 * An agent is handed the RAW body, and the raw body is not what the page
 * shows: an HTML comment, a zero-width run or a collapsed `<details>`
 * renders as nothing, yet reaches the prompt whole. A trusted author
 * (`./trust.ts`) can still carry such text, through a compromised
 * account or a careless paste, so the read-time filter strips it before
 * an agent reads the body, and `rafa issue show` reports what went
 * (`.rafa/specs/rafa-1635-spec-one-trust-policy.md`, the 2026-11-18
 * hidden-text block). {@link scanHiddenText} is that strip; the filter
 * that composes it with the link check lives beside it and adds no
 * shape of its own.
 *
 * ## The shapes, in the order they are stripped
 *
 *  1. Characters, anywhere in the body, code included, since they are
 *     invisible there too, each code point counted once:
 *     `zero-width` (U+200B–U+200F, U+2060–U+2064, U+FEFF, U+00AD),
 *     `tag-character` (U+E0000–U+E007F, which spell ASCII that renders
 *     as nothing) and `bidi-control` (U+202A–U+202E, U+2066–U+2069).
 *     They go first, so a comment opener split by a zero-width
 *     character is read as the comment it becomes once the character
 *     is gone.
 *  2. `html-comment`: `<!-- … -->`, the empty `<!-->` and `<!--->`
 *     forms, and an unclosed `<!--`, which hides the rest of the body
 *     and is stripped to its end.
 *  3. HTML that hides its content, the element stripped whole from its
 *     start tag to the matching end tag (or the end of the body when it
 *     has none): `hidden-attribute` (a `hidden` attribute, never
 *     `aria-hidden`), `display-none` (a `style` holding
 *     `display: none`) and `collapsed-details` (a `<details>` without
 *     `open`). An element matching more than one is counted once, under
 *     the first of the three.
 *  4. `link-reference-definition`: a `[label]: destination "title"`
 *     line, which renders as nothing. A footnote (`[^1]: …`) renders and
 *     is kept.
 *  5. `link-title`: the `"title"` of an inline link or image, shown only
 *     on hover. The link stays; the title goes.
 *  6. `image-alt`: an image's alt text when it differs from what the
 *     page shows of the image. The page shows no text for an image, so
 *     the alt is kept only when it says nothing a reader could not
 *     already see: empty, the uploader's default `image`, or the file
 *     name the image's own URL ends in, with or without its extension.
 *     Any other alt is emptied, in `![alt](src)` and in an `<img alt>`
 *     alike. An uploader alt on an attachment URL that carries no file
 *     name is therefore emptied too.
 *
 * Shapes 2 to 6 are Markdown or HTML, so they are read where they
 * render: one that OPENS inside a fenced code block or an inline code
 * span is literal text a reader sees, and is kept. A code span or fence
 * inside a stripped element goes with it.
 *
 * ## The exempt comments
 *
 * Two kinds of HTML comment are kept, and only when closed. One opening
 * `<!-- rafa:` is rafa's own marker (`rafa:refs`, `rafa:pr-triage` and
 * the rest), which the structured readers parse off the raw body. One
 * found verbatim in a `.github/ISSUE_TEMPLATE/` file is an instruction
 * to the writer, left in by a body written from the template;
 * {@link readIssueTemplateTexts} reads those files for
 * {@link HiddenTextOptions.templateTexts}. A comment is exempt only as a
 * whole: one template comment with a line added is stripped.
 *
 * {@link scanHiddenText} is pure and deterministic: the same body and
 * template texts give the same answer, with no file, network or clock
 * read. {@link readIssueTemplateTexts} is the one function here that
 * reads the disk.
 *
 * ## Linear time
 *
 * A board body is written by anyone who can comment, so every reader
 * here runs in time linear in the body's length. Start tags are read by
 * {@link startTags}, a left-to-right scanner that judges each position
 * inside a tag once, where one regular expression tried from every `<`
 * scanned to the end of a body such as `<A <A <A …` once per `<`. No
 * pattern below holds two adjacent runs that can split the same
 * characters, the other shape of a polynomial match.
 */

import type { Dirent } from 'node:fs';

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** One shape of hidden text the scan strips, in strip order. */
export type HiddenShape =
  | 'zero-width'
  | 'tag-character'
  | 'bidi-control'
  | 'html-comment'
  | 'hidden-attribute'
  | 'display-none'
  | 'collapsed-details'
  | 'link-reference-definition'
  | 'link-title'
  | 'image-alt';

/** Every {@link HiddenShape}, in the order the scan strips them. */
export const HIDDEN_SHAPES: readonly HiddenShape[] = [
  'zero-width',
  'tag-character',
  'bidi-control',
  'html-comment',
  'hidden-attribute',
  'display-none',
  'collapsed-details',
  'link-reference-definition',
  'link-title',
  'image-alt',
];

/** What {@link scanHiddenText} reads beside the body. */
export interface HiddenTextOptions {
  /**
   * The text of each `.github/ISSUE_TEMPLATE/` file: a closed HTML
   * comment found verbatim in one of them is kept. Absent, no template
   * comment is exempt.
   */
  readonly templateTexts?: readonly string[];
}

/** The answer of {@link scanHiddenText}. */
export interface HiddenTextScan {
  /** The body with every hidden shape stripped. */
  readonly text: string;
  /** How many of each shape were stripped; 0 for a shape not found. */
  readonly counts: Readonly<Record<HiddenShape, number>>;
}

/** The folder, from a checkout's root, holding the issue templates. */
export const ISSUE_TEMPLATE_DIR: string = join('.github', 'ISSUE_TEMPLATE');

/** The opening of a comment rafa writes and its structured readers parse. */
const RAFA_COMMENT_OPEN = '<!-- rafa:';

const ZERO_WIDTH = /[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD]/g;

const TAG_CHARACTER = /[\u{E0000}-\u{E007F}]/gu;

const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/g;

/** An HTML comment: closed, one of the two empty forms, or unclosed to the end of the body. */
const HTML_COMMENT = /<!--(?:-?>|[\s\S]*?(?:-->|$))/g;

/** The first character of a start tag's name. */
const TAG_NAME_START = /[A-Za-z]/;

/** A character of a start tag's name after its first. */
const TAG_NAME_CHAR = /[A-Za-z0-9-]/;

/** Whitespace, as `\s` reads one UTF-16 unit. */
const SPACE = /\s/;

/** A character that ends an attribute's name. */
const ATTRIBUTE_NAME_STOP = /[\s"'>/=]/;

/** A character that ends an unquoted attribute value. */
const UNQUOTED_VALUE_STOP = /[\s"'=<>`]/;

/** A `display: none` declaration inside a `style` value. */
const DISPLAY_NONE = /(?:^|;)\s*display\s*:\s*none\s*(?:!important\s*)?(?:;|$)/i;

/** The HTML elements with no end tag, whose start tag is the whole element. */
const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);

/** A link reference definition, with an optional title, to the end of its line or the next. */
const REFERENCE_DEFINITION = /^ {0,3}\[(?!\^)(?:[^[\]\\\n]|\\.)+\]:[ \t]*(?:\n[ \t]*)?(?:<[^<>\n]*>|[^\s<>]\S*)(?:(?:[ \t]+|[ \t]*\n[ \t]*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*(?:\n|$)/gm;

/** The bracketed text of a link or image, one level of nested brackets allowed. */
const LINK_TEXT = String.raw`\[(?:[^[\]\\]|\\.|\[(?:[^[\]\\]|\\.)*\])*\]`;

/** An inline link destination: in angle brackets, or bare with balanced parentheses. */
const DESTINATION = String.raw`(?:<[^<>\n]*>|[^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)`;

/** An inline link or image with a title: the part kept, then the title. */
const LINK_WITH_TITLE = new RegExp(
  String.raw`(!?${LINK_TEXT}\(\s*${DESTINATION})\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\))\s*\)`,
  'g',
);

/** A Markdown image up to its destination: the alt text, then the whitespace and destination. */
const MARKDOWN_IMAGE = new RegExp(String.raw`!\[((?:[^[\]\\]|\\.|\[(?:[^[\]\\]|\\.)*\])*)\]\((\s*${DESTINATION})`, 'g');

/** The alt text GitHub's uploader writes when it has no file name to use. */
const UPLOADER_ALT = 'image';

/** A fenced code block's opening line: its fence and its info string. */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;

/** A blank line, which ends a paragraph and with it any open code span. */
const BLANK_LINE = /\n[ \t]*\n/g;

/** A span of the body, end exclusive. */
interface Span {
  readonly start: number;
  readonly end: number;
}

type Counts = Record<HiddenShape, number>;

function emptyCounts(): Counts {
  return Object.fromEntries(HIDDEN_SHAPES.map((shape) => [shape, 0])) as Counts;
}

function lineEndAt(text: string, from: number): number {
  const end = text.indexOf('\n', from);
  return end === -1
    ? text.length
    : end;
}

/** The end of the fenced block opened by `fence` on the line ending at `openEnd`. */
function fenceEnd(text: string, fence: string, openEnd: number): number {
  const closing = new RegExp(String.raw`^ {0,3}${fence[0] === '`'
    ? '`'
    : '~'}{${fence.length},}[ \t]*$`);
  let lineStart = openEnd + 1;
  while (lineStart < text.length) {
    const lineEnd = lineEndAt(text, lineStart);
    if (closing.test(text.slice(lineStart, lineEnd))) {
      return lineEnd;
    }
    lineStart = lineEnd + 1;
  }
  return text.length;
}

/** The end of the code span whose opening run of `size` backticks ends at `from`, or `undefined`. */
function codeSpanEnd(text: string, from: number, size: number): number | undefined {
  BLANK_LINE.lastIndex = from;
  const paragraphEnd = BLANK_LINE.exec(text)?.index ?? text.length;
  let index = from;
  while (index < paragraphEnd) {
    const next = text.indexOf('`', index);
    if (next === -1 || next >= paragraphEnd) {
      return undefined;
    }
    let runEnd = next;
    while (text[runEnd] === '`') {
      runEnd += 1;
    }
    if (runEnd - next === size) {
      return runEnd;
    }
    index = runEnd;
  }
  return undefined;
}

/**
 * The spans of the body that render as literal code: fenced blocks and
 * inline code spans. Read left to right, so an HTML comment opened first
 * holds its backticks, and a code span opened first holds its `<!--`.
 */
function codeSpans(text: string): Span[] {
  const spans: Span[] = [];
  let index = 0;
  while (index < text.length) {
    if (index === 0 || text[index - 1] === '\n') {
      const lineEnd = lineEndAt(text, index);
      const fence = FENCE_OPEN.exec(text.slice(index, lineEnd));
      const run = fence?.[1] ?? '';
      if (run !== '' && !(run.startsWith('`') && (fence?.[2] ?? '').includes('`'))) {
        const end = fenceEnd(text, run, lineEnd);
        spans.push({ start: index, end });
        index = end;
        continue;
      }
    }
    if (text.startsWith('<!--', index)) {
      HTML_COMMENT.lastIndex = index;
      const comment = HTML_COMMENT.exec(text);
      index += comment?.[0].length ?? 4;
      continue;
    }
    if (text[index] === '\\') {
      index += 2;
      continue;
    }
    if (text[index] === '`') {
      let runEnd = index;
      while (text[runEnd] === '`') {
        runEnd += 1;
      }
      const end = codeSpanEnd(text, runEnd, runEnd - index);
      if (end !== undefined) {
        spans.push({ start: index, end });
      }
      index = end ?? runEnd;
      continue;
    }
    index += 1;
  }
  return spans;
}

/** Whether `index` falls inside one of `spans`, which {@link codeSpans} answers in order and apart. */
function inCode(spans: readonly Span[], index: number): boolean {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const span = spans[middle] as Span;
    if (index < span.start) {
      high = middle - 1;
    } else if (index >= span.end) {
      low = middle + 1;
    } else {
      return true;
    }
  }
  return false;
}

/** Strip every match of a character class, counting each code point. */
function stripCharacters(text: string, pattern: RegExp, shape: HiddenShape, counts: Counts): string {
  return text.replace(pattern, () => {
    counts[shape] += 1;
    return '';
  });
}

/**
 * Replace each match of `pattern` that opens outside code with what
 * `rewrite` answers, counting it under `shape` when the text changed.
 */
function rewriteOutsideCode(
  text: string,
  pattern: RegExp,
  shape: HiddenShape,
  counts: Counts,
  rewrite: (match: string, groups: readonly string[]) => string,
): string {
  const spans = codeSpans(text);
  return text.replace(pattern, (match: string, ...rest: unknown[]) => {
    const offsetAt = rest.findIndex((value) => typeof value === 'number');
    if (inCode(spans, rest[offsetAt] as number)) {
      return match;
    }
    const groups = rest.slice(0, offsetAt) as string[];
    const rewritten = rewrite(match, groups);
    if (rewritten !== match) {
      counts[shape] += 1;
    }
    return rewritten;
  });
}

function isExemptComment(comment: string, templateTexts: readonly string[]): boolean {
  if (!comment.endsWith('-->')) {
    return false;
  }
  return comment.startsWith(RAFA_COMMENT_OPEN) || templateTexts.some((template) => template.includes(comment));
}

/**
 * One attribute of a start tag: its lowercased name, its unquoted value,
 * and its span in the tag, from the whitespace before it to its end.
 */
interface Attribute {
  readonly name: string;
  readonly value: string;
  readonly span: Span;
}

/** An HTML start tag found in a body: its span, its name as written, its attributes and its self-closing slash. */
interface StartTag {
  readonly span: Span;
  readonly name: string;
  readonly attributes: readonly Attribute[];
  readonly selfClosing: boolean;
}

/** Where a start tag's attribute list ends: at its `>`, or nowhere, when the text there is no attribute and no close. */
type TagEnd =
  | { readonly kind: 'close'; readonly end: number; readonly selfClosing: boolean }
  | { readonly kind: 'fail' };

/** One step of a start tag read from a position between attributes: the next attribute, or where the tag ends. */
type TagStep =
  | TagEnd
  | { readonly kind: 'attribute'; readonly name: string; readonly value: string; readonly span: Span; readonly next: number };

const TAG_FAILS: TagEnd = { kind: 'fail' };

function isSpace(character: string): boolean {
  return SPACE.test(character);
}

/** The first index from `from` whose character `keep` refuses, or the text's length. */
function skipWhile(text: string, from: number, keep: (character: string) => boolean): number {
  let index = from;
  while (index < text.length && keep(text[index] as string)) {
    index += 1;
  }
  return index;
}

/** The end of the attribute value starting at `start`: quoted to its closing quote, or unquoted; `undefined` when there is none. */
function attributeValueEnd(text: string, start: number): number | undefined {
  const quote = text[start];
  if (quote === '"' || quote === '\'') {
    const close = text.indexOf(quote, start + 1);
    return close === -1
      ? undefined
      : close + 1;
  }
  const end = skipWhile(text, start, (character) => !UNQUOTED_VALUE_STOP.test(character));
  return end === start
    ? undefined
    : end;
}

/**
 * One step of a start tag from `from`, a position right after the tag's
 * name or after an attribute: whitespace, then `>` or `/>` closes the
 * tag; otherwise whitespace and an attribute, with an optional `=` and
 * value, lead to the next step. Anything else fails the tag. Every
 * choice is forced by the next character, so a step reads its text once.
 */
function readTagStep(text: string, from: number): TagStep {
  const at = skipWhile(text, from, isSpace);
  if (text[at] === '>') {
    return { kind: 'close', end: at + 1, selfClosing: false };
  }
  if (text[at] === '/' && text[at + 1] === '>') {
    return { kind: 'close', end: at + 2, selfClosing: true };
  }
  const nameEnd = skipWhile(text, at, (character) => !ATTRIBUTE_NAME_STOP.test(character));
  if (at === from || nameEnd === at) {
    return TAG_FAILS;
  }
  const name = text.slice(at, nameEnd).toLowerCase();
  const equals = skipWhile(text, nameEnd, isSpace);
  if (text[equals] !== '=') {
    return { kind: 'attribute', name, value: '', span: { start: from, end: nameEnd }, next: nameEnd };
  }
  const valueStart = skipWhile(text, equals + 1, isSpace);
  const valueEnd = attributeValueEnd(text, valueStart);
  if (valueEnd === undefined) {
    return TAG_FAILS;
  }
  const raw = text.slice(valueStart, valueEnd);
  const value = raw.startsWith('"') || raw.startsWith('\'')
    ? raw.slice(1, -1)
    : raw;
  return { kind: 'attribute', name, value, span: { start: from, end: valueEnd }, next: valueEnd };
}

/**
 * Every HTML start tag in `text`, left to right, none overlapping:
 * `<`, a name of a letter then letters, digits or `-`, attributes each
 * after whitespace, and `>` or `/>`. A `<` that opens no such tag is
 * passed over, and the search goes on from the character after it.
 *
 * Linear in the text's length: a position between attributes leads to
 * one step, and one tag end, whichever `<` reached it, so both are
 * judged once and kept for every later `<` whose tag reaches the same
 * position.
 */
function* startTags(text: string): Generator<StartTag> {
  const steps = new Map<number, TagStep>();
  const ends = new Map<number, TagEnd>();
  const stepAt = (position: number): TagStep => {
    const known = steps.get(position);
    if (known !== undefined) {
      return known;
    }
    const step = readTagStep(text, position);
    steps.set(position, step);
    return step;
  };
  const endFrom = (from: number): TagEnd => {
    const path: number[] = [];
    let position = from;
    let end = ends.get(position);
    while (end === undefined) {
      path.push(position);
      const step = stepAt(position);
      if (step.kind !== 'attribute') {
        end = step;
        break;
      }
      position = step.next;
      end = ends.get(position);
    }
    for (const visited of path) {
      ends.set(visited, end);
    }
    return end;
  };
  let start = text.indexOf('<');
  while (start !== -1) {
    const nameEnd = TAG_NAME_START.test(text[start + 1] ?? '')
      ? skipWhile(text, start + 2, (character) => TAG_NAME_CHAR.test(character))
      : undefined;
    const end = nameEnd === undefined
      ? TAG_FAILS
      : endFrom(nameEnd);
    if (nameEnd === undefined || end.kind === 'fail') {
      start = text.indexOf('<', start + 1);
      continue;
    }
    const attributes: Attribute[] = [];
    for (let step = stepAt(nameEnd); step.kind === 'attribute'; step = stepAt(step.next)) {
      attributes.push({
        name: step.name,
        value: step.value,
        span: { start: step.span.start - start, end: step.span.end - start },
      });
    }
    yield { span: { start, end: end.end }, name: text.slice(start + 1, nameEnd), attributes, selfClosing: end.selfClosing };
    start = text.indexOf('<', end.end);
  }
}

/** Which hiding shape a start tag opens, or `undefined` for one that hides nothing. */
function hidingShape(name: string, attributes: readonly Attribute[]): HiddenShape | undefined {
  if (attributes.some((attribute) => attribute.name === 'hidden')) {
    return 'hidden-attribute';
  }
  if (attributes.some((attribute) => attribute.name === 'style' && DISPLAY_NONE.test(attribute.value))) {
    return 'display-none';
  }
  if (name === 'details' && !attributes.some((attribute) => attribute.name === 'open')) {
    return 'collapsed-details';
  }
  return undefined;
}

/**
 * The end of the element named `name` whose start tag ends at `from`,
 * nesting counted; the body's end when unclosed. A start or end tag of
 * that name runs to the next `>`; with no `>` left, no later tag of the
 * name closes, so the search stops there and never rescans the rest.
 */
function elementEnd(text: string, name: string, from: number): number {
  const opener = new RegExp(String.raw`<(/?)${name}(?=[\s/>])`, 'gi');
  opener.lastIndex = from;
  let depth = 1;
  for (let tag = opener.exec(text); tag !== null; tag = opener.exec(text)) {
    const close = text.indexOf('>', tag.index + tag[0].length);
    if (close === -1) {
      break;
    }
    depth += tag[1] === '/'
      ? -1
      : 1;
    if (depth === 0) {
      return close + 1;
    }
    opener.lastIndex = close + 1;
  }
  return text.length;
}

/** The first element outside code that hides its content: its span and shape. */
function firstHidingElement(text: string): { readonly span: Span; readonly shape: HiddenShape } | undefined {
  const spans = codeSpans(text);
  for (const tag of startTags(text)) {
    const { start, end: tagEnd } = tag.span;
    const name = tag.name.toLowerCase();
    const shape = hidingShape(name, tag.attributes);
    if (shape === undefined || inCode(spans, start)) {
      continue;
    }
    const end = VOID_ELEMENTS.has(name) || tag.selfClosing
      ? tagEnd
      : elementEnd(text, name, tagEnd);
    return { span: { start, end }, shape };
  }
  return undefined;
}

function stripHidingElements(text: string, counts: Counts): string {
  let current = text;
  for (let found = firstHidingElement(current); found !== undefined; found = firstHidingElement(current)) {
    counts[found.shape] += 1;
    current = current.slice(0, found.span.start) + current.slice(found.span.end);
  }
  return current;
}

/** The file name a destination ends in, decoded, or `''` when it has none. */
function fileNameOf(destination: string): string {
  const bare = destination
    .trim()
    .replace(/^<|>$/g, '')
    .split(/[?#]/)[0] ?? '';
  const name = bare.slice(bare.lastIndexOf('/') + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Whether an alt text says nothing the page does not already show: see the module note. */
function altIsVisible(alt: string, destination: string): boolean {
  const said = alt.trim().toLowerCase();
  if (said === '' || said === UPLOADER_ALT) {
    return true;
  }
  const fileName = fileNameOf(destination).toLowerCase();
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0
    ? fileName.slice(0, dot)
    : fileName;
  return fileName !== '' && (said === fileName || said === stem);
}

/** An `<img>` start tag's text with its alt attribute removed when the alt is not visible. */
function rewriteImageTag(written: string, tag: StartTag): string {
  if (tag.name.toLowerCase() !== 'img') {
    return written;
  }
  const alt = tag.attributes.find((attribute) => attribute.name === 'alt');
  const source = tag.attributes.find((attribute) => attribute.name === 'src')?.value ?? '';
  if (alt === undefined || altIsVisible(alt.value, source)) {
    return written;
  }
  return written.slice(0, alt.span.start) + written.slice(alt.span.end);
}

/** Every `<img>` start tag outside code with an alt it should not carry, rewritten, each counted as `image-alt`. */
function rewriteImageTags(text: string, counts: Counts): string {
  const spans = codeSpans(text);
  const parts: string[] = [];
  let kept = 0;
  for (const tag of startTags(text)) {
    if (inCode(spans, tag.span.start)) {
      continue;
    }
    const written = text.slice(tag.span.start, tag.span.end);
    const rewritten = rewriteImageTag(written, tag);
    if (rewritten === written) {
      continue;
    }
    counts['image-alt'] += 1;
    parts.push(text.slice(kept, tag.span.start), rewritten);
    kept = tag.span.end;
  }
  parts.push(text.slice(kept));
  return parts.join('');
}

/**
 * Strip every hidden shape from a raw board body and count each by
 * shape: see the module note for the shapes, their order, what code
 * keeps and which comments are exempt. A body carrying none comes back
 * unchanged, with every count 0.
 */
export function scanHiddenText(body: string, options: HiddenTextOptions = {}): HiddenTextScan {
  const templateTexts = options.templateTexts ?? [];
  const counts = emptyCounts();
  let text = stripCharacters(body, ZERO_WIDTH, 'zero-width', counts);
  text = stripCharacters(text, TAG_CHARACTER, 'tag-character', counts);
  text = stripCharacters(text, BIDI_CONTROL, 'bidi-control', counts);
  text = rewriteOutsideCode(text, HTML_COMMENT, 'html-comment', counts, (comment) => isExemptComment(comment, templateTexts)
    ? comment
    : '');
  text = stripHidingElements(text, counts);
  text = rewriteOutsideCode(text, REFERENCE_DEFINITION, 'link-reference-definition', counts, () => '');
  text = rewriteOutsideCode(text, LINK_WITH_TITLE, 'link-title', counts, (_link, [kept]) => `${kept ?? ''})`);
  text = rewriteOutsideCode(text, MARKDOWN_IMAGE, 'image-alt', counts, (image, [alt, destination]) => altIsVisible(alt ?? '', destination ?? '')
    ? image
    : `![](${destination ?? ''}`);
  text = rewriteImageTags(text, counts);
  return { text, counts };
}

/**
 * The text of every file directly in `<root>/.github/ISSUE_TEMPLATE/`,
 * in file-name order, for {@link HiddenTextOptions.templateTexts}. A
 * checkout with no such folder answers `[]`; any other read failure is
 * thrown, since a template that could not be read would strip the
 * comments it exempts without saying why.
 */
export async function readIssueTemplateTexts(root: string): Promise<readonly string[]> {
  const folder = join(root, ISSUE_TEMPLATE_DIR);
  let entries: Dirent[];
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return [];
    }
    throw error;
  }
  const names = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  return Promise.all(names.map((name) => readFile(join(folder, name), 'utf8')));
}
