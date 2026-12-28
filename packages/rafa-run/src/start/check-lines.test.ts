/**
 * The live line of a check, `loop.check` (`start/check-lines.ts`), over the
 * steps that open and settle it: each one driven on a planted terminal host
 * and an output that writes down what it is handed, in order, and again
 * with no host, as a pipe has none.
 *
 * Every run is scripted: nothing here spawns `bun test`, ESLint, tsc or
 * git. The rows are written out in full, so a case reads as the terminal
 * shows them. What a terminal draws of them is the renderer's.
 */
import type { SuiteStepContext, SuiteStepSeams, TaskStepInput } from './suite-step.js';
import type { TypeRunResult } from './type-step.js';
import type { SuiteBaseline } from '../suite/baseline.js';
import type { Message, Output } from '@open-tomato/rafa/ports';
import type { SuiteFailure, SuiteResult } from '@open-tomato/rafa/suite/run';
import type { GitRunner } from '@open-tomato/rafa-pr/pr/index';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { messageLines, plainLine, runWithActiveOutput, runWithTerminalHost } from '@open-tomato/rafa/core/output';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { baselineOf } from '../suite/baseline.js';

import { LOCAL_ESLINT_BIN } from './lint-step.js';
import { ensureBaseline, runPreWrapUpStep, runStageStep, runTaskStep, SIGINT_EXIT_CODE } from './suite-step.js';
import { createRunSuiteSteps } from './suite-steps-run.js';
import { taskDiffChecks } from './task-step-checks.js';

/** One call on the output: how it was said, and its words. */
type Said = readonly [how: 'print' | 'live' | 'settle' | 'warn' | 'error', words: string];

const BASE = 'base0000';
const TASK = 'Add a file';
const LINT = `${LOCAL_ESLINT_BIN} --no-warn-ignored`;
const SUMMARY = 'Ran 3 tests across 2 files. [1.00ms]';
const KNOWN: SuiteFailure = { file: 'src/old.test.ts', name: 'old > still red' };
const FRESH: SuiteFailure = { file: 'src/new.test.ts', name: 'new > broke' };

const TRACKER = ['# Plan: fixture', '', '# Stage: One', '', '- [x] first task', '', '# Stage: Two', '', '- [ ] second task', ''].join('\n');

let checkout: string;

beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), 'check-lines-'));
  mkdirSync(join(checkout, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(checkout, 'eslint.config.mjs'), 'export default [];\n', 'utf8');
  writeFileSync(join(checkout, LOCAL_ESLINT_BIN), '#!/bin/sh\nexit 0\n', 'utf8');
  writeFileSync(join(checkout, 'tsconfig.json'), '{}\n', 'utf8');
  writeFileSync(join(checkout, 'PLAN_TRACKER-fixture.md'), TRACKER, 'utf8');
});

afterEach(() => {
  rmSync(checkout, { recursive: true, force: true });
});

/** What the output was handed while `run` ran, on a terminal or with none. */
async function saidBy(run: () => Promise<unknown>, where: 'terminal' | 'pipe' = 'terminal'): Promise<readonly Said[]> {
  const said: Said[] = [];
  const refuse = (): never => {
    throw new Error('a check wrote through a method that is not its own');
  };
  const say = (message: Message): void => {
    const how = message.live === undefined
      ? 'print'
      : message.settled === true
        ? 'settle'
        : 'live';
    expect(message.live ?? 'loop.check').toBe('loop.check');
    said.push([how, messageLines(message).map(plainLine)
      .join('\n')]);
  };
  const output: Output = {
    info: refuse,
    warn: (words) => void said.push(['warn', words]),
    error: (words) => void said.push(['error', words]),
    debug: refuse,
    emit: refuse,
    result: refuse,
    say,
  };
  const host = { echo: () => {}, lend: <T>(body: () => Promise<T>) => body() };
  await runWithActiveOutput(output, 'text', () => where === 'terminal'
    ? runWithTerminalHost(host, run)
    : run());
  return said;
}

/** A suite run, green and empty unless told otherwise. */
function suite(overrides: Partial<SuiteResult> = {}): SuiteResult {
  return { command: ['bun', 'test'], exitCode: 0, summary: SUMMARY, failures: [], errors: 0, junit: 'read', unhandled: [], outputTail: [], ...overrides };
}

const RED = suite({ exitCode: 1, failures: [FRESH] });
const STOPPED = suite({ exitCode: SIGINT_EXIT_CODE, summary: null, errors: null });

/** The answers of git for a task that added `src/a.ts` and `src/a.test.ts`. */
const GIT_ANSWERS: Readonly<Record<string, string>> = {
  [`diff --name-only -z --no-renames ${BASE} HEAD`]: 'src/a.ts\0src/a.test.ts\0',
  [`diff --name-only -z --no-renames --diff-filter=d ${BASE} HEAD`]: 'src/a.ts\0src/a.test.ts\0',
  [`diff --name-status -z --find-renames --diff-filter=d ${BASE} HEAD`]: 'M\0src/a.ts\0A\0src/a.test.ts\0',
  'rev-parse --verify HEAD^{commit}': 'head1111\n',
  'ls-files -z': 'src/a.sweep.test.ts\0',
};

const git: GitRunner = (args) => {
  const stdout = GIT_ANSWERS[args.join(' ')];
  return stdout === undefined
    ? { ok: false, stdout: '', stderr: 'unscripted' }
    : { ok: true, stdout, stderr: '' };
};

/** What a case changes of a context whose lint and type check are green. */
interface Script {
  /** The suite runs, in order; an error is thrown by its run. */
  readonly suites?: readonly (SuiteResult | Error)[];
  readonly seams?: SuiteStepSeams;
  readonly settings?: Partial<SuiteStepContext['settings']>;
}

/** A context over the scratch checkout, scripted as `script` says. */
function contextOf(script: Script = {}): SuiteStepContext {
  const queue = [...script.suites ?? []];
  return {
    repoRoot: checkout,
    checkout,
    trackerPath: join(checkout, 'PLAN_TRACKER-fixture.md'),
    sessionId: 'session-1',
    settings: {
      testsAlwaysRun: [],
      testsFullSuiteTriggers: [],
      testsIntegration: [],
      testsRetakeRedAlone: false,
      testsContract: [],
      checksTask: ['full'],
      checksStage: ['full'],
      checksLoop: ['full'],
      ...script.settings,
    },
    owns: () => Promise.resolve(null),
    seams: {
      runSuite: () => {
        const next = queue.shift() ?? new Error('no run is scripted');
        return next instanceof Error
          ? Promise.reject(next)
          : Promise.resolve(next);
      },
      appendStep: () => {},
      git,
      listTestFiles: () => ['src/a.test.ts'],
      readPreloadFiles: () => ({ state: 'read', files: [] }),
      now: () => new Date('2026-10-01T00:00:00Z'),
      runLint: () => Promise.resolve({ exitCode: 0, stdout: '[]', stderr: '' }),
      runTypes: () => Promise.resolve({ exitCode: 0, stdout: '', stderr: '' }),
      ...script.seams,
    },
  };
}

const baseline: SuiteBaseline = baselineOf(suite({ exitCode: 1, failures: [KNOWN] }), new Date('2026-09-30T00:00:00Z'), BASE);
const INPUT: TaskStepInput = { baseline, base: BASE, declared: null, task: TASK };

const LINT_LIVE: Said = ['live', `🧹 Running the lint step after "${TASK}"`];
const LINT_GREEN: Said = ['settle', `🧹 lint step after "${TASK}": ${LINT} over 2 file(s) exited 0; 0 error(s) in 0 file(s).`];
const TYPES_LIVE: Said = ['live', `🔎 Running the type step after "${TASK}"`];
const TYPES_GREEN: Said = ['settle', `🔎 type step after "${TASK}": tsc over 1 test file(s): no type error.`];
const SUITE_LIVE: Said = ['live', `🧪 Running the task step after "${TASK}"`];
const SUITE_GREEN: Said = ['settle', `🧪 task step after "${TASK}": bun test exited 0; ${SUMMARY}`];

/** The calls of a task's lint and type check alone, its seams as `seams` says. */
function diffChecks(seams: SuiteStepSeams, where?: 'terminal' | 'pipe'): Promise<readonly Said[]> {
  const context = contextOf({ seams });
  return saidBy(() => taskDiffChecks(context, { ...context.seams } as Required<SuiteStepSeams>, INPUT, suite()), where);
}

describe('the line of a lint', () => {
  it('opens with its name and is settled by its verdict, its errors printed below', async () => {
    const report = JSON.stringify([{
      filePath: join(checkout, 'src/a.ts'),
      errorCount: 1,
      messages: [{ severity: 2, ruleId: 'quotes', line: 1, column: 2, message: 'Use single quotes.' }],
    }]);
    const said = await diffChecks({ runLint: () => Promise.resolve({ exitCode: 1, stdout: report, stderr: '' }) });

    expect(said).toEqual([
      LINT_LIVE,
      ['settle', `🧹 lint step after "${TASK}": ${LINT} over 2 file(s) exited 1; 1 error(s) in 1 file(s).`],
      ['print', '   src/a.ts:1:2 Use single quotes. (quotes)'],
      TYPES_LIVE,
      TYPES_GREEN,
    ]);
  });

  it('is settled by a stop on SIGINT', async () => {
    const said = await diffChecks({ runLint: () => Promise.resolve({ exitCode: SIGINT_EXIT_CODE, stdout: '', stderr: '' }) });

    expect(said).toEqual([LINT_LIVE, ['settle', `⏹  The lint step after "${TASK}" was interrupted by SIGINT: read as a stop, not as errors.`]]);
  });

  it('is settled ahead of the warning when it could not run', async () => {
    const said = await diffChecks({ runLint: () => Promise.reject(new Error('ENOENT')) });

    expect(said.slice(0, 3)).toEqual([
      LINT_LIVE,
      ['settle', `⚠️  The lint step after "${TASK}" could not run`],
      ['warn', `⚠️  The lint step after "${TASK}" could not run (ENOENT); the run goes on without it.`],
    ]);
  });

  it('is not opened when nothing is linted', async () => {
    rmSync(join(checkout, 'eslint.config.mjs'));

    expect(await diffChecks({})).toEqual([['print', `🧹 lint step after "${TASK}": no eslint.config file at the checkout root; nothing to lint.`], TYPES_LIVE, TYPES_GREEN]);
  });
});

/** Each way a type check ends without a verdict of its own to compare: what tsc answers, the settled row, and the start of the line after it. */
const TYPE_ENDINGS: readonly (readonly [ending: string, answer: TypeRunResult | Error, settled: string, next: readonly [how: 'warn', words: string] | null])[] = [
  [
    'tsc that stopped on SIGINT',
    { exitCode: SIGINT_EXIT_CODE, stdout: '', stderr: '' },
    `⏹  The type step after "${TASK}" was interrupted by SIGINT: read as a stop, not as errors.`,
    null,
  ],
  [
    'tsc that could not be spawned',
    new Error('ENOENT'),
    `⚠️  The type step after "${TASK}" could not run`,
    ['warn', `⚠️  The type step after "${TASK}" could not run tsc (ENOENT)`],
  ],
  [
    'tsc that could not start',
    { exitCode: 127, stdout: '', stderr: '' },
    `⚠️  The type step after "${TASK}" could not run`,
    ['warn', `⚠️  The runner's type step after "${TASK}" could not start tsc`],
  ],
  [
    'tsc that could not check the files',
    { exitCode: 2, stdout: '', stderr: 'boom' },
    `🔎 type step after "${TASK}": The runner's type step after "${TASK}" could not type-check the task's test files: tsc exited 2: boom`,
    null,
  ],
];

describe('the line of a type check', () => {
  it.each(TYPE_ENDINGS)('is settled by a %s', async (_ending, answer, settled, next) => {
    const runTypes = (): Promise<TypeRunResult> => answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
    const said = await diffChecks({ runTypes });

    expect(said.slice(2, 4)).toEqual([TYPES_LIVE, ['settle', settled]]);
    expect(said).toHaveLength(next === null
      ? 4
      : 5);
    expect(said[4]?.[0]).toBe(next?.[0]);
    expect(said[4]?.[1] ?? '').toStartWith(next?.[1] ?? '');
  });

  it('is settled by the verdict on the errors it read, which are printed below', async () => {
    const said = await diffChecks({
      runTypes: () => Promise.resolve({ exitCode: 1, stdout: 'src/a.test.ts(3,7): error TS2322: Not a string.\n', stderr: '' }),
    });

    expect(said.slice(2)).toEqual([
      TYPES_LIVE,
      ['settle', `🔎 type step after "${TASK}": tsc over 1 test file(s): 1 error(s), 0 already held at ${BASE}, 1 not held.`],
      ['print', '   src/a.test.ts:3:7 TS2322 Not a string.'],
    ]);
  });

  it('counts the errors past the tenth on a line of their own', async () => {
    const stdout = Array.from({ length: 12 }, (_none, index) => `src/a.test.ts(${String(index + 1)},1): error TS2322: Not a string.\n`).join('');
    const said = await diffChecks({ runTypes: () => Promise.resolve({ exitCode: 1, stdout, stderr: '' }) });

    expect(said.filter(([how]) => how === 'print')).toHaveLength(11);
    expect(said.at(-2)).toEqual(['print', '   src/a.test.ts:10:1 TS2322 Not a string.']);
    expect(said.at(-1)).toEqual(['print', '   ...and 2 more']);
  });

  /** A git that says the test file was there at the base, and answers its worktree as `add` does. */
  const changedAtBase = (add: (tree: string) => boolean): GitRunner => (args) => {
    if (args.includes('--name-status')) return { ok: true, stdout: 'M\0src/a.test.ts\0', stderr: '' };
    if (args[0] !== 'worktree') return git(args);
    return { ok: args[1] === 'remove' || add(args[3] ?? ''), stdout: '', stderr: 'no such commit' };
  };
  const HELD = { exitCode: 1, stdout: 'src/a.test.ts(3,7): error TS2322: Not a string.\n', stderr: '' };

  it('is settled ahead of the warning when its base cannot be checked out', async () => {
    const said = await diffChecks({ git: changedAtBase(() => false), runTypes: () => Promise.resolve(HELD) });

    expect(said.slice(2)).toEqual([
      TYPES_LIVE,
      ['settle', `⚠️  The type step after "${TASK}" had no base to compare with`],
      ['warn', `⚠️  The type step after "${TASK}" could not check out ${BASE} (no such commit); it reads no error as new.`],
    ]);
  });

  it('is settled ahead of the warning when tsc cannot check its base', async () => {
    const answers = [HELD, { exitCode: 2, stdout: '', stderr: 'boom' }];
    const plant = (tree: string): boolean => {
      mkdirSync(tree, { recursive: true });
      writeFileSync(join(tree, 'tsconfig.json'), '{}\n', 'utf8');
      return true;
    };
    const said = await diffChecks({ git: changedAtBase(plant), runTypes: () => Promise.resolve(answers.shift() ?? HELD) });

    expect(said.slice(2, 4)).toEqual([TYPES_LIVE, ['settle', `⚠️  The type step after "${TASK}" had no base to compare with`]]);
    expect(said[4]?.[1]).toStartWith(`⚠️  The type step after "${TASK}" could not check the files at ${BASE} (`);
    expect(said).toHaveLength(5);
  });
});

describe('the line of a suite step', () => {
  it('opens for the baseline and is settled by its verdict, the known failures printed below', async () => {
    const said = await saidBy(() => ensureBaseline(contextOf({ suites: [suite({ exitCode: 1, failures: [KNOWN] })] })));

    expect(said).toEqual([
      ['live', '🧪 Running the suite baseline'],
      ['settle', `🧪 suite baseline: bun test exited 1; ${SUMMARY}`],
      ['print', '   1 known failure(s), held by the suite baseline, block nothing:'],
      ['print', '   known: src/old.test.ts > old > still red'],
    ]);
  });

  it('is settled by a baseline that SIGINT stopped, and by one that failed outside any test', async () => {
    const stopped = await saidBy(() => ensureBaseline(contextOf({ suites: [STOPPED] })));
    const outside = await saidBy(() => ensureBaseline(contextOf({ suites: [suite({ exitCode: 1 })] })));

    expect(stopped).toEqual([
      ['live', '🧪 Running the suite baseline'],
      ['settle', '🧪 suite baseline: bun test exited 130; no summary line'],
      ['settle', '⏹  The suite baseline was interrupted by SIGINT: read as a stop, not as failures, so no task is marked blocked.'],
    ]);
    expect(outside).toEqual([['live', '🧪 Running the suite baseline'], ['settle', `🧪 suite baseline: bun test exited 1; ${SUMMARY}`]]);
  });

  it('is taken over by the lint and the type check of a task, and the suite\'s verdict comes last', async () => {
    const said = await saidBy(() => runTaskStep(contextOf({ suites: [suite()] }), INPUT));

    expect(said).toEqual([SUITE_LIVE, LINT_LIVE, LINT_GREEN, TYPES_LIVE, TYPES_GREEN, SUITE_GREEN]);
  });

  it('shows the second run over the tests.alwaysRun files, and a task that has nothing else to check settles it', async () => {
    rmSync(join(checkout, 'eslint.config.mjs'));
    rmSync(join(checkout, 'tsconfig.json'));
    const context = contextOf({
      suites: [suite(), suite()],
      settings: { checksTask: ['affected'], testsAlwaysRun: ['**/*.sweep.test.ts'] },
    });
    const said = await saidBy(() => runTaskStep(context, INPUT));

    expect(said.filter(([how]) => how === 'live' || how === 'settle')).toEqual([
      SUITE_LIVE,
      ['live', `🧪 Running the tests.alwaysRun files of the task step after "${TASK}"`],
      ['settle', expect.stringContaining(`🧪 task step after "${TASK}": bun test`)],
    ]);
  });

  it('shows each newly red file that runs alone, and the verdict settles it', async () => {
    const context = contextOf({ suites: [RED, suite({ command: ['bun', 'test', './src/new.test.ts'] })], settings: { testsRetakeRedAlone: true } });
    const said = await saidBy(() => runPreWrapUpStep(context, baseline));

    expect(said.slice(0, 5)).toEqual([
      ['live', '🧪 Running the pre-wrap-up step'],
      ['print', '🔁 The pre-wrap-up step read new failures in 1 test file(s); running 1 alone, once each, to tell a file red on its own from one red only in the step\'s file order.'],
      ['live', '🔁 Running src/new.test.ts alone for the pre-wrap-up step'],
      ['print', '   Run alone: 1 green (red only in the step), 0 red again, 0 not read.'],
      ['settle', `🧪 pre-wrap-up step: bun test exited 1; ${SUMMARY}`],
    ]);
  });

  it('is settled for a file that could not run alone, ahead of its warning', async () => {
    const context = contextOf({ suites: [RED, new Error('ENOENT')], settings: { testsRetakeRedAlone: true } });
    const said = await saidBy(() => runPreWrapUpStep(context, baseline));

    expect(said.slice(2, 5)).toEqual([
      ['live', '🔁 Running src/new.test.ts alone for the pre-wrap-up step'],
      ['settle', '⚠️  src/new.test.ts could not run alone'],
      ['warn', '⚠️  Could not run src/new.test.ts alone (ENOENT); it stays a new failure.'],
    ]);
  });

  it('is opened again by a retake on errors outside any test', async () => {
    const context = contextOf({ suites: [suite({ exitCode: 1, errors: 1, failures: [KNOWN] }), suite()] });
    const said = await saidBy(() => runStageStep(context, { stage: 1, name: 'One' }, baseline));

    expect(said.filter(([how]) => how !== 'print' && how !== 'warn')).toEqual([
      ['live', '🧪 Running the stage step for "One"'],
      ['settle', `🧪 stage step for "One": bun test exited 1; ${SUMMARY}`],
      ['live', '🧪 Running the stage step for "One"'],
      ['settle', `🧪 stage step for "One": bun test exited 0; ${SUMMARY}`],
    ]);
  });

  it('is settled ahead of the warning for a step that threw, and nothing is said when none was up', async () => {
    const { seams, ...context } = contextOf({ suites: [new Error('ENOENT')] });
    const steps = createRunSuiteSteps({ ...context, planContent: '', gh: () => Promise.reject(new Error('gh was run')), ...(seams === undefined
      ? {}
      : { seams }) });
    const said = await saidBy(() => steps.beforeSession(null));
    const unread = createRunSuiteSteps({ ...context, trackerPath: join(checkout, 'notes.md'), planContent: '', gh: () => Promise.reject(new Error('gh was run')) });
    const never = await saidBy(() => unread.beforeSession(null));

    expect(said).toEqual([
      ['live', '🧪 Running the suite baseline'],
      ['settle', '⚠️  The suite baseline could not run'],
      ['warn', '⚠️  The suite baseline could not run (ENOENT); the run goes on without it.'],
      ['warn', '⚠️  With no suite baseline, no suite step runs this run.'],
    ]);
    expect(never.map(([how]) => how)).toEqual(['warn', 'warn']);
  });
});

describe('the same checks into a pipe', () => {
  it('say each verdict and no line that only a terminal shows', async () => {
    const said = await saidBy(() => runTaskStep(contextOf({ suites: [suite()] }), INPUT), 'pipe');

    expect(said).toEqual([LINT_GREEN, TYPES_GREEN, SUITE_GREEN]);
  });

  it('say the warning alone for a check that could not run', async () => {
    const said = await diffChecks({ runLint: () => Promise.reject(new Error('ENOENT')), runTypes: () => Promise.reject(new Error('ENOENT')) }, 'pipe');

    expect(said.map(([how]) => how)).toEqual(['warn', 'warn']);
  });

  it('say the lines of a retake and no file that runs alone', async () => {
    const context = contextOf({ suites: [RED, suite()], settings: { testsRetakeRedAlone: true } });
    const said = await saidBy(() => runPreWrapUpStep(context, baseline), 'pipe');

    expect(said.map(([how]) => how)).toEqual(['print', 'print', 'settle', 'warn']);
  });
});
