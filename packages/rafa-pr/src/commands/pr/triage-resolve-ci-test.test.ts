/**
 * Tests for the `ci-test` case reading (`./triage-resolve-ci-test.ts`)
 * over fixture logs in `./testdata/`, a git double and a runner double:
 * no bun, no git and no pull request is run.
 *
 * `ci-test-three-cases.log` is a `--log-failed` capture in the measured
 * shape — job, step and timestamp columns, bun's file headers under
 * `##[group]`, and the recap bun ends a long run with — naming three
 * cases over two files. The readings are the runner double's: each case
 * is answered at the head and at the base by commit, so one log drives
 * the reached, inherited, mixed and flaky cases. `ci-test-no-case.log`
 * is a red job that names no case, and `ci-test-cut-recap.log` one
 * whose recap names a case the log above it does not.
 * `ci-test-two-jobs.log` is the three-case job followed by a second
 * red job, `atlas`, naming one more case and ending on its own recap.
 */
import type { CaseRunner, CiTestCaseRun } from './triage-resolve-ci-test.js';
import type { GitResult, GitRunner } from '../../pr/index.js';
import type { BaseRunAnswer, NamedTest } from '../../triage/base-run.js';

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'bun:test';

import { casesOutsideReach, everyCaseReached, failingCasesIn, readCiTestCases } from './triage-resolve-ci-test.js';

/** The head commit every run is handed. */
const HEAD = 'a'.repeat(40);

/** The merge base the git double answers. */
const BASE = 'b'.repeat(40);

/** A fixture log's text. */
function fixture(name: string): string {
  return readFileSync(new URL(`./testdata/${name}`, import.meta.url), 'utf8');
}

/** The three cases `ci-test-three-cases.log` names, in its order. */
const BARE_WORD = { file: 'src/a/parse.test.ts', name: 'parse > reads a bare word' };
const EMPTY_LINE = { file: 'src/a/parse.test.ts', name: 'parse > reads an empty line as null' };
const NO_ROWS = { file: 'src/b/render.test.ts', name: 'render > writes nothing for no rows' };

/** The case the second job of `ci-test-two-jobs.log` names. */
const NO_POINTS = { file: 'src/c/chart.test.ts', name: 'chart > writes nothing for no points' };

/** A successful git result writing `stdout`. */
function ok(stdout: string): GitResult {
  return { ok: true, stdout, stderr: '' };
}

/** What the git double is told: the files the base holds, and whether the merge base reads. */
interface GitPlan {
  readonly baseFiles?: readonly string[];
  readonly mergeBase?: GitResult;
}

/** A git double answering `merge-base` and `ls-tree`, recording each call. */
function gitDouble(plan: GitPlan, calls: (readonly string[])[]): GitRunner {
  const baseFiles = plan.baseFiles ?? [BARE_WORD.file, NO_ROWS.file];
  return (args) => {
    calls.push(args);
    if (args[0] === 'merge-base') return plan.mergeBase ?? ok(`${BASE}\n`);
    if (args[0] === 'ls-tree') {
      const file = args.at(-1) ?? '';
      return ok(baseFiles.includes(file)
        ? `${file}\n`
        : '');
    }
    return { ok: false, stdout: '', stderr: `unexpected git ${args.join(' ')}` };
  };
}

/** A runner double answering by commit and case name, `green` when unlisted, recording each call. */
function runnerDouble(answers: Readonly<Record<string, BaseRunAnswer>>, calls: string[]): CaseRunner {
  return (commit: string, test: NamedTest) => {
    const key = `${commit === HEAD
      ? 'head'
      : 'base'}:${test.name}`;
    calls.push(`${key}@${test.file}`);
    return Promise.resolve(answers[key] ?? { answer: 'green' });
  };
}

const RED: BaseRunAnswer = { answer: 'red' };

/** A run over `log` with the two doubles. */
function runOver(log: string, runCase: CaseRunner, git: GitRunner): CiTestCaseRun {
  return { log, head: HEAD, base: 'main', git, runCase };
}

describe('failingCasesIn', () => {
  it('reads every case with the file header above it, carried to the file\'s later cases', () => {
    expect(failingCasesIn(fixture('ci-test-three-cases.log'))).toEqual([BARE_WORD, EMPTY_LINE, NO_ROWS]);
  });

  it('reads a capture with no columns, as bun writes it locally', () => {
    const local = [
      'src/a/parse.test.ts:',
      'error: expect(received).toEqual(expected)',
      '(fail) parse > reads a bare word [1.20ms]',
      '',
      'src/b/render.test.ts:',
      '(fail) render > writes nothing for no rows [0.31ms]',
    ].join('\n');

    expect(failingCasesIn(local)).toEqual([BARE_WORD, NO_ROWS]);
  });

  it('reads no case off a red log that names none', () => {
    expect(failingCasesIn(fixture('ci-test-no-case.log'))).toEqual([]);
  });

  it('reads a recap case the log above it never named with no file', () => {
    expect(failingCasesIn(fixture('ci-test-cut-recap.log'))).toEqual([
      BARE_WORD,
      { file: null, name: NO_ROWS.name },
    ]);
  });

  it('reads the recap\'s cases once, and reads them at all only through the recap marker', () => {
    const withoutRecap = fixture('ci-test-three-cases.log').replace('3 tests failed:', 'three tests went red');

    // The control: with the marker gone, the recap's lines are read as cases
    // of the last header above them, so the last file holds all three.
    expect(failingCasesIn(withoutRecap)).toContainEqual({ file: NO_ROWS.file, name: BARE_WORD.name });
    expect(failingCasesIn(fixture('ci-test-three-cases.log'))).toHaveLength(3);
  });

  it('reads the cases of a second job below the first job\'s recap with their file', () => {
    expect(failingCasesIn(fixture('ci-test-two-jobs.log'))).toEqual([BARE_WORD, EMPTY_LINE, NO_ROWS, NO_POINTS]);
  });

  it('reads a second test run of one job below the first run\'s recap with its file', () => {
    const oneJob = fixture('ci-test-two-jobs.log').replaceAll('atlas\t', 'verify\t');

    expect(failingCasesIn(oneJob)).toEqual([BARE_WORD, EMPTY_LINE, NO_ROWS, NO_POINTS]);
  });

  it('reads a case two jobs name in the same file once', () => {
    const log = fixture('ci-test-three-cases.log');

    expect(failingCasesIn(log + log.replaceAll('verify\t', 'verify-macos\t'))).toEqual([BARE_WORD, EMPTY_LINE, NO_ROWS]);
  });

  it('carries no file header from one job into the next', () => {
    const log = [
      'verify\tTest\tsrc/a/parse.test.ts:',
      'verify\tTest\t(fail) parse > reads a bare word [1.20ms]',
      'atlas\tTest\t(fail) chart > writes nothing for no points [0.29ms]',
    ].join('\n');

    expect(failingCasesIn(log)).toEqual([BARE_WORD, { file: null, name: NO_POINTS.name }]);
  });

  it('reads a line with no job column as the job above it, keeping the file header', () => {
    const log = [
      'verify\tTest\tsrc/a/parse.test.ts:',
      'verify\tTest\t(fail) parse > reads a bare word [1.20ms]',
      'a continuation line',
      'verify\tTest\t(fail) parse > reads an empty line as null [0.40ms]',
    ].join('\n');

    expect(failingCasesIn(log)).toEqual([BARE_WORD, EMPTY_LINE]);
  });

  it('reads a recap case its own job never named with no file, though another job names it', () => {
    const log = fixture('ci-test-three-cases.log') + fixture('ci-test-cut-recap.log').replaceAll('verify\t', 'atlas\t');

    expect(failingCasesIn(log)).toEqual([BARE_WORD, EMPTY_LINE, NO_ROWS, { file: null, name: NO_ROWS.name }]);
  });
});

describe('readCiTestCases', () => {
  it('reads every case red at the head and green at the base as reached', async () => {
    const runs: string[] = [];
    const git: (readonly string[])[] = [];
    const answers = { [`head:${BARE_WORD.name}`]: RED, [`head:${EMPTY_LINE.name}`]: RED, [`head:${NO_ROWS.name}`]: RED };

    const read = await readCiTestCases(runOver(fixture('ci-test-three-cases.log'), runnerDouble(answers, runs), gitDouble({}, git)));

    expect(read.map((found) => found.reach)).toEqual(['reached', 'reached', 'reached']);
    expect(read.map(({ file, name }) => ({ file, name }))).toEqual([BARE_WORD, EMPTY_LINE, NO_ROWS]);
    expect(everyCaseReached(read)).toBe(true);
    expect(casesOutsideReach(read)).toEqual([]);
    expect(runs).toEqual([
      `head:${BARE_WORD.name}@${BARE_WORD.file}`,
      `base:${BARE_WORD.name}@${BARE_WORD.file}`,
      `head:${EMPTY_LINE.name}@${EMPTY_LINE.file}`,
      `base:${EMPTY_LINE.name}@${EMPTY_LINE.file}`,
      `head:${NO_ROWS.name}@${NO_ROWS.file}`,
      `base:${NO_ROWS.name}@${NO_ROWS.file}`,
    ]);
    expect(git[0]).toEqual(['merge-base', HEAD, 'refs/remotes/origin/main']);
  });

  it('reads the cases of two red jobs as reached, so the route may run', async () => {
    const cases = [BARE_WORD, EMPTY_LINE, NO_ROWS, NO_POINTS];
    const answers = Object.fromEntries(cases.map((found) => [`head:${found.name}`, RED]));
    const git = gitDouble({ baseFiles: cases.map((found) => found.file) }, []);

    const read = await readCiTestCases(runOver(fixture('ci-test-two-jobs.log'), runnerDouble(answers, []), git));

    expect(read.map((found) => found.reach)).toEqual(['reached', 'reached', 'reached', 'reached']);
    expect(everyCaseReached(read)).toBe(true);
  });

  it('reads every case red at the head and at the base as inherited', async () => {
    const answers = Object.fromEntries([BARE_WORD, EMPTY_LINE, NO_ROWS].flatMap((found) => [
      [`head:${found.name}`, RED],
      [`base:${found.name}`, RED],
    ]));

    const read = await readCiTestCases(runOver(fixture('ci-test-three-cases.log'), runnerDouble(answers, []), gitDouble({}, [])));

    expect(read.map((found) => found.reach)).toEqual(['inherited', 'inherited', 'inherited']);
    expect(everyCaseReached(read)).toBe(false);
    expect(casesOutsideReach(read)).toHaveLength(3);
  });

  it('reads a mixed red case by case, and names only the cases outside the reach', async () => {
    const answers = {
      [`head:${BARE_WORD.name}`]: RED,
      [`head:${EMPTY_LINE.name}`]: RED,
      [`base:${EMPTY_LINE.name}`]: RED,
    };

    const read = await readCiTestCases(runOver(fixture('ci-test-three-cases.log'), runnerDouble(answers, []), gitDouble({}, [])));

    expect(read.map((found) => found.reach)).toEqual(['reached', 'inherited', 'flaky']);
    expect(everyCaseReached(read)).toBe(false);
    expect(casesOutsideReach(read).map((found) => [found.name, found.reach])).toEqual([
      [EMPTY_LINE.name, 'inherited'],
      [NO_ROWS.name, 'flaky'],
    ]);
  });

  it('reads a case green at the head as flaky and never runs it at the base', async () => {
    const runs: string[] = [];

    const read = await readCiTestCases(runOver(fixture('ci-test-three-cases.log'), runnerDouble({}, runs), gitDouble({}, [])));

    expect(read.map((found) => found.reach)).toEqual(['flaky', 'flaky', 'flaky']);
    expect(read.every((found) => found.problem === null)).toBe(true);
    expect(runs.every((run) => run.startsWith('head:'))).toBe(true);
    expect(everyCaseReached(read)).toBe(false);
  });

  it('reads no case off a log that names none, runs nothing, and does not take the route', async () => {
    const runs: string[] = [];
    const git: (readonly string[])[] = [];

    const read = await readCiTestCases(runOver(fixture('ci-test-no-case.log'), runnerDouble({}, runs), gitDouble({}, git)));

    expect(read).toEqual([]);
    expect(runs).toEqual([]);
    expect(git).toEqual([]);
    expect(everyCaseReached(read)).toBe(false);
  });

  it('reads a case red at the head whose file the base does not hold as reached, without a base run', async () => {
    const runs: string[] = [];
    const answers = { [`head:${NO_ROWS.name}`]: RED };

    const read = await readCiTestCases(runOver(fixture('ci-test-three-cases.log'), runnerDouble(answers, runs), gitDouble({ baseFiles: [BARE_WORD.file] }, [])));

    expect(read[2]?.reach).toBe('reached');
    expect(runs).not.toContain(`base:${NO_ROWS.name}@${NO_ROWS.file}`);
  });

  it('reads as unrun a case with no file, a run answered unrunnable, a runner that threw and an unread base', async () => {
    const cut = await readCiTestCases(runOver(fixture('ci-test-cut-recap.log'), runnerDouble({ [`head:${BARE_WORD.name}`]: RED }, []), gitDouble({}, [])));
    const unrunnable = await readCiTestCases(runOver(
      fixture('ci-test-three-cases.log'),
      runnerDouble({ [`head:${BARE_WORD.name}`]: { answer: 'unrunnable', problem: 'held no case named it.' } }, []),
      gitDouble({}, []),
    ));
    const thrown = await readCiTestCases(runOver(fixture('ci-test-cut-recap.log'), () => Promise.reject(new Error('spawn bun ENOENT')), gitDouble({}, [])));
    const noBase = await readCiTestCases(runOver(
      fixture('ci-test-cut-recap.log'),
      runnerDouble({ [`head:${BARE_WORD.name}`]: RED }, []),
      gitDouble({ mergeBase: { ok: false, stdout: '', stderr: 'fatal: Not a valid object name refs/remotes/origin/main' } }, []),
    ));

    expect(cut.map((found) => found.reach)).toEqual(['reached', 'unrun']);
    expect(cut[1]?.problem).toContain('named no test file');
    expect(unrunnable[0]).toMatchObject({ reach: 'unrun', problem: 'held no case named it.' });
    expect(thrown[0]?.reach).toBe('unrun');
    expect(thrown[0]?.problem).toContain('spawn bun ENOENT');
    expect(noBase[0]?.reach).toBe('unrun');
    expect(noBase[0]?.problem).toContain('Not a valid object name');
    expect(everyCaseReached(cut)).toBe(false);
  });
});
