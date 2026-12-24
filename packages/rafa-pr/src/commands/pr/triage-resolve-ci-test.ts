/**
 * The `ci-test` case reading of `rafa pr triage --resolve`: which of the
 * cases a red test job names the pull request's change caused. The
 * route repairs a `ci-test` red only when every failing case reads
 * `reached` ({@link everyCaseReached}); `./triage-resolve.ts` takes it
 * from here and this module decides nothing about the route itself.
 *
 * ## The cases, read off the failed log
 *
 * {@link failingCasesIn} reads the `gh run view <id> --log-failed`
 * capture. Each line is split as `../../pr/triage/evidence.ts` splits
 * it (`parseFailedLog`: the job and step columns, the BOM, the
 * timestamp and the colour taken off), and a leading `##[group]` is
 * dropped, because on the runner bun's file header arrives as
 * `##[group]src/tests/project-skills-check.test.ts:` (#1755's log,
 * `src/tests/pr-coupled/commands/pr/testdata/ci-test-1755.log`) and is
 * a header only without it.
 *
 * Every bun `(fail)` line is then one case, read by `testFailureOf`
 * (`@open-tomato/rafa/triage/test-failure`) over its own stretch of the
 * log: the lines after the previous `(fail)` line through this one,
 * below the last file header above that stretch. `testFailureOf`
 * answers the FIRST case an artifact holds, so each case is handed a
 * stretch holding it alone; and bun prints a file's header once, above
 * its first failure, so the header is carried down to the file's later
 * cases. Without a header the file is whatever `testFailureOf` reads
 * next, a stack frame's absolute path, which the run below refuses as
 * outside the checkout.
 *
 * Bun ends a long run with a recap, `3 tests failed:` and the same
 * `(fail)` lines again (#1755's log), under no header of their own. A
 * recap case already read above is not read twice; one that is not,
 * which only a cut log leaves, reads with no file rather than with the
 * last header above it, which belongs to some other file. A case read
 * twice in the same file is one case.
 *
 * One capture holds every failing job of the run, each with its own
 * recap, so the log is read one test run at a time: a run ends where
 * the job column changes, and at the first file header below its recap,
 * which is a second `bun test` in the same job. A line with no job
 * column belongs to the job above it. Neither a header nor a
 * recap reaches past its run. So a recap case with no failure above it
 * in its own run reads with no file even when another job names the
 * same case: the names alone do not show it is the same file.
 *
 * ## Three readings, in this order
 *
 * Each case is run alone, through the injected `runCase` — in a run,
 * `runNamedTestAt` (`../../triage/base-run.ts`), which checks the
 * commit out in a temporary worktree, runs that one file and finds the
 * case in its report, once per commit and file:
 *
 *   1. **At the head,** the pull request's `headRefOid`. A case green
 *      there reads `flaky`: the job's red is not the change's.
 *   2. **At the base,** the merge base of the head and
 *      `refs/remotes/origin/<base>`, the base the loop's own kind check
 *      reads (`../../triage/plan-commits.ts`). A case red there too
 *      reads `inherited`, `context/triage.md`'s red-on-both.
 *   3. A case red at the head and green at the base reads `reached`.
 *      So does one red at the head whose file the base does not hold
 *      (`git ls-tree`): the file came with the change, and nothing
 *      before it could fail.
 *
 * Anything else reads `unrun`, with a sentence: a case whose file the
 * log did not name, a run that answered `unrunnable` (a file outside
 * the checkout, a case the report does not hold, a missing tool), a
 * runner that threw, and a base or a file list git would not read. An
 * `unrun` case is not `reached`, so it stops the route as `flaky` and
 * `inherited` do; reading it as `reached` would hand a session a repair
 * nobody showed the change needs. A case the change ADDED to a file the
 * base holds is one of these: the base's report has no such case, and
 * the run says so rather than green.
 *
 * ## No case is not every case
 *
 * A log naming no `(fail)` line answers no cases, and
 * {@link everyCaseReached} reads that as false: with nothing read, the
 * route has nothing showing the change caused the red.
 *
 * ## Seams
 *
 * Git is a `GitRunner` run in a checkout that knows `origin/<base>` and
 * the head, and the test runner is a function, so a unit test drives
 * both over fixture logs and runs neither bun nor git. Nothing here
 * throws: a git or runner failure is an `unrun` reading.
 *
 * ## The route, one gate per attempt
 *
 * {@link createCiTestRoute} is what `./triage-resolve.ts` calls before
 * each attempt. A class outside the route, and a gate no attempt is
 * due after (the cap reached, or a repeat that stopped the run),
 * answers {@link OUTSIDE_ROUTE}, reading nothing, stopping nothing and
 * filling no case. The gate reads the failing job's WHOLE capture again through
 * `PullRequests.failedLog`, by the run id the reading's chosen log
 * names, because the evidence the assessment carries is its 40-line
 * tail (`FAILED_LOG_TAIL_LINES`, `../../pr/triage/evidence.ts`) with
 * the columns already stripped: on a long run that tail holds bun's
 * recap alone, whose cases name no file. A reading that read no log —
 * the re-assessment of a head that did not move — keeps the run id the
 * reading before it named, as the assessment itself is kept.
 *
 * The gate runs the attempt only when {@link everyCaseReached}; its
 * cases are then what `{FAILING_CASES}` is filled with, read afresh for
 * each attempt, since an attempt that pushed moves the head the cases
 * are run at. Otherwise it answers a {@link CiTestGate.reason}, and one
 * line per case outside the reach naming the case and its reading,
 * which `./triage-resolve.ts` prints in place of running anything. A
 * log that could not be fetched, and one naming no case, stop it the
 * same way, with no case line.
 *
 * The runs are made from the project root, `runNamedTestAt`'s checkout:
 * each in a detached temporary worktree of its own, with the root's
 * `node_modules` linked in, so neither the main checkout nor the
 * resolve worktree is touched. One cache serves the route's whole run,
 * so a base run is made once however many attempts read the same file.
 * Like the plan, the gate is reached only after the trust checks and
 * the cross-repository refusal, since it runs the head's code.
 *
 * ## What git said, as measured
 *
 * On git 2.53.0 under Linux (2026-12-24): `git ls-tree --name-only
 * <sha> -- <path>` wrote the path and exited 0 for a file the commit
 * holds, wrote nothing and exited 0 for one it does not, and exited 128
 * with `fatal: Not a valid object name deadbeef` for an unknown commit;
 * `git cat-file -e` exited 128 for both of the last two, so it cannot
 * tell them apart. `merge-base` of an unknown commit exited 128 with
 * `fatal: Not a valid object name deadbeef`.
 */
import type { TriageReading } from './triage-report.js';
import type { GitRunner, PullRequests } from '../../pr/index.js';
import type { FailingCase } from '../../pr/plans/load.js';
import type { TriageClass } from '../../pr/triage/classes.js';
import type { TriageAssessment } from '../../pr/triage/classify.js';
import type { BaseRunAnswer, NamedTest } from '../../triage/base-run.js';

import { messageOf } from '@open-tomato/rafa/core/config/sections';
import { gitSaid } from '@open-tomato/rafa/core/git';
import { failedCaseNamesIn, testFailureOf } from '@open-tomato/rafa/triage/test-failure';

import { NO_CASE_FILE } from '../../pr/plans/load.js';
import { parseFailedLog } from '../../pr/triage/evidence.js';
import { createBaseRunCache, runNamedTestAt } from '../../triage/base-run.js';

/** How one failing case reads; see the module note. */
export type CaseReach = 'reached' | 'inherited' | 'flaky' | 'unrun';

/** One failing case and how it reads. */
export interface ReadCase extends FailingCase {
  /** The reading. */
  readonly reach: CaseReach;
  /** Why an `unrun` case was not read, one sentence; null for the other three. */
  readonly problem: string | null;
}

/** Runs one named test at one commit, as `runNamedTestAt` does. */
export type CaseRunner = (commit: string, test: NamedTest) => Promise<BaseRunAnswer>;

/** What {@link readCiTestCases} is handed. */
export interface CiTestCaseRun {
  /** The failing job's `--log-failed` capture, whole. */
  readonly log: string;
  /** The pull request's head commit, its `headRefOid`. */
  readonly head: string;
  /** The pull request's base branch, its `baseRefName`. */
  readonly base: string;
  /** Git, run in a checkout that holds the head and `origin/<base>`. */
  readonly git: GitRunner;
  /** The test runner; see the module note. */
  readonly runCase: CaseRunner;
}

/** The remote the base is read through. */
const REMOTE = 'origin';

/** How many characters of a commit a problem sentence names. */
const SHORT_COMMIT = 12;

/** The marker GitHub's runner opens a group with, which bun's file header arrives under. */
const GROUP_MARK = '##[group]';

/** The line bun opens its recap with, `3 tests failed:`; see the module note. */
const RECAP_HEAD = /^\s*\d+ tests? failed:\s*$/;

/** Bun's file header: a test file's path alone on its line, then `:`. */
const FILE_HEADER = /^\s*\S+\.(?:test|spec)\.[cm]?[jt]sx?:\s*$/;

/** One test run of the log: its lines, and its recap's apart from them. */
interface LoggedRun {
  /** The lines above the recap, the whole run when it ends on none. */
  readonly body: readonly string[];
  /** The lines below the recap's head. */
  readonly recap: readonly string[];
}

/** The log's test runs, one or more per job, split as the module note says. */
function loggedRunsOf(log: string): readonly LoggedRun[] {
  const runs: { body: string[]; recap: string[] }[] = [];
  let job: string | undefined;
  let inRecap = false;
  for (const line of parseFailedLog(log)) {
    const text = line.text.startsWith(GROUP_MARK)
      ? line.text.slice(GROUP_MARK.length)
      : line.text;
    const lineJob = line.job ?? job;
    let run = runs.at(-1);
    if (run === undefined || lineJob !== job || (inRecap && FILE_HEADER.test(text))) {
      run = { body: [], recap: [] };
      runs.push(run);
      inRecap = false;
    }
    job = lineJob;
    if (!inRecap && RECAP_HEAD.test(text)) inRecap = true;
    else if (inRecap) run.recap.push(text);
    else run.body.push(text);
  }
  return runs;
}

/** Whether `line` is a bun `(fail)` line. */
function isCaseLine(line: string): boolean {
  return failedCaseNamesIn(line).length > 0;
}

/** The case of the `(fail)` line at `index`, read over its stretch below `header`. */
function caseAt(lines: readonly string[], from: number, index: number, header: string | undefined): FailingCase | null {
  const stretch = [...(header === undefined
    ? []
    : [header]), ...lines.slice(from, index + 1)];
  const failure = testFailureOf({ what: null, artifact: stretch.join('\n') });
  return failure === null
    ? null
    : { file: failure.file, name: failure.name };
}

/** Whether `cases` already holds `found`, by file and name. */
function holds(cases: readonly FailingCase[], found: FailingCase): boolean {
  return cases.some((known) => known.file === found.file && known.name === found.name);
}

/** The recap's cases not read above it in its run, each with no file; see the module note. */
function recapCasesOf(lines: readonly string[], read: readonly FailingCase[]): readonly FailingCase[] {
  return failedCaseNamesIn(lines.join('\n'))
    .filter((name) => !read.some((known) => known.name === name))
    .map((name) => ({ file: null, name }));
}

/** The failing cases of one test run, in its order; see the module note. */
function casesOfRun({ body, recap }: LoggedRun): readonly FailingCase[] {
  const cases: FailingCase[] = [];
  let header: string | undefined;
  let from = 0;
  body.forEach((line, index) => {
    if (!isCaseLine(line)) return;
    const found = caseAt(body, from, index, header);
    header = body.slice(from, index).filter((above) => FILE_HEADER.test(above))
      .at(-1) ?? header;
    from = index + 1;
    if (found !== null) cases.push(found);
  });
  return [...cases, ...recapCasesOf(recap, cases)];
}

/**
 * Every failing case the `--log-failed` capture `log` names, over every
 * job it holds, in the log's order, each its test file and case name;
 * see the module note. Empty for a log naming no `(fail)` line.
 */
export function failingCasesIn(log: string): readonly FailingCase[] {
  return loggedRunsOf(log)
    .flatMap(casesOfRun)
    .reduce<readonly FailingCase[]>((cases, found) => (holds(cases, found)
      ? cases
      : [...cases, found]), []);
}

/** `commit` as a problem sentence names it. */
function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT);
}

/** The base commit: the merge base of `head` and `origin/<base>`, or a problem sentence. */
function readBaseCommit(git: GitRunner, head: string, base: string): { readonly sha: string } | { readonly problem: string } {
  const remoteBase = `${REMOTE}/${base}`;
  if (base.trim() === '') return { problem: 'No base branch was named to read the base from.' };
  const read = git(['merge-base', head, `refs/remotes/${remoteBase}`]);
  const sha = read.stdout.trim();
  if (read.ok && sha !== '') return { sha };
  const said = gitSaid(read);
  return {
    problem: said === ''
      ? `${shortCommit(head)} shares no history with ${remoteBase}.`
      : `Could not read the merge base of ${shortCommit(head)} and ${remoteBase}: ${said}`,
  };
}

/** Whether `commit` holds `file`, or a problem sentence when git would not say. */
function holdsFile(git: GitRunner, commit: string, file: string): boolean | { readonly problem: string } {
  const read = git(['ls-tree', '--full-tree', '--name-only', commit, '--', file]);
  if (!read.ok) {
    return { problem: `Could not list ${file} at ${shortCommit(commit)}: ${gitSaid(read) || 'git said nothing'}` };
  }
  return read.stdout.trim() !== '';
}

/** A case read as `reach`, with no problem. */
function readAs(found: FailingCase, reach: Exclude<CaseReach, 'unrun'>): ReadCase {
  return { ...found, reach, problem: null };
}

/** A case read as `unrun`, saying `problem`. */
function unrun(found: FailingCase, problem: string): ReadCase {
  return { ...found, reach: 'unrun', problem };
}

/** Runs `test` at `commit`, answering a throw as `unrunnable`. */
async function runSafely(runCase: CaseRunner, commit: string, test: NamedTest): Promise<BaseRunAnswer> {
  try {
    return await runCase(commit, test);
  } catch (error) {
    return { answer: 'unrunnable', problem: `Running ${test.file} at ${shortCommit(commit)} failed: ${messageOf(error)}` };
  }
}

/** How a case red at the head reads at the base `base`. */
async function readAtBase(run: CiTestCaseRun, base: { readonly sha: string } | { readonly problem: string }, found: FailingCase, test: NamedTest): Promise<ReadCase> {
  if ('problem' in base) return unrun(found, base.problem);
  const held = holdsFile(run.git, base.sha, test.file);
  if (typeof held !== 'boolean') return unrun(found, held.problem);
  if (!held) return readAs(found, 'reached');
  const atBase = await runSafely(run.runCase, base.sha, test);
  if (atBase.answer === 'unrunnable') return unrun(found, atBase.problem);
  return readAs(found, atBase.answer === 'red'
    ? 'inherited'
    : 'reached');
}

/** How one case reads; see the module note. */
async function readCase(run: CiTestCaseRun, base: { readonly sha: string } | { readonly problem: string }, found: FailingCase): Promise<ReadCase> {
  if (found.file === null) return unrun(found, `The log named no test file for ${found.name}, so it was not run alone.`);
  const test: NamedTest = { file: found.file, name: found.name };
  const atHead = await runSafely(run.runCase, run.head, test);
  if (atHead.answer === 'unrunnable') return unrun(found, atHead.problem);
  if (atHead.answer === 'green') return readAs(found, 'flaky');
  return readAtBase(run, base, found, test);
}

/**
 * Every failing case `run.log` names, each read `reached`, `inherited`,
 * `flaky` or `unrun`; see the module note. The cases are read one after
 * another, in the log's order, so two cases of one file share the
 * runner's run of it. Never throws.
 */
export async function readCiTestCases(run: CiTestCaseRun): Promise<readonly ReadCase[]> {
  const cases = failingCasesIn(run.log);
  if (cases.length === 0) return [];
  const base = readBaseCommit(run.git, run.head, run.base);
  const read: ReadCase[] = [];
  for (const found of cases) read.push(await readCase(run, base, found));
  return read;
}

/** Whether the route may run: at least one case, and every one `reached`; see the module note. */
export function everyCaseReached(cases: readonly ReadCase[]): boolean {
  return cases.length > 0 && cases.every((found) => found.reach === 'reached');
}

/** The cases outside the reach, which `--resolve` names instead of running. */
export function casesOutsideReach(cases: readonly ReadCase[]): readonly ReadCase[] {
  return cases.filter((found) => found.reach !== 'reached');
}

/** The class the route reads cases for. */
export const CI_TEST_CLASS: TriageClass = 'ci-test';

/** Whether an assessment takes the `ci-test` route; see the module note. */
export function isCiTestRoute(assessment: Pick<TriageAssessment, 'triageClass'>): boolean {
  return assessment.triageClass === CI_TEST_CLASS;
}

/** What one attempt's gate answers; see the module note. */
export interface CiTestGate {
  /** The cases `{FAILING_CASES}` is filled with; undefined outside the route and when it stops. */
  readonly cases: readonly FailingCase[] | undefined;
  /** Why the attempt is not run, a clause after `--resolve gave up on #n:`; null when it runs. */
  readonly reason: string | null;
  /** The one line a run that ran nothing ends on, or null when the attempt runs. */
  readonly headline: string | null;
  /** One line per case outside the reach, with its reading; empty when the attempt runs. */
  readonly lines: readonly string[];
}

/** The gate of a class outside the route: it runs, and fills no case. */
export const OUTSIDE_ROUTE: CiTestGate = Object.freeze({ cases: undefined, reason: null, headline: null, lines: [] });

/** What the route is made with. */
export interface CiTestRouteSeams {
  /** The pull request number the lines name. */
  readonly number: number;
  /** The project root, the checkout every case is run from; see the module note. */
  readonly root: string;
  /** Git, run in `root`. */
  readonly git: GitRunner;
  /** The provider, for the whole failing log. */
  readonly pulls: Pick<PullRequests, 'failedLog'>;
  /** The test runner; `runNamedTestAt` from `root`, one cache for the run, when left out. */
  readonly runCase?: CaseRunner | undefined;
}

/** The `ci-test` route of one resolve run; see the module note. */
export interface CiTestRoute {
  /**
   * The gate of the attempt over `assessment`, read from `reading`;
   * {@link OUTSIDE_ROUTE}, reading nothing, when `due` is false because
   * no attempt follows. Never throws.
   */
  readonly gate: (assessment: TriageAssessment, reading: Pick<TriageReading, 'detail' | 'logs'>, due: boolean) => Promise<CiTestGate>;
}

/** How a case outside the reach reads, as its line names it. */
function readingOf(found: ReadCase): string {
  if (found.reach === 'inherited') return 'inherited, red at the base too';
  if (found.reach === 'flaky') return 'flaky, green when run alone at the head';
  return `unrun, ${found.problem ?? 'no reading was had'}`;
}

/** One line naming a case outside the reach and its reading. */
function caseLine(found: ReadCase): string {
  const file = found.file === null
    ? NO_CASE_FILE
    : `\`${found.file}\``;
  return `   ${file} > ${found.name}: ${readingOf(found)}`;
}

/** A gate that stops the attempt for `reason`, naming `cases`. */
function stopGate(number: number, reason: string, cases: readonly ReadCase[]): CiTestGate {
  return {
    cases: undefined,
    reason,
    headline: `#${String(number)} is \`${CI_TEST_CLASS}\` and ${reason}, so --resolve ran nothing.`,
    lines: cases.map(caseLine),
  };
}

/** The gate over the cases `read`; see the module note. */
function gateOf(number: number, read: readonly ReadCase[]): CiTestGate {
  if (everyCaseReached(read)) return { cases: read.map(({ file, name }) => ({ file, name })), reason: null, headline: null, lines: [] };
  if (read.length === 0) return stopGate(number, 'its failing log names no case, so nothing shows the change caused the red', []);
  const outside = casesOutsideReach(read);
  return stopGate(number, `${countOutside(outside.length, read.length)} outside the change's reach`, outside);
}

/** How many of `total` failing cases read outside the reach, as the reason counts them. */
function countOutside(outside: number, total: number): string {
  if (total === 1) return 'its one failing case is';
  if (outside === total) return `all ${String(total)} of its failing cases are`;
  return `${String(outside)} of its ${String(total)} failing cases ${outside === 1
    ? 'is'
    : 'are'}`;
}

/** The whole failing log of run `runId`, or a problem clause. */
async function readWholeLog(pulls: CiTestRouteSeams['pulls'], runId: string | null): Promise<{ readonly text: string } | { readonly problem: string }> {
  if (runId === null) return { problem: 'no failing job\'s log was read to name its cases' };
  try {
    return { text: await pulls.failedLog(runId) };
  } catch (error) {
    return { problem: `the failing log of run ${runId} could not be read: ${messageOf(error)}` };
  }
}

/** The `ci-test` route of one resolve run, its runner and log memory its own; see the module note. */
export function createCiTestRoute(seams: CiTestRouteSeams): CiTestRoute {
  const cache = createBaseRunCache();
  const runCase: CaseRunner = seams.runCase ?? ((commit, test) => runNamedTestAt(commit, test, { checkout: seams.root, cache, git: seams.git }));
  let runId: string | null = null;
  return {
    gate: async (assessment, reading, due) => {
      if (!due || !isCiTestRoute(assessment)) return OUTSIDE_ROUTE;
      runId = reading.logs?.chosen?.runId ?? runId;
      const log = await readWholeLog(seams.pulls, runId);
      if ('problem' in log) return stopGate(seams.number, log.problem, []);
      const { headRefOid: head, baseRefName: base } = reading.detail;
      return gateOf(seams.number, await readCiTestCases({ log: log.text, head, base, git: seams.git, runCase }));
    },
  };
}
