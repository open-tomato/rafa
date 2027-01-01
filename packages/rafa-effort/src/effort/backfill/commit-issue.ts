/**
 * The backfill method `commit-issue`, version 1: which issues a commit
 * links to, read from what the commit itself says.
 *
 * {@link commitIssues} is a pure function of a commit's subject, body and
 * branch name. It never reads `task_reports`, `sessions` or the provider,
 * because those are the gold it is measured against (`rafa effort
 * calibrate commit-issue`): a method that read its own gold would score
 * itself.
 *
 * ## What it reads
 *
 * | Spelling | Example | Answers |
 * | --- | --- | --- |
 * | `rafa-<n>`, in any case | `feat/rafa-1434-spec-calibrate` | 1434 |
 * | `#n` | `Closes #12.` | 12 |
 * | `(#n)` | `Stretch 121 (#1836)` | 1836 |
 *
 * The number has to end its word and the spelling has to start one, where
 * a word is letters, digits and underscores. A hyphen or a slash ends a
 * word, so a plan stub and a branch name are read. These link to nothing:
 *
 *   - `#12ab`, `rafa-12th` and `girafa-12`;
 *   - `owner/name#12`, which GitHub reads as an issue of the repository
 *     it names, so a commit that spells its own repository out is missed;
 *   - `rafa-1.2.0`, a version;
 *   - `#0`, a number with a leading zero, and one past the safe integers,
 *     which no issue has.
 *
 * ## What it gets wrong, on purpose
 *
 * The method does not tell an issue from a pull request, since both are
 * spelled `#n`. A squash merge writes the pull request's own number into
 * the subject, so `rafa-1792: … (#1852)` answers 1792 and 1852, and the
 * second counts against the method's precision. Measuring that is what a
 * calibration is for.
 *
 * A change to what is read is a new {@link COMMIT_ISSUE_METHOD_VERSION}:
 * a stored record gives the precision of one version, and a backfill
 * copies it onto the links that version found.
 */

/** The method's name, as a calibration record stores it. */
export const COMMIT_ISSUE_METHOD = 'commit-issue';

/** The method's version, moved by any change to what {@link commitIssues} answers. */
export const COMMIT_ISSUE_METHOD_VERSION = 1;

/** The kind of fact the method reconstructs: one commit linked to one issue. */
export const COMMIT_ISSUE_FACT_KIND = 'commit-issue-link';

/** What the method reads of a commit, and nothing else about it. */
export interface CommitIssueInput {
  /** The first line of the commit's message. */
  readonly subject: string;
  /** The rest of the message, or null where it was not collected. */
  readonly body: string | null;
  /** The branch's name, or null where none is known. */
  readonly branch: string | null;
}

/** One link in any of the three spellings: `(#n)` is `#n` in brackets. */
const ISSUE_LINK = /(?<![\p{L}\p{N}_])(?:rafa-|#)([1-9]\d*)(?![\p{L}\p{N}_]|\.\d)/giu;

/** The issue numbers one text links to, in its order, repeats included. */
function issuesIn(text: string | null): readonly number[] {
  if (text === null) return [];
  return [...text.matchAll(ISSUE_LINK)]
    .map((link) => Number(link[1]))
    .filter((issue) => Number.isSafeInteger(issue));
}

/**
 * The issue numbers a commit links to, each once, in the order first
 * read: the subject, then the body, then the branch name. Empty for a
 * commit that links to nothing.
 */
export function commitIssues(commit: CommitIssueInput): readonly number[] {
  return [...new Set([commit.subject, commit.body, commit.branch].flatMap(issuesIn))];
}
