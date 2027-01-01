/**
 * Tests for what the run package says about its checks
 * (`output/messages-checks.ts`): each message's summary is the string
 * printed before messages were typed, written out here in full and not
 * built from the catalogue, the lines it draws are that summary row by
 * row, and its data holds the values the sentence names and no other.
 */
import type { Message } from '@open-tomato/rafa/ports';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { describe, expect, it } from 'bun:test';

import {
  checkEnded,
  checkStarted,
  fileEndedAlone,
  fileStartedAlone,
  LOOP_CHECK,
  loopBaselineNotTaken,
  loopBaselineReused,
  loopCheckInterrupted,
  loopCheckNotConfigured,
  loopFacadeCheckAdded,
  loopKnownFailure,
  loopKnownFailures,
  loopKnownFailuresMore,
  loopLintError,
  loopLintErrorsMore,
  loopLintNoConfig,
  loopLintNoFiles,
  loopLintNotInstalled,
  loopLintVerdict,
  loopNoStageTestFile,
  loopNoTestFile,
  loopRepairDispatched,
  loopRetakeAfterTouched,
  loopRetakeLeft,
  loopRetakeRead,
  loopRetakeStarted,
  loopSlowSweeps,
  loopStageByChanges,
  loopStageByOwns,
  loopStoppedOnSignal,
  loopSuiteInterrupted,
  loopSuiteVerdict,
  loopTypeError,
  loopTypeErrorsMore,
  loopTypesNoConfig,
  loopTypesNoFiles,
  loopTypesNotChecked,
  loopTypesVerdict,
  loopUnownedPackages,
} from './messages-checks.js';

/** A step's label, its task holding braces a pattern must not read as a slot. */
const label = 'task step after "Rename `{file}` in the reader"';

/** A field no message names, handed in beside the ones it does. */
const EXTRA = { pid: 6161 };

/** One row: the name, the string printed before, the message, and its data. */
type Row = readonly [name: string, printed: string, message: Message, data: unknown];

/** The lines a check ends on, which settle its live line. */
const VERDICTS: readonly Row[] = [
  [
    'loop.suite-verdict',
    '🧪 task step after "Rename `{file}` in the reader": bun test ./src/a.test.ts exited 1; Ran 3 tests across 1 file. [2.00ms]',
    loopSuiteVerdict({ label, command: 'bun test ./src/a.test.ts', exitCode: 1, summary: 'Ran 3 tests across 1 file. [2.00ms]', ...EXTRA }),
    { label, command: 'bun test ./src/a.test.ts', exitCode: 1, summary: 'Ran 3 tests across 1 file. [2.00ms]' },
  ],
  [
    'loop.suite-verdict',
    '🧪 suite baseline: bun test exited 130; no summary line',
    loopSuiteVerdict({ label: 'suite baseline', command: 'bun test', exitCode: 130, summary: null }),
    { label: 'suite baseline', command: 'bun test', exitCode: 130, summary: null },
  ],
  [
    'loop.suite-interrupted',
    '⏹  The suite baseline was interrupted by SIGINT: read as a stop, not as failures, so no task is marked blocked.',
    loopSuiteInterrupted({ label: 'suite baseline', ...EXTRA }),
    { label: 'suite baseline' },
  ],
  [
    'loop.check-interrupted',
    '⏹  The lint step after "a task" was interrupted by SIGINT: read as a stop, not as errors.',
    loopCheckInterrupted({ label: 'lint step after "a task"', ...EXTRA }),
    { label: 'lint step after "a task"' },
  ],
  [
    'loop.lint-verdict',
    '🧹 lint step after "a task": node_modules/.bin/eslint --no-warn-ignored over 4 file(s) exited 1; 3 error(s) in 2 file(s).',
    loopLintVerdict({ label: 'lint step after "a task"', command: 'node_modules/.bin/eslint --no-warn-ignored', files: 4, exitCode: 1, found: { errors: 3, files: 2 }, ...EXTRA }),
    { label: 'lint step after "a task"', command: 'node_modules/.bin/eslint --no-warn-ignored', files: 4, exitCode: 1, found: { errors: 3, files: 2 } },
  ],
  [
    'loop.lint-verdict',
    '🧹 lint step after "a task": node_modules/.bin/eslint --no-warn-ignored over 4 file(s) exited 2 and printed no report.',
    loopLintVerdict({ label: 'lint step after "a task"', command: 'node_modules/.bin/eslint --no-warn-ignored', files: 4, exitCode: 2, found: null }),
    { label: 'lint step after "a task"', command: 'node_modules/.bin/eslint --no-warn-ignored', files: 4, exitCode: 2, found: null },
  ],
  [
    'loop.types-verdict',
    '🔎 type step after "a task": tsc over 2 test file(s): no type error.',
    loopTypesVerdict({ label: 'type step after "a task"', files: 2, base: 'abc1234', errors: 0, added: 0, ...EXTRA }),
    { label: 'type step after "a task"', files: 2, base: 'abc1234', errors: 0, added: 0 },
  ],
  [
    'loop.types-verdict',
    '🔎 type step after "a task": tsc over 2 test file(s): 7 error(s), 5 already held at abc1234, 2 not held.',
    loopTypesVerdict({ label: 'type step after "a task"', files: 2, base: 'abc1234', errors: 7, added: 2 }),
    { label: 'type step after "a task"', files: 2, base: 'abc1234', errors: 7, added: 2 },
  ],
  [
    'loop.types-not-checked',
    '🔎 type step after "a task": The runner\'s type step after "a task" could not type-check the task\'s test files: tsc exited 1: error TS18003: No inputs.',
    loopTypesNotChecked({ label: 'type step after "a task"', reason: 'The runner\'s type step after "a task" could not type-check the task\'s test files: tsc exited 1: error TS18003: No inputs.', ...EXTRA }),
    { label: 'type step after "a task"', reason: 'The runner\'s type step after "a task" could not type-check the task\'s test files: tsc exited 1: error TS18003: No inputs.' },
  ],
];

/** Every other line of the checks. */
const LINES: readonly Row[] = [
  ['loop.known-failures', '   12 known failure(s), held by the suite baseline, block nothing:', loopKnownFailures({ count: 12, ...EXTRA }), { count: 12 }],
  ['loop.known-failure', '   known: src/a.test.ts > reads {x} > twice', loopKnownFailure({ file: 'src/a.test.ts', name: 'reads {x} > twice', ...EXTRA }), { file: 'src/a.test.ts', name: 'reads {x} > twice' }],
  ['loop.known-failure', '   known: src/a.test.ts > reads\ntwo rows', loopKnownFailure({ file: 'src/a.test.ts', name: 'reads\ntwo rows' }), { file: 'src/a.test.ts', name: 'reads\ntwo rows' }],
  ['loop.known-failures-more', '   ...and 2 more.', loopKnownFailuresMore({ count: 2, ...EXTRA }), { count: 2 }],
  ['loop.baseline-not-taken', '📏 No check-point entry names a check; no suite baseline is taken.', loopBaselineNotTaken(), {}],
  [
    'loop.baseline-reused',
    '📏 Suite baseline reused from SUITE_BASELINE-demo.json (2026-10-01T00:00:00.000Z): 3 known failure(s).',
    loopBaselineReused({ file: 'SUITE_BASELINE-demo.json', recordedAt: '2026-10-01T00:00:00.000Z', known: 3, ...EXTRA }),
    { file: 'SUITE_BASELINE-demo.json', recordedAt: '2026-10-01T00:00:00.000Z', known: 3 },
  ],
  [
    'loop.check-not-configured',
    '🧪 pre-wrap-up step: no check configured (checks.loop is empty); nothing ran.',
    loopCheckNotConfigured({ label: 'pre-wrap-up step', entry: 'checks.loop', setAside: null, ...EXTRA }),
    { label: 'pre-wrap-up step', entry: 'checks.loop', setAside: null },
  ],
  [
    'loop.check-not-configured',
    '🧪 stage step for "One": no check configured (checks.stage is empty); nothing ran.',
    loopCheckNotConfigured({ label: 'stage step for "One"', entry: 'checks.stage', setAside: null }),
    { label: 'stage step for "One"', entry: 'checks.stage', setAside: null },
  ],
  [
    'loop.check-not-configured',
    '🧪 task step: no check configured (checks.task is empty); nothing ran. (tests=module set aside)',
    loopCheckNotConfigured({ label: 'task step', entry: 'checks.task', setAside: 'module' }),
    { label: 'task step', entry: 'checks.task', setAside: 'module' },
  ],
  [
    'loop.no-test-file',
    '🧪 pre-wrap-up step: no test file in the paths checks.loop names; nothing to run.',
    loopNoTestFile({ label: 'pre-wrap-up step', entry: 'checks.loop', ...EXTRA }),
    { label: 'pre-wrap-up step', entry: 'checks.loop' },
  ],
  [
    'loop.no-stage-test-file',
    '🧪 stage step for "One": no test file under the Owns: folders it changed and no integration file; nothing to run.',
    loopNoStageTestFile({ label: 'stage step for "One"', ...EXTRA }),
    { label: 'stage step for "One"' },
  ],
  [
    'loop.stage-by-changes',
    '🗂  Stage steps fall back to bun test --changed=<since> with the tests.alwaysRun files: the plan names no issue.',
    loopStageByChanges({ reason: 'the plan names no issue', ...EXTRA }),
    { reason: 'the plan names no issue' },
  ],
  [
    'loop.stage-by-changes',
    '🗂  Stage steps fall back to bun test --changed=<since> with the tests.alwaysRun files: gh said:\nno such issue.',
    loopStageByChanges({ reason: 'gh said:\nno such issue' }),
    { reason: 'gh said:\nno such issue' },
  ],
  [
    'loop.stage-by-owns',
    '🗂  Stage steps run the tests under epic #80\'s Owns: folders: src/a/, src/b/.',
    loopStageByOwns({ epic: 80, folders: ['src/a/', 'src/b/'], ...EXTRA }),
    { epic: 80, folders: ['src/a/', 'src/b/'] },
  ],
  [
    'loop.unowned-packages',
    '🧩 stage step for "One": also running the tests of changed packages outside the epic\'s Owns: folders: packages/a, packages/b.',
    loopUnownedPackages({ label: 'stage step for "One"', folders: ['packages/a', 'packages/b'], ...EXTRA }),
    { label: 'stage step for "One"', folders: ['packages/a', 'packages/b'] },
  ],
  [
    'loop.facade-check-added',
    '🧩 Facade check added: src/tests/facade.test.ts (a new deep import in src/a.ts)',
    loopFacadeCheckAdded({ test: 'src/tests/facade.test.ts', file: 'src/a.ts', ...EXTRA }),
    { test: 'src/tests/facade.test.ts', file: 'src/a.ts' },
  ],
  ['loop.stopped-on-signal', '   Stopping here, as rafa loop stop does: no task is marked blocked. Run again to go on.', loopStoppedOnSignal(), {}],
  ['loop.repair-dispatched', '   Dispatching that repair task now; the pre-wrap-up step runs again once it is done.', loopRepairDispatched(), {}],
  [
    'loop.retake-started',
    '🔁 The pre-wrap-up step read new failures in 23 test file(s); running 20 alone, once each, to tell a file red on its own from one red only in the step\'s file order.',
    loopRetakeStarted({ label: 'pre-wrap-up step', files: 23, taken: 20, ...EXTRA }),
    { label: 'pre-wrap-up step', files: 23, taken: 20 },
  ],
  [
    'loop.retake-read',
    '   Run alone: 1 green (red only in the step), 2 red again, 3 not read.',
    loopRetakeRead({ green: 1, red: 2, unread: 3, ...EXTRA }),
    { green: 1, red: 2, unread: 3 },
  ],
  [
    'loop.retake-after-touched',
    '   4 file(s) green alone ran after files this change touches; they stay new failures.',
    loopRetakeAfterTouched({ count: 4, ...EXTRA }),
    { count: 4 },
  ],
  [
    'loop.retake-left',
    '   3 more newly red file(s) were not run alone (the cap is 20); they stay new failures.',
    loopRetakeLeft({ count: 3, limit: 20, ...EXTRA }),
    { count: 3, limit: 20 },
  ],
  [
    'loop.lint-error',
    '   src/a.ts:1:11 Strings must use singlequote. (@stylistic/quotes)',
    loopLintError({ error: 'src/a.ts:1:11 Strings must use singlequote. (@stylistic/quotes)', ...EXTRA }),
    { error: 'src/a.ts:1:11 Strings must use singlequote. (@stylistic/quotes)' },
  ],
  ['loop.lint-errors-more', '   ...and 5 more.', loopLintErrorsMore({ count: 5, ...EXTRA }), { count: 5 }],
  [
    'loop.lint-no-config',
    '🧹 lint step after "a task": no eslint.config file at the checkout root; nothing to lint.',
    loopLintNoConfig({ label: 'lint step after "a task"', ...EXTRA }),
    { label: 'lint step after "a task"' },
  ],
  [
    'loop.lint-not-installed',
    '🧹 lint step after "a task": no ESLint installed in the checkout (no node_modules/.bin/eslint, no eslint package resolves from it); nothing to lint.',
    loopLintNotInstalled({ label: 'lint step after "a task"', bin: 'node_modules/.bin/eslint', ...EXTRA }),
    { label: 'lint step after "a task"', bin: 'node_modules/.bin/eslint' },
  ],
  [
    'loop.lint-no-files',
    '🧹 lint step after "a task": the task changed no file; nothing to lint.',
    loopLintNoFiles({ label: 'lint step after "a task"', ...EXTRA }),
    { label: 'lint step after "a task"' },
  ],
  [
    'loop.types-no-config',
    '🔎 type step after "a task": no tsconfig.json at the checkout root; nothing to type-check.',
    loopTypesNoConfig({ label: 'type step after "a task"', ...EXTRA }),
    { label: 'type step after "a task"' },
  ],
  [
    'loop.types-no-files',
    '🔎 type step after "a task": the task changed no .test.ts file; nothing to type-check.',
    loopTypesNoFiles({ label: 'type step after "a task"', suffix: '.test.ts', ...EXTRA }),
    { label: 'type step after "a task"', suffix: '.test.ts' },
  ],
  ['loop.type-error', '   src/a.test.ts:3:7 TS2322 Type \'{ a: 1 }\'.', loopTypeError({ error: 'src/a.test.ts:3:7 TS2322 Type \'{ a: 1 }\'.', ...EXTRA }), { error: 'src/a.test.ts:3:7 TS2322 Type \'{ a: 1 }\'.' }],
  ['loop.type-errors-more', '   ...and 5 more', loopTypeErrorsMore({ count: 5, ...EXTRA }), { count: 5 }],
  [
    'loop.slow-sweeps',
    '🐢 2 tests.alwaysRun file(s) took over 10s in the task step: src/a.sweep.test.ts (12.3s), src/b.sweep.test.ts (11.0s).',
    loopSlowSweeps({ limit: 10, files: [{ file: 'src/a.sweep.test.ts', seconds: 12.34 }, { file: 'src/b.sweep.test.ts', seconds: 11 }], ...EXTRA }),
    { limit: 10, files: [{ file: 'src/a.sweep.test.ts', seconds: 12.34 }, { file: 'src/b.sweep.test.ts', seconds: 11 }] },
  ],
];

describe.each([...VERDICTS, ...LINES])('the check message %s, %j', (name, printed, message, data) => {
  it('has its name, the string printed before as its summary, and the values that names as its data', () => {
    expect(message.name).toBe(name);
    expect(message.summary).toBe(printed);
    expect(message.data).toEqual(data as Message['data']);
  });

  it('draws the rows of its summary', () => {
    expect(message.text).toBeDefined();
    expect(messageLines(message).map(plainLine)).toEqual(printed.split('\n'));
  });

  it('is written at every verbosity, and never as an event of its own', () => {
    expect(message.event).toBeUndefined();
    expect(message.detail).toBeUndefined();
  });
});

describe('the live line of a check', () => {
  it('is settled by each verdict and by each stop on SIGINT', () => {
    expect(LOOP_CHECK).toBe('loop.check');
    expect(VERDICTS.filter(([, , { live, settled }]) => live !== 'loop.check' || settled !== true)).toEqual([]);
  });

  it('is no other line\'s', () => {
    expect(LINES.filter(([, , { live, settled }]) => live !== undefined || settled !== undefined)).toEqual([]);
  });

  it('opens with a row that names the check', () => {
    expect((['suite', 'always-run', 'lint', 'types'] as const).map((kind) => plainLine(checkStarted(kind, 'step after "T"')))).toEqual([
      '🧪 Running the step after "T"',
      '🧪 Running the tests.alwaysRun files of the step after "T"',
      '🧹 Running the step after "T"',
      '🔎 Running the step after "T"',
    ]);
  });

  it('shows the file that runs alone, and the one that could not', () => {
    expect(plainLine(fileStartedAlone('src/a.test.ts', 'step after "T"'))).toBe('🔁 Running src/a.test.ts alone for the step after "T"');
    expect(plainLine(fileEndedAlone('src/a.test.ts'))).toBe('⚠️  src/a.test.ts could not run alone');
  });

  it('ends on a row of its own for a check with no verdict', () => {
    expect((['not-run', 'no-base'] as const).map((ending) => plainLine(checkEnded(ending, 'type step after "T"')))).toEqual([
      '⚠️  The type step after "T" could not run',
      '⚠️  The type step after "T" had no base to compare with',
    ]);
  });
});
