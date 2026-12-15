/**
 * The epic context `plan create` hands the planner: the epic a spec issue
 * belongs to, with the epic's number, title and acceptance criteria. In
 * `labels` mode, the default, it is found by the issue's `epic:<slug>`
 * label; in `native` mode, by its sub-issue parent (see "The mode").
 *
 * In `labels` mode an epic is an issue labelled `type:epic` and `epic:<slug>`, and its
 * members are the issues carrying that `epic:<slug>` label
 * (`./epics.ts`). The spec issue's labels are already in hand when
 * `plan create` runs under `--issue` or `--next`, so the slug costs no
 * read; finding the epic costs ONE, and reading its author one more
 * (see "The author gate, and the filter after it"):
 *
 * ```
 * gh issue list --state all --label type:epic --label epic:<slug> --limit 20 --json number,title,body,state,stateReason,labels
 * ```
 *
 * `--state all` because membership is the label and not the epic's
 * state: a closed epic still owns its criteria, and a closed epic and an
 * open one sharing a slug are the ambiguity warned about below rather
 * than one silently chosen. The rows are checked by
 * `./roadmap-board.ts`'s {@link parseBoardListing}, the board listing's
 * own rule, so a row missing a field is refused the same way there and
 * here. The criteria are {@link readEpicBody}'s reading of the body,
 * handed on through the read-time filter and otherwise as written.
 *
 * ## The mode
 *
 * Which epic the spec issue is in is a relationship, read in the mode
 * `board.relationships` names through the board's relationships port
 * (`./relations/port.ts`), {@link EpicContextOptions.relations}; left
 * out, the mode is `labels` (`LABELS_READS`), what every caller before
 * the port read.
 *
 * - In `labels` mode the epic is found by the issue's `epic:<slug>`
 *   label with the one command above, and everything below reads as it
 *   did before the port.
 * - In `native` mode no `epic:` label is read and no `--label` list is
 *   sent: the epic is the issue's sub-issue `parent`, read by the port's
 *   `epicOf` over the board listing, and its title and body are the
 *   parent's row on that listing. The listing is
 *   {@link EpicContextOptions.listing} when the caller holds one, and
 *   costs no read; otherwise it is ONE board listing read in the native
 *   mode (`createGhBoardListing`, `./roadmap-board.ts`). A native epic
 *   is named by its number and title, so {@link EpicContext.slug} is
 *   null.

 * ## Null, and when it warns
 *
 * {@link readEpicContext} never throws and never refuses: the epic is
 * context for the planner, and a plan made without it is the plan made
 * before epics existed. It answers null in six cases:
 *
 * - the issue carries no `epic:` label: SILENTLY, sending nothing,
 *   because a spec outside any epic is the ordinary case and its prompt
 *   must stay byte-identical to the one made before epics;
 * - the issue carries two or more `epic:` labels, sending nothing: a
 *   warning names them, since the issue is in two epics and neither is
 *   picked;
 * - no `type:epic` issue carries the slug: a warning names the label;
 * - two or more do: a warning names every epic found;
 * - the command failed or answered anything but a list of issues: a
 *   warning carries the refusal;
 * - the epic found was opened by an author the gate does not trust, or
 *   its author could not be read: a warning names why (see "The author
 *   gate, and the filter after it").
 *
 * In `native` mode it answers null SILENTLY for an issue with no parent,
 * the ordinary case, and after one warning when the listing read failed
 * or lacks the native fields, when the listing holds no row for the
 * issue, or when its parent is no epic on the listing (another
 * repository's issue, or a row not typed `epic`).
 *
 * An epic found whose body has no criteria section is still answered,
 * with `criteria` null, and without a warning: the missing section is a
 * body problem `rafa doctor` reports, and the number and title are
 * still context.
 *
 * ## The author gate, and the filter after it
 *
 * The epic's title and criteria go into the planning prompt, so they
 * are board text an agent reads, held to the rule every such reader
 * keeps: the author gate first, then `./board-text.ts`'s read-time
 * filter on the text handed on. Once an epic is found, in either mode,
 * its author is read with ONE more command, the same in both, since
 * neither listing carries an author:
 *
 * ```
 * gh issue view <epic> --json author
 * ```
 *
 * and weighed with `./trust.ts`'s {@link readBoardTrust} over
 * {@link EpicContextOptions.trust}, the same trust the spec issue's own
 * check 0 was read through, so a login both issues share spends no
 * second lookup. An author the reading refuses, and a read that fails
 * or names no author, answers null in either mode after one warning
 * naming the epic, the login and {@link trustRefusalClause}'s reason
 * (or the failed read), and the spec is planned without its epic. It IGNORES rather than refuses, like the
 * spec-review comment, because the epic is context and a plan made
 * without it is the plan made before epics existed; what an untrusted
 * epic could take is the prompt, and it takes none of it.
 *
 * A trusted epic's title and criteria then go through
 * {@link filterBoardText} over {@link EpicContextOptions.text}, each on
 * its own, so a hidden shape or a link to a host on no list never
 * reaches the prompt. The criteria section is found on the RAW body, as
 * `rafa doctor` reads it (`./epic-body.ts`), and the filter runs on the
 * text the section holds.
 *
 * Nothing here spawns: the commands go through the {@link GhRunner}
 * seam, and every case in `./epic-context.test.ts` and
 * `./epic-context-native.test.ts` plants the answer it reads.
 */
import type { BoardTextOptions } from './board-text.js';
import type { EpicRelations } from './epics.js';
import type { BoardIssue } from './roadmap-board.js';
import type { BoardTrust } from './trust.js';
import type { GhRunner } from '../adapters/tracker/github.js';
import type { Output } from '@open-tomato/rafa/ports';

import { isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';
import { activeOutput } from '@open-tomato/rafa/core/output';

import { filterBoardText } from './board-text.js';
import { readEpicBody } from './epic-body.js';
import { EPIC_LABEL_PREFIX, epicSlugsOf } from './epics.js';
import { LABELS_READS } from './relations/labels.js';
import { BOARD_LIST_FIELDS, createGhBoardListing, parseBoardListing } from './roadmap-board.js';
import { readBoardTrust, trustRefusalClause } from './trust.js';

/** The label every epic issue carries. */
export const EPIC_TYPE_LABEL = 'type:epic';

/** How many epics the lookup lists: enough to name every epic sharing a slug. */
export const EPIC_CONTEXT_LIMIT = 20;

/** What every warning opens with. */
const PREFIX = 'epic context';

/** The epic a spec issue belongs to, as the planner is given it. */
export interface EpicContext {
  /** The epic issue's number. */
  readonly number: number;
  /** The epic issue's title. */
  readonly title: string;
  /** The slug its `epic:` label and the spec issue's share; null in `native` mode, where an epic has none. */
  readonly slug: string | null;
  /** The acceptance criteria as the read-time filter answers them, or null when the body has none. */
  readonly criteria: string | null;
}

/** An epic found on the board, before its author is read; see the module note. */
interface FoundEpic {
  readonly number: number;
  readonly title: string;
  readonly slug: string | null;
  /** The epic's body, raw, as the listing answered it. */
  readonly body: string;
}

/** What {@link readEpicContext} reads. */
export interface EpicContextOptions {
  /** The spec issue's number, for a warning. */
  readonly issue: number;
  /** Every label on the spec issue. */
  readonly labels: readonly string[];
  /** Runs the `gh` commands the lookup sends. */
  readonly gh: GhRunner;
  /** The permission lookup, the allow-list and the repository label the epic's author is weighed with. */
  readonly trust: BoardTrust;
  /** The `trust.linkHosts` lists and issue templates the title and criteria are filtered with. */
  readonly text: BoardTextOptions;
  /** Where a warning goes; the active output when left out. */
  readonly output?: Output;
  /** The board's relationships, which read the issue's epic; `labels` mode when left out. */
  readonly relations?: EpicRelations;
  /**
   * The board listing the caller already holds, read in the `native`
   * mode; read by `native` only, which lists the board once when it is
   * left out. See the module note.
   */
  readonly listing?: readonly BoardIssue[];
}

/** The arguments the `labels`-mode lookup hands `gh` for `slug`. */
export function epicContextArgs(slug: string): readonly string[] {
  return Object.freeze([
    'issue', 'list',
    '--state', 'all',
    '--label', EPIC_TYPE_LABEL,
    '--label', `${EPIC_LABEL_PREFIX}${slug}`,
    '--limit', String(EPIC_CONTEXT_LIMIT),
    '--json', BOARD_LIST_FIELDS,
  ]);
}

/** The arguments the author read hands `gh` for epic `number`; see the module note. */
export function epicAuthorArgs(number: number): readonly string[] {
  return Object.freeze(['issue', 'view', String(number), '--json', 'author']);
}

/** `#1, #2` for a warning. */
function numbersOf(numbers: readonly number[]): string {
  return numbers.map((number) => `#${String(number)}`).join(', ');
}

/** The one epic `slug` names, or null after warning why there is none. */
async function findEpic(slug: string, options: EpicContextOptions, output: Output): Promise<FoundEpic | null> {
  const id = `issue #${String(options.issue)}`;
  const label = `${EPIC_LABEL_PREFIX}${slug}`;
  const args = epicContextArgs(slug);
  const command = `gh ${args.join(' ')}`;
  const result = await options.gh(args);
  if (!result.ok) {
    const written = result.stderr.trim() || result.stdout.trim() || 'nothing';
    output.warn(`${PREFIX}: ${command} failed (${written}); ${id} is planned without its epic`);
    return null;
  }
  let epics;
  try {
    epics = parseBoardListing(result.stdout, command);
  } catch (error) {
    output.warn(`${PREFIX}: ${messageOf(error)}; ${id} is planned without its epic`);
    return null;
  }
  const [epic, ...others] = epics;
  if (epic === undefined) {
    output.warn(`${PREFIX}: ${id} carries "${label}" but no "${EPIC_TYPE_LABEL}" issue does; it is planned without an epic`);
    return null;
  }
  if (others.length > 0) {
    const found = numbersOf(epics.map((each) => each.number));
    output.warn(`${PREFIX}: ${id} carries "${label}" and ${String(epics.length)} epics carry it (${found}); it is planned without an epic`);
    return null;
  }
  return { number: epic.number, title: epic.title, slug, body: epic.body };
}

/** The login `gh issue view <epic> --json author` names, or the failed read; never throws. */
async function readEpicAuthor(epic: number, gh: GhRunner): Promise<{ readonly login: string; readonly failure: string | null }> {
  const args = epicAuthorArgs(epic);
  const command = `gh ${args.join(' ')}`;
  const result = await gh(args);
  if (!result.ok) {
    const written = result.stderr.trim() || result.stdout.trim() || 'nothing';
    return { login: '', failure: `${command} failed (${written})` };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(result.stdout) as unknown;
  } catch {
    return { login: '', failure: `${command} wrote output that is not JSON` };
  }
  const author = isMapping(payload)
    ? payload['author']
    : null;
  const login = isMapping(author)
    ? author['login']
    : null;
  return typeof login === 'string' && login !== ''
    ? { login, failure: null }
    : { login: '', failure: `${command} named no author` };
}

/** {@link gateEpic} before its catch. */
async function weighEpic(found: FoundEpic, options: EpicContextOptions, output: Output): Promise<EpicContext | null> {
  const id = `issue #${String(options.issue)}`;
  const epic = `epic #${String(found.number)}`;
  const author = await readEpicAuthor(found.number, options.gh);
  if (author.failure !== null) {
    output.warn(`${PREFIX}: ${author.failure}, so ${epic}'s author is not trusted; ${id} is planned without its epic`);
    return null;
  }
  const reading = await readBoardTrust(options.trust, author.login);
  if (!reading.trusted) {
    output.warn(`${PREFIX}: ${epic} was opened by ${author.login}, ${trustRefusalClause(options.trust.repo, reading)}; ${id} is planned without its epic`);
    return null;
  }
  const criteria = readEpicBody(found.body).criteria;
  return Object.freeze({
    number: found.number,
    title: filterBoardText(found.title, options.text).text,
    slug: found.slug,
    criteria: criteria === null
      ? null
      : filterBoardText(criteria, options.text).text,
  });
}

/**
 * The epic `found` as the planner is handed it, or null after one
 * warning: its author weighed over `options.trust`, then its title and
 * criteria through the read-time filter. Never throws: anything thrown
 * on the way is one more warning and a plan without the epic. See the
 * module note.
 */
async function gateEpic(found: FoundEpic, options: EpicContextOptions, output: Output): Promise<EpicContext | null> {
  try {
    return await weighEpic(found, options, output);
  } catch (error) {
    output.warn(`${PREFIX}: ${messageOf(error)}; issue #${String(options.issue)} is planned without its epic`);
    return null;
  }
}

/** The board listing the `native` mode reads: the caller's, or one listing read over `options.gh`. */
function nativeListing(options: EpicContextOptions): Promise<readonly BoardIssue[]> {
  return options.listing === undefined
    ? createGhBoardListing({ gh: options.gh, mode: 'native' })()
    : Promise.resolve(options.listing);
}

/** The epic the spec issue's `parent` names on `listing`, or null, silently or after one warning; see the module note. */
function nativeEpicOn(listing: readonly BoardIssue[], options: EpicContextOptions, relations: EpicRelations, output: Output): FoundEpic | null {
  const id = `issue #${String(options.issue)}`;
  const row = listing.find((each) => each.number === options.issue);
  if (row === undefined) {
    output.warn(`${PREFIX}: the board listing holds no ${id}; it is planned without its epic`);
    return null;
  }
  const epicOf = relations.read(listing).epicOf(row);
  if (epicOf.kind === 'none') return null;
  if (epicOf.kind === 'unresolved') {
    const marks = epicOf.marks.map((each) => each.mark).join(', ');
    output.warn(`${PREFIX}: ${id}'s parent ${marks} is no epic on the board; it is planned without an epic`);
    return null;
  }
  const epic = listing.find((each) => each.number === epicOf.epic);
  if (epic === undefined) return null;
  return { number: epic.number, title: epic.title, slug: null, body: epic.body };
}

/** The `native`-mode lookup: the issue's parent on the board listing; never throws. */
async function readNativeEpicContext(options: EpicContextOptions, relations: EpicRelations): Promise<EpicContext | null> {
  const output = options.output ?? activeOutput();
  try {
    const found = nativeEpicOn(await nativeListing(options), options, relations, output);
    return found === null
      ? null
      : await gateEpic(found, options, output);
  } catch (error) {
    output.warn(`${PREFIX}: ${messageOf(error)}; issue #${String(options.issue)} is planned without its epic`);
    return null;
  }
}

/**
 * The epic the spec issue belongs to, with its criteria, or null. In
 * `labels` mode, the one its `epic:` label names: null silently for an
 * issue with no such label, after one warning otherwise, sending at most
 * the lookup and the epic's author read. In `native` mode, its `parent`
 * on the board listing. Either way the epic found is answered only when
 * its author is trusted, its title and criteria filtered. See the
 * module note.
 */
export async function readEpicContext(options: EpicContextOptions): Promise<EpicContext | null> {
  const relations = options.relations ?? LABELS_READS;
  if (relations.mode === 'native') return readNativeEpicContext(options, relations);
  const slugs = epicSlugsOf(options.labels);
  const [slug, ...others] = slugs;
  if (slug === undefined) return null;
  const output = options.output ?? activeOutput();
  if (others.length > 0) {
    const labels = slugs.map((each) => `"${EPIC_LABEL_PREFIX}${each}"`).join(', ');
    output.warn(`${PREFIX}: issue #${String(options.issue)} carries ${String(slugs.length)} epic labels (${labels}); it is planned without an epic`);
    return null;
  }
  const found = await findEpic(slug, options, output);
  return found === null
    ? null
    : gateEpic(found, options, output);
}
