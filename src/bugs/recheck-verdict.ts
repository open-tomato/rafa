/**
 * The verdict of `rafa bug recheck` (#953): what one run of a bug's test
 * reference showed, and what a sequence of runs says about the bug. Pure:
 * nothing here spawns or reads a file.
 *
 * ## One run
 *
 * {@link runOutcomeOf} reads one `SuiteResult` (`../suite/run.ts`) of a
 * reference into {@link RunOutcome}, in this order:
 *
 *   - a run killed at its deadline (`timedOut`) is `failed`;
 *   - a run that wrote no JUnit file (`junit: 'missing'`) or found no
 *     test file (`noTestFiles`) is `stale`;
 *   - the matched set is the cases of the referenced file whose outcome
 *     is not `skipped` when the reference has a pattern, and every case
 *     of the file when it has none; a failed case in it is `failed`;
 *   - a nonzero exit with no failed case is `failed` when an `unhandled`
 *     block names the file (it threw while it loaded), and `stale` when
 *     none does, since nothing of the reference was judged;
 *   - a run whose cases name no testcase of the file, or whose matched
 *     set is empty, is `stale`;
 *   - anything else is `passed`.
 *
 * The file is compared with a leading `./` and any `.` or doubled `/`
 * segment taken off both sides, so the `./<path>` the runner is handed
 * (`suitePathArgument`) and the `<path>` the JUnit file and Bun's
 * unhandled blocks name read as one file.
 *
 * ## A sequence of runs
 *
 * {@link verdictOf} reads the outcomes in the order they ran:
 *
 *   - the first `stale` is `stale`, and so is an empty sequence;
 *   - the first `failed` is `reproduces`;
 *   - the first `passed` and every later one `passed` is `gone`;
 *   - the first `passed` and a later `stale` is `stale`, whatever else
 *     ran: a reference that stops being judged says nothing of the bug;
 *   - the first `passed` and any later one `failed` is `flaky`, with
 *     `failedRuns` the count of failed runs.
 *
 * {@link RecheckVerdict} also holds `manual` (a reference recheck refuses
 * to run) and `skipped` (an untrusted author), which the command decides
 * before any run; the report reads the whole type from here.
 *
 * ## A removed trigger
 *
 * {@link triggerRemovedOf} reads whether a `gone` bug's body says its
 * trigger was removed (#1521): a `## Trigger removed` or `###` heading of
 * that name on a line of its own, anywhere in the body, so a section
 * `rafa issue edit --append-file` adds below the record counts. A heading
 * inside a fence is text and does not. The mark is a field of the row,
 * never a verdict of its own: the type below stays as it is, and a bug
 * with any other verdict is never marked.
 *
 * ## The platform a bug was filed on
 *
 * {@link filedOnOf} reads whether a bug was filed on another platform
 * than the recheck's (#1652): the platforms its Environment and its
 * title name, read by {@link platformsNamed} as whole words (`macOS`,
 * `Mac OS X`, `OS X` or `darwin`; `Linux`; `Windows` or `win32`) and
 * spelled as `process.platform` spells them. A bug naming none, or
 * naming the recheck's own beside any other, answers null and is
 * rechecked; one naming only others answers the first of them, in the
 * order `darwin`, `linux`, `win32`. The command makes that a `skipped`
 * row carrying it as `filedOn`, so the type below stays as it is.
 */
import type { RunnableReference } from './test-reference.js';
import type { SuiteResult } from '@open-tomato/rafa/suite/run';

import { posix } from 'node:path';

/** The heading of the bug-record section that says a bug's trigger was removed. */
export const TRIGGER_REMOVED_HEADING = 'Trigger removed';

/** What a `gone` row whose trigger was removed prints after its verdict, in `rafa bug recheck` and the pit stop. */
export const TRIGGER_REMOVED_MARK = '(trigger removed?)';

/** A `##` or `###` heading line naming {@link TRIGGER_REMOVED_HEADING}. */
const TRIGGER_REMOVED_LINE = new RegExp(`^ {0,3}#{2,3}[ \\t]+${TRIGGER_REMOVED_HEADING}[ \\t]*#*[ \\t]*$`, 'i');

/** A fence line: up to three spaces, then three or more backticks or tildes. */
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

/** A platform as `process.platform` spells it. */
export type Platform = typeof process.platform;

/** The words naming each platform a bug is read for, in the order {@link platformsNamed} answers them. */
const PLATFORM_WORDS: readonly (readonly [Platform, RegExp])[] = [
  ['darwin', /\b(?:mac ?os(?: ?x)?|os ?x|darwin)\b/i],
  ['linux', /\blinux\b/i],
  ['win32', /\b(?:windows|win32)\b/i],
];

/** What one run of a reference showed; see the module note. */
export type RunOutcome = 'failed' | 'passed' | 'stale';

/** Every verdict a recheck reports for a bug. */
export type RecheckVerdict = 'reproduces' | 'gone' | 'flaky' | 'stale' | 'manual' | 'skipped';

/** What {@link verdictOf} answers: a verdict, and for `flaky` how many runs failed. */
export type SequenceVerdict =
  | { readonly verdict: 'reproduces' | 'gone' | 'stale' }
  | { readonly verdict: 'flaky'; readonly failedRuns: number };

/** The part of a reference a run is judged against: its file, relative to the run's directory, and its pattern. */
export type JudgedReference = Pick<RunnableReference, 'file' | 'pattern'>;

/** `path` with a leading `./` and any `.` or doubled `/` segment taken off. */
function samePath(path: string): string {
  return posix.normalize(path).replace(/^\.\//, '');
}

/** One run of `reference`, read from `result`; see the module note. */
export function runOutcomeOf(result: SuiteResult, reference: JudgedReference): RunOutcome {
  if (result.timedOut === true) return 'failed';
  if (result.junit === 'missing' || result.noTestFiles === true) return 'stale';
  const file = samePath(reference.file);
  const fileCases = (result.cases ?? []).filter((testCase) => samePath(testCase.file) === file);
  const matched = reference.pattern === null
    ? fileCases
    : fileCases.filter((testCase) => testCase.outcome !== 'skipped');
  if (matched.some((testCase) => testCase.outcome === 'failed')) return 'failed';
  if (result.exitCode !== 0) {
    const threw = result.unhandled.some((block) => block.file !== null && samePath(block.file) === file);
    return threw
      ? 'failed'
      : 'stale';
  }
  return matched.length === 0
    ? 'stale'
    : 'passed';
}

/** The verdict of `outcomes`, in the order they ran; see the module note. */
export function verdictOf(outcomes: readonly RunOutcome[]): SequenceVerdict {
  const [first, ...later] = outcomes;
  if (first === undefined || first === 'stale') return { verdict: 'stale' };
  if (first === 'failed') return { verdict: 'reproduces' };
  if (later.includes('stale')) return { verdict: 'stale' };
  const failedRuns = later.filter((outcome) => outcome === 'failed').length;
  return failedRuns === 0
    ? { verdict: 'gone' }
    : { verdict: 'flaky', failedRuns };
}

/** True when `body` holds a `Trigger removed` heading outside any fence; see the module note. */
export function hasTriggerRemoved(body: string): boolean {
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const mark = FENCE_LINE.exec(line)?.[1];
    if (fence !== null) {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      continue;
    }
    if (mark !== undefined) {
      fence = mark;
      continue;
    }
    if (TRIGGER_REMOVED_LINE.test(line)) return true;
  }
  return false;
}

/** True when a bug of `verdict` whose body is `body` is marked trigger removed: `gone` with the section only. */
export function triggerRemovedOf(verdict: RecheckVerdict, body: string): boolean {
  return verdict === 'gone' && hasTriggerRemoved(body);
}

/** The platforms `text` names, each once, in the order `darwin`, `linux`, `win32`; see the module note. */
export function platformsNamed(text: string): Platform[] {
  return PLATFORM_WORDS.filter(([, words]) => words.test(text)).map(([platform]) => platform);
}

/**
 * The platform a bug was filed on when it is not `here`: the first its
 * `environment` and `title` name, or null when they name none or name
 * `here`. See the module note.
 */
export function filedOnOf(environment: string | null, title: string, here: Platform): Platform | null {
  const named = platformsNamed(`${environment ?? ''}\n${title}`);
  if (named.includes(here)) return null;
  return named[0] ?? null;
}
