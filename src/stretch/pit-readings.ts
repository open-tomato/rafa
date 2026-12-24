/**
 * The pit-stop readings `rafa stretch item` prints once an item has
 * merged into the integration branch (#816): what the newest CI run on
 * that branch did, how many bugs are open, which bugs were filed since
 * the last item, what the item's plan cost against the effort store's
 * baseline, whether each bug filed since still reproduces (#1477), the
 * review bullets of the plan's close-out notes, which changed files the
 * spec's Lane does not name (#1734), and where the default branch stands
 * against the stretch (#1770). They are read in that order and printed in
 * it. The readings decide nothing; the pit-stop skill
 * (`src/bundled/operators/skills/rafa-stretch-pit-stop/SKILL.md`) does.
 *
 * ## What each reading reads
 *
 * - **CI**: every workflow on the head commit of the branch, the head
 *   commit being the `headSha` of its newest run, read through
 *   `readHeadRuns` (`../ci/runs.ts`); with a workflow named, that
 *   workflow's newest run on the branch alone, through `readNewestRun`.
 *   Each workflow's line is its newest run among those, and for each red
 *   one its `--log-failed` text is read through `readWorkflowReadings`
 *   (`../ci/status-reading.ts`), whose cases `readFailedCases`
 *   (`../ci/failed-cases.ts`) groups by file. The reading is the
 *   {@link CiBranchReading} `rafa ci status --branch` reads, its verdict
 *   the worst of its workflows', rendered by `renderCiBranch`: so a
 *   skipped run of one workflow, newer than a failed run of another on
 *   the same commit, no longer reads the branch green.
 * - **Open bugs**: the length of the tracker port's
 *   `openIssues('bug')`. A tracker without that optional member reads as
 *   not read, never as zero.
 * - **Bugs filed since**: the tracker port's `filedIssues('bug', since)`,
 *   a listing of its own, by filing time and in any state, `since` being
 *   the caller's cut-off (the last ledger line's time, `lastItemTime` in
 *   `./items.ts`, else the stretch's start). A bug filed after the cut-off
 *   and closed before the reading is listed, since a pit stop wants the
 *   bugs the loop filed whatever has happened to them since. Each bug's
 *   time is the `createdAt` its `FiledIssue` carries
 *   (`packages/rafa/src/ports/index.ts`), so the one listing dates them
 *   and no call is sent per bug. The bugs are filtered to those after
 *   `since` again here, since an adapter may answer one filed at it or
 *   just before it: the GitHub adapter writes the cut-off to the second,
 *   and the local one answers a record at or after it. A time that does
 *   not parse makes the reading not read and names the bug, since a bug
 *   left out would read as not filed. Each bug carries its body's first
 *   line: the first non-blank line, trimmed, cut to
 *   {@link FIRST_LINE_MAX} characters, or null for a body with none. A
 *   tracker without `filedIssues` reads as not read
 *   ({@link NO_FILED_ISSUES}), never as none. Each bug also keeps its
 *   ref and its whole body, which no line prints: the recheck reading
 *   hands them to the judge.
 *
 *   Each bug also carries its plan (#1522): the fenced value under its
 *   body's `## Plan` heading, trimmed, read by `sectionValueOf`
 *   (`packages/rafa-pr/src/triage/similarity.ts`), the section the loop
 *   writes into every bug it files; null for a body with no such section,
 *   or one whose section holds no fence or a blank one. The lines sort the
 *   bugs by it into two groups under the `Filed since <time>: <n>.` line:
 *   `Filed by this item's loop (<stub>): <n>.` first, the bugs whose plan
 *   is the query's `stub`, then `Filed by other sessions: <n>.`, the bugs
 *   naming another plan or none, each group oldest first and each line
 *   printed with its count even at 0. Every filing uses the same account,
 *   so the author cannot tell the loop's filings from another session's;
 *   the plan can. The pit stop reads only the first group as news about
 *   the item. The rechecks still judge every bug, both groups, in filing
 *   order.
 *
 *   The GitHub adapter lists through `gh issue list --search`, which goes
 *   through GitHub's search API and its index, seconds behind a filing: a
 *   bug filed in the last moments before a reading can be missing from
 *   it. The readings run minutes after the loop ends, past the merge and
 *   the CI wait, so the lag is noted here and not worked around.
 * - **Effort**: {@link readPitEffort} (`./pit-effort.ts`) over the
 *   `runCollect`, `readDashboard` and `now` seams, for the query's `root`
 *   and `stub`: `rafa effort collect` is run and timed, then the item's
 *   `plan` row of the dashboard is read beside the `minutes` baseline.
 *   The reading keeps the collect's exit code and seconds, so the caller
 *   can print `collectLine`; the rendered lines hold the `Effort:` line
 *   alone. A collect that did not end 0 leaves it not read.
 * - **Rechecks**: {@link readPitRechecks} (`./pit-recheck.ts`) over the
 *   bugs of the filed-since reading, each handed to the `judge` seam with
 *   its ref, number, title and body, in filing order, in one call. A
 *   filed-since reading not read leaves this one not read with the same
 *   reason, and the judge is never called; none filed calls no judge.
 * - **Review notes** (#1734): `readReviewNotes` (`./pit-review.ts`) over
 *   the query's tracker path, every `Design note for review` and
 *   `Out of lane` bullet of the plan's close-out notes.
 * - **Lane**: `readLaneCheck` (`./pit-review.ts`) over the query's spec
 *   path and the merged pull request's changed files. The files come from
 *   one `gh pr view <n> --json files` read through the `gh` seam, and
 *   `gh` answers at most {@link PR_FILES_CAP} of them: a list that long
 *   is printed with the cap named, since files past it were never
 *   checked. A files read that fails leaves the lane not read with its
 *   reason, and the spec is then not read; a query with no spec path
 *   (the plan names none) reads {@link noSpecReason} and sends no call.
 *
 *   Review notes and lane are read only for a query that carries its
 *   `review` group, and are left out of the readings and the lines
 *   otherwise, so a caller
 *   that does not pass the plan's paths prints what it printed before.
 *
 * - **Base** (#1770): `readPushedBase` (`./pit-base.ts`) over the `git`
 *   seam, for the query's `base`: how many commits the default branch
 *   gained since the stretch started, and the files `stretch/<n>` as
 *   pushed conflicts with it on. The caller reads the stretch's
 *   `stretch.json`, whose path the commands own, and hands its fields over
 *   as a {@link Reading}: a record that could not be read is this reading
 *   not read with that reason, and no git command is sent. Left out of the
 *   query, it is left out of the readings and the lines.
 *
 * ## Why filed-since has a listing of its own
 *
 * The reading once filtered the same `openIssues('bug')` the count reads,
 * so a bug the pit-stop operator closed between the loop's filing and the
 * item's readings dropped out of both. Stretch 7 recorded it in five
 * times: the cut-off (`2026-10-14T01:29:39.610Z`, the last ledger line),
 * #1084 filed after it (`2026-10-14T03:04:38Z`), #1084 closed by the
 * operator, the item's readings taken, and the lines printed,
 * `Bugs: 3 open.` and `Filed since 2026-10-14T01:29:39.610Z: none.`. The
 * listing's label filter, its limit and the cut-off were all right; the
 * source of the reading was not. The count still reads the open listing
 * alone, the board's open `type:bug` count, and the filed-since reading
 * now lists #1084 in that shape; `pit-readings.test.ts` records it.
 *
 * ## Each reading stands alone
 *
 * A reading that fails, a `gh` that would not answer or a tracker that
 * threw, is held as `{ ok: false, reason }` and printed as such; the
 * other readings are still read and printed. The effort reading fails
 * alone, and the rechecks fail with the filed-since reading they judge,
 * never the other way round. The count and the
 * filed-since reading send a call each, so a `filedIssues` that throws
 * leaves the count printed, and an `openIssues` that throws leaves the
 * filed bugs listed. A pit stop that sees one reading is worth more than
 * none, and a failure is never shown as a green run, a zero count or
 * none filed.
 */
import type { BaseQuery, BaseReading } from './pit-base.js';
import type { PitEffort, PitEffortSeams } from './pit-effort.js';
import type { PitFiledReading, PitJudge, PitRecheckRow } from './pit-recheck.js';
import type { LaneCheck, ReviewNotes } from './pit-review.js';
import type { BranchRun } from '../ci/runs.js';
import type { CiBranchReading } from '../ci/status-reading.js';
import type { GitRunner } from '@open-tomato/rafa/core/git';
import type { FiledIssue, IssueRef, OpenIssue, Tracker } from '@open-tomato/rafa/ports';
import type { GhRunner } from '@open-tomato/rafa-board';

import { sectionValueOf } from '@open-tomato/rafa-pr';

import { messageOf } from '@open-tomato/rafa/core/config/sections';

import { readHeadRuns, readNewestRun } from '../ci/runs.js';
import { branchReading, readWorkflowReadings, renderCiBranch } from '../ci/status-reading.js';

import { readPushedBase, renderBase } from './pit-base.js';
import { readPitEffort, renderPitEffort } from './pit-effort.js';
import { readPitRechecks, renderPitRechecks } from './pit-recheck.js';
import { readLaneCheck, readReviewNotes, renderLaneCheck, renderReviewNotes } from './pit-review.js';

/** Where the readings come from: the effort seams beside `gh`, git, the tracker and the judge. */
export interface PitSeams extends PitEffortSeams {
  /** The runner `gh run list` and `gh run view` are sent through. */
  readonly gh: GhRunner;
  /** The git runner of the project root, which the base reading is sent through. */
  readonly git: GitRunner;
  /** The tracker port, read for its open bugs and for the bugs filed since the cut-off. */
  readonly tracker: Pick<Tracker, 'openIssues' | 'filedIssues'>;
  /** Judges the bugs filed since: `judgeBugs` bound to the recheck config in production. */
  readonly judge: PitJudge;
}

/** What to read. */
export interface PitQuery {
  /** The integration branch, `stretch/<n>`. */
  readonly branch: string;
  /** The one workflow read, as `gh run list --workflow` takes it. Left out, every workflow on the head commit. */
  readonly workflow?: string;
  /** Bugs filed after this time are listed as new. */
  readonly since: Date;
  /** The project root the effort store and the session records are read under. */
  readonly root: string;
  /** The item's plan stub, the key of its effort row and the `## Plan` value its loop's bugs carry. */
  readonly stub: string;
  /** What the review notes and the lane are read from; left out, neither is read nor printed. */
  readonly review?: PitReviewQuery;
  /** The fields of the stretch's `stretch.json`, or why they were not read; left out, the base is neither read nor printed. */
  readonly base?: Reading<BaseQuery>;
}

/** What the review notes and the lane check of a merged item are read from. */
export interface PitReviewQuery {
  /** The item's plan, `PLAN-<stub>.md` in `plan.dir`, whose `spec:` field named {@link specPath}. */
  readonly planFile: string;
  /** The plan's tracker, `PLAN_TRACKER-<stub>.md` in `plan.dir`, read for the review notes. */
  readonly trackerPath: string;
  /** The spec the plan's `spec:` field names, resolved from the main checkout; null when it names none. */
  readonly specPath: string | null;
  /** The merged pull request, whose changed files are held to the spec's Lane. */
  readonly pullRequest: number;
}

/** A reading that was read, or why it was not. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

/** One bug filed since the cut-off, open or closed since. */
export interface FiledBug {
  /** The tracker's own number for it, as the port's `externalId`. */
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  /** ISO 8601. */
  readonly filedAt: string;
  /**
   * The body's first non-blank line, trimmed, cut to
   * {@link FIRST_LINE_MAX} characters; null for a body with none.
   */
  readonly firstLine: string | null;
  /** The tracker's ref, which the judge reads the author by; no line prints it. */
  readonly ref: IssueRef;
  /** The whole body, which the judge reads the `Rerun` section of; no line prints it. */
  readonly body: string;
  /** The fenced value under the body's `## Plan` heading, trimmed; null for none or a blank one. */
  readonly plan: string | null;
}

/** The bugs filed after a cut-off, and the item's stub they are sorted by. */
export interface FiledSince {
  /** The cut-off, ISO 8601. */
  readonly since: string;
  /** The item's plan stub: a bug whose {@link FiledBug.plan} is this one was filed by the item's loop. */
  readonly stub: string;
  /** Every bug filed after the cut-off, oldest first, in both groups. */
  readonly bugs: readonly FiledBug[];
}

/** Every pit-stop reading. */
export interface PitReadings {
  readonly ci: Reading<CiBranchReading>;
  readonly openBugs: Reading<number>;
  /** The cut-off, the item's stub, and the bugs filed after it, oldest first. */
  readonly filedSince: Reading<FiledSince>;
  /** The item's effort, and the collect it was read after. */
  readonly effort: PitEffort;
  /** One judged row per bug filed since, in filing order. */
  readonly rechecks: Reading<PitRecheckRow[]>;
  /** The close-out notes' review bullets; present when the query carried its `review` group. */
  readonly reviewNotes?: Reading<ReviewNotes>;
  /** The merged pull request's changed files held to the spec's Lane; present when the query carried its `review` group. */
  readonly lane?: Reading<LaneCheck>;
  /**
   * Where the default branch stands against the stretch; present when the
   * query carried its `base`. Not named `base`, which is the integration
   * branch's name in the event these readings are spread into.
   */
  readonly baseReading?: Reading<BaseReading>;
}

/** The most files `gh pr view <n> --json files` answers: a list this long may have been cut. */
export const PR_FILES_CAP = 100;

/** Why the lane is not read when the plan at `planFile` names no spec. */
export function noSpecReason(planFile: string): string {
  return `the plan ${planFile} names no spec`;
}

/** The `gh` arguments the changed files of pull request `pullRequest` are read with. */
export function prFilesArgs(pullRequest: number): string[] {
  return ['pr', 'view', String(pullRequest), '--json', 'files'];
}

/** Why the open bugs are not read on a tracker without `openIssues`. */
export const NO_OPEN_ISSUES = 'the tracker lists no open issues (it has no openIssues)';

/** Why the bugs filed since are not read on a tracker without `filedIssues`. */
export const NO_FILED_ISSUES = 'the tracker lists no filed issues (it has no filedIssues)';

/** Why the bugs filed since are not read for a cut-off that is no time. */
const INVALID_CUT_OFF = 'the cut-off is not a valid time';

/** The most characters of a body's first line a filed bug carries. */
export const FIRST_LINE_MAX = 100;

/** Reads every pit-stop reading for `query`; see the module note. Never throws on a failed reading. */
export async function readPitReadings(seams: PitSeams, query: PitQuery): Promise<PitReadings> {
  const ci = await attempt(() => readCi(seams.gh, query));
  const bugs = await attempt(() => readOpenBugs(seams.tracker));
  const openBugs: Reading<number> = bugs.ok
    ? { ok: true, value: bugs.value.length }
    : bugs;
  const filedSince = await readFiledSince(seams.tracker, query.since, query.stub);
  const effort = await readPitEffort(seams, { root: query.root, stub: query.stub });
  const rechecks = await readPitRechecks(seams.judge, judgedReading(filedSince));
  const review = query.review === undefined
    ? {}
    : { reviewNotes: await readReviewNotes(query.review.trackerPath), lane: await readLane(seams.gh, query.review) };
  const base = query.base === undefined
    ? {}
    : { baseReading: await readStretchBase(seams.git, query.base) };
  return { ci, openBugs, filedSince, effort, rechecks, ...review, ...base };
}

/** The base reading for the fields `query` holds, or the reason they were not read. Never throws. */
async function readStretchBase(git: GitRunner, query: Reading<BaseQuery>): Promise<Reading<BaseReading>> {
  if (!query.ok) return query;
  const read = await attempt(async () => Promise.resolve(readPushedBase(git, query.value)));
  return read.ok
    ? read.value
    : read;
}

/** One changed file as `gh pr view --json files` answers it. */
interface PrFile {
  readonly path?: unknown;
}

/** The paths of `stdout`, a `gh pr view --json files` answer; throws on any other shape. */
function changedFilesOf(stdout: string): string[] {
  const parsed = JSON.parse(stdout) as { files?: unknown } | null;
  const files = parsed?.files;
  if (!Array.isArray(files)) throw new Error('gh pr view answered no files list');
  return files.map((file: PrFile) => {
    if (typeof file.path !== 'string') throw new Error('gh pr view answered a file with no path');
    return file.path;
  });
}

/**
 * The changed files of pull request `pullRequest`, from one
 * `gh pr view <n> --json files` read; throws on a failed read, naming the
 * command and its stderr less a closing `.`, since the rendered line
 * closes with one.
 */
async function readChangedFiles(gh: GhRunner, pullRequest: number): Promise<string[]> {
  const args = prFilesArgs(pullRequest);
  const result = await gh(args);
  const command = `gh ${args.join(' ')}`;
  if (!result.ok) {
    const stderr = result.stderr.trim().replace(/\.+$/, '');
    throw new Error(stderr === ''
      ? `${command} failed`
      : `${command} failed: ${stderr}`);
  }
  try {
    return changedFilesOf(result.stdout);
  } catch (error) {
    throw new Error(`${command} answered no file list: ${messageOf(error)}`);
  }
}

/** The lane check: no spec, a failed files read, or the spec's Lane against the changed files. Never throws. */
async function readLane(gh: GhRunner, review: PitReviewQuery): Promise<Reading<LaneCheck>> {
  if (review.specPath === null) return { ok: false, reason: noSpecReason(review.planFile) };
  const changed = await attempt(() => readChangedFiles(gh, review.pullRequest));
  if (!changed.ok) return changed;
  return readLaneCheck(review.specPath, changed.value);
}

/** The filed-since reading in the shape the recheck reading judges: each bug's ref, number, title and body. */
function judgedReading(filed: PitReadings['filedSince']): PitFiledReading {
  if (!filed.ok) return filed;
  const bugs = filed.value.bugs.map((bug) => ({ ref: bug.ref, issue: Number(bug.id), title: bug.title, body: bug.body }));
  return { ok: true, value: { bugs } };
}

/** The runs the CI lines are read from, newest first: the head commit's, or one workflow's newest. */
async function readCiRuns(gh: GhRunner, query: PitQuery): Promise<readonly BranchRun[]> {
  if (query.workflow === undefined) return (await readHeadRuns(gh, query.branch))?.runs ?? [];
  const run = await readNewestRun(gh, { branch: query.branch, workflow: query.workflow });
  return run === null
    ? []
    : [run];
}

/** The CI reading, one line per workflow, in the shape `rafa ci status --branch` reads. */
async function readCi(gh: GhRunner, query: PitQuery): Promise<CiBranchReading> {
  const lines = await readWorkflowReadings(gh, await readCiRuns(gh, query));
  return branchReading(query.branch, query.workflow ?? null, lines);
}

/** The open bugs, through the port. */
async function readOpenBugs(tracker: PitSeams['tracker']): Promise<readonly OpenIssue[]> {
  if (tracker.openIssues === undefined) throw new Error(NO_OPEN_ISSUES);
  return tracker.openIssues('bug');
}

/** The bugs filed after `since`, in any state, through the port. */
async function readFiledBugs(tracker: PitSeams['tracker'], since: Date): Promise<readonly FiledIssue[]> {
  if (tracker.filedIssues === undefined) throw new Error(NO_FILED_ISSUES);
  return tracker.filedIssues('bug', since);
}

/** The first non-blank line of `body`, trimmed and cut to {@link FIRST_LINE_MAX} characters, null for none. */
function firstLineOf(body: string): string | null {
  const line = body
    .split(/\r?\n/)
    .map((text) => text.trim())
    .find((text) => text !== '');
  if (line === undefined) return null;
  const chars = Array.from(line).slice(0, FIRST_LINE_MAX);
  return chars.join('');
}

/** The trimmed fenced value under the `## Plan` heading of `body`, null for none or a blank one. */
function planOf(body: string): string | null {
  const plan = sectionValueOf(body, 'Plan')?.trim() ?? '';
  return plan === ''
    ? null
    : plan;
}

/** The bugs filed after `since`, oldest first, each dated by its own `createdAt` and read for its plan. */
async function readFiledSince(tracker: PitSeams['tracker'], since: Date, stub: string): Promise<PitReadings['filedSince']> {
  if (Number.isNaN(since.getTime())) return { ok: false, reason: INVALID_CUT_OFF };
  const bugs = await attempt(() => readFiledBugs(tracker, since));
  if (!bugs.ok) return bugs;
  const dated = bugs.value.map((bug) => ({ bug, at: Date.parse(bug.createdAt) }));
  const unknown = dated.filter((entry) => Number.isNaN(entry.at)).map((entry) => `#${entry.bug.ref.externalId}`);
  if (unknown.length > 0) return { ok: false, reason: `no filing time for ${unknown.join(', ')}` };
  const filed = dated
    .filter((entry) => entry.at > since.getTime())
    .sort((a, b) => a.at - b.at)
    .map(({ bug, at }): FiledBug => ({
      id: bug.ref.externalId,
      title: bug.title,
      url: bug.ref.url,
      filedAt: new Date(at).toISOString(),
      firstLine: firstLineOf(bug.body),
      ref: bug.ref,
      body: bug.body,
      plan: planOf(bug.body),
    }));
  return { ok: true, value: { since: since.toISOString(), stub, bugs: filed } };
}

/** `read()`'s value, or the reason it threw. */
async function attempt<T>(read: () => Promise<T>): Promise<Reading<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    return { ok: false, reason: messageOf(error) };
  }
}

/**
 * The lines `rafa stretch item` prints for `readings`: CI, the bugs, the
 * effort, the rechecks, then the review notes, the lane and the base when
 * they were read.
 */
export function renderPitReadings(readings: PitReadings): string[] {
  return [
    ...ciLines(readings.ci),
    openBugsLine(readings.openBugs),
    ...filedSinceLines(readings.filedSince),
    renderPitEffort(readings.effort.effort),
    ...renderPitRechecks(readings.rechecks),
    ...(readings.reviewNotes === undefined
      ? []
      : renderReviewNotes(readings.reviewNotes)),
    ...(readings.lane === undefined
      ? []
      : laneLines(readings.lane)),
    ...(readings.baseReading === undefined
      ? []
      : [renderBase(readings.baseReading)]),
  ];
}

/** The lane check's lines, then the cap's line when the files read reached {@link PR_FILES_CAP}. */
function laneLines(lane: Reading<LaneCheck>): string[] {
  const lines = renderLaneCheck(lane);
  if (!lane.ok || lane.value.changed.length < PR_FILES_CAP) return lines;
  return [...lines, `   Changed files read: ${String(lane.value.changed.length)}, the cap of gh pr view --json files; any past it were not checked.`];
}

function ciLines(ci: PitReadings['ci']): string[] {
  if (!ci.ok) return [`CI: not read: ${ci.reason}`];
  const [head = '', ...rest] = renderCiBranch(ci.value);
  return [`CI: ${head}`, ...rest];
}

function openBugsLine(open: PitReadings['openBugs']): string {
  return open.ok
    ? `Bugs: ${String(open.value)} open.`
    : `Bugs: not read: ${open.reason}`;
}

/** One filed bug's line, `   #<n> <title>: <first line>`, or `   #<n> <title>` for a body with no line. */
function filedBugLine(bug: FiledBug): string {
  return bug.firstLine === null
    ? `   #${bug.id} ${bug.title}`
    : `   #${bug.id} ${bug.title}: ${bug.firstLine}`;
}

/** A group's count line, then one line per bug in it. */
function groupLines(label: string, bugs: readonly FiledBug[]): string[] {
  return [`${label}: ${String(bugs.length)}.`, ...bugs.map(filedBugLine)];
}

/** The `Filed since` line, then the item's loop's group and the other sessions' group; see the module note. */
function filedSinceLines(filed: PitReadings['filedSince']): string[] {
  if (!filed.ok) return [`Filed since the last item: not read: ${filed.reason}`];
  const { since, stub, bugs } = filed.value;
  if (bugs.length === 0) return [`Filed since ${since}: none.`];
  const own = bugs.filter((bug) => bug.plan === stub);
  const other = bugs.filter((bug) => bug.plan !== stub);
  return [
    `Filed since ${since}: ${String(bugs.length)}.`,
    ...groupLines(`Filed by this item's loop (${stub})`, own),
    ...groupLines('Filed by other sessions', other),
  ];
}
