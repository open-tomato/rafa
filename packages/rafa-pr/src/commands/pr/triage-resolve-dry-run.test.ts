/**
 * Tests for the plan fill and the dry-run lines of `rafa pr triage
 * --resolve` (`./triage-resolve-dry-run.ts`), over a fixture log from
 * `./testdata/` and an assessment built here: no provider, no git, no
 * loop.
 *
 * The fill is read for each slot a plan carries, each with a control
 * that the slot could have gone unfilled: the `ci-test` plan names the
 * cases handed in and, handed none, names `NO_FAILING_CASES`; a fill
 * with a log quotes it and one without quotes `NO_FAILING_LOG`; and
 * every task line carries the budget handed in, never a default.
 * `resolvePullRequest`'s own dry run over the same fill is driven in
 * `./triage-resolve.test.ts`.
 */
import type { PullRequestDetail } from '../../pr/index.js';
import type { TriageClass } from '../../pr/triage/classes.js';
import type { TriageAssessment } from '../../pr/triage/classify.js';

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'bun:test';

import { NO_FAILING_CASES, NO_FAILING_LOG } from '../../pr/plans/load.js';
import { readFailedLog } from '../../pr/triage/evidence.js';

import {
  DRY_RUN_UNDONE,
  dryRunConversionLine,
  dryRunPlanLines,
  dryRunStopLine,
  fillResolvePlan,
} from './triage-resolve-dry-run.js';

/** The instant the block is stamped with. */
const STAMP = '2026-12-24T09:00:00Z';

/** The one case `ci-test-one-case.log` names, as the plan quotes it. */
const NO_ROWS = '> `src/b/render.test.ts` > render > writes nothing for no rows';

/** A line of that log the excerpt quotes. */
const LOG_LINE = 'error: expect(received).toBe(expected)';

/** Pull request 41, targeting `stretch/4` so the base is not the default. */
const DETAIL: PullRequestDetail = {
  number: 41,
  title: 'rafa-1771: a red test',
  url: 'https://github.com/open-tomato/rafa/pull/41',
  state: 'open',
  headRefName: 'feat/pr-41',
  baseRefName: 'stretch/4',
  author: { login: 'octo', isBot: false },
  isCrossRepository: false,
  updatedAt: '2026-12-24T08:00:00Z',
  body: '',
  headRefOid: '1'.repeat(40),
  headCommittedAt: null,
  mergeable: 'mergeable',
  mergeStateStatus: 'CLEAN',
  labels: [],
  closes: [],
};

/** An assessment of `triageClass`, red at the `Test` step. */
function assessmentOf(triageClass: TriageClass): TriageAssessment {
  return {
    triageClass,
    simple: triageClass !== 'ci-test',
    dependencyBump: false,
    verdict: 'red',
    conflicting: false,
    files: [],
    step: { name: 'Test', source: 'step-column' },
    failing: [],
    reason: `the case reads it \`${triageClass}\``,
  };
}

/** The evidence of `ci-test-one-case.log`, as an assessment carries it. */
function oneCaseEvidence(): ReturnType<typeof readFailedLog> {
  return readFailedLog(readFileSync(new URL('./testdata/ci-test-one-case.log', import.meta.url), 'utf8'));
}

/** The task lines of a plan. */
function taskLines(plan: string): readonly string[] {
  return plan.split('\n').filter((line) => line.startsWith('- ['));
}

describe('fillResolvePlan', () => {
  it('names the cases handed in, the log excerpt and the budget, for ci-test', () => {
    const plan = fillResolvePlan({
      detail: DETAIL,
      assessment: assessmentOf('ci-test'),
      evidence: oneCaseEvidence(),
      failingCases: [{ file: 'src/b/render.test.ts', name: 'render > writes nothing for no rows' }],
      at: STAMP,
      attempt: 1,
      budgetUsd: 0.75,
    });

    expect(plan).toContain('# Plan: Resolve CI test failure');
    expect(plan).toContain(NO_ROWS);
    expect(plan).not.toContain(NO_FAILING_CASES);
    expect(plan).toContain(LOG_LINE);
    expect(plan).not.toContain('{FAILING_LOG}');
    expect(taskLines(plan)).toHaveLength(1);
    expect(taskLines(plan).every((line) => line.includes('budget=0.75'))).toBe(true);
  });

  it('names no case and no log for a fill carrying neither, the control of the case above', () => {
    const plan = fillResolvePlan({
      detail: DETAIL,
      assessment: assessmentOf('ci-test'),
      evidence: undefined,
      at: STAMP,
      attempt: 1,
      budgetUsd: 2,
    });

    expect(plan).toContain(NO_FAILING_CASES);
    expect(plan).toContain(NO_FAILING_LOG);
    expect(plan).not.toContain(NO_ROWS);
    expect(taskLines(plan).every((line) => line.includes('budget=2'))).toBe(true);
  });

  it('fills the lockfile plan with the base the pull request targets, not main', () => {
    const plan = fillResolvePlan({
      detail: DETAIL,
      assessment: { ...assessmentOf('conflict-lockfile'), files: ['bun.lock'] },
      evidence: undefined,
      at: STAMP,
      attempt: 2,
      budgetUsd: 0.5,
    });

    expect(plan).toContain('# Plan: Resolve lockfile conflict');
    expect(plan).toContain('origin/stretch/4');
    expect(plan).not.toContain('{BASE}');
  });
});

describe('the dry-run lines', () => {
  it('opens the plan reading with the class, the attempt and what was left undone, then the plan whole', () => {
    const lines = dryRunPlanLines(41, assessmentOf('ci-test'), { reason: 'resolve attempt 1 of 2' }, 'PLAN TEXT');

    expect(lines).toEqual([
      `🔍 --dry-run: #41 is \`ci-test\`, and resolve attempt 1 of 2 would run the plan below; ${DRY_RUN_UNDONE}.`,
      'PLAN TEXT',
    ]);
  });

  it('says no attempt would run when the guard stops the run first', () => {
    expect(dryRunStopLine(41, { reason: '2 of 2 resolve attempts spent' })).toBe(
      `🔍 --dry-run: no attempt on #41 would run, 2 of 2 resolve attempts spent; ${DRY_RUN_UNDONE}.`,
    );
  });

  it('says a conflict-version pull request has no plan and was converted by nothing', () => {
    const line = dryRunConversionLine(41, assessmentOf('conflict-version'));

    expect(line).toStartWith('🔍 --dry-run: #41 is `conflict-version`, which --resolve converts in code');
    expect(line).toContain('nothing was converted');
    expect(line).toEndWith(`${DRY_RUN_UNDONE}.`);
  });
});
