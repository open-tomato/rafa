/**
 * The branch run reader: the newest GitHub Actions run on a branch, or
 * of one commit on it, read through `gh run list --branch <b> [--commit
 * <sha>] [--workflow <w>] --limit 1 --json`; every run of the branch's
 * head commit, read by {@link readHeadRuns} through `gh run list
 * --branch <b> --commit <sha> --limit 100 --json`; that head as
 * `origin` holds it, read by {@link readOriginHead} through `git
 * ls-remote origin refs/heads/<b>`; and how one run started, read by
 * {@link readRunStart} through `gh run view <id> --json event,jobs`.
 *
 * Its own seam, apart from the pull-request port in `packages/rafa-pr/src/pr/gh.ts`, so
 * that file (near the 800-line cap) and its fake do not grow. The seam is
 * the {@link GhRunner} declared once in `packages/rafa-board/src/adapters/tracker/github.ts`:
 * the command spawns `gh` through `createGhRunner`, and the tests hand
 * over the recorded fake in `./runs-fake.ts`, so no case reaches GitHub.
 * The `git ls-remote` read goes through core's {@link GitRunner}
 * (`@open-tomato/rafa/core/git`) the same way: the command makes it with
 * `createGitRunner`, and the tests hand over the fake origin in
 * `./runs-fake.ts`, so no case reaches the network.
 *
 * ## Recorded
 *
 * Read off `gh` 2.102.0 on 2026-10-07 against `open-tomato/rafa` and
 * `cli/cli`, read-only, with `--repo`:
 *
 *   - Rows come newest first, so `--limit 1` answers the newest run.
 *   - A branch with no run, with or without `--workflow`, answers `[]`
 *     and exit 0. That is the reader's `null`.
 *   - A `--workflow` naming no active workflow exits 1 and writes
 *     `could not find any workflows named <name>` to stderr, nothing to
 *     stdout. The reader throws on it: a mistyped workflow is not a
 *     branch with no run.
 *   - A running run answers `status` `in_progress` and `conclusion` the
 *     empty string; the reader answers that conclusion as `null`.
 *   - Keys are sorted by code unit and the output ends with a newline.
 *
 * `--commit` was read off `gh` 2.102.0 on 2026-10-12 against
 * `open-tomato/rafa`, read-only, with `--repo`, on `stretch/5` while its
 * two newest runs were of `fb9abe9c` and an older one of `7ade9b90`:
 *
 *   - `gh` takes `--commit` beside `--branch`, and both filter, so the
 *     reader sends the two together. `--branch stretch/5 --limit 1`
 *     answered the run of `fb9abe9c`; with `--commit 7ade9b90...` added
 *     it answered the run of `7ade9b90`, the row a later push had moved
 *     out of first place.
 *   - A full sha with no run on the branch answers `[]` and exit 0, with
 *     or without `--workflow`. That is the reader's `null`, as for a
 *     branch with no run.
 *   - A sha that is not 40 characters is no error to `gh`: the
 *     abbreviated `7ade9b9` answered `[]` and exit 0, which reads as "no
 *     run yet" for a commit that has one. An empty `--commit ""` is no
 *     filter at all and answered the branch's newest run. The reader
 *     therefore refuses both before it sends anything.
 *   - The 40 characters in upper case answered the run, its `headSha` in
 *     lower case. The reader refuses that spelling all the same: the
 *     `commit` it answers is lower case, so a caller comparing the two
 *     would never see them equal.
 *   - `--workflow` beside `--commit` filters as it does without it.
 *   - Without `--limit`, every run of the commit on the branch comes
 *     back, newest first (two for `fb9abe9c`, a `push` and a
 *     `pull_request` run of `verify`). So `--limit 1` beside `--commit`
 *     answers the newest run of that commit.
 *
 * The head-commit read was read off `gh` 2.103.3 on 2026-11-04 against
 * `open-tomato/rafa`, read-only, with `--repo`, on `stretch/111`:
 *
 *   - `--branch stretch/111 --commit 90471b00... --limit 100` answered the
 *     three runs of that commit, newest first, of two workflows: the
 *     `Release bot fragment` run 41456634201 `skipped`, then `verify`
 *     41456633215 and 41456159309, both `failure`. A newer run of another
 *     workflow sits above a red one, so reading only the newest run of
 *     the commit reads the skip and never the red.
 *   - With `--limit 2` the same command answered the first two of the
 *     three: `--limit` cuts the list, so a list as long as the limit may
 *     be missing runs. `--limit 150` without `--branch` answered 150
 *     rows, so `gh` pages past 100 and the limit is the reader's choice.
 *   - The branch's newest run is the head commit's only until a push:
 *     `--branch stretch/111 --limit 1` answered `verify` 41462572168 on
 *     `af33ef17`, and `--commit af33ef17...` its three runs, that one
 *     first. Right after a push GitHub has registered no run of the new
 *     head yet, so the newest run is the old head's, already ended: in
 *     stretch 119 a wait read `green on 925b200` after `572fb038` was
 *     pushed to `stretch/119` (#1759).
 *
 * ## The head on origin
 *
 * So the head commit is read off `origin`, through
 * {@link originHeadArgs}, once per reading. Read off git 2.53.0 on
 * 2026-12-24 against `open-tomato/rafa`:
 *
 *   - `git ls-remote origin refs/heads/stretch/121` wrote one line,
 *     `ceb40fc6...<TAB>refs/heads/stretch/121`, and exit 0.
 *   - `refs/heads/stretch/120`, a branch merged and deleted from
 *     origin, wrote nothing and exit 0. That is the reader's `null`:
 *     {@link readHeadRuns} then falls back to the `headSha` of the
 *     branch's newest run, so a gone branch still reads by name.
 *   - A remote that cannot be read (`nosuchremote`) exits 128 with
 *     `fatal: 'nosuchremote' does not appear to be a git repository` on
 *     stderr. The reader throws on it: a remote it could not ask is not
 *     a gone branch.
 *
 * `git` matches the pattern against a ref's tail, so the reader keeps
 * only the line naming `refs/heads/<b>` whole.
 *
 * With the head off origin, a head commit with no run yet is no
 * refusal: {@link readHeadRuns} answers it with no run, which the
 * caller reads as a run still to come.
 *
 * ## How a run started
 *
 * `gh run list --json` has no field telling a run that started no job,
 * so {@link readRunStart} reads one run through `gh run view <id> --json
 * event,jobs`. Read off `gh` 2.103.3 on 2026-12-24 against
 * `open-tomato/rafa`, read-only, with `--repo` (the answers are under
 * `./testdata/` as `<id>.run-view.json`):
 *
 *   - Every `startup_failure` run the repository lists, 44 of them, is a
 *     `Release bot fragment` run on `pull_request_target`, attempt 1,
 *     ended the second it was created, and answered
 *     `{"event":"pull_request_target","jobs":[]}`: runs 49271285496,
 *     49316074914, 49397001218, 49400912820 and 49777602013 among them.
 *     `gh run view` says of each "This run likely failed because of a
 *     workflow file issue".
 *   - The control, `verify` run 49777601972 beside 49777602013, answered
 *     `pull_request` and four jobs; `verify` run 49228546594, a failed
 *     `push` run, answered `push` and four jobs. Each of the 41 failed
 *     `push` runs of `verify` the repository lists started one job or
 *     more.
 *   - The answer ends with a newline. A field `gh` does not know exits 1
 *     with `Unknown JSON field: "<name>"` and the list of fields, and a
 *     run id the repository does not hold exits 1 with `failed to get
 *     run: HTTP 404: Not Found` and the URL.
 *
 * The `attempt` of every one of those runs is 1, so the jobs, not the
 * attempt, tell a run that started nothing from one that started a job.
 *
 * ## Strict
 *
 * A row whose fields are missing or of the wrong type, or whose `status`
 * is not one of the six run statuses GitHub documents, throws rather than
 * reading as a run. A head-commit list that holds a run of another
 * commit, or that fills {@link HEAD_RUN_LIMIT}, throws too, as does an
 * empty one for a head read off the newest run: each is a list that
 * cannot be every run of the head commit. The
 * conclusion is kept as `gh` wrote it, since the
 * set of conclusions is wider and what each one means is the caller's
 * decision.
 */
import type { GitResult, GitRunner } from '@open-tomato/rafa/core/git';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board';

import { describeValue, isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';

/** What this module's errors open with. */
const PREFIX = 'ci runs';

/** A full commit sha as `gh` writes `headSha`: 40 hex characters, lower case. */
const FULL_SHA = /^[0-9a-f]{40}$/;

/** The `--json` fields the reader asks for, in the order it sends them. */
export const RUN_LIST_FIELDS = ['databaseId', 'workflowName', 'status', 'conclusion', 'headSha'] as const;

/**
 * How many runs {@link readHeadRuns} asks for. A head commit holding as
 * many is refused, since the list may have been cut.
 */
export const HEAD_RUN_LIMIT = 100;

/** A run's status, as `gh` writes it. Every one but `completed` is a run not yet finished. */
export const RUN_STATES = ['queued', 'in_progress', 'completed', 'requested', 'waiting', 'pending'] as const;

export type RunState = (typeof RUN_STATES)[number];

/**
 * Which runs to read: those on one branch, of one commit when it is
 * named, and of one workflow when it is named.
 */
export interface RunQuery {
  readonly branch: string;
  /**
   * The full sha, 40 hex characters in lower case, of the commit whose
   * run is read. Left out, the newest run of the branch, which a later
   * push makes another commit's.
   */
  readonly commit?: string;
  /** The workflow's name as `gh run list --workflow` takes it. Left out, any workflow. */
  readonly workflow?: string;
}

/** The newest run on a branch. */
export interface BranchRun {
  /** The run id `gh run view` takes. */
  readonly id: number;
  /** The workflow's name. */
  readonly workflow: string;
  readonly state: RunState;
  /** How the run finished (`success`, `failure`, ...), or null while it has not. */
  readonly conclusion: string | null;
  /** The full sha of the commit the run ran on. */
  readonly commit: string;
}

/** The `--json` fields {@link readRunStart} asks `gh run view` for, in the order it sends them. */
export const RUN_VIEW_FIELDS = ['event', 'jobs'] as const;

/** How a run started: the event that started it and how many jobs it started. */
export interface RunStart {
  /** The event, as `gh` writes it (`push`, `pull_request`, `pull_request_target`, ...). */
  readonly event: string;
  /** How many jobs the run started: 0 for a run that ended before its first job. */
  readonly jobs: number;
}

/** The remote {@link readOriginHead} reads a branch's head off. */
export const ORIGIN_REMOTE = 'origin';

/**
 * Every run of a branch's head commit: its head on `origin`, or the
 * `headSha` of its newest run for a branch `origin` does not hold.
 */
export interface HeadRuns {
  /** The full sha of the head commit. */
  readonly commit: string;
  /**
   * Every run of the head commit on the branch, newest first, of any
   * workflow. Empty only for a head read off `origin` that has no run yet.
   */
  readonly runs: readonly BranchRun[];
}

/**
 * The arguments after `gh` that read the newest run for `query`. Throws
 * a `TypeError` on an empty branch or workflow, and on a commit that is
 * not a 40-character sha.
 */
export function runListArgs(query: RunQuery): string[] {
  const branch = textArgument(query.branch, 'branch');
  const commit = query.commit === undefined
    ? []
    : ['--commit', shaArgument(query.commit)];
  const workflow = query.workflow === undefined
    ? []
    : ['--workflow', textArgument(query.workflow, 'workflow')];
  return ['run', 'list', '--branch', branch, ...commit, ...workflow, '--limit', '1', '--json', RUN_LIST_FIELDS.join(',')];
}

/**
 * The newest run on `query.branch`, or of `query.commit` on it when a
 * commit is named, or null when there is no such run (of that workflow,
 * when one is named). Throws when `gh` fails, naming the command and what
 * it wrote, when its answer is not a run list, and before sending
 * anything when the query is one {@link runListArgs} refuses.
 */
export async function readNewestRun(gh: GhRunner, query: RunQuery): Promise<BranchRun | null> {
  const [first] = await listRuns(gh, runListArgs(query));
  return first ?? null;
}

/**
 * The arguments after `gh` that read every run of `commit` on `branch`,
 * up to {@link HEAD_RUN_LIMIT}. Throws a `TypeError` as {@link runListArgs}
 * does.
 */
export function headRunsArgs(branch: string, commit: string): string[] {
  const name = textArgument(branch, 'branch');
  const sha = shaArgument(commit);
  return ['run', 'list', '--branch', name, '--commit', sha, '--limit', String(HEAD_RUN_LIMIT), '--json', RUN_LIST_FIELDS.join(',')];
}

/**
 * Every run of the head commit on `branch`, newest first, or null when
 * `origin` holds no head of it and the branch has no run.
 *
 * `originHead` is the branch's head on `origin`, as
 * {@link readOriginHead} answers it. A sha is the head commit, whose
 * runs are read through {@link headRunsArgs} and may be none yet. Null,
 * for a branch `origin` does not hold, or left out, for a caller that
 * reads no remote, falls back to the `headSha` of the branch's newest
 * run, read by {@link readNewestRun}, whose runs are never none.
 *
 * Throws as {@link readNewestRun} does, before sending anything for an
 * `originHead` {@link headRunsArgs} refuses, and when the head's list
 * holds a run of another commit or fills {@link HEAD_RUN_LIMIT}, or is
 * empty for a head read off the newest run.
 */
export async function readHeadRuns(gh: GhRunner, branch: string, originHead?: string | null): Promise<HeadRuns | null> {
  if (typeof originHead === 'string') return { commit: originHead, runs: await listHeadRuns(gh, branch, originHead) };
  const newest = await readNewestRun(gh, { branch });
  if (newest === null) return null;
  const runs = await listHeadRuns(gh, branch, newest.commit);
  if (runs.length === 0) {
    refuse(`gh ${headRunsArgs(branch, newest.commit).join(' ')}`, `no run, although the newest run on the branch, ${newest.id}, is of that commit`);
  }
  return { commit: newest.commit, runs };
}

/** Every run of `commit` on `branch`, newest first; throws on a run of another commit and on a list the limit may have cut. */
async function listHeadRuns(gh: GhRunner, branch: string, commit: string): Promise<BranchRun[]> {
  const args = headRunsArgs(branch, commit);
  const command = `gh ${args.join(' ')}`;
  const runs = await listRuns(gh, args);
  const stray = runs.find((run) => run.commit !== commit);
  if (stray !== undefined) refuse(command, `run ${stray.id} of commit ${stray.commit}, expected only runs of ${commit}`);
  if (runs.length >= HEAD_RUN_LIMIT) refuse(command, `${runs.length} runs, as many as the limit, so the list may be cut`);
  return runs;
}

/**
 * The arguments after `gh` that read how run `id` started. Throws a
 * `TypeError` on an id that is not a positive integer.
 */
export function runStartArgs(id: number): string[] {
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError(`${PREFIX}: refused a run id ${describeValue(id)}, expected a positive integer`);
  return ['run', 'view', String(id), '--json', RUN_VIEW_FIELDS.join(',')];
}

/**
 * How run `id` started; see "How a run started". One `gh run view` call.
 * Throws when `gh` fails, naming the command and what it wrote, and when
 * its answer holds no `event` string or no `jobs` list.
 */
export async function readRunStart(gh: GhRunner, id: number): Promise<RunStart> {
  const args = runStartArgs(id);
  const command = `gh ${args.join(' ')}`;
  const result = await gh(args);
  if (!result.ok) throw new Error(`${PREFIX}: ${command} failed: ${detailOf(result)}`);
  const view = parseJson(result.stdout, command);
  if (!isMapping(view)) refuse(command, `${describeValue(view)}, expected an object`);
  const event = readString(view.event, 'event', command);
  if (!Array.isArray(view.jobs)) refuse(command, `jobs ${describeValue(view.jobs)}, expected a list`);
  return { event, jobs: view.jobs.length };
}

/**
 * The arguments after `git` that read `branch`'s head on `origin`.
 * Throws a `TypeError` on an empty branch.
 */
export function originHeadArgs(branch: string): string[] {
  return ['ls-remote', ORIGIN_REMOTE, `refs/heads/${textArgument(branch, 'branch')}`];
}

/**
 * The full sha of `branch`'s head on `origin`, or null when `origin`
 * holds no such branch; see "The head on origin". One `git ls-remote`
 * call. Throws when git fails, naming the command and what it wrote,
 * and when the line naming the branch holds no 40-character sha.
 */
export function readOriginHead(git: GitRunner, branch: string): string | null {
  const args = originHeadArgs(branch);
  const command = `git ${args.join(' ')}`;
  const result = git(args);
  if (!result.ok) throw new Error(`${PREFIX}: ${command} failed: ${detailOf(result)}`);
  const ref = args[2];
  const line = result.stdout.split('\n').find((entry) => entry.split('\t')[1] === ref);
  if (line === undefined) return null;
  const sha = line.split('\t')[0] ?? '';
  if (!FULL_SHA.test(sha)) refuse(command, `${describeValue(sha)} for ${ref}, expected a 40-character sha`);
  return sha;
}

/** The runs `gh` answers to `args`, in its order. Throws as {@link readNewestRun} does. */
async function listRuns(gh: GhRunner, args: string[]): Promise<BranchRun[]> {
  const command = `gh ${args.join(' ')}`;
  const result = await gh(args);
  if (!result.ok) throw new Error(`${PREFIX}: ${command} failed: ${detailOf(result)}`);
  const rows = parseJson(result.stdout, command);
  if (!Array.isArray(rows)) refuse(command, `${describeValue(rows)}, expected a list`);
  return (rows as unknown[]).map((row) => readRun(row, command));
}

/** One row of the list, as a {@link BranchRun}, or a refusal. */
function readRun(row: unknown, command: string): BranchRun {
  if (!isMapping(row)) refuse(command, `a row ${describeValue(row)}, expected an object`);
  const { databaseId, workflowName, status, conclusion, headSha } = row;
  if (typeof databaseId !== 'number' || !Number.isSafeInteger(databaseId) || databaseId <= 0) {
    refuse(command, `databaseId ${describeValue(databaseId)}, expected a positive integer`);
  }
  const workflow = readString(workflowName, 'workflowName', command);
  const state = readString(status, 'status', command);
  if (!isRunState(state)) refuse(command, `status ${describeValue(state)}, expected one of: ${RUN_STATES.join(', ')}`);
  const finished = readString(conclusion, 'conclusion', command);
  const commit = readString(headSha, 'headSha', command);
  if (!FULL_SHA.test(commit)) refuse(command, `headSha ${describeValue(commit)}, expected a 40-character sha`);
  return {
    id: databaseId,
    workflow,
    state,
    conclusion: finished === ''
      ? null
      : finished,
    commit,
  };
}

function isRunState(value: string): value is RunState {
  return (RUN_STATES as readonly string[]).includes(value);
}

/** The string in `field`, or a refusal. */
function readString(value: unknown, field: string, command: string): string {
  if (typeof value !== 'string') refuse(command, `${field} ${describeValue(value)}, expected a string`);
  return value;
}

/** A non-empty query value, or a refusal naming which one. */
function textArgument(value: string, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${PREFIX}: refused a ${name} ${describeValue(value)}, expected a non-empty string`);
  }
  return value;
}

/** A query's commit as a full sha, or a refusal quoting what was given. */
function shaArgument(value: string): string {
  if (typeof value !== 'string' || !FULL_SHA.test(value)) {
    throw new TypeError(`${PREFIX}: refused a commit ${describeValue(value)}, expected a 40-character sha`);
  }
  return value;
}

/** What `command` wrote, parsed. Refuses, naming the command, when it is not JSON. */
function parseJson(stdout: string, command: string): unknown {
  try {
    return JSON.parse(stdout) as unknown;
  } catch (error) {
    throw new Error(`${PREFIX}: ${command} wrote output that is not JSON: ${messageOf(error)}`, { cause: error });
  }
}

/** Refuses a payload, naming the command and what was there. */
function refuse(command: string, problem: string): never {
  throw new Error(`${PREFIX}: ${command} answered ${problem}`);
}

/** What a failed command wrote. Never empty. */
function detailOf(result: GhResult | GitResult): string {
  return result.stderr.trim() || result.stdout.trim() || 'it exited non-zero and wrote nothing';
}
