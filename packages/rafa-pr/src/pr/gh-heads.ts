/**
 * Reads the head of every pull request of a repository, whatever its
 * state: the one `gh pr list` the `gh` provider sends for
 * `PullRequests.listHeads`.
 *
 * Split out of `./gh.ts`, which hands its runner here, so that adapter
 * does not grow past the size it already is, as `./gh-close.ts` was.
 * Nothing here imports `./gh.ts`, which imports this module, so the
 * payload checks below are this module's own.
 *
 * ## The command
 *
 * `gh pr list --state all --limit 5000 --json
 * headRefName,headRefOid,isCrossRepository,number`. No `--repo` is sent,
 * for the reason `./gh.ts` gives.
 *
 * ## Recorded
 *
 * Read off `gh` 2.103.3 on 2026-12-27:
 *
 *   - `--state all` answers open, closed and merged pull requests in one
 *     list, number descending over 300 rows of `cli/cli`.
 *   - A pull request whose fork has been DELETED still answers
 *     `isCrossRepository` true: `cli/cli#15381` has a null
 *     `headRepository`, and so had ten more of those 300 rows, every one
 *     of them true. So the flag alone tells a fork's head.
 *   - The command above answered 413 rows for `open-tomato/rafa`, under
 *     the limit, so that list was the whole of it.
 *
 * ## What is left out, and what is refused
 *
 * A pull request from a fork is left out: its branch was never on this
 * repository's `origin`, and a fork's `main` or `fix` would otherwise
 * stand for a local branch of that name nobody has pushed.
 *
 * Every row is checked BEFORE a fork's is left out, and a row with a
 * field missing or of another type refuses the whole answer, naming the
 * field. A row carrying no `isCrossRepository` is refused with them:
 * there is no saying which side it belongs to, and reading it as this
 * repository's own could make a private branch name read as public.
 */
import type { PullRequestHead } from '@open-tomato/rafa/pr/types';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board';

import { describeValue, isMapping, messageOf } from '@open-tomato/rafa/core/config/sections';

/** What every refusal opens with: the prefix `./gh.ts` refuses with. */
const PREFIX = 'gh pull requests';

/** The command, as a refusal names it. */
const COMMAND = 'gh pr list --state all';

/** The fields a head is read from. */
const HEAD_FIELDS = 'headRefName,headRefOid,isCrossRepository,number';

/**
 * How many pull requests are asked for, forks counted. `gh` lists the
 * newest first, so past this many the oldest are the ones not answered.
 */
export const HEADS_LIMIT = 5000;

/** Refuses a payload, naming where it went wrong and what was there. */
function refuse(problem: string): never {
  throw new Error(`${PREFIX}: ${COMMAND} answered ${problem}`);
}

/** The error a failed command raises, with what it wrote. */
function failure(result: GhResult): Error {
  const written = result.stderr.trim() || result.stdout.trim() || 'it exited non-zero and wrote nothing';
  return new Error(`${PREFIX}: ${COMMAND} failed: ${written}`);
}

/** The rows the command wrote. Refuses output that is not a JSON list. */
function readRows(stdout: string): readonly unknown[] {
  let payload: unknown;
  try {
    payload = JSON.parse(stdout) as unknown;
  } catch (error) {
    throw new Error(`${PREFIX}: ${COMMAND} wrote output that is not JSON: ${messageOf(error)}`, { cause: error });
  }
  if (!Array.isArray(payload)) refuse(`its output is ${describeValue(payload)}, expected a list`);
  return payload;
}

/** The string at `where`, or a refusal. */
function readString(value: unknown, where: string): string {
  if (typeof value !== 'string') refuse(`${where} is ${describeValue(value)}, expected a string`);
  return value;
}

/** One row checked whole: the head it carries, and whether a fork holds it. */
function readRow(row: unknown, where: string): { readonly head: PullRequestHead; readonly fork: boolean } {
  if (!isMapping(row)) refuse(`${where} is ${describeValue(row)}, expected a mapping`);
  const { number, isCrossRepository: fork } = row;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
    refuse(`${where}.number is ${describeValue(number)}, expected a positive whole number`);
  }
  if (typeof fork !== 'boolean') {
    refuse(`${where}.isCrossRepository is ${describeValue(fork)}, expected a boolean`);
  }
  return {
    head: {
      number,
      headRefName: readString(row['headRefName'], `${where}.headRefName`),
      headRefOid: readString(row['headRefOid'], `${where}.headRefOid`),
    },
    fork,
  };
}

/**
 * The head of every pull request of the repository `gh` runs in, open,
 * closed and merged, those from a fork left out, in `gh`'s order; see
 * the module note.
 *
 * @param gh The runner the provider sends every command through.
 * @throws Error naming the command and what it wrote, when it failed, or
 *   the field and what was there, when a row is not the recorded shape.
 */
export async function listPullRequestHeads(gh: GhRunner): Promise<readonly PullRequestHead[]> {
  const result = await gh(['pr', 'list', '--state', 'all', '--limit', String(HEADS_LIMIT), '--json', HEAD_FIELDS]);
  if (!result.ok) throw failure(result);
  return readRows(result.stdout)
    .map((row, index) => readRow(row, `row ${index}`))
    .filter(({ fork }) => !fork)
    .map(({ head }) => head);
}
