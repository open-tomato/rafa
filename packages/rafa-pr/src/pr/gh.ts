/**
 * The `gh` pull request provider: {@link PullRequests} over a
 * {@link GhRunner}.
 *
 * Every member sends one `gh` command and reads what it wrote. The
 * adapter spawns nothing itself — it is made with the same runner seam
 * the github tracker takes (`packages/rafa-board/src/adapters/tracker/github.ts`), so the
 * cases in `./gh.test.ts` drive it through the recorded fake in
 * `./gh-fake.ts` and none of them reaches GitHub, spawns a process, or
 * reads the configuration `gh` keeps under the home. Authentication is
 * the one `gh` holds: nothing here reads a token, and
 * {@link ghAuthOk} only asks whether it has one.
 *
 * {@link ghPullRequestsIn} is the single place a runner that DOES spawn
 * the real CLI is made, so a caller that wants the real provider names
 * one function and every other caller hands over its own.
 *
 * ## Which repository
 *
 * No command passes `--repo`, and every `gh api` path goes through the
 * `{owner}/{repo}` placeholders. `gh` resolves the repository of the
 * directory the runner runs in, which is what the github tracker does
 * for the same reason: the caller chose the directory, and a second
 * source of truth for the repository is a way for the two halves to
 * disagree.
 *
 * ## The readings that shaped it
 *
 * All recorded in `./gh-fake-shapes.ts`, which is where each one was
 * measured; the consequence for this adapter is here.
 *
 *   - **A red pull request exits 0 under `--json`.** `gh pr checks`
 *     without `--json` exits 1 on a failing check and 0 on a green one;
 *     WITH `--json` it exits 0 either way. So {@link PullRequests.checks}
 *     reads its verdict off the rows, through `parseChecks` and
 *     `verdictOf` in `./checks.js`, and never off the exit code. The one
 *     thing the exit code is read for is the no-checks case, which `gh`
 *     reports by failing with `no checks reported on the '<branch>'
 *     branch` and writing nothing to stdout: that is `none`, a verdict
 *     and not an error, as the port declares.
 *   - **A pull request that does not exist is a FAILURE, not an empty
 *     answer.** `gh pr view <n>` exits 1 writing `GraphQL: Could not
 *     resolve to a PullRequest with the number of <n>.`, which is the
 *     only thing separating it from an outage — both exit 1. So
 *     {@link PullRequests.get} answers null on that message alone and
 *     throws on every other failure, and `gh.test.ts` holds a runner
 *     answering a connection failure as the control that the null is
 *     not simply "it failed".
 *   - **The comment members go through `gh api`, not through `gh pr`.**
 *     `gh pr view --json comments` carries no `updatedAt` and carries
 *     the GraphQL node id, where `editComment` needs the REST id its
 *     PATCH path takes. So `comments`, `comment` and `editComment` read
 *     and write `repos/{owner}/{repo}/issues/<n>/comments` and
 *     `.../issues/comments/<id>`, and the REST id, a number there, is
 *     answered as the port's string.
 *   - **`--paginate` is not sent**, so `comments` reads GitHub's first
 *     page. The triage comment this port exists for is found by scanning
 *     for a marker in a PR's own comments, and a PR with more than a
 *     page of them is not a case this plan builds for; a stage that
 *     needs the rest adds the flag and the fake models it then.
 *   - **A body edit goes through `gh pr edit`, and nothing reads what it
 *     wrote.** `gh pr edit --help` on 2.100.0 carries `-b, --body
 *     string` as "Set the new body" and says the pull request's URL is
 *     printed to stdout; what a successful edit actually writes was not
 *     recorded, a write being the one thing `./gh-fake-shapes.ts` could
 *     not read off a repository. So `editBody` reads the exit code
 *     alone, as `merge` does, and answers nothing. The body travels as
 *     ONE argument after `--body`, never interpolated into a command
 *     line: the runner spawns `gh` with an argument list, so a body
 *     holding newlines, quotes or backticks reaches GitHub as written.
 *   - **Opening a pull request reads its URL, then the pull request.**
 *     `gh pr create --help` on 2.100.0 says "Upon success, the URL of
 *     the created pull request will be printed", and that `--head`
 *     skips "any forking or pushing behavior"; nothing was opened on a
 *     repository to record the output itself. So `create` always sends
 *     `--head`, `--base`, `--title` and `--body`, so `gh` has nothing to
 *     prompt for or push, reads the number off the last line of stdout
 *     that is a `/pull/<n>` URL, refuses output holding none, and
 *     answers what `gh pr view <n>` then reads, rather than a summary
 *     built from what it sent. `editTitle` is `gh pr edit <n> --title`,
 *     read by its exit code alone, as `editBody` is, and `editBase` is
 *     `gh pr edit <n> --base` (`-B, --base branch`, "Change the base
 *     branch for this pull request", in `gh pr edit --help` on 2.101.0),
 *     read the same way.
 *   - **The workflow count is `total_count`, never the length of
 *     `workflows`.** `gh api repos/<repo>/actions/workflows` without
 *     `--paginate` answers the first page of 30 beside the whole count
 *     (`github/docs`: 119 beside 30), so `workflowCount` reads the count
 *     field alone and sends no `--paginate`. Every failure of that read
 *     — the recorded 403 and 404, an outage, a payload whose
 *     `total_count` is not a whole number — answers null, as the port
 *     declares, rather than throwing like the other reads.
 *   - **The merged list is the recent merges, not every merge.**
 *     `gh pr list --state merged --limit 100` answered 100 rows of
 *     `cli/cli` newest CREATED first — number descending, and NOT in
 *     `mergedAt` order — so `listMerged` answers `gh`'s order as it
 *     came and a caller that wants merge order sorts on `mergedAt`
 *     itself. `headRefName` was still answered for `open-tomato/rafa`
 *     pull requests whose remote branch had been deleted. An open pull
 *     request answers `mergedAt` null, so a merged row carrying null is
 *     refused rather than read, like any field of the wrong type.
 *   - **`--json files` answers at most 100 paths.** Measured on
 *     2026-09-28 against `cli/cli`: #14354, whose `changedFiles` is 150,
 *     answered 100 paths, and #14515 (960) answered 100 too — `gh`
 *     sends `files(first: 100)` and pages no further. So
 *     `changedFiles` asks for `changedFiles,files` in the one command
 *     and THROWS when the list is shorter than the count, rather than
 *     answering the first hundred as if they were all of them.
 *   - **A review's author is `{login}` alone, and `gh` answers reviews
 *     oldest first.** `gh pr view 12000 --repo cli/cli --json reviews`
 *     wrote `author: {login}` with no `is_bot` beside it, which is why a
 *     review answers a `login` rather than a {@link PullRequestAuthor},
 *     and #14354's seven reviews came in `submittedAt` order. The
 *     `reviews(first: 100)` query `GH_DEBUG=api` showed asks for
 *     `pageInfo`; a pull request with more than 100 reviews was not
 *     found to measure whether `gh` follows it. Both members throw on
 *     every failure, an absent pull request included, as the port
 *     declares.
 *   - **`--json commits` answers the first 100 commits, oldest first, so
 *     its last entry is not always the head.** Measured on 2026-10-12
 *     off `gh` 2.102.0: `cli/cli#14515`, whose REST `commits` count is
 *     1050, answered 100 entries in `committedDate` order, the last one
 *     `a609c2b` of 2026-09-03, while its `headRefOid` was `321607e`, a
 *     commit of 2026-09-24 the list did not hold. So `headCommittedAt`
 *     is the `committedDate` of the entry whose `oid` IS `headRefOid`,
 *     never the last entry's, and null when no entry is the head.
 *
 * ## What is refused, and what is narrowed
 *
 * A pull request number, a comment id and a run id are checked before
 * any argument is built from them, so no caller hands `gh` a flag where
 * a number goes: `get(-1)` would otherwise send `gh pr view -1`. A merge
 * method is checked against {@link MERGE_METHODS} for the same reason —
 * an unchecked one becomes the flag `--<whatever the config said>`.
 *
 * A payload is checked field by field, and a refusal names the field and
 * what was there, because `gh` writing a shape this adapter did not
 * expect is a reading about `gh`, not something to paper over with a
 * default. The two narrowings are deliberately asymmetric:
 *
 *   - An unrecognised `state` is REFUSED. There is no safe answer: open,
 *     closed and merged are three different actions to every caller.
 *   - An unrecognised `mergeable` is read as `unknown`, which is
 *     GitHub's own word for "not computed yet". `unknown` is the
 *     conservative reading — `merge` refuses on it — where refusing the
 *     whole payload would make a PR unreadable over a word GitHub added.
 *     The raw `mergeStateStatus` stays verbatim beside it, so a report
 *     can still name what GitHub said.
 *
 * The head's committed date is narrowed the same way and further: a
 * `commits` field that is no list, that holds no entry for the head, or
 * whose date is no time, reads null rather than refusing. Null is the
 * port's own word for "the provider does not say", its one reader gives
 * a null head no grace, which is what every head got before the field
 * existed, and `merge`, `show` and triage read the same payload for
 * fields that are all there.
 *
 * `failedLog` splits the same way. A run whose log has been dropped
 * (`failed to get run log: log not found`) answers the empty string the
 * port declares, because an expired log is an ordinary state of an old
 * run. A run that does not exist (`HTTP 404`) THROWS, because a run id
 * is derived from a check's link and a wrong one has to be loud rather
 * than read as a run with nothing to say.
 */
import type {
  ChecksReading,
  MergeMethod,
  Mergeability,
  MergedPullRequest,
  MergeOutcome,
  PullRequestAuthor,
  PullRequestComment,
  PullRequestDetail,
  PullRequestDraft,
  PullRequestReview,
  PullRequestState,
  PullRequestSummary,
  PullRequests,
} from '@open-tomato/rafa/pr/types';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board';

import { describeValue, isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';
import { MERGE_METHODS, isMergeMethod } from '@open-tomato/rafa/pr/types';
import { createGhRunner } from '@open-tomato/rafa-board';

import { parseChecks, verdictOf } from './checks.js';
import { closePullRequest } from './gh-close.js';
import { CLOSING_ISSUES_FIELD, readClosingIssues } from './gh-closing-issues.js';
import { listPullRequestHeads } from './gh-heads.js';
import { listMergedPullRequestsWithCloses, pullRequestCommitOids } from './gh-merged.js';

/** What every refusal opens with. */
const PREFIX = 'gh pull requests';

/** The repository placeholders `gh api` expands from the directory it runs in. */
const REPO_PATH = '{owner}/{repo}';

/** The fields a summary is read from. */
const SUMMARY_FIELDS = 'author,baseRefName,headRefName,isCrossRepository,number,state,title,updatedAt,url';

/**
 * The fields a detail is read from: the summary's, and what only a per-PR
 * read answers. The closing references are read by `./gh-closing-issues.ts`.
 */
const DETAIL_FIELDS = `${SUMMARY_FIELDS},body,commits,headRefOid,labels,mergeStateStatus,mergeable,${CLOSING_ISSUES_FIELD}`;

/** The fields a check row is read from; `parseChecks` reads exactly these. */
const CHECK_FIELDS = 'name,state,link';

/** The fields a merged pull request is read from. */
const MERGED_FIELDS = 'headRefName,headRefOid,mergedAt,number';

/** The fields `changedFiles` reads: the paths, and the count they must add up to. */
const FILES_FIELDS = 'changedFiles,files';

/** The field `reviews` reads. */
const REVIEW_FIELDS = 'reviews';

/** The path the workflow count is read from. */
const WORKFLOWS_PATH = `repos/${REPO_PATH}/actions/workflows`;

/** How many pull requests `list` asks for: `gh pr list`'s own default. */
const LIST_LIMIT = 30;

/**
 * How many merged pull requests `listMerged` asks for: the most one
 * request answers. Under `GH_DEBUG=api` on 2026-09-24, `--limit 100`
 * sent one GraphQL request for `cli/cli`'s merged list and `--limit 101`
 * sent two.
 */
const MERGED_LIMIT = 100;

/** How many `findOpen` asks for. It answers the first, and `gh` lists newest first. */
const FIND_LIMIT = 1;

/** Recorded in the stderr of a read of a pull request the repository has none of. */
const MISSING_PULL = 'Could not resolve to a PullRequest';

/** A pull request's URL as the last line `gh pr create` prints; the number is its one group. */
const CREATED_URL = /\/pull\/([1-9]\d*)$/;

/** Recorded in the stderr of `gh pr checks` on a pull request with no checks at all. */
const NO_CHECKS = 'no checks reported on the';

/** Recorded in the stderr of `gh run view --log-failed` for a run whose log was dropped. */
const LOG_DROPPED = 'log not found';

/** A positive whole number as written, with no leading zero and no sign. */
const WHOLE_NUMBER = /^[1-9]\d*$/;

/** The GitHub pull request state each port state is read from. */
const STATES: ReadonlyMap<string, PullRequestState> = new Map([
  ['OPEN', 'open'],
  ['CLOSED', 'closed'],
  ['MERGED', 'merged'],
]);

/** The mergeability each GitHub word is read as; an unrecognised one is `unknown`. */
const MERGEABILITY: ReadonlyMap<string, Mergeability> = new Map([
  ['MERGEABLE', 'mergeable'],
  ['CONFLICTING', 'conflicting'],
  ['UNKNOWN', 'unknown'],
]);

/** What a failed command wrote, for a refusal or a merge outcome. Never empty. */
function detailOf(result: GhResult, command: string): string {
  const written = result.stderr.trim() || result.stdout.trim();
  if (written !== '') return written;
  return result.ok
    ? `${command} exited 0 and wrote nothing`
    : `${command} exited non-zero and wrote nothing`;
}

/** The error a failed command raises, naming it and what it wrote. */
function failure(command: string, result: GhResult): Error {
  return new Error(`${PREFIX}: ${command} failed: ${detailOf(result, command)}`);
}

/** Refuses a payload, naming the command, where it went wrong, and what was there. */
function refuse(command: string, problem: string): never {
  throw new Error(`${PREFIX}: ${command} answered ${problem}`);
}

/** What `command` wrote, parsed. Refuses, naming the command, when it is not JSON. */
function parseJson(stdout: string, command: string): unknown {
  try {
    return JSON.parse(stdout) as unknown;
  } catch (error) {
    throw new Error(`${PREFIX}: ${command} wrote output that is not JSON: ${messageOf(error)}`, { cause: error });
  }
}

/** The string at `where`, or a refusal. */
function readString(value: unknown, command: string, where: string): string {
  if (typeof value !== 'string') refuse(command, `${where} is ${describeValue(value)}, expected a string`);
  return value;
}

/** The boolean at `where`, or a refusal. */
function readBoolean(value: unknown, command: string, where: string): boolean {
  if (typeof value !== 'boolean') refuse(command, `${where} is ${describeValue(value)}, expected a boolean`);
  return value;
}

/** The mapping at `where`, or a refusal. */
function readMapping(value: unknown, command: string, where: string): Record<string, unknown> {
  if (!isMapping(value)) refuse(command, `${where} is ${describeValue(value)}, expected a mapping`);
  return value;
}

/** The list at `where`, or a refusal. */
function readList(value: unknown, command: string, where: string): unknown[] {
  if (!Array.isArray(value)) refuse(command, `${where} is ${describeValue(value)}, expected a list`);
  return value;
}

/** The positive whole number at `where`, or a refusal. */
function readWholeNumber(value: unknown, command: string, where: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    refuse(command, `${where} is ${describeValue(value)}, expected a positive whole number`);
  }
  return value;
}

/** The state at `where`. An unrecognised word is refused; see the module note. */
function readState(value: unknown, command: string, where: string): PullRequestState {
  const state = STATES.get(readString(value, command, where));
  if (state === undefined) {
    refuse(command, `${where} is ${describeValue(value)}, expected one of: ${[...STATES.keys()].join(', ')}`);
  }
  return state;
}

/** The mergeability at `where`. An unrecognised word reads `unknown`; see the module note. */
function readMergeability(value: unknown, command: string, where: string): Mergeability {
  return MERGEABILITY.get(readString(value, command, where)) ?? 'unknown';
}

/** An author as `--json author` writes it: `login` and `is_bot`. */
function readAuthor(value: unknown, command: string, where: string): PullRequestAuthor {
  const author = readMapping(value, command, where);
  return {
    login: readString(author['login'], command, `${where}.login`),
    isBot: readBoolean(author['is_bot'], command, `${where}.is_bot`),
  };
}

/** The names of the labels at `where`. */
function readLabels(value: unknown, command: string, where: string): string[] {
  return readList(value, command, where).map((label, index) => {
    const named = readMapping(label, command, `${where}[${index}]`);
    return readString(named['name'], command, `${where}[${index}].name`);
  });
}

/** One pull request as `gh pr list` and `gh pr view` write a summary's fields. */
function readSummary(value: unknown, command: string, where: string): PullRequestSummary {
  const pull = readMapping(value, command, where);
  return {
    number: readWholeNumber(pull['number'], command, `${where}.number`),
    title: readString(pull['title'], command, `${where}.title`),
    url: readString(pull['url'], command, `${where}.url`),
    state: readState(pull['state'], command, `${where}.state`),
    headRefName: readString(pull['headRefName'], command, `${where}.headRefName`),
    baseRefName: readString(pull['baseRefName'], command, `${where}.baseRefName`),
    author: readAuthor(pull['author'], command, `${where}.author`),
    isCrossRepository: readBoolean(pull['isCrossRepository'], command, `${where}.isCrossRepository`),
    updatedAt: readString(pull['updatedAt'], command, `${where}.updatedAt`),
  };
}

/**
 * The committed date of the commit `headRefOid` names, out of what
 * `--json commits` wrote, or null: no list, no entry for the head, or a
 * date that is no time. Never the last entry's; see the module note.
 */
function readHeadCommittedAt(commits: unknown, headRefOid: string): string | null {
  if (!Array.isArray(commits)) return null;
  const head = commits.find((commit: unknown) => isMapping(commit) && commit['oid'] === headRefOid) as unknown;
  const committed = isMapping(head)
    ? head['committedDate']
    : null;
  return typeof committed === 'string' && !Number.isNaN(Date.parse(committed))
    ? committed
    : null;
}

/** One pull request in full, as `gh pr view` writes the detail fields. */
function readDetail(value: unknown, command: string, where: string): PullRequestDetail {
  const pull = readMapping(value, command, where);
  const headRefOid = readString(pull['headRefOid'], command, `${where}.headRefOid`);
  return {
    ...readSummary(pull, command, where),
    body: readString(pull['body'], command, `${where}.body`),
    headRefOid,
    headCommittedAt: readHeadCommittedAt(pull['commits'], headRefOid),
    mergeable: readMergeability(pull['mergeable'], command, `${where}.mergeable`),
    mergeStateStatus: readString(pull['mergeStateStatus'], command, `${where}.mergeStateStatus`),
    labels: readLabels(pull['labels'], command, `${where}.labels`),
    closes: readClosingIssues(pull[CLOSING_ISSUES_FIELD], command, `${where}.${CLOSING_ISSUES_FIELD}`),
  };
}

/** One merged pull request as `gh pr list --state merged` writes its fields. */
function readMerged(value: unknown, command: string, where: string): MergedPullRequest {
  const pull = readMapping(value, command, where);
  return {
    number: readWholeNumber(pull['number'], command, `${where}.number`),
    headRefName: readString(pull['headRefName'], command, `${where}.headRefName`),
    headRefOid: readString(pull['headRefOid'], command, `${where}.headRefOid`),
    mergedAt: readString(pull['mergedAt'], command, `${where}.mergedAt`),
  };
}

/** One comment as `gh api` writes the REST resource; see the module note. */
function readComment(value: unknown, command: string, where: string): PullRequestComment {
  const comment = readMapping(value, command, where);
  const user = readMapping(comment['user'], command, `${where}.user`);
  return {
    id: String(readWholeNumber(comment['id'], command, `${where}.id`)),
    author: {
      login: readString(user['login'], command, `${where}.user.login`),
      isBot: readString(user['type'], command, `${where}.user.type`) === 'Bot',
    },
    body: readString(comment['body'], command, `${where}.body`),
    updatedAt: readString(comment['updated_at'], command, `${where}.updated_at`),
    url: readString(comment['html_url'], command, `${where}.html_url`),
  };
}

/** The whole number of zero or more at `where`, or a refusal. */
function readCount(value: unknown, command: string, where: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    refuse(command, `${where} is ${describeValue(value)}, expected a whole number of zero or more`);
  }
  return value;
}

/**
 * The changed paths `gh pr view --json changedFiles,files` wrote. Refuses
 * a list shorter or longer than the count; see the module note.
 */
function readChangedFiles(value: unknown, command: string): string[] {
  const pull = readMapping(value, command, 'its output');
  const count = readCount(pull['changedFiles'], command, 'changedFiles');
  const paths = readList(pull['files'], command, 'files').map((file, index) => {
    const named = readMapping(file, command, `files[${index}]`);
    return readString(named['path'], command, `files[${index}].path`);
  });
  if (paths.length !== count) {
    refuse(command, `${paths.length} paths for ${count} changed files, so the list is not the whole of it`);
  }
  return paths;
}

/** One review as `gh pr view --json reviews` writes it; see the module note. */
function readReview(value: unknown, command: string, where: string): PullRequestReview {
  const review = readMapping(value, command, where);
  const author = readMapping(review['author'], command, `${where}.author`);
  return {
    login: readString(author['login'], command, `${where}.author.login`),
    state: readString(review['state'], command, `${where}.state`),
    submittedAt: readString(review['submittedAt'], command, `${where}.submittedAt`),
  };
}

/**
 * The `total_count` of a workflows payload, or null when `stdout` is not
 * JSON or its count is not a whole number of zero or more.
 */
function readWorkflowCount(stdout: string): number | null {
  let payload: unknown;
  try {
    payload = JSON.parse(stdout) as unknown;
  } catch {
    // Unreadable is the port's null, not a refusal; see the module note.
    return null;
  }
  const count = isMapping(payload)
    ? payload['total_count']
    : undefined;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
    ? count
    : null;
}

/** The pull request number `member` was handed, as an argument. Throws when it is not one. */
function pullNumber(value: number, member: string): string {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(
      `${PREFIX}: ${member} refused pull request number ${describeValue(value)},`
        + ' expected a positive whole number',
    );
  }
  return String(value);
}

/** An id or a branch `member` was handed, checked against `WHOLE_NUMBER` or emptiness. */
function textArgument(value: string, member: string, what: string, whole: boolean): string {
  const bad = typeof value !== 'string'
    || value === ''
    || (whole && !(WHOLE_NUMBER.test(value) && Number.isSafeInteger(Number(value))));
  if (bad) {
    const expected = whole
      ? 'a positive whole number with no leading zero'
      : 'a non-empty string';
    throw new TypeError(`${PREFIX}: ${member} refused ${what} ${describeValue(value)}, expected ${expected}`);
  }
  return value;
}

/**
 * The body `member` was handed, a comment's or a pull request's own.
 * Throws when it is not a string; an empty one is a body, and clears
 * whatever was there.
 */
function bodyText(value: string, member: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${PREFIX}: ${member} refused a body ${describeValue(value)}, expected a string`);
  }
  return value;
}

/** The number of the pull request `gh pr create` printed the URL of; see the module note. */
function createdNumber(stdout: string, command: string): string {
  const lines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const found = CREATED_URL.exec(lines.at(-1) ?? '');
  if (found?.[1] === undefined) refuse(command, `no pull request URL on its last line: ${describeValue(stdout.trim())}`);
  return found[1];
}

/** What a `gh` pull request provider is made with. */
export interface GhPullRequestsOptions {
  /** Runs every `gh` command the provider sends. */
  readonly gh: GhRunner;
}

/** Makes a `gh` pull request provider over `options.gh`; see the module note. */
export function createGhPullRequests(options: GhPullRequestsOptions): PullRequests {
  const { gh } = options;

  /** What `args` wrote to stdout. Throws, naming `command`, when it failed. */
  async function succeed(args: readonly string[], command: string): Promise<string> {
    const result = await gh(args);
    if (!result.ok) throw failure(command, result);
    return result.stdout;
  }

  /** The comment path of one pull request, and the path of one comment. */
  const commentsPath = (number: string): string => `repos/${REPO_PATH}/issues/${number}/comments`;
  const commentPath = (id: string): string => `repos/${REPO_PATH}/issues/comments/${id}`;

  const pulls: PullRequests = {
    kind: 'gh',

    findOpen: async (branch: string): Promise<PullRequestSummary | null> => {
      const head = textArgument(branch, 'findOpen', 'branch', false);
      const command = `gh pr list --head ${head}`;
      const stdout = await succeed([
        'pr',
        'list',
        '--state',
        'open',
        '--head',
        head,
        '--limit',
        String(FIND_LIMIT),
        '--json',
        SUMMARY_FIELDS,
      ], command);
      const rows = readList(parseJson(stdout, command), command, 'its output');
      return rows.length === 0
        ? null
        : readSummary(rows[0], command, 'row 0');
    },

    list: async (): Promise<readonly PullRequestSummary[]> => {
      const command = 'gh pr list';
      const stdout = await succeed(
        ['pr', 'list', '--state', 'open', '--limit', String(LIST_LIMIT), '--json', SUMMARY_FIELDS],
        command,
      );
      const rows = readList(parseJson(stdout, command), command, 'its output');
      return rows.map((row, index) => readSummary(row, command, `row ${index}`));
    },

    listMerged: async (): Promise<readonly MergedPullRequest[]> => {
      const command = 'gh pr list --state merged';
      const stdout = await succeed(
        ['pr', 'list', '--state', 'merged', '--limit', String(MERGED_LIMIT), '--json', MERGED_FIELDS],
        command,
      );
      const rows = readList(parseJson(stdout, command), command, 'its output');
      return rows.map((row, index) => readMerged(row, command, `row ${index}`));
    },

    // Both built and read in `./gh-merged.ts`.
    listMergedWithCloses: () => listMergedPullRequestsWithCloses(gh),
    commitOids: (number) => pullRequestCommitOids(gh, number),

    // One `gh pr list --state all`, built and read in `./gh-heads.ts`.
    listHeads: () => listPullRequestHeads(gh),

    get: async (number: number): Promise<PullRequestDetail | null> => {
      const target = pullNumber(number, 'get');
      const command = `gh pr view ${target}`;
      const result = await gh(['pr', 'view', target, '--json', DETAIL_FIELDS]);
      if (!result.ok) {
        // The one failure that is an answer: see the module note.
        if (result.stderr.includes(MISSING_PULL)) return null;
        throw failure(command, result);
      }
      return readDetail(parseJson(result.stdout, command), command, 'the pull request');
    },

    checks: async (number: number): Promise<ChecksReading> => {
      const target = pullNumber(number, 'checks');
      const command = `gh pr checks ${target}`;
      const result = await gh(['pr', 'checks', target, '--json', CHECK_FIELDS]);
      if (!result.ok) {
        if (result.stderr.includes(NO_CHECKS)) return { rows: [], verdict: 'none' };
        throw failure(command, result);
      }
      // The verdict comes off the rows, never off the exit code; see the module note.
      const rows = parseChecks(result.stdout);
      return { rows, verdict: verdictOf(rows) };
    },

    changedFiles: async (number: number): Promise<readonly string[]> => {
      const target = pullNumber(number, 'changedFiles');
      const command = `gh pr view ${target} --json ${FILES_FIELDS}`;
      const stdout = await succeed(['pr', 'view', target, '--json', FILES_FIELDS], command);
      return readChangedFiles(parseJson(stdout, command), command);
    },

    reviews: async (number: number): Promise<readonly PullRequestReview[]> => {
      const target = pullNumber(number, 'reviews');
      const command = `gh pr view ${target} --json ${REVIEW_FIELDS}`;
      const stdout = await succeed(['pr', 'view', target, '--json', REVIEW_FIELDS], command);
      const pull = readMapping(parseJson(stdout, command), command, 'its output');
      const rows = readList(pull['reviews'], command, 'reviews');
      return rows.map((row, index) => readReview(row, command, `reviews[${index}]`));
    },

    browse: async (number: number): Promise<void> => {
      const target = pullNumber(number, 'browse');
      await succeed(['pr', 'view', target, '--web'], `gh pr view ${target} --web`);
    },

    merge: async (number: number, method: MergeMethod): Promise<MergeOutcome> => {
      const target = pullNumber(number, 'merge');
      if (!isMergeMethod(method)) {
        throw new TypeError(
          `${PREFIX}: merge refused method ${describeValue(method)},`
            + ` expected one of: ${MERGE_METHODS.join(', ')}`,
        );
      }
      const command = `gh pr merge ${target} --${method}`;
      const result = await gh(['pr', 'merge', target, `--${method}`]);
      return { merged: result.ok, detail: detailOf(result, command) };
    },

    // One `gh pr close`, built and read in `./gh-close.ts`.
    close: (number, comment, closing) => closePullRequest(gh, number, comment, closing),

    create: async (draft: PullRequestDraft): Promise<PullRequestSummary> => {
      const head = textArgument(draft.head, 'create', 'head', false);
      const base = textArgument(draft.base, 'create', 'base', false);
      const title = textArgument(draft.title, 'create', 'title', false);
      const body = bodyText(draft.body, 'create');
      const command = `gh pr create --head ${head} --base ${base}`;
      const stdout = await succeed(['pr', 'create', '--head', head, '--base', base, '--title', title, '--body', body], command);
      const target = createdNumber(stdout, command);
      const viewed = `gh pr view ${target}`;
      const view = await succeed(['pr', 'view', target, '--json', SUMMARY_FIELDS], viewed);
      return readSummary(parseJson(view, viewed), viewed, 'the pull request');
    },

    editTitle: async (number: number, title: string): Promise<void> => {
      const target = pullNumber(number, 'editTitle');
      const text = textArgument(title, 'editTitle', 'title', false);
      // Nothing reads what the edit wrote, as for `editBody`; see the module note.
      await succeed(['pr', 'edit', target, '--title', text], `gh pr edit ${target} --title <title>`);
    },

    editBase: async (number: number, base: string): Promise<void> => {
      const target = pullNumber(number, 'editBase');
      const branch = textArgument(base, 'editBase', 'base', false);
      // Nothing reads what the edit wrote, as for `editBody`; see the module note.
      await succeed(['pr', 'edit', target, '--base', branch], `gh pr edit ${target} --base ${branch}`);
    },

    editBody: async (number: number, body: string): Promise<void> => {
      const target = pullNumber(number, 'editBody');
      const text = bodyText(body, 'editBody');
      const command = `gh pr edit ${target} --body <body>`;
      // Nothing reads what the edit wrote; see the module note.
      await succeed(['pr', 'edit', target, '--body', text], command);
    },

    comments: async (number: number): Promise<readonly PullRequestComment[]> => {
      const path = commentsPath(pullNumber(number, 'comments'));
      const command = `gh api ${path}`;
      const stdout = await succeed(['api', path], command);
      const rows = readList(parseJson(stdout, command), command, 'its output');
      return rows.map((row, index) => readComment(row, command, `comment ${index}`));
    },

    comment: async (number: number, body: string): Promise<PullRequestComment> => {
      const path = commentsPath(pullNumber(number, 'comment'));
      const text = bodyText(body, 'comment');
      const command = `gh api -X POST ${path}`;
      const stdout = await succeed(['api', path, '-X', 'POST', '-f', `body=${text}`], command);
      return readComment(parseJson(stdout, command), command, 'the comment');
    },

    editComment: async (id: string, body: string): Promise<PullRequestComment> => {
      const path = commentPath(textArgument(id, 'editComment', 'comment id', true));
      const text = bodyText(body, 'editComment');
      const command = `gh api -X PATCH ${path}`;
      const stdout = await succeed(['api', path, '-X', 'PATCH', '-f', `body=${text}`], command);
      return readComment(parseJson(stdout, command), command, 'the comment');
    },

    failedLog: async (runId: string): Promise<string> => {
      const id = textArgument(runId, 'failedLog', 'run id', true);
      const command = `gh run view ${id} --log-failed`;
      const result = await gh(['run', 'view', id, '--log-failed']);
      if (result.ok) return result.stdout;
      // A dropped log is an ordinary state of an old run; a missing run is not.
      if (result.stderr.includes(LOG_DROPPED)) return '';
      throw failure(command, result);
    },

    workflowCount: async (): Promise<number | null> => {
      const result = await gh(['api', WORKFLOWS_PATH]);
      // Any failure is the port's null, the riskier reading; see the module note.
      return result.ok
        ? readWorkflowCount(result.stdout)
        : null;
    },
  };
  return Object.freeze(pulls);
}

/**
 * Whether `gh` can be asked at all: on `PATH`, and authenticated for the
 * host of the directory its runner runs in.
 *
 * `gh auth status` exits 0 when it is and non-zero when it is not, and
 * the runner answers a `gh` that is not installed as a failure too
 * (`createGhRunner` turns the spawn's throw into `ok` false), so one
 * reading covers both. Nothing here reads what it wrote: the run's CI
 * gate only decides whether to skip itself, and the preflight items that
 * report WHY are a separate reading.
 */
export async function ghAuthOk(gh: GhRunner): Promise<boolean> {
  const result = await gh(['auth', 'status']);
  return result.ok;
}

/**
 * The `gh` provider for the repository of `cwd`, over a runner that
 * spawns the real CLI there.
 *
 * This is the one place the loop's own callers get a provider from until
 * `pr.provider` is read from the config; every test hands over a
 * provider of its own instead.
 */
export function ghPullRequestsIn(cwd: string): PullRequests {
  return createGhPullRequests({ gh: createGhRunner({ cwd }) });
}

/** {@link ghAuthOk} over a runner spawning the real `gh` in `cwd`. */
export function ghAuthOkIn(cwd: string): Promise<boolean> {
  return ghAuthOk(createGhRunner({ cwd }));
}
