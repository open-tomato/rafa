/**
 * Tests for the CI wait `rafa pr triage --resolve` runs after each
 * attempt (`waitForCi` in `./triage-resolve.ts`), over a pulls double
 * and a fake clock: no provider, no timer.
 *
 * The wait reads the pull request's detail after the attempt and hands
 * the head's committed time to `waitForChecks` (#1487), so the reading
 * that matters is whether a first poll of zero checks is polled again.
 * The two `none` cases come first, since they are the behaviour there
 * was before: a detail with no `headCommittedAt`, and a head older than
 * `FIRST_CHECK_GRACE_MS`. The young head is the case that could not
 * pass before the fix, and the old head is its control: the same double
 * and clock, a different time, a different ending.
 *
 * The clock advances only when the wait sleeps, by the interval it was
 * asked to sleep, so elapsed time reads exactly as the polls spent it.
 * The command's own flow over the recorded `gh` fake is driven in
 * `src/tests/pr-coupled/commands/pr/triage-resolve.test.ts`.
 *
 * ## The `ci-test` route
 *
 * The second half drives `resolvePullRequest` itself over a `ci-test`
 * reading: the recorded `gh` fake answers the failing log from the
 * fixtures in `./testdata/`, a git double answers the merge base, the
 * base's file list and the worktree commands, a runner double answers
 * each case by commit, and the loop and the re-assessment are stand-ins.
 * Each stop is paired with the run it stops: the same log and doubles
 * with every case red at the head alone run the plan, so a stop that
 * runs nothing is the gate's doing and not a run that could not start.
 * Spending no test run once the cap is spent has its control in the
 * same log read with an attempt left.
 *
 * ## `--dry-run`
 *
 * The last block drives the same doubles with `dryRun` set. What it
 * prints is held to what the real run over the same log WROTE: the plan
 * the stand-in loop read off disk is the plan the dry run prints, byte
 * for byte, so a dry run printing some other fill is red. Each case
 * also reads that no worktree command, no loop and no comment was
 * spent, against the real run over the same doubles, which spends each.
 */
import type { TriageReading } from './triage-report.js';
import type { CaseRunner } from './triage-resolve-ci-test.js';
import type { CiWaitRun, ResolveRun } from './triage-resolve.js';
import type { CheckRow, GitResult, GitRunner, PullRequestDetail, PullRequests } from '../../pr/index.js';
import type { TriageClass } from '../../pr/triage/classes.js';
import type { TriageAssessment } from '../../pr/triage/classify.js';
import type { BaseRunAnswer, NamedTest } from '../../triage/base-run.js';
import type { Output } from '@open-tomato/rafa/ports';
import type { SettleSettings } from '@open-tomato/rafa-release/release/settle';

import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'bun:test';

import { createFakePrGh } from '../../pr/gh-fake.js';
import { createGhPullRequests, FIRST_CHECK_GRACE_MS, verdictOf } from '../../pr/index.js';
import { NO_FAILING_CASES } from '../../pr/plans/load.js';
import { readFailedLog } from '../../pr/triage/evidence.js';
import { readTriageRerun } from '../../pr/triage/rerun.js';

import { RESOLVE_STOP_EXIT, resolvePullRequest, waitForCi } from './triage-resolve.js';

/** The instant the fake clock starts at. */
const NOW_MS = Date.parse('2026-11-08T10:00:00Z');

/** A head committed five seconds before the wait starts, well inside the grace. */
const YOUNG_HEAD = new Date(NOW_MS - 5_000).toISOString();

/** A head committed ten minutes before the wait starts, past the grace. */
const OLD_HEAD = new Date(NOW_MS - 600_000).toISOString();

/** The pull request number every case waits on. */
const NUMBER = 41;

/** A passing check, which the young head's second poll registers. */
const PASSING: CheckRow = { name: 'gates', state: 'SUCCESS', link: 'https://example.test/run/1', outcome: 'pass' };

/** A pull request detail whose head was committed at `headCommittedAt`. */
function detail(headCommittedAt: string | null): PullRequestDetail {
  return {
    number: NUMBER,
    title: 'rafa-1524: a resolve attempt',
    url: `https://github.com/open-tomato/rafa/pull/${String(NUMBER)}`,
    state: 'open',
    headRefName: 'feat/pr-41',
    baseRefName: 'main',
    author: { login: 'octo', isBot: false },
    isCrossRepository: false,
    updatedAt: '2026-11-08T09:00:00Z',
    body: '',
    headRefOid: '1'.repeat(40),
    headCommittedAt,
    mergeable: 'mergeable',
    mergeStateStatus: 'CLEAN',
    labels: [],
    closes: [],
  };
}

/** What a case reads back off the double after the wait. */
interface Waited {
  readonly result: Awaited<ReturnType<typeof waitForCi>>;
  /** Every provider call, in order, as `get` or `checks`. */
  readonly calls: readonly string[];
  /** How many times the wait slept. */
  readonly slept: number;
  /** Every progress line the wait wrote. */
  readonly lines: readonly string[];
}

/**
 * Runs the wait over a double answering `found` for the detail and
 * `polls[i]` for the i-th checks read, the last one repeated.
 */
async function waited(found: PullRequestDetail | null, polls: readonly (readonly CheckRow[])[]): Promise<Waited> {
  const calls: string[] = [];
  const lines: string[] = [];
  let at = NOW_MS;
  let slept = 0;
  const record = (message: string): void => {
    lines.push(message);
  };
  const output: Output = {
    info: record,
    warn: record,
    error: record,
    debug: record,
    emit: () => undefined,
    result: () => undefined,
  };
  const run: CiWaitRun = {
    number: NUMBER,
    output,
    clock: () => at,
    sleep: async (ms) => {
      slept += 1;
      at += ms;
    },
    pulls: {
      get: async (number) => {
        calls.push(`get ${String(number)}`);
        return found;
      },
      checks: async (number) => {
        calls.push(`checks ${String(number)}`);
        const rows = polls[Math.min(calls.filter((call) => call.startsWith('checks')).length, polls.length) - 1] ?? [];
        return { rows, verdict: verdictOf(rows) };
      },
    },
  };
  const result = await waitForCi(run);
  return { result, calls, slept, lines };
}

describe('the CI wait after a resolve attempt', () => {
  it('ends none on the first poll when the detail carries no headCommittedAt, as before', async () => {
    const outcome = await waited(detail(null), [[]]);

    expect(outcome.result.verdict).toBe('none');
    expect(outcome.result.polls).toBe(1);
    expect(outcome.slept).toBe(0);
  });

  it('ends none on the first poll when the pull request is not found, which is no time either', async () => {
    const outcome = await waited(null, [[]]);

    expect(outcome.result.verdict).toBe('none');
    expect(outcome.result.polls).toBe(1);
  });

  it('ends none on the first poll for a head committed longer ago than the grace', async () => {
    const outcome = await waited(detail(OLD_HEAD), [[], [PASSING]]);

    expect(outcome.result.verdict).toBe('none');
    expect(outcome.result.polls).toBe(1);
    expect(outcome.slept).toBe(0);
  });

  it('polls a first empty reading again for a head committed inside the grace', async () => {
    const outcome = await waited(detail(YOUNG_HEAD), [[], [PASSING]]);

    expect(outcome.result.verdict).toBe('green');
    expect(outcome.result.polls).toBe(2);
    expect(outcome.slept).toBe(1);
    expect(outcome.lines[0]).toBe('   Checks are pending after 0s');
  });

  it('reads the detail once, ahead of the first checks poll', async () => {
    const outcome = await waited(detail(YOUNG_HEAD), [[], [PASSING]]);

    expect(outcome.calls).toEqual([`get ${String(NUMBER)}`, `checks ${String(NUMBER)}`, `checks ${String(NUMBER)}`]);
  });

  it('ends none once the grace has passed on a young head no check registers on', async () => {
    const outcome = await waited(detail(YOUNG_HEAD), [[]]);

    expect(outcome.result.verdict).toBe('none');
    expect(outcome.result.polls).toBeGreaterThan(1);
    expect(NOW_MS + outcome.result.elapsedMs - Date.parse(YOUNG_HEAD)).toBeGreaterThanOrEqual(FIRST_CHECK_GRACE_MS);
  });
});

/** A temporary directory of this file's own, for the roots and homes of the `ci-test` cases. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-triage-resolve-ci-test-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The pull request number every `ci-test` case resolves. */
const CI_NUMBER = 41;

/** The author, trusted through the allow-list, and the account the fake comments as. */
const TRUSTED = ['octo', 'rafa-fake'];

/** The run the first assessment's failing log is read from. */
const FIRST_RUN = '9101';

/** The run the attempt's re-assessment reads its failing log from. */
const SECOND_RUN = '9102';

/** The head the stand-in loop moves the pull request to. */
const MOVED_HEAD = '2'.repeat(40);

/** The merge base the git double answers. */
const MERGE_BASE = 'b'.repeat(40);

/** The instant every comment is stamped with. */
const STAMP = '2026-12-24T09:00:00Z';

/** The release settings no `ci-test` run reads, there being no conversion. */
const SETTINGS: SettleSettings = {
  releaseVersionFile: 'package.json',
  releaseChangelog: 'CHANGELOG.md',
  releaseFragments: '.changes',
  releaseStrategy: 'semver-by-level',
  releaseHeading: '## {version} — {date}, {title}',
  releaseMoveLock: false,
};

/** The three cases `ci-test-three-cases.log` names, as a plan quotes them. */
const BARE_WORD = '> `src/a/parse.test.ts` > parse > reads a bare word';
const EMPTY_LINE = '> `src/a/parse.test.ts` > parse > reads an empty line as null';
const NO_ROWS = '> `src/b/render.test.ts` > render > writes nothing for no rows';

/** A failing `gates` check pointing at `run`. */
function failingGates(run: string): { readonly name: string; readonly state: string; readonly link: string } {
  return { name: 'gates', state: 'FAILURE', link: `https://github.com/open-tomato/rafa/actions/runs/${run}/job/1` };
}

/** A fixture log's text, from `./testdata/`. */
function ciLog(name: string): string {
  return readFileSync(new URL(`./testdata/${name}`, import.meta.url), 'utf8');
}

/** An assessment of `triageClass`, red, at the `Test` step. */
function assessmentOf(triageClass: TriageClass): TriageAssessment {
  return {
    triageClass,
    simple: false,
    dependencyBump: false,
    verdict: triageClass === 'green'
      ? 'green'
      : 'red',
    conflicting: false,
    files: [],
    step: triageClass === 'green'
      ? undefined
      : { name: 'Test', source: 'step-column' },
    failing: [],
    reason: `the case reads it \`${triageClass}\``,
  };
}

/** The reading `rafa pr triage` would hand the run: `triageClass`, its log read from `run`. */
function readingAt(detail: PullRequestDetail, triageClass: TriageClass, run: string | null, log = '', attempts = 0): TriageReading {
  const chosen = run === null
    ? null
    : { runId: run, checks: ['gates'], evidence: readFailedLog(log) };
  return {
    detail,
    rerun: readTriageRerun({ comment: null, head: detail.headRefOid, pr: detail, rows: [] }),
    ignored: [],
    assessment: assessmentOf(triageClass),
    logs: chosen === null
      ? null
      : { readings: [chosen], chosen, unlinked: [], problems: [] },
    workflows: null,
    conflict: null,
    prompt: null,
    write: null,
    writeProblem: null,
    attempts,
    maxAttempts: 2,
  };
}

/** A successful git result writing `stdout`. */
function gitOk(stdout: string): GitResult {
  return { ok: true, stdout, stderr: '' };
}

/** A git double: the merge base, a base holding both fixture files, and the worktree commands; each argv recorded. */
function ciGit(sent: string[]): GitRunner {
  return (args) => {
    sent.push(args.join(' '));
    if (args[0] === 'merge-base') return gitOk(`${MERGE_BASE}\n`);
    if (args[0] === 'ls-tree') return gitOk(`${args.at(-1) ?? ''}\n`);
    if (args[0] === 'worktree') return gitOk('');
    return { ok: false, stdout: '', stderr: 'git double: not answered' };
  };
}

/** A runner double answering `red` for each `<commit>:<case name>` listed and `green` otherwise; each run recorded. */
function ciRunner(red: readonly string[], runs: string[]): CaseRunner {
  return (commit: string, test: NamedTest): Promise<BaseRunAnswer> => {
    const key = `${commit}:${test.name}`;
    runs.push(key);
    return Promise.resolve(red.includes(key)
      ? { answer: 'red' }
      : { answer: 'green' });
  };
}

/** What a `ci-test` case varies. */
interface CiCase {
  /** The failing log the first assessment names, by fixture name. */
  readonly log: string;
  /** The `<commit>:<case name>` keys the runner answers red. */
  readonly red: (head: string) => readonly string[];
  /** The readings the re-assessment answers, one per attempt; green when left out. */
  readonly after?: (detail: PullRequestDetail) => readonly TriageReading[];
  /** The attempts the stored block already spent. */
  readonly attempts?: number;
  /** False for a first run whose log the fake holds none of. */
  readonly logHeld?: boolean;
  /** `--dry-run`. */
  readonly dryRun?: boolean;
}

/** What one `ci-test` run left behind. */
interface CiRan {
  readonly result: Awaited<ReturnType<typeof resolvePullRequest>>;
  readonly head: string;
  readonly plans: readonly string[];
  readonly runs: readonly string[];
  readonly git: readonly string[];
  readonly comments: number;
  readonly logsRead: readonly string[];
}

/** Every `gh run view` the fake was handed, by run id. */
function logReads(calls: readonly (readonly string[])[]): readonly string[] {
  return calls.filter((call) => call[0] === 'run' && call[1] === 'view').map((call) => call[2] ?? '');
}

/** Runs `resolvePullRequest` over a `ci-test` reading of `options.log`. */
async function resolvedCiTest(options: CiCase): Promise<CiRan> {
  const fake = createFakePrGh({ now: () => STAMP });
  fake.plant({ number: CI_NUMBER, title: 'rafa-1771: a red test', headRefName: 'feat/pr-41', checks: [failingGates(FIRST_RUN)], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' });
  if (options.logHeld ?? true) fake.plantRun(FIRST_RUN, ciLog(options.log));
  fake.plantRun(SECOND_RUN, ciLog('ci-test-one-case.log'));
  const pulls: PullRequests = createGhPullRequests({ gh: fake.run });
  const detail = await pulls.get(CI_NUMBER);
  if (detail === null) throw new Error('the fake holds no pull request 41');
  const plans: string[] = [];
  const runs: string[] = [];
  const git: string[] = [];
  const lines: string[] = [];
  const record = (message: string): void => {
    lines.push(message);
  };
  const after = options.after?.(detail) ?? [];
  let reassessed = 0;
  const run: ResolveRun = {
    pulls,
    trust: { permissions: () => Promise.reject(new Error('no lookup is spent')), trustedAuthors: TRUSTED, repo: 'open-tomato/rafa' },
    root: realpathSync(mkdtempSync(join(tempBase, 'root-'))),
    home: realpathSync(mkdtempSync(join(tempBase, 'home-'))),
    release: SETTINGS,
    number: CI_NUMBER,
    reading: readingAt(detail, 'ci-test', FIRST_RUN, ciLog(options.log), options.attempts),
    allowLocalConfig: false,
    maxAttempts: 2,
    dryRun: options.dryRun ?? false,
    budgetUsd: 0.5,
    now: () => STAMP,
    output: { info: record, warn: record, error: record, debug: record, emit: () => undefined, result: () => undefined },
    git: () => ciGit(git),
    runCase: ciRunner(options.red(detail.headRefOid), runs),
    runLoop: (loop) => {
      plans.push(readFileSync(loop.planPath, 'utf8'));
      return Promise.resolve({ ok: true, exitCode: 0, argv: ['loop', 'start'], problem: null });
    },
    reassess: () => {
      reassessed += 1;
      return Promise.resolve(after[reassessed - 1] ?? readingAt(detail, 'green', null));
    },
    clock: () => Date.parse(STAMP),
    sleep: () => Promise.resolve(),
  };
  const result = await resolvePullRequest(run);
  return {
    result,
    head: detail.headRefOid,
    plans,
    runs,
    git,
    comments: fake.pull(CI_NUMBER)?.comments.length ?? 0,
    logsRead: logReads(fake.calls()),
  };
}

/** Every case of `ci-test-three-cases.log` red at `head`. */
function allRedAt(head: string): readonly string[] {
  return [
    `${head}:parse > reads a bare word`,
    `${head}:parse > reads an empty line as null`,
    `${head}:render > writes nothing for no rows`,
  ];
}

describe('the ci-test route of resolvePullRequest', () => {
  it('runs the plan with {FAILING_CASES} naming every case when each reads reached', async () => {
    const ran = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt });

    expect(ran.result).toMatchObject({ ran: true, resolved: true, exitCode: 0, attempts: 1 });
    expect(ran.plans).toHaveLength(1);
    expect(ran.plans[0]).toContain('# Plan: Resolve CI test failure');
    expect(ran.plans[0]).toContain([BARE_WORD, EMPTY_LINE, NO_ROWS].join('\n'));
    expect(ran.plans[0]).not.toContain(NO_FAILING_CASES);
    expect(ran.runs).toEqual([
      `${ran.head}:parse > reads a bare word`,
      `${MERGE_BASE}:parse > reads a bare word`,
      `${ran.head}:parse > reads an empty line as null`,
      `${MERGE_BASE}:parse > reads an empty line as null`,
      `${ran.head}:render > writes nothing for no rows`,
      `${MERGE_BASE}:render > writes nothing for no rows`,
    ]);
  });

  it('reads the whole failing log again by the run id, not the tail the evidence holds', async () => {
    const ran = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt });

    expect(ran.logsRead[0]).toBe(FIRST_RUN);
  });

  it('names each case outside the reach with its reading and runs nothing, on exit 0', async () => {
    const ran = await resolvedCiTest({
      log: 'ci-test-three-cases.log',
      red: (head) => [
        `${head}:parse > reads a bare word`,
        `${MERGE_BASE}:parse > reads a bare word`,
        `${head}:parse > reads an empty line as null`,
      ],
    });

    expect(ran.result).toMatchObject({ ran: false, resolved: false, stop: null, exitCode: 0, attempts: 0 });
    expect(ran.result.lines).toEqual([
      '#41 is `ci-test` and 2 of its 3 failing cases are outside the change\'s reach, so --resolve ran nothing.',
      '   `src/a/parse.test.ts` > parse > reads a bare word: inherited, red at the base too',
      '   `src/b/render.test.ts` > render > writes nothing for no rows: flaky, green when run alone at the head',
    ]);
    expect(ran.result.headline).toBe(ran.result.lines[0] ?? '');
    expect(ran.plans).toEqual([]);
    expect(ran.git.filter((line) => line.startsWith('worktree'))).toEqual([]);
    expect(ran.comments).toBe(0);
  });

  it('runs nothing for a log naming no case, which shows nothing the change caused', async () => {
    const ran = await resolvedCiTest({ log: 'ci-test-no-case.log', red: allRedAt });

    expect(ran.result).toMatchObject({ ran: false, exitCode: 0 });
    expect(ran.result.lines).toEqual([
      '#41 is `ci-test` and its failing log names no case, so nothing shows the change caused the red, so --resolve ran nothing.',
    ]);
    expect(ran.runs).toEqual([]);
    expect(ran.plans).toEqual([]);
  });

  it('runs nothing when the whole failing log cannot be read, saying why', async () => {
    const ran = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt, logHeld: false });

    expect(ran.result).toMatchObject({ ran: false, exitCode: 0 });
    expect(ran.result.headline).toStartWith(`#41 is \`ci-test\` and the failing log of run ${FIRST_RUN} could not be read: `);
    expect(ran.runs).toEqual([]);
    expect(ran.plans).toEqual([]);
  });

  it('fills {FAILING_CASES} afresh for each attempt, at the head the attempt moved to', async () => {
    const ran = await resolvedCiTest({
      log: 'ci-test-three-cases.log',
      red: (head) => [...allRedAt(head), `${MOVED_HEAD}:render > writes nothing for no rows`],
      after: (detail) => [readingAt({ ...detail, headRefOid: MOVED_HEAD }, 'ci-test', SECOND_RUN, ciLog('ci-test-one-case.log'))],
    });

    expect(ran.result).toMatchObject({ ran: true, resolved: true, exitCode: 0, attempts: 2 });
    expect(ran.plans).toHaveLength(2);
    expect(ran.plans[1]).toContain(NO_ROWS);
    expect(ran.plans[1]).not.toContain(BARE_WORD);
    expect(ran.logsRead).toEqual([FIRST_RUN, SECOND_RUN]);
    expect(ran.runs.slice(-2)).toEqual([
      `${MOVED_HEAD}:render > writes nothing for no rows`,
      `${MERGE_BASE}:render > writes nothing for no rows`,
    ]);
  });

  it('stops after an attempt whose cases left the reach, naming them, on exit 3', async () => {
    const ran = await resolvedCiTest({
      log: 'ci-test-three-cases.log',
      red: allRedAt,
      after: (detail) => [readingAt({ ...detail, headRefOid: MOVED_HEAD }, 'ci-test', SECOND_RUN, ciLog('ci-test-one-case.log'))],
    });

    expect(ran.result).toMatchObject({ ran: true, resolved: false, exitCode: RESOLVE_STOP_EXIT, attempts: 1 });
    expect(ran.plans).toHaveLength(1);
    expect(ran.runs.at(-1)).toBe(`${MOVED_HEAD}:render > writes nothing for no rows`);
    expect(ran.result.lines).toContain('   `src/b/render.test.ts` > render > writes nothing for no rows: flaky, green when run alone at the head');
    expect(ran.comments).toBe(1);
    expect(ran.result.headline).toBe('⛔ rafa pr triage --resolve gave up on #41: its one failing case is outside the change\'s reach.');
  });

  it('runs no case once the cap is spent, and stops on the cap', async () => {
    const ran = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt, attempts: 2 });

    expect(ran.result).toMatchObject({ ran: false, stop: 'cap', exitCode: RESOLVE_STOP_EXIT });
    expect(ran.runs).toEqual([]);
    expect(ran.logsRead).toEqual([]);
  });
});

describe('the ci-test route under --dry-run', () => {
  it('prints the plan the first attempt would run, the very plan the real run writes, and runs nothing', async () => {
    const real = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt });
    const dry = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt, dryRun: true });

    expect(dry.result).toMatchObject({ ran: false, resolved: false, stop: null, exitCode: 0, attempts: 0 });
    expect(dry.result.headline).toStartWith('🔍 --dry-run: #41 is `ci-test`, and resolve attempt 1 of 2 would run');
    expect(dry.result.lines).toEqual([dry.result.headline, real.plans[0] ?? '']);
    expect(dry.result.lines[1]).toContain([BARE_WORD, EMPTY_LINE, NO_ROWS].join('\n'));
    expect(dry.runs).toEqual(real.runs);
  });

  it('adds no worktree, opens no loop and writes no comment, where the real run does each', async () => {
    const real = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt });
    const dry = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt, dryRun: true });

    expect(real.plans).toHaveLength(1);
    expect(real.git.some((line) => line.startsWith('worktree add'))).toBe(true);
    expect(real.comments).toBeGreaterThan(0);
    expect(dry.plans).toEqual([]);
    expect(dry.git.filter((line) => line.startsWith('worktree'))).toEqual([]);
    expect(dry.comments).toBe(0);
  });

  it('names a case outside the reach and plans nothing, as the real run does', async () => {
    const red = (head: string): readonly string[] => [...allRedAt(head), `${MERGE_BASE}:parse > reads a bare word`];
    const dry = await resolvedCiTest({ log: 'ci-test-three-cases.log', red, dryRun: true });

    expect(dry.result).toMatchObject({ ran: false, exitCode: 0 });
    expect(dry.result.lines).toEqual([
      '#41 is `ci-test` and 1 of its 3 failing cases is outside the change\'s reach, so --resolve ran nothing.',
      '   `src/a/parse.test.ts` > parse > reads a bare word: inherited, red at the base too',
    ]);
    expect(dry.result.lines.join('\n')).not.toContain('# Plan:');
  });

  it('says the cap would stop the run, on exit 0 where the real run exits 3', async () => {
    const dry = await resolvedCiTest({ log: 'ci-test-three-cases.log', red: allRedAt, attempts: 2, dryRun: true });

    expect(dry.result).toMatchObject({ ran: false, stop: null, exitCode: 0, attempts: 2 });
    expect(dry.result.lines).toEqual([
      '🔍 --dry-run: no attempt on #41 would run, 2 of 2 resolve attempts spent;'
        + ' no loop was opened, nothing was pushed and no comment was written.',
    ]);
    expect(dry.runs).toEqual([]);
    expect(dry.comments).toBe(0);
  });
});
