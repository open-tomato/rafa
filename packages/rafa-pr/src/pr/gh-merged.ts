/**
 * Reads what merged pull requests brought in: the one `gh pr list` the
 * `gh` provider sends for `PullRequests.listMergedWithCloses`, and the
 * `gh pr view` it sends for `PullRequests.commitOids`.
 *
 * Split out of `./gh.ts`, which hands its runner here, so that adapter
 * does not grow past the size it already is, as `./gh-heads.ts` was.
 * Nothing here imports `./gh.ts`, which imports this module, so the
 * payload checks below are this module's own.
 *
 * ## The commands
 *
 *   - `gh pr list --state merged --limit 5000 --json
 *     body,closingIssuesReferences,headRefName,isCrossRepository,mergeCommit,number,url`
 *   - `gh pr view <n> --json commits,headRefOid`
 *
 * No `--repo` is sent, for the reason `./gh.ts` gives. The commits are a
 * read of their own because GitHub refuses the list with them: a merged
 * list of 500 with `commits` was over its limit of 500,000 nodes.
 *
 * ## Recorded
 *
 * Read off `gh` 2.103.3 on 2026-12-27:
 *
 *   - The list answered 388 rows for `open-tomato/rafa`, under the limit,
 *     so it was the whole of it. No row had a null `mergeCommit` or a
 *     null `body`, and neither did a `mergeCommit` in 3,460 merged rows
 *     of `cli/cli`. It is written `{"oid":"<sha>"}`: the squash commit
 *     of a squash merge, and the commit with two parents of a merge.
 *   - `baseRepository` is no field `--json` takes, so a pull request's
 *     own repository is read from its `url`, which is
 *     `https://github.com/cli/cli/pull/15431`.
 *   - `commits` holds the FIRST 100 commits and no more:
 *     `cli/cli#14515` answered 100, none of them its `headRefOid`.
 *
 * ## What is refused
 *
 * A row with a field missing or of another type refuses the whole list,
 * naming the field, a `mergeCommit` of null among them: a row left out
 * would leave its commits with no pull request, and a caller counts such
 * a commit as one nobody can say anything about.
 *
 * A commit list that does not hold the pull request's head is refused
 * too, since it is not the whole of it. That is the rule `changedFiles`
 * keeps for paths, and it means a pull request of more than 100 commits
 * throws rather than answering its first hundred.
 */
import type { MergedPullRequestWithCloses } from '@open-tomato/rafa/pr/types';
import type { GhRunner } from '@open-tomato/rafa-board';

import { describeValue, isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';

import { CLOSING_ISSUES_FIELD, readClosingIssues } from './gh-closing-issues.js';

/** What every refusal opens with: the prefix `./gh.ts` refuses with. */
const PREFIX = 'gh pull requests';

/** The list command, as a refusal names it. */
const LIST_COMMAND = 'gh pr list --state merged';

/** The fields a merged pull request is read from. */
const MERGED_FIELDS = `body,${CLOSING_ISSUES_FIELD},headRefName,isCrossRepository,mergeCommit,number,url`;

/** The fields a commit list is read from: the commits, and the head they must hold. */
const COMMIT_FIELDS = 'commits,headRefOid';

/** A pull request's URL; its one group is the repository, `owner/name`. */
const PULL_URL = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/[1-9]\d*$/;

/**
 * How many merged pull requests are asked for. `gh` lists the newest
 * first, so past this many the oldest are the ones not answered.
 */
export const MERGED_WITH_CLOSES_LIMIT = 5000;

/** Refuses a payload, naming the command, where it went wrong, and what was there. */
function refuse(command: string, problem: string): never {
  throw new Error(`${PREFIX}: ${command} answered ${problem}`);
}

/** The mapping at `where`, or a refusal. */
function readMapping(value: unknown, command: string, where: string): Record<string, unknown> {
  if (!isMapping(value)) refuse(command, `${where} is ${describeValue(value)}, expected a mapping`);
  return value;
}

/** The list at `where`, or a refusal. */
function readList(value: unknown, command: string, where: string): readonly unknown[] {
  if (!Array.isArray(value)) refuse(command, `${where} is ${describeValue(value)}, expected a list`);
  return value;
}

/** The string at `where`, or a refusal. */
function readString(value: unknown, command: string, where: string): string {
  if (typeof value !== 'string') refuse(command, `${where} is ${describeValue(value)}, expected a string`);
  return value;
}

/** The commit id at `where`, or a refusal: an empty one names no commit. */
function readOid(value: unknown, command: string, where: string): string {
  const oid = readString(value, command, where);
  if (oid === '') refuse(command, `${where} is an empty string, expected a commit id`);
  return oid;
}

/** The repository the pull request URL at `where` is under, or a refusal. */
function readRepository(value: unknown, command: string, where: string): string {
  const repository = PULL_URL.exec(readString(value, command, where))?.[1];
  if (repository === undefined) refuse(command, `${where} is ${describeValue(value)}, expected a pull request URL`);
  return repository;
}

/** What `args` wrote, parsed. Throws, naming `command`, when it failed or wrote no JSON. */
async function readJson(gh: GhRunner, args: readonly string[], command: string): Promise<unknown> {
  const result = await gh(args);
  if (!result.ok) {
    const written = result.stderr.trim() || result.stdout.trim() || 'it exited non-zero and wrote nothing';
    throw new Error(`${PREFIX}: ${command} failed: ${written}`);
  }
  try {
    return JSON.parse(result.stdout) as unknown;
  } catch (error) {
    throw new Error(`${PREFIX}: ${command} wrote output that is not JSON: ${messageOf(error)}`, { cause: error });
  }
}

/** One merged pull request as the list writes it; see the module note. */
function readMergedRow(value: unknown, where: string): MergedPullRequestWithCloses {
  const row = readMapping(value, LIST_COMMAND, where);
  const { number, isCrossRepository } = row;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
    refuse(LIST_COMMAND, `${where}.number is ${describeValue(number)}, expected a positive whole number`);
  }
  if (typeof isCrossRepository !== 'boolean') {
    refuse(LIST_COMMAND, `${where}.isCrossRepository is ${describeValue(isCrossRepository)}, expected a boolean`);
  }
  const mergeCommit = readMapping(row['mergeCommit'], LIST_COMMAND, `${where}.mergeCommit`);
  return {
    number,
    headRefName: readString(row['headRefName'], LIST_COMMAND, `${where}.headRefName`),
    isCrossRepository,
    repository: readRepository(row['url'], LIST_COMMAND, `${where}.url`),
    body: readString(row['body'], LIST_COMMAND, `${where}.body`),
    mergeCommitOid: readOid(mergeCommit['oid'], LIST_COMMAND, `${where}.mergeCommit.oid`),
    closes: readClosingIssues(row[CLOSING_ISSUES_FIELD], LIST_COMMAND, `${where}.${CLOSING_ISSUES_FIELD}`),
  };
}

/**
 * Every merged pull request of the repository `gh` runs in, up to
 * {@link MERGED_WITH_CLOSES_LIMIT}, in `gh`'s order; see the module note.
 *
 * @param gh The runner the provider sends every command through.
 * @throws Error naming the command and what it wrote, when it failed, or
 *   the field and what was there, when a row is not the recorded shape.
 */
export async function listMergedPullRequestsWithCloses(
  gh: GhRunner,
): Promise<readonly MergedPullRequestWithCloses[]> {
  const payload = await readJson(
    gh,
    ['pr', 'list', '--state', 'merged', '--limit', String(MERGED_WITH_CLOSES_LIMIT), '--json', MERGED_FIELDS],
    LIST_COMMAND,
  );
  return readList(payload, LIST_COMMAND, 'its output').map((row, index) => readMergedRow(row, `row ${index}`));
}

/**
 * The ids of one pull request's own commits, in `gh`'s order, its head
 * among them; see the module note.
 *
 * @param gh The runner the provider sends every command through.
 * @param number The pull request.
 * @throws TypeError, before `gh` is sent anything, when `number` is not a
 *   positive whole number.
 * @throws Error when the command failed, an absent pull request included,
 *   when an entry is not the recorded shape, and when the list does not
 *   hold the head, so is not the whole of it.
 */
export async function pullRequestCommitOids(gh: GhRunner, number: number): Promise<readonly string[]> {
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new TypeError(
      `${PREFIX}: commitOids refused pull request number ${describeValue(number)},`
        + ' expected a positive whole number',
    );
  }
  const target = String(number);
  const command = `gh pr view ${target} --json ${COMMIT_FIELDS}`;
  const payload = await readJson(gh, ['pr', 'view', target, '--json', COMMIT_FIELDS], command);
  const pull = readMapping(payload, command, 'its output');
  const head = readOid(pull['headRefOid'], command, 'headRefOid');
  const oids = readList(pull['commits'], command, 'commits').map((commit, index) => {
    const where = `commits[${index}]`;
    return readOid(readMapping(commit, command, where)['oid'], command, `${where}.oid`);
  });
  if (!oids.includes(head)) {
    refuse(command, `${oids.length} commits without the head ${head}, so the list is not the whole of it`);
  }
  return oids;
}
