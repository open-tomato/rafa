import type { JudgedReference, RunOutcome } from './recheck-verdict.js';
import type { JunitCase, SuiteResult } from '@open-tomato/rafa/suite/run';

import { describe, expect, it } from 'bun:test';

import { filedOnOf, hasTriggerRemoved, platformsNamed, runOutcomeOf, triggerRemovedOf, verdictOf } from './recheck-verdict.js';

/** The file every reference below names. */
const FILE = 'src/x/x.test.ts';

/** A reference to {@link FILE} with `pattern`. */
function reference(pattern: string | null, file = FILE): JudgedReference {
  return { file, pattern };
}

/** A case of `file` named `name` with `outcome`. */
function testCase(name: string, outcome: JunitCase['outcome'], file = FILE): JunitCase {
  return { file, name, outcome };
}

/** A clean run's result, with `overrides` laid over it. */
function result(overrides: Partial<SuiteResult> = {}): SuiteResult {
  return {
    command: ['bun', 'test', `./${FILE}`],
    exitCode: 0,
    summary: 'Ran 1 test across 1 file. [5.00ms]',
    failures: [],
    errors: 0,
    junit: 'read',
    unhandled: [],
    outputTail: [],
    fileOrder: [[FILE]],
    cases: [],
    ...overrides,
  };
}

describe('runOutcomeOf', () => {
  it('reads a run killed at its deadline as failed, whatever its cases say', () => {
    const run = result({ timedOut: true, exitCode: 143, junit: 'missing', cases: [] });

    expect(runOutcomeOf(run, reference('a case'))).toBe('failed');
    expect(runOutcomeOf({ ...run, timedOut: false }, reference('a case'))).toBe('stale');
  });

  it('reads a matched case that failed as failed', () => {
    const run = result({
      exitCode: 1,
      cases: [testCase('a case', 'failed'), testCase('other case', 'skipped')],
    });

    expect(runOutcomeOf(run, reference('a case'))).toBe('failed');
  });

  it('reads a matched case that passed as passed, the skipped ones left out', () => {
    const run = result({ cases: [testCase('a case', 'passed'), testCase('other case', 'skipped')] });

    expect(runOutcomeOf(run, reference('a case'))).toBe('passed');
  });

  it('reads an empty matched set as stale', () => {
    const run = result({ cases: [testCase('a case', 'skipped'), testCase('other case', 'skipped')] });

    expect(runOutcomeOf(run, reference('a renamed case'))).toBe('stale');
  });

  it('reads a file-level run with one failure among passes as failed', () => {
    const run = result({
      exitCode: 1,
      cases: [testCase('one', 'passed'), testCase('two', 'failed'), testCase('three', 'passed')],
    });

    expect(runOutcomeOf(run, reference(null))).toBe('failed');
  });

  it('reads a file-level run whose cases all passed as passed', () => {
    const run = result({ cases: [testCase('one', 'passed'), testCase('two', 'passed')] });

    expect(runOutcomeOf(run, reference(null))).toBe('passed');
  });

  it('judges only the referenced file, read with or without a leading ./', () => {
    const run = result({
      exitCode: 1,
      cases: [testCase('one', 'passed'), testCase('one', 'failed', 'src/y/y.test.ts')],
    });

    expect(runOutcomeOf(run, reference(null, `./${FILE}`))).toBe('stale');
    expect(runOutcomeOf({ ...run, exitCode: 0 }, reference(null, `./${FILE}`))).toBe('passed');
  });

  it('reads a run whose cases name no testcase of the file as stale', () => {
    const run = result({ cases: [testCase('one', 'passed', 'src/y/y.test.ts')] });

    expect(runOutcomeOf(run, reference(null))).toBe('stale');
  });

  it('reads a missing JUnit file and a run with no test file as stale', () => {
    expect(runOutcomeOf(result({ junit: 'missing', cases: [] }), reference(null))).toBe('stale');
    const none = result({ exitCode: 1, noTestFiles: true, cases: [testCase('one', 'passed')] });
    expect(runOutcomeOf(none, reference(null))).toBe('stale');
  });

  it('reads a nonzero exit with an unhandled block naming the file as failed', () => {
    const run = result({
      exitCode: 1,
      errors: 1,
      unhandled: [{ file: FILE, firstLine: 'error: boom' }],
    });

    expect(runOutcomeOf(run, reference(null))).toBe('failed');
    expect(runOutcomeOf(run, reference('a case'))).toBe('failed');
  });

  it('reads a nonzero exit with nothing judged as stale', () => {
    const elsewhere = result({
      exitCode: 1,
      unhandled: [{ file: 'src/y/y.test.ts', firstLine: 'error: boom' }, { file: null, firstLine: null }],
      cases: [testCase('a case', 'passed')],
    });

    expect(runOutcomeOf(elsewhere, reference('a case'))).toBe('stale');
    expect(runOutcomeOf(result({ exitCode: 1 }), reference(null))).toBe('stale');
  });
});

describe('verdictOf', () => {
  it.each<[readonly RunOutcome[], ReturnType<typeof verdictOf>]>([
    [['failed'], { verdict: 'reproduces' }],
    [['failed', 'passed', 'stale'], { verdict: 'reproduces' }],
    [['passed', 'passed', 'passed', 'passed', 'passed', 'passed'], { verdict: 'gone' }],
    [['passed'], { verdict: 'gone' }],
    [['passed', 'failed', 'passed', 'failed', 'passed', 'failed'], { verdict: 'flaky', failedRuns: 3 }],
    [['passed', 'passed', 'failed'], { verdict: 'flaky', failedRuns: 1 }],
    [['passed', 'passed', 'stale'], { verdict: 'stale' }],
    [['passed', 'failed', 'stale'], { verdict: 'stale' }],
    [['stale', 'failed'], { verdict: 'stale' }],
    [[], { verdict: 'stale' }],
  ])('reads %p as %p', (outcomes, expected) => {
    expect(verdictOf(outcomes)).toEqual(expected);
  });
});

describe('triggerRemovedOf', () => {
  /** A record body with `extra` after its sections. */
  function body(extra = ''): string {
    return `## What\n\n\`\`\`\nit fails\n\`\`\`\n\n## Rerun\n\n\`\`\`\nbun test ${FILE}\n\`\`\`\n${extra}`;
  }

  /** The section, as an append adds it below the record. */
  const SECTION = '\n**Updated 2026-11-08, trigger:**\n\n## Trigger removed\n\nthe sideEffects field, in #1214\n';

  it('reads a body without the section as unmarked, gone or not', () => {
    expect(hasTriggerRemoved(body())).toBe(false);
    expect(triggerRemovedOf('gone', body())).toBe(false);
  });

  it('reads a gone bug whose body holds the section anywhere as marked', () => {
    expect(triggerRemovedOf('gone', body(SECTION))).toBe(true);
    expect(triggerRemovedOf('gone', `### Trigger removed\n\nx\n\n${body()}`)).toBe(true);
  });

  it('never marks another verdict, the section present', () => {
    for (const verdict of ['reproduces', 'flaky', 'stale', 'manual', 'skipped'] as const) {
      expect(triggerRemovedOf(verdict, body(SECTION))).toBe(false);
    }
  });

  it('reads the heading inside a fence as text, and the same heading outside it as the section', () => {
    const fenced = body('\n## Artifact\n\n````\n## Trigger removed\n```\nstill inside\n````\n');
    expect(hasTriggerRemoved(fenced)).toBe(false);
    // The control: the same body with the section below the fence is marked.
    expect(hasTriggerRemoved(`${fenced}${SECTION}`)).toBe(true);
  });

  it('reads a heading that only opens with the words, or a level-one heading, as no section', () => {
    expect(hasTriggerRemoved('## Trigger removed later\n')).toBe(false);
    expect(hasTriggerRemoved('# Trigger removed\n')).toBe(false);
    expect(hasTriggerRemoved('the trigger removed\n')).toBe(false);
  });
});

describe('filedOnOf (#1652)', () => {
  /** The title of a macOS-only bug, as #708's reads. */
  const MAC_TITLE = 'bug - a clean clone fails bun test on macOS: TMPDIR';

  it('reads a macOS-only bug rechecked on Linux as filed on darwin', () => {
    expect(filedOnOf('local', MAC_TITLE, 'linux')).toBe('darwin');
    expect(filedOnOf('macOS 15, zsh', 'bug - the loop stops', 'linux')).toBe('darwin');
  });

  it('reads a bug naming no platform as filed nowhere in particular', () => {
    expect(filedOnOf('local', 'bug - the loop stops after a merge', 'linux')).toBeNull();
    expect(filedOnOf(null, 'bug - the loop stops after a merge', 'darwin')).toBeNull();
  });

  it('reads a bug naming the recheck\'s own platform as rechecked here', () => {
    expect(filedOnOf('local', MAC_TITLE, 'darwin')).toBeNull();
    expect(filedOnOf('ci, ubuntu linux', 'bug - x', 'linux')).toBeNull();
    // A bug naming the recheck's platform beside another is not one platform's either.
    expect(filedOnOf('local', 'bug - fails on macOS and Linux', 'linux')).toBeNull();
  });

  it('reads the platform words, and not a word that only holds one', () => {
    expect(platformsNamed('Mac OS X, OS X, darwin')).toEqual(['darwin']);
    expect(platformsNamed('Windows and win32, then Linux')).toEqual(['linux', 'win32']);
    expect(platformsNamed('macosity, linuxy, windowsill, the window')).toEqual([]);
  });
});
