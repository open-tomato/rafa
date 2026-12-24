/**
 * The pinned resolve plans: where they are found, and how one is filled
 * for the pull request it is about to be run against.
 *
 * `rafa pr triage --resolve` does not ask a model how to clear a
 * mechanical failure; it runs a plan that already says how
 * (`.rafa/specs/rafa-20-pr-commands.md`). One plan ships per SIMPLE triage
 * class, and one for each class in `PINNED_PLAN_ONLY_CLASSES` — `ci-test`,
 * which is not simple and whose plan the resolve route runs only when
 * every failing case reads as the change's own — beside this module in
 * `packages/rafa-pr/src/pr/plans/`, and the
 * ORDINARY loop runs it, so its commits, its reports and its effort rows
 * are the usual ones. This module is the seam between the two: it
 * answers the plan's text for a class, with the pull-request-specific
 * values already substituted, and it knows nothing about worktrees,
 * budgets or attempts.
 *
 * ## Where a plan is looked for, and why in that order
 *
 * `src/plan.ts`'s `readPlanFormat` answers the same constraint, reading
 * the rafa tier under the bundle's directory. `bun build` bundles
 * TypeScript only, so the markdown has to be COPIED into `dist/` by the
 * build script, and a module inlined
 * into a bundle answers the BUNDLE's directory from `import.meta.url` —
 * `dist/`, where `cli.js` sits, and not `dist/pr/plans/`. So:
 *
 *   1. `<moduleDir>/plans/<name>.md`, which is
 *      `dist/plans/<name>.md` in a build: the directory this one is
 *      copied to, beside `cli.js`. {@link PINNED_PLANS_DIRNAME} is that
 *      directory's name, spelled here so the build script and the
 *      reader name it once.
 *   2. `<moduleDir>/<name>.md`, which is this module's own directory
 *      when it runs from the checkout, where the plans sit beside the
 *      source that reads them.
 *
 * Neither candidate is reachable from the other layout: a checkout has
 * no `packages/rafa-pr/src/pr/plans/plans/`, and a build has no markdown
 * loose in `dist/`, so the order costs one `existsSync` and never picks
 * the wrong copy. {@link readPinnedPlan} names BOTH paths when it finds
 * neither, because the way this fails in the field is a build that
 * dropped the copy step, and a message naming only the checkout path
 * sends the reader to a file that is there.
 *
 * ## The slots, and why `{agent=…}` is not one
 *
 * A plan is a template with `{SLOT}` tokens in it. A plan document
 * ALREADY uses braces for something else: `{agent=loop-implementer}` is
 * the declaration the loop routes a task by (`context/workflow.md`), and
 * a fill that treated it as an unfilled slot would refuse every plan
 * that ships. So a slot is UPPER_SNAKE and nothing else
 * ({@link SLOT_PATTERN}): `{CONFLICT_FILES}` is a slot,
 * `{agent=loop-implementer}` is not, and no spelling of an agent name
 * can become one, since the grammar puts `agent=` at its head in lower
 * case.
 *
 * {@link fillPinnedPlan} therefore refuses a template with an
 * UPPER_SNAKE token left in it after the substitution. That refusal is
 * the point of the pattern: a slot renamed in the markdown and not here
 * would otherwise ship a plan telling an agent to resolve
 * `{CONFLICT_FILES}`, which reads like an instruction and is not one.
 *
 * Substitution goes through a REPLACER FUNCTION rather than a string
 * replacement. `String.replaceAll` reads `$&`, `$'`, `` $` `` and `$1`
 * out of a string replacement, so a conflicting path or a log line
 * holding a dollar sign would be rewritten into something else; a
 * function replacement is handed the value verbatim. A case drives a
 * value of `$&` through to hold that.
 *
 * A value handed for a slot the template does not carry is silently
 * unused, which is what lets one value map serve all five plans: only
 * the two conflict plans carry `{CONFLICT_SENTENCE}`, `{CONFLICT_FILES}`
 * and `{BASE}`, only the three CI plans carry `{FAILING_LOG}`, and only
 * the test plan carries `{FAILING_CASES}`. Every fill answers all five
 * slots, and each plan takes the ones its own text asks for.
 *
 * ## The base, which is the pull request's and not `main`
 *
 * The two conflict plans merge the base into the branch and, for the
 * lockfile, take the base's `bun.lock`. Both spell that ref as
 * `origin/{BASE}`, and {@link PinnedPlanFill.base} fills it with the
 * branch the pull request targets — `baseRefName`, which
 * `packages/rafa-pr/src/commands/pr/triage-resolve.ts` reads off the
 * pull request it is resolving. A plan that named `origin/main` outright
 * would merge the wrong branch into every pull request opened against an
 * integration or stretch branch, and a conflict cleared against `main` is
 * not the conflict GitHub reported (#636). The field is REQUIRED rather
 * than defaulting to `main` for that reason: a caller that forgot it
 * would otherwise get the old bug back with no error to say so.
 *
 * ## Filled from the triage block, and from ONE conflict sentence
 *
 * {@link pinnedPlanValues} reads its values out of the `rafa:triage`
 * block the last assessment stored in the pull request's comment
 * (`../triage/comment.ts`), which is the only record of what was
 * classified and from which files. Every field of that block is
 * nullable — it is parsed back out of a comment an older rafa may have
 * written, or a person may have edited — so each slot has a stated
 * answer for a null: {@link NO_CONFLICT_FILES} stands in for files that
 * were not recorded, and it is a sentence telling the agent where to
 * look rather than an empty string, because an empty string would read
 * as a plan that had nothing to say.
 *
 * The class is taken as an ARGUMENT and not from `block.class`. That
 * field is verbatim untrusted text by contract, so that an unknown word
 * is still reported; the caller resolving which plan to run has a
 * checked {@link TriageClass} in hand already, and letting the block
 * pick the file would mean a hand-edited comment choosing which plan
 * runs.
 *
 * The conflict sentence is NOT written here. It lives in
 * `../conflict-sentence.ts`, the one source `buildWrapUpPrompt`
 * (`packages/rafa-run/src/start/wrap-up.ts`) reads it from as well: the wrap-up prompt
 * and these plans must say the same thing about a mechanical conflict,
 * and the only way two readers cannot drift is one source. This module
 * is a reader of that source, not a second copy of it.
 *
 * `PinnedPlanFill.conflictSentence` stays an OPTIONAL override of that
 * default so a case can drive a sentence it can tell apart from the
 * shipped one — a fill test asserting the default text would pass on a
 * module that inlined its own copy of it, because the two strings would
 * be equal. Nothing in the product passes it.
 *
 * ## The failing log, which the triage block does not hold
 *
 * `{FAILING_LOG}` is the one slot with no answer in the comment. The
 * `rafa:triage` block records the class, the files and the attempts and
 * never the log; the excerpt lives in the assessment's evidence
 * (`../triage/evidence.ts`), which the caller has in hand at the moment
 * it resolves. So {@link PinnedPlanFill} takes an {@link ExcerptReading}
 * — what `excerptLines` (`../triage/follow-up.ts`) answers, the same
 * reader the follow-up prompt is capped by — and a fill without one
 * still answers the slot, with {@link NO_FAILING_LOG} telling the agent
 * to go and read the log itself rather than with an empty fence that
 * would read as a job that logged nothing.
 *
 * Two things are done to that excerpt here, and both are about where it
 * lands:
 *
 *   - It is capped AGAIN, at {@link FAILING_LOG_EXCERPT_LINES}, the
 *     same count and for the same reason `../triage/follow-up.ts` gives
 *     for re-capping: this text goes in the plan's `rafa:context` block,
 *     which `packages/rafa/src/plan/inject.ts` renders into EVERY task session of the
 *     resolve run, so an uncapped excerpt is paid for once per TASK
 *     rather than once per resolve. The two omission counts are added,
 *     as they are there.
 *   - Every line is QUOTED with a `>` rather than fenced. A log line is
 *     untrusted text arriving inside a fenced block, and a bare
 *     three-backtick line in it CLOSES the `rafa:context` fence early
 *     (`packages/rafa/src/core/plan/blocks.ts` takes any fence at least as long as the
 *     opening one), spilling the rest of the log into the document as
 *     markdown, where a `- [ ] ` line is read as a TASK. A fence one
 *     backtick longer, the trick `../triage/follow-up.ts` uses, does not
 *     help INSIDE a fence for exactly that reason. A `>` prefix cannot
 *     close a fence, cannot match `parsePlan`'s task patterns — they are
 *     anchored at the start of the line — and survives the injection,
 *     where the context body is rendered as prose and not as a fence.
 *
 * ## The failing cases, which the caller reads
 *
 * `{FAILING_CASES}` is the test plan's list of the cases the resolve
 * route read as `reached`: red at the head when run alone, green at the
 * base. The triage block holds no cases either, so
 * {@link PinnedPlanFill.failingCases} takes them as the caller read them,
 * each a {@link FailingCase} — the file and name half of what
 * `testFailureOf` (`@open-tomato/rafa/triage/test-failure`) answers. A
 * case name is read out of the failing log, so it is untrusted text in
 * the same `rafa:context` block, and each line is quoted with `>` for
 * the same reasons the log is; a file is backticked, and a case whose
 * file was not read says so in words rather than naming none. A fill
 * with no cases answers {@link NO_FAILING_CASES}, a sentence telling the
 * agent to read the cases off the log's `(fail)` lines itself.
 */
import type { TriageClass } from '../triage/classes.js';
import type { TriageBlock } from '../triage/comment.js';
import type { ExcerptReading } from '../triage/follow-up.js';
import type { TestFailure } from '@open-tomato/rafa/triage/test-failure';

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MECHANICAL_CONFLICT_SENTENCE } from '../conflict-sentence.js';
import {
  DEPENDENCY_BUMP_SIMPLE_CLASSES,
  PINNED_PLAN_ONLY_CLASSES,
  SIMPLE_TRIAGE_CLASSES,
} from '../triage/classes.js';
import { excerptCaption, FOLLOW_UP_EXCERPT_LINES } from '../triage/follow-up.js';

/** This module's own directory, the default both lookups start from. */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * The directory the build copies these plans to, beside `cli.js`; see
 * the module note on where a plan is looked for.
 */
export const PINNED_PLANS_DIRNAME = 'plans';

/**
 * Every class a pinned plan ships for: the classes `isSimpleTriageClass`
 * can answer true for, other than the conversion, then
 * `PINNED_PLAN_ONLY_CLASSES`, which are not simple; in `TRIAGE_CLASSES`
 * order.
 *
 * Derived from the three lists in `../triage/classes.ts` rather than
 * written out again, so a class added to one of them is a class this
 * module claims a plan for — and `load.test.ts` reads the directory, so
 * the claim fails loudly at that point instead of at the first resolve.
 */
export const PINNED_PLAN_CLASSES: readonly TriageClass[] = Object.freeze([
  ...SIMPLE_TRIAGE_CLASSES,
  ...DEPENDENCY_BUMP_SIMPLE_CLASSES,
  ...PINNED_PLAN_ONLY_CLASSES,
]);

/** The name a class's plan file carries, without its directory. */
export function pinnedPlanFileName(triageClass: TriageClass): string {
  return `resolve-${triageClass}.md`;
}

/** Whether a pinned plan ships for a class; see {@link PINNED_PLAN_CLASSES}. */
export function hasPinnedPlan(triageClass: TriageClass): boolean {
  return PINNED_PLAN_CLASSES.includes(triageClass);
}

/**
 * Where a class's plan is looked for, in order: the build's copy beside
 * `cli.js`, then this module's own directory in a checkout.
 *
 * @param moduleDir The directory the reader starts from, normally the
 * directory of whichever file `import.meta.url` resolved to.
 */
export function pinnedPlanCandidates(
  moduleDir: string,
  triageClass: TriageClass,
): string[] {
  const name = pinnedPlanFileName(triageClass);
  return [
    join(moduleDir, PINNED_PLANS_DIRNAME, name),
    join(moduleDir, name),
  ];
}

/** What a plan lookup may be pointed at another directory with. */
export interface PinnedPlanLookup {
  /** Where to look from; this module's own directory unless given. */
  readonly moduleDir?: string | undefined;
}

/**
 * The unfilled text of a class's pinned plan, from the first of
 * {@link pinnedPlanCandidates} that exists.
 *
 * @throws Error when the class ships no plan, naming the classes that
 * do, or when no candidate exists, naming every path it looked at.
 */
export function readPinnedPlan(
  triageClass: TriageClass,
  lookup: PinnedPlanLookup = {},
): string {
  if (!hasPinnedPlan(triageClass)) {
    throw new Error(
      `No pinned resolve plan ships for ${triageClass}; `
      + `one ships for ${PINNED_PLAN_CLASSES.join(', ')}`,
    );
  }
  const candidates = pinnedPlanCandidates(lookup.moduleDir ?? MODULE_DIR, triageClass);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(
      `The pinned resolve plan for ${triageClass} is missing: `
      + `no file at ${candidates.join(' or ')}`,
    );
  }
  return readFileSync(found, 'utf8');
}

/**
 * What a slot looks like: `{` then UPPER_SNAKE then `}`, which
 * `{agent=loop-implementer}` is not. See the module note.
 */
const SLOT_PATTERN = /\{[A-Z][A-Z0-9_]*\}/g;

/** The slot the two conflict plans carry the shared conflict sentence in. */
export const CONFLICT_SENTENCE_SLOT = 'CONFLICT_SENTENCE';

/** The slot the two conflict plans carry the conflicting paths in. */
export const CONFLICT_FILES_SLOT = 'CONFLICT_FILES';

/**
 * What stands in for the conflicting paths when the triage block
 * recorded none; see the module note on nullable fields.
 */
export const NO_CONFLICT_FILES = 'the paths `git status` reports as conflicted';

/**
 * The slot the two conflict plans carry the pull request's base branch
 * in, as `origin/{BASE}`; see the module note on the base.
 */
export const BASE_SLOT = 'BASE';

/** The slot the two CI plans carry the failing job's log excerpt in. */
export const FAILING_LOG_SLOT = 'FAILING_LOG';

/**
 * How many excerpt lines a filled plan shows, counted from the END: the
 * same cap `../triage/follow-up.ts` shows a prompt with, so no reader of
 * one triage sees lines another was denied. See the module note.
 */
export const FAILING_LOG_EXCERPT_LINES: number = FOLLOW_UP_EXCERPT_LINES;

/**
 * What stands in for the excerpt when the fill carried none; see the
 * module note on the failing log.
 */
export const NO_FAILING_LOG: string
  = 'No failing-job log was carried into this plan. Read it yourself with'
    + ' `gh run view <run-id> --log-failed` before changing anything, and say that'
    + ' the excerpt was missing rather than guessing what failed.';

/** The slot the test plan carries the failing cases in. */
export const FAILING_CASES_SLOT = 'FAILING_CASES';

/**
 * What stands in for the failing cases when the fill carried none; see
 * the module note on the failing cases.
 */
export const NO_FAILING_CASES: string
  = 'No failing case was carried into this plan. Read the cases yourself off the'
    + ' `(fail)` lines of the failing job\'s log before changing anything, and say'
    + ' that the list was missing rather than guessing which cases failed.';

/**
 * What stands in for a case's test file when the log named none.
 */
export const NO_CASE_FILE = 'a test file the log did not name';

/** One failing case as a plan names it: its test file and its case name. */
export type FailingCase = Pick<TestFailure, 'file' | 'name'>;

/**
 * A template with every `{SLOT}` replaced by its value.
 *
 * A value for a slot the template does not carry is unused. A slot the
 * values do not cover is an error, not an empty string.
 *
 * @throws Error when a slot is left unfilled, naming it.
 */
export function fillPinnedPlan(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  const missing: string[] = [];
  const filled = template.replaceAll(SLOT_PATTERN, (token) => {
    const name = token.slice(1, -1);
    const value = values[name];
    if (value === undefined) {
      missing.push(token);
      return token;
    }
    return value;
  });
  if (missing.length > 0) {
    throw new Error(`The pinned resolve plan has unfilled slots: ${missing.join(', ')}`);
  }
  return filled;
}

/** What one pinned plan is filled from. */
export interface PinnedPlanFill {
  /**
   * The branch the pull request targets, its `baseRefName` — such as
   * `main` or `stretch/4` — which the conflict plans merge from as
   * `origin/<base>`. Required; see the module note on the base.
   */
  readonly base: string;
  /** The `rafa:triage` block the last assessment stored, fields and all. */
  readonly block: TriageBlock;
  /**
   * An override of {@link MECHANICAL_CONFLICT_SENTENCE}, the sentence
   * the wrap-up prompt reads from the same module. Omitted outside
   * tests; see the module note.
   */
  readonly conflictSentence?: string | undefined;
  /**
   * The failing job's log as the caller already read and capped it —
   * the reading `excerptLines` (`../triage/follow-up.ts`) answers.
   * Omitted when the triage read no failing log at all; see the module
   * note on the failing log.
   */
  readonly excerpt?: ExcerptReading | undefined;
  /**
   * The failing cases the resolve route read as the change's own, in
   * the order the log printed them. Omitted outside the `ci-test`
   * route; see the module note on the failing cases.
   */
  readonly failingCases?: readonly FailingCase[] | undefined;
}

/** The conflicting paths as a plan spells them: each in backticks, comma-joined. */
function conflictFiles(files: readonly string[] | null): string {
  if (files === null || files.length === 0) return NO_CONFLICT_FILES;
  return files.map((file) => `\`${file}\``).join(', ');
}

/** One log line as a plan quotes it: inert markdown, whatever the line holds. */
function quotedLogLine(line: string): string {
  return line === ''
    ? '>'
    : `> ${line}`;
}

/**
 * The excerpt as a plan spells it: the caption the follow-up prompt
 * uses, then the lines quoted. Capped again here; see the module note.
 */
function failingLog(excerpt: ExcerptReading | undefined): string {
  if (excerpt === undefined || excerpt.lines.length === 0) return NO_FAILING_LOG;
  const dropped = Math.max(0, excerpt.lines.length - FAILING_LOG_EXCERPT_LINES);
  const capped: ExcerptReading = {
    lines: excerpt.lines.slice(dropped),
    omitted: excerpt.omitted + dropped,
    total: excerpt.total,
  };
  return `${excerptCaption(capped)}\n\n${capped.lines.map(quotedLogLine).join('\n')}`;
}

/**
 * A line break of any kind. A case name read by `testFailureOf` holds
 * none, but a caller's own may, and every line of it is quoted.
 */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/**
 * The failing cases as a plan spells them: one quoted line per case, the
 * file backticked, then ` > ` and the case name; a name with a line
 * break in it is quoted on every line. See the module note.
 */
function failingCases(cases: readonly FailingCase[] | undefined): string {
  if (cases === undefined || cases.length === 0) return NO_FAILING_CASES;
  return cases
    .map((one) => {
      const file = one.file === null
        ? NO_CASE_FILE
        : `\`${one.file}\``;
      return `${file} > ${one.name}`
        .split(LINE_BREAK)
        .map(quotedLogLine)
        .join('\n');
    })
    .join('\n');
}

/**
 * The slot values one fill answers, keyed by slot name: every slot any
 * shipped plan carries, whichever plan the fill is for.
 *
 * Exported beside {@link fillPinnedPlan} so a caller with something to
 * substitute that no shipped plan asks for spreads these and adds its
 * own rather than widening {@link PinnedPlanFill} for it.
 */
export function pinnedPlanValues(fill: PinnedPlanFill): Record<string, string> {
  return {
    [BASE_SLOT]: fill.base,
    [CONFLICT_SENTENCE_SLOT]: fill.conflictSentence ?? MECHANICAL_CONFLICT_SENTENCE,
    [CONFLICT_FILES_SLOT]: conflictFiles(fill.block.files),
    [FAILING_LOG_SLOT]: failingLog(fill.excerpt),
    [FAILING_CASES_SLOT]: failingCases(fill.failingCases),
  };
}

/**
 * A class's pinned plan, read and filled: the text `rafa pr triage
 * --resolve` hands to the loop.
 *
 * @throws Error when the class ships no plan, when no copy of it is
 * found, or when it carries a slot these values do not cover.
 */
export function loadPinnedPlan(
  triageClass: TriageClass,
  fill: PinnedPlanFill,
  lookup: PinnedPlanLookup = {},
): string {
  return fillPinnedPlan(readPinnedPlan(triageClass, lookup), pinnedPlanValues(fill));
}
