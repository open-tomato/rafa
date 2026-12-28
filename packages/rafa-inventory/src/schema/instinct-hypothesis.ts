/**
 * `hypothesis` and `status`: the two optional frontmatter fields that say
 * an instinct is not an ordinary lesson.
 *
 *   - `hypothesis`, a mapping holding `run`, marks a lesson a backfill run
 *     made up. `run` names that run and is never blank.
 *   - `status: retracted` marks a hypothesis no live finding matched in
 *     time. The file keeps its `hypothesis` beside it.
 *
 * `retracted` is the only status a file may name. `flagged` is worked out
 * from the whole held set, and an operator's own flag lives in
 * `flags.ndjson`, so a status written by hand would be a second answer
 * that goes stale. `active` is what a file with no `status` already says.
 *
 * Each field is checked alone: a `status: retracted` with no `hypothesis`
 * beside it is accepted here, and the learning library sets a retracted
 * record aside whether or not it has one. A key of the mapping other than
 * `run` is not refused, and like any key the schema does not know, it is
 * not written back.
 *
 * `./instinct.ts` calls this module and spreads what it answers, so this
 * module does not import it back, not even for a type: the issue shape
 * below is the part of `InstinctIssue` these two fields can earn. Nothing
 * here throws, opens a file or changes a value passed in.
 */

/** The hypothesis field's name in a frontmatter block. */
export const HYPOTHESIS_FIELD = 'hypothesis';

/** The status field's name in a frontmatter block. */
export const STATUS_FIELD = 'status';

/** The one value `status` may take in a file. */
export const RETRACTED_STATUS = 'retracted';

/** Why one of the two fields was refused. One code per rule. */
export type HypothesisIssueCode =
  /** A `hypothesis` whose `run` is absent or blank. */
  | 'missing-field'
  /** A `hypothesis` that is no mapping, or a `run` or `status` that is no string. */
  | 'wrong-type'
  /** A `status` other than {@link RETRACTED_STATUS}. */
  | 'unknown-status';

/** One thing the two fields said that cannot be accepted. */
export interface HypothesisIssue {
  /** Which rule was broken. */
  readonly code: HypothesisIssueCode;
  /** `hypothesis`, `hypothesis.run` or `status`. */
  readonly field: string;
  /** A sentence a checker prints unedited, with no leading field name. */
  readonly message: string;
}

/** The two fields as an instinct carries them, each left out when the file has none. */
export interface HypothesisFields {
  /** `hypothesis`, the backfill run that made the lesson up. */
  readonly hypothesis?: { readonly run: string };
  /** `status`, there only on a hypothesis that was retracted. */
  readonly status?: typeof RETRACTED_STATUS;
}

/** One issue, spelled once so every check reads the same. */
function issue(code: HypothesisIssueCode, field: string, message: string): HypothesisIssue {
  return { code, field, message };
}

/** The YAML type of `value`, for a `wrong-type` message. */
function typeName(value: unknown): string {
  if (value === null) return 'an empty value';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'object') return 'a mapping';
  return `a ${typeof value}`;
}

/** Whether `value` is a YAML mapping rather than a list or a scalar. */
function isMapping(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `hypothesis`: optional, and a mapping naming a non-blank `run`. */
function checkHypothesis(data: Readonly<Record<string, unknown>>): HypothesisIssue[] {
  const value = data[HYPOTHESIS_FIELD];
  if (value === undefined) return [];
  if (!isMapping(value)) {
    return [issue(
      'wrong-type',
      HYPOTHESIS_FIELD,
      `${HYPOTHESIS_FIELD} must be a mapping holding run, not ${typeName(value)}`,
    )];
  }

  const field = `${HYPOTHESIS_FIELD}.run`;
  const run = value['run'];
  if (run === undefined || run === null) {
    return [issue('missing-field', field, `${field} must name the run that made the lesson up, and is absent`)];
  }
  if (typeof run !== 'string') {
    return [issue('wrong-type', field, `${field} must be a string, not ${typeName(run)}`)];
  }
  return run.trim() === ''
    ? [issue('missing-field', field, `${field} must name the run that made the lesson up, and is empty`)]
    : [];
}

/** `status`: optional, and {@link RETRACTED_STATUS} when it is there. */
function checkStatus(data: Readonly<Record<string, unknown>>): HypothesisIssue[] {
  const value = data[STATUS_FIELD];
  if (value === undefined || value === RETRACTED_STATUS) return [];
  if (typeof value !== 'string') {
    return [issue('wrong-type', STATUS_FIELD, `${STATUS_FIELD} must be a string, not ${typeName(value)}`)];
  }
  return [issue(
    'unknown-status',
    STATUS_FIELD,
    `${STATUS_FIELD} "${value}" is not ${RETRACTED_STATUS}, the only status a file may name; `
    + 'any other is worked out from the held set',
  )];
}

/** Every rule the two fields of `data` break, `hypothesis` first. */
export function checkHypothesisFields(
  data: Readonly<Record<string, unknown>>,
): readonly HypothesisIssue[] {
  return [...checkHypothesis(data), ...checkStatus(data)];
}

/**
 * The two fields of `source` and nothing else of it, each left out when it
 * is not there. `source` is a frontmatter mapping
 * {@link checkHypothesisFields} passed, or an instinct already read; the
 * `hypothesis` answered is a new object holding `run` alone.
 */
export function hypothesisFields(
  source: HypothesisFields | Readonly<Record<string, unknown>>,
): { hypothesis?: { run: string }; status?: typeof RETRACTED_STATUS } {
  const { hypothesis, status } = source as HypothesisFields;
  return {
    ...hypothesis === undefined
      ? {}
      : { hypothesis: { run: hypothesis.run } },
    ...status === undefined
      ? {}
      : { status },
  };
}
