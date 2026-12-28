/**
 * Tests for `rafa pr wait` (`wait.ts`): the report it renders, the poll
 * behind it, the deadline `--timeout` sets, and its refusals.
 *
 * {@link renderWait} is pure and total, so every shape of the report —
 * green, red, no checks at all, a deadline that passed, one check and
 * one poll — is driven by calling it, where provoking a provider into
 * each one would measure the provider instead.
 *
 * NO CASE SLEEPS. The clock and the wait are seams
 * ({@link PrWaitSeams}), and every dispatching case runs on
 * {@link fakeClock}: a counter `clock` reads and `sleep` advances by the
 * milliseconds it was asked to wait. So a poll that takes three rounds
 * and a deadline that passes are measured in microseconds, and the
 * sleeps are a reading of their own — a `none` verdict on a head with
 * no committed time, or one past the grace, is held to ONE poll and NO
 * sleep, which is what "it answers at once rather than waiting out the
 * deadline" means, and the same pull request on a head committed a
 * second ago is held to the polls the grace asks for.
 *
 * The cases that dispatch the command run it from a project of its own beside a
 * home of its own under this file's temporary directory
 * (`tests/cli-capture.ts`), so the config read is the one the case planted and
 * no case reads the real home. None of them reaches GitHub or spawns `gh`: the
 * provider is the double (`packages/rafa/src/pr/pull-requests-double.ts`), and
 * the branch and the `origin` probe are seams.
 *
 * ## The ending is driven, never composed
 *
 * The green run ends by naming the step that follows, so every
 * dispatching case either hands the command an {@link endingProbe} —
 * one state from a literal, the readings counted — or types
 * `--no-hint`. Left to the system seams the ending would read the real
 * project: `git` and `gh` spawned in the scratch directory the case
 * planted. The probe's count is what makes the two silences readings:
 * the red and no-checks endings, and the `--no-hint` run, each count
 * ZERO readings against the green run's one.
 *
 * The ending is reached through core's service registry, which the
 * test preload fills with the root's set, so the probe cases drive the
 * real `endWithNextStep`. The cases under "the ending service" replace
 * that one key with a recording stub, and put the set back after each
 * case, to read the call itself and the refusal with nothing registered.
 *
 * Three controls carry readings that would otherwise pass while wrong:
 * the provider factory records whether it was reached, so "a refused
 * line makes no provider" is measured; the double's call log is asserted
 * member by member, so "it writes nothing" is a reading rather than a
 * sentence — the double refuses every member a case did not name and
 * records the refusal, so a `comment` or a `merge` would show; and the
 * `<n>` case asserts the log holds NO `findOpen`, so "the number on the
 * line is used instead of the branch" is measured too.
 *
 * The same log holds the two `get` reads apart: one ahead of the poll,
 * for the head's committed time, on every run; and one at a `none`
 * ending alone, for whether the head conflicts. The conflict line is
 * asserted PRESENT on a detail reading `conflicting` and ABSENT on each
 * of the other two readings, so neither assertion can pass on a report
 * that always or never prints it; and one case plants a first detail
 * that does not conflict and a second that does, so the line is shown
 * to come from the read at the ending.
 */
import type { CapturedRun, PlantedProject } from '../../../cli-capture.js';
import type { RafaCommand, RafaContext } from '@open-tomato/rafa/core/command';
import type { EndingSeams, RafaServices } from '@open-tomato/rafa/core/services';
import type { CliEvent, Message } from '@open-tomato/rafa/ports';
import type { PrWaitReading, PrWaitSeams } from '@open-tomato/rafa-pr/commands/pr/wait';
import type {
  CheckRow,
  ChecksReading,
  PullRequestDetail,
  PullRequests,
  PullRequestSummary,
} from '@open-tomato/rafa-pr/pr/index';
import type { NextState } from '@open-tomato/rafa-run/next/state';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { CommandExit, DEFAULT_CI_TIMEOUT_MIN } from '@open-tomato/rafa/core/command';
import { activeServices, registerServices, restoreServices } from '@open-tomato/rafa/core/services';
import { CI_POLL_INTERVAL_MS } from '@open-tomato/rafa/pr/ci-poll';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { PR_USAGE } from '@open-tomato/rafa-pr/commands/pr/pr-context';
import {
  createPrWaitCommand,
  readTimeoutMinutes,
  renderWait,
  WAIT_EXIT_CODES,
} from '@open-tomato/rafa-pr/commands/pr/wait';
import { FIRST_CHECK_GRACE_MS, PR_NEEDS_GH } from '@open-tomato/rafa-pr/pr/index';

import { dispatchInProject, eventsOf, plantProject } from '../../../cli-capture.js';
import { ENDING_GREEN, ENDING_LINE, ENDING_QUESTION, endingProbe } from '../../../ending-probe.js';

/** A temporary directory of this file's own. */
const tempBase = realpathSync(mkdtempSync(join(tmpdir(), 'rafa-pr-wait-')));

afterAll(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

/** The subject the command routes under. */
const SUBJECTS = [{ name: 'pr', summary: 'pull requests' }];

/** The usage line every refusal of this action names. */
const USAGE = PR_USAGE.wait;

/** What a refused `--timeout` says one takes. */
const EXPECTED = 'a duration of whole seconds, minutes or hours above zero, such as 90s, 20m or 1h,'
  + ' or a whole number of minutes from 1';

/** The sentence only a `--timeout` with no value is refused with. */
const FLAG_ORDER = 'type the pull request number before the flags';

/** A config naming the GitHub CLI. */
const GH_CONFIG = 'pr:\n  provider: gh\n';

/** A config naming no pull request provider at all. */
const NONE_CONFIG = 'pr:\n  provider: none\n';

/** An `origin` on github.com, in the spelling git writes for an SSH remote. */
const GITHUB_ORIGIN = 'git@github.com:open-tomato/rafa.git';

/** The branch every case's seam answers. */
const BRANCH = 'feat/rafa-63-one-command-next-step';

/** The link the planted check row carries. */
const RUN_URL = 'https://github.com/open-tomato/rafa/runs/1';

/** One check row, filled from `over`. */
function row(over: Partial<CheckRow> = {}): CheckRow {
  return { name: 'gates', state: 'SUCCESS', link: RUN_URL, outcome: 'pass', ...over };
}

/** A green reading, which a case narrows from. */
function reading(over: Partial<PrWaitReading> = {}): PrWaitReading {
  return {
    number: 41,
    verdict: 'green',
    rows: [row(), row({ name: 'types', state: 'SUCCESS', link: '' })],
    elapsedMs: 20_000,
    polls: 2,
    timeoutMs: 20 * 60_000,
    conflicting: false,
    ...over,
  };
}

/** The lines of a rendered report. */
function linesOf(text: string): readonly string[] {
  return text.split('\n');
}

/** A summary as `findOpen` answers one for the branch. */
function summary(): PullRequestSummary {
  return {
    number: 41,
    title: 'rafa-63: one command, the next step',
    url: 'https://github.com/open-tomato/rafa/pull/41',
    state: 'open',
    headRefName: BRANCH,
    baseRefName: 'main',
    author: { login: 'octo', isBot: false },
    isCrossRepository: false,
    updatedAt: '2026-09-21T11:00:00Z',
  };
}

/**
 * The pull request as `get` answers it: no committed time for its head,
 * so no grace, and a head that merges, unless `over` says otherwise.
 */
function detail(over: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    ...summary(),
    body: '',
    headRefOid: '5f2c1d9a7b3e4c6d8f0a1b2c3d4e5f6a7b8c9d0e',
    headCommittedAt: null,
    mergeable: 'mergeable',
    mergeStateStatus: 'CLEAN',
    labels: [],
    closes: [],
    ...over,
  };
}

/** The instant the grace cases start their clock at: 2026-10-12T12:00:00Z. */
const NOON = Date.UTC(2026, 9, 12, 12);

/** The ISO 8601 instant `ms` milliseconds before {@link NOON}, as a provider writes a committed date. */
function committed(msBeforeNoon: number): string {
  return new Date(NOON - msBeforeNoon).toISOString();
}

/**
 * The state whose step is `rafa loop start`, a step running Claude
 * sessions, which a green wait's ending never offers (open-tomato/rafa#1566).
 */
const LOOP_START: NextState = Object.freeze({
  id: 'plan-unstarted',
  action: 'start',
  reading: '`rafa-63` is planned, with no run and no branch',
  proposal: 'start the loop on `rafa-63`, creating its branch',
  pullRequest: null,
  issue: null,
  planStub: 'rafa-63',
  planPath: '/plans/rafa-63.md',
  problems: [],
});

/** The line a `none` ending prints under the rows when the head conflicts. */
const CONFLICT_LINE = '#41 does not merge cleanly, so no run is scheduled for it;'
  + ' run rafa pr show 41 to see its merge state.';

/** The line a `none` ending prints under the rows when it does not. */
const ASK_AGAIN_LINE = 'No check has registered on #41; run rafa pr wait 41 to ask again,'
  + ' or rafa pr show 41 to see the pull request.';

/** A checks reading over `rows`, with the verdict a case wants read. */
function checksOf(rows: readonly CheckRow[], verdict: ChecksReading['verdict']): ChecksReading {
  return { rows, verdict };
}

/** A clock a case advances by sleeping, so no case waits on a real timer. */
interface FakeClock {
  /** The clock the poll measures with. */
  readonly clock: () => number;
  /** The wait between polls, which advances the clock. */
  readonly sleep: (ms: number) => Promise<void>;
  /** Every wait asked for, in order. */
  readonly sleeps: () => readonly number[];
}

/** A clock starting at `start`, zero when left out, that only the sleeps move. */
function fakeClock(start = 0): FakeClock {
  let ms = start;
  let waits: readonly number[] = [];
  return {
    clock: () => ms,
    sleep: (asked: number) => {
      waits = [...waits, asked];
      ms += asked;
      return Promise.resolve();
    },
    sleeps: () => [...waits],
  };
}

/** The provider a case runs on, and what it recorded. */
interface CaseProvider {
  readonly pulls: PullRequests;
  /** Each call, spelled one line each: `checks 41`. */
  readonly sent: () => readonly string[];
}

/** What a case plants beyond the polls. */
interface Planted {
  /** What `findOpen` answers. The open pull request of the branch when left out. */
  readonly found?: PullRequestSummary | null;
  /** What `get` answers, one per read and the last one again after that. {@link detail} when left out. */
  readonly details?: readonly (PullRequestDetail | null)[];
}

/**
 * A provider answering `findOpen`, `get` and `checks`, one reading per
 * poll, refusing every other member.
 */
function pollingPulls(polls: readonly ChecksReading[], planted: Planted = {}): CaseProvider {
  let asked = 0;
  let read = 0;
  const found = planted.found === undefined
    ? summary()
    : planted.found;
  const details = planted.details ?? [detail()];
  const double = createPullRequestsDouble({
    findOpen: () => Promise.resolve(found),
    get: () => {
      const answer = details[Math.min(read, details.length - 1)];
      read += 1;
      return answer === undefined
        ? Promise.reject(new Error('the case planted no detail'))
        : Promise.resolve(answer);
    },
    checks: () => {
      const answer = polls[Math.min(asked, polls.length - 1)];
      asked += 1;
      return answer === undefined
        ? Promise.reject(new Error('the case planted no poll'))
        : Promise.resolve(answer);
    },
  });
  return { pulls: double.pulls, sent: double.sent };
}

/** The seams a case hands the command, with what the provider control recorded. */
interface CaseSeams {
  readonly seams: PrWaitSeams;
  /** Each root a provider was made for, in order. */
  readonly made: () => readonly string[];
}

/** Seams over `pulls` and `clock`, recording every root a provider was made for. */
function caseSeams(pulls: PullRequests, clock: FakeClock, branch: string = BRANCH): CaseSeams {
  const roots: string[] = [];
  return {
    seams: {
      pullRequests: (root) => {
        roots.push(root);
        return pulls;
      },
      readBranch: () => branch,
      readRemote: () => GITHUB_ORIGIN,
      clock: clock.clock,
      sleep: clock.sleep,
    },
    made: () => [...roots],
  };
}

/** A project of this case's own, holding `config`. */
function freshProject(config: string = GH_CONFIG): PlantedProject {
  return plantProject(mkdtempSync(join(tempBase, 'case-')), config);
}

/** What one run left: what it wrote, and its events when it wrote NDJSON. */
interface Ran {
  readonly run: CapturedRun;
  readonly events: readonly CliEvent[];
}

/**
 * Typed by every case driving no ending of its own, so that no case
 * composes the real sources and spawns `git` and `gh` in the scratch
 * project it planted. A case that hands the command `ending` seams
 * leaves it off and drives the ending through them.
 */
const NO_HINT = '--no-hint';

/** Dispatches `rafa pr wait` over `seams` from `project`, with `words` after the action. */
async function ran(seams: PrWaitSeams, project: PlantedProject, words: readonly string[] = []): Promise<Ran> {
  const command: RafaCommand = createPrWaitCommand(seams);
  const line = seams.ending === undefined
    ? [...words, NO_HINT]
    : words;
  const run = await dispatchInProject(['pr', 'wait', ...line], SUBJECTS, [command], project);
  return {
    run,
    events: words.includes('--output=json')
      ? eventsOf(run.stdout)
      : [],
  };
}

/** The data of the terminal result event. */
function dataOf(events: readonly CliEvent[]): unknown {
  return (events.at(-1) as { data?: unknown }).data;
}

describe('the report', () => {
  it('names the verdict, the checks, the polls and the time, then every check', () => {
    expect(linesOf(renderWait(reading()))).toEqual([
      'checks green on #41 — 2 checks — 2 polls in 20s',
      `   pass    gates — SUCCESS (${RUN_URL})`,
      '   pass    types — SUCCESS',
    ]);
  });

  it('counts one check and one poll in the singular', () => {
    const once = reading({ rows: [row()], polls: 1, elapsedMs: 0 });

    expect(linesOf(renderWait(once))[0]).toBe('checks green on #41 — 1 check — 1 poll in 0s');
  });

  it('names the failing checks and points at pr triage when the verdict is red', () => {
    const red = reading({
      verdict: 'red',
      rows: [row({ state: 'FAILURE', outcome: 'fail' }), row({ name: 'types', outcome: 'pass', link: '' })],
    });
    const lines = linesOf(renderWait(red));

    expect(lines[0]).toBe('checks red on #41 — 2 checks — 2 polls in 20s');
    expect(lines.at(-1)).toBe('Failing: gates — run rafa pr triage 41 to assess it.');
  });

  it('words a pull request with no checks as no check registered yet, and names how to ask again', () => {
    const none = reading({ verdict: 'none', rows: [], polls: 1, elapsedMs: 0 });

    expect(linesOf(renderWait(none))).toEqual([
      'checks none on #41 — no check registered yet — 1 poll in 0s',
      '   (no checks reported)',
      ASK_AGAIN_LINE,
    ]);
    expect(renderWait(none)).not.toContain('merge cleanly');
    expect(renderWait(none)).not.toContain('nothing reported');
  });

  it('says a pull request with no checks does not merge cleanly only when it conflicts', () => {
    const conflicting = reading({ verdict: 'none', rows: [], polls: 1, elapsedMs: 0, conflicting: true });

    expect(linesOf(renderWait(conflicting))).toEqual([
      'checks none on #41 — no check registered yet — 1 poll in 0s',
      '   (no checks reported)',
      CONFLICT_LINE,
    ]);
    expect(CONFLICT_LINE).toContain('merge cleanly');
    expect(ASK_AGAIN_LINE).not.toContain('merge cleanly');
  });

  it('calls a deadline that passed with no check at all checks that have not started', () => {
    const late = reading({ verdict: 'timeout', rows: [], polls: 3, elapsedMs: 40_000, timeoutMs: 60_000 });
    const lines = linesOf(renderWait(late));

    expect(lines[0]).toBe('checks not started on #41 — no check registered yet — 3 polls in 40s');
    expect(lines.at(-1)).toBe('Waited the 1 min this run was given; run rafa pr wait 41 again to keep waiting.');
  });

  it('calls a deadline that passed checks still running, and names the minutes it waited', () => {
    const late = reading({
      verdict: 'timeout',
      rows: [row({ name: 'e2e', state: 'IN_PROGRESS', outcome: 'pending', link: '' })],
      polls: 3,
      elapsedMs: 40_000,
      timeoutMs: 60_000,
    });
    const lines = linesOf(renderWait(late));

    expect(lines[0]).toBe('checks still running on #41 — 1 check — 3 polls in 40s');
    expect(lines.at(-1)).toBe('Waited the 1 min this run was given; run rafa pr wait 41 again to keep waiting.');
  });
});

describe('the exit code each verdict carries', () => {
  it('exits 0 green, 1 red and on no checks at all, and 3 on checks that have not settled', () => {
    expect(WAIT_EXIT_CODES).toEqual({ green: 0, red: 1, none: 1, pending: 3, timeout: 3 });
    expect(Object.isFrozen(WAIT_EXIT_CODES)).toBe(true);
  });
});

describe('the deadline the line asks for', () => {
  it('waits the loop own CI deadline when no timeout is typed', () => {
    expect(readTimeoutMinutes({}, USAGE)).toBe(DEFAULT_CI_TIMEOUT_MIN);
    expect(DEFAULT_CI_TIMEOUT_MIN).toBe(20);
  });

  it('reads a duration, and a plain whole number as minutes', () => {
    const read = ['40m', '40', '1h', '90s', '1s']
      .map((timeout) => readTimeoutMinutes({ timeout }, USAGE));

    expect(read).toEqual([40, 40, 60, 1.5, 1 / 60]);
  });

  it.each(['soon', '0', '0m', '1.5', '-5', '1e2', '40 m', '', '9'.repeat(16)])(
    'refuses %p naming it, without the order of the flags',
    (timeout) => {
      expect(() => readTimeoutMinutes({ timeout }, USAGE)).toThrow(
        new CommandExit(1, `❌ "${timeout}" is no timeout, which is ${EXPECTED}\nUsage: ${USAGE}`),
      );
    },
  );

  it('refuses a --timeout with no value naming the order that works', () => {
    expect(() => readTimeoutMinutes({ timeout: true }, USAGE)).toThrow(
      new CommandExit(1, `❌ --timeout with no value is no timeout, which is ${EXPECTED}; ${FLAG_ORDER}\nUsage: ${USAGE}`),
    );
  });
});

describe('the poll, over an injected clock', () => {
  it('waits out a pending poll, reports green, exits 0 and writes nothing to the provider', async () => {
    const clock = fakeClock();
    const pending = checksOf([row({ name: 'e2e', state: 'IN_PROGRESS', outcome: 'pending', link: '' })], 'pending');
    const green = checksOf([row()], 'green');
    const provider = pollingPulls([pending, green]);
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject());

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run.stdout.trimEnd())).toEqual([
      'Waiting for the checks of #41, up to 20 min.',
      '   [0s] pending — 1 check(s)',
      '   [20s] green — 1 check(s)',
      'checks green on #41 — 1 check — 2 polls in 20s',
      `   pass    gates — SUCCESS (${RUN_URL})`,
    ]);
    expect(clock.sleeps()).toEqual([CI_POLL_INTERVAL_MS]);
    expect(provider.sent()).toEqual([`findOpen ${BRANCH}`, 'get 41', 'checks 41', 'checks 41']);
  });

  it('answers a pull request with no checks at once when its head carries no time, sleeping never', async () => {
    const clock = fakeClock();
    const provider = pollingPulls([checksOf([], 'none')]);
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject());

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('checks none on #41 — no check registered yet — 1 poll in 0s');
    expect(run.stderr).toContain(ASK_AGAIN_LINE);
    expect(run.stderr).not.toContain('merge cleanly');
    expect(clock.sleeps()).toEqual([]);
    expect(provider.sent()).toEqual([`findOpen ${BRANCH}`, 'get 41', 'checks 41', 'get 41']);
  });

  it('answers at once for a head committed the whole grace ago', async () => {
    const clock = fakeClock(NOON);
    const provider = pollingPulls(
      [checksOf([], 'none')],
      { details: [detail({ headCommittedAt: committed(FIRST_CHECK_GRACE_MS) })] },
    );
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject());

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('checks none on #41 — no check registered yet — 1 poll in 0s');
    expect(clock.sleeps()).toEqual([]);
  });

  it('polls a head committed a second ago until its first check registers, then reports green', async () => {
    const clock = fakeClock(NOON);
    const provider = pollingPulls(
      [checksOf([], 'none'), checksOf([], 'none'), checksOf([row()], 'green')],
      { details: [detail({ headCommittedAt: committed(1_000) })] },
    );
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject());

    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(linesOf(run.stdout.trimEnd())).toEqual([
      'Waiting for the checks of #41, up to 20 min.',
      '   [0s] pending — 0 check(s)',
      '   [20s] pending — 0 check(s)',
      '   [40s] green — 1 check(s)',
      'checks green on #41 — 1 check — 3 polls in 40s',
      `   pass    gates — SUCCESS (${RUN_URL})`,
    ]);
    expect(clock.sleeps()).toEqual([CI_POLL_INTERVAL_MS, CI_POLL_INTERVAL_MS]);
    expect(provider.sent()).toEqual([`findOpen ${BRANCH}`, 'get 41', 'checks 41', 'checks 41', 'checks 41']);
  });

  it('waits out the grace on a young head that never gets a check, then exits 1 with no conflict line', async () => {
    const clock = fakeClock(NOON);
    const provider = pollingPulls(
      [checksOf([], 'none')],
      { details: [detail({ headCommittedAt: committed(1_000), mergeable: 'unknown' })] },
    );
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('checks none on #41 — no check registered yet — 7 polls in 120s');
    expect(run.stderr).toContain(ASK_AGAIN_LINE);
    expect(run.stderr).not.toContain('merge cleanly');
    expect(clock.sleeps()).toEqual(Array.from({ length: 6 }, () => CI_POLL_INTERVAL_MS));
  });

  it('prints the does-not-merge-cleanly line when the detail read at the ending says conflicting', async () => {
    const clock = fakeClock();
    const provider = pollingPulls(
      [checksOf([], 'none')],
      { details: [detail({ mergeable: 'unknown' }), detail({ mergeable: 'conflicting', mergeStateStatus: 'DIRTY' })] },
    );
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(CONFLICT_LINE);
    expect(run.stderr).not.toContain(ASK_AGAIN_LINE);
    expect(provider.sent()).toEqual(['get 41', 'checks 41', 'get 41']);
  });

  it.each(['mergeable', 'unknown'] as const)(
    'prints no does-not-merge-cleanly line for a detail reading %s',
    async (mergeable) => {
      const provider = pollingPulls([checksOf([], 'none')], { details: [detail({ mergeable })] });
      const { run } = await ran(caseSeams(provider.pulls, fakeClock()).seams, freshProject(), ['41']);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(ASK_AGAIN_LINE);
      expect(run.stderr).not.toContain('merge cleanly');
    },
  );

  it('reads the detail once more only at a none ending, never on a red or a green one', async () => {
    const red = pollingPulls([checksOf([row({ state: 'FAILURE', outcome: 'fail' })], 'red')]);
    const green = pollingPulls([checksOf([row()], 'green')]);

    await ran(caseSeams(red.pulls, fakeClock()).seams, freshProject(), ['41']);
    await ran(caseSeams(green.pulls, fakeClock()).seams, freshProject(), ['41']);

    expect([red.sent(), green.sent()]).toEqual([['get 41', 'checks 41'], ['get 41', 'checks 41']]);
  });

  it('waits with no grace on a number the provider holds no pull request under, leaving the refusal to the checks read', async () => {
    const provider = pollingPulls([checksOf([], 'none')], { details: [null] });
    const { run } = await ran(caseSeams(provider.pulls, fakeClock(NOON)).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('checks none on #41 — no check registered yet — 1 poll in 0s');
    expect(run.stderr).not.toContain('merge cleanly');
  });

  it('reads a committed date that is no time as no head time', async () => {
    const clock = fakeClock(NOON);
    const provider = pollingPulls([checksOf([], 'none')], { details: [detail({ headCommittedAt: 'yesterday' })] });
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(clock.sleeps()).toEqual([]);
  });

  it('reports a red pull request on stderr and exits 1, having asked once', async () => {
    const clock = fakeClock();
    const red = checksOf([row({ state: 'FAILURE', outcome: 'fail' })], 'red');
    const provider = pollingPulls([red]);
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('checks red on #41 — 1 check — 1 poll in 0s');
    expect(run.stderr).toContain('Failing: gates — run rafa pr triage 41 to assess it.');
    expect(run.stdout).not.toContain('checks red');
    expect(provider.sent()).toEqual(['get 41', 'checks 41']);
  });

  it('gives up at the deadline the line asked for, exits 3, and says how long it waited', async () => {
    const clock = fakeClock();
    const pending = checksOf([row({ name: 'e2e', state: 'IN_PROGRESS', outcome: 'pending', link: '' })], 'pending');
    const provider = pollingPulls([pending]);
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41', '--timeout=1']);

    expect(run.exitCode).toBe(3);
    expect(run.stdout).toContain('Waiting for the checks of #41, up to 1 min.');
    expect(run.stderr).toContain('checks still running on #41 — 1 check — 3 polls in 40s');
    expect(run.stderr).toContain('Waited the 1 min this run was given; run rafa pr wait 41 again to keep waiting.');
    expect(clock.sleeps()).toEqual([CI_POLL_INTERVAL_MS, CI_POLL_INTERVAL_MS]);
  });

  it.each([['40m', '40 min'], ['40', '40 min'], ['90s', '90s']])('waits up to %s as %s', async (timeout, spelled) => {
    const provider = pollingPulls([checksOf([row()], 'green')]);
    const { run } = await ran(caseSeams(provider.pulls, fakeClock()).seams, freshProject(), ['41', `--timeout=${timeout}`]);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain(`Waiting for the checks of #41, up to ${spelled}.`);
  });

  it('exits 3 at a deadline shorter than a minute, naming it in seconds', async () => {
    const pending = checksOf([row({ name: 'e2e', state: 'IN_PROGRESS', outcome: 'pending', link: '' })], 'pending');
    const { run } = await ran(
      caseSeams(pollingPulls([pending]).pulls, fakeClock()).seams,
      freshProject(),
      ['41', '--timeout=20s'],
    );

    expect(run.exitCode).toBe(3);
    expect(run.stderr).toContain('Waited the 20s this run was given; run rafa pr wait 41 again to keep waiting.');
  });

  it('gives the verdict, the checks, the polls and the text as the json result', async () => {
    const clock = fakeClock();
    const provider = pollingPulls([checksOf([row()], 'green')]);
    const { run, events } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41', '--output=json']);

    expect(run.exitCode).toBe(0);
    expect(dataOf(events)).toMatchObject({
      number: 41,
      verdict: 'green',
      rows: [{ name: 'gates', state: 'SUCCESS', outcome: 'pass' }],
      elapsedMs: 0,
      polls: 1,
      timeoutMs: DEFAULT_CI_TIMEOUT_MIN * 60_000,
      conflicting: false,
      exitCode: 0,
    });
    expect((dataOf(events) as { text: string }).text).toContain('checks green on #41');
  });

  it('carries the report as the terminal error in json mode, where the dispatcher drops the payload', async () => {
    const clock = fakeClock();
    const provider = pollingPulls([checksOf([row({ state: 'FAILURE', outcome: 'fail' })], 'red')]);
    const { run, events } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['41', '--output=json']);
    const ending = events.at(-1) as { ok?: boolean; data?: unknown; error?: { message?: string } };

    expect(run.exitCode).toBe(1);
    expect([ending.ok, ending.data]).toEqual([false, undefined]);
    expect(ending.error?.message).toContain('checks red on #41 — 1 check — 1 poll in 0s');
  });
});

describe('the refusals', () => {
  it('refuses a word that is no pull request number, naming the usage, and makes no provider', async () => {
    const seams = caseSeams(pollingPulls([checksOf([], 'none')]).pulls, fakeClock());
    const { run } = await ran(seams.seams, freshProject(), ['forty-one']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`❌ "forty-one" is no pull request number, which is a whole number from 1\nUsage: ${USAGE}`);
    expect(run.stdout).toBe('');
    expect(seams.made()).toEqual([]);
  });

  it.each([[['--timeout=soon'], '"soon"', false], [['--timeout', 'forty'], '"forty"', false], [['41', '--timeout'], '--timeout with no value', true]])(
    'refuses %j before it makes a provider, naming the flag order only with no value',
    async (line, named, ordered) => {
      const seams = caseSeams(pollingPulls([checksOf([], 'none')]).pulls, fakeClock());
      const { run } = await ran(seams.seams, freshProject(), line);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(`❌ ${named} is no timeout, which is ${EXPECTED}`);
      expect(run.stderr.includes(FLAG_ORDER)).toBe(ordered);
      expect(seams.made()).toEqual([]);
    },
  );

  it('reads a bare --timeout as swallowing the number, which nothing can tell from minutes', async () => {
    const clock = fakeClock();
    const provider = pollingPulls([checksOf([row()], 'green')]);
    const { run } = await ran(caseSeams(provider.pulls, clock).seams, freshProject(), ['--timeout', '7']);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('Waiting for the checks of #41, up to 7 min.');
    expect(provider.sent()).toEqual([`findOpen ${BRANCH}`, 'get 41', 'checks 41']);
  });

  it('refuses a project whose provider is not gh with exit code 2 and the shared message', async () => {
    const seams = caseSeams(pollingPulls([checksOf([], 'none')]).pulls, fakeClock());
    const { run } = await ran(seams.seams, freshProject(NONE_CONFIG));

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(PR_NEEDS_GH);
    expect(seams.made()).toEqual([]);
  });

  it('refuses a branch with no open pull request, naming the branch and pointing at pr list', async () => {
    const provider = pollingPulls([checksOf([], 'none')], { found: null });
    const { run } = await ran(caseSeams(provider.pulls, fakeClock()).seams, freshProject());

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`No open pull request for the branch "${BRANCH}"`);
    expect(run.stderr).toContain('Run rafa pr list to see the open pull requests.');
    expect(provider.sent()).toEqual([`findOpen ${BRANCH}`]);
  });

  it('refuses with what the provider said when the checks could not be read', async () => {
    const double = createPullRequestsDouble({
      get: () => Promise.resolve(detail()),
      checks: () => Promise.reject(new Error('gh pull requests: gh pr checks 41 failed: could not connect')),
    });
    const { run } = await ran(caseSeams(double.pulls, fakeClock()).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(
      '❌ Could not read the checks of pull request #41:'
        + ' gh pull requests: gh pr checks 41 failed: could not connect',
    );
  });

  it('refuses with what the provider said when the pull request could not be read, asking for no check', async () => {
    const double = createPullRequestsDouble({
      get: () => Promise.reject(new Error('gh pull requests: gh pr view 41 failed: could not connect')),
    });
    const { run } = await ran(caseSeams(double.pulls, fakeClock()).seams, freshProject(), ['41']);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(
      '❌ Could not read pull request #41: gh pull requests: gh pr view 41 failed: could not connect',
    );
    expect(double.sent()).toEqual(['get 41']);
  });
});

describe('the ending it names the next step with', () => {
  it('ends a green wait by printing the step that follows, after the report', async () => {
    const clock = fakeClock();
    const provider = pollingPulls([checksOf([row()], 'green')]);
    const probe = endingProbe();
    const { run } = await ran({ ...caseSeams(provider.pulls, clock).seams, ending: probe.seams }, freshProject(), ['41']);

    expect(run.exitCode).toBe(0);
    expect(linesOf(run.stdout.trimEnd()).at(-1)).toBe(ENDING_LINE);
    expect([probe.reads(), probe.asked()]).toEqual([1, []]);
  });

  it('puts the question where there is a terminal, printing no line', async () => {
    const clock = fakeClock();
    const provider = pollingPulls([checksOf([row()], 'green')]);
    const probe = endingProbe({ terminal: true });
    const { run } = await ran({ ...caseSeams(provider.pulls, clock).seams, ending: probe.seams }, freshProject(), ['41']);

    expect(probe.asked()).toEqual([ENDING_QUESTION]);
    expect(run.stdout).not.toContain(ENDING_LINE);
  });

  it('offers the merge where the next step is the merge, asking its question once over one reading', async () => {
    const probe = endingProbe({ terminal: true, state: ENDING_GREEN });
    const { run } = await ran(
      { ...caseSeams(pollingPulls([checksOf([row()], 'green')]).pulls, fakeClock()).seams, ending: probe.seams },
      freshProject(),
      ['41'],
    );

    expect(run.exitCode).toBe(0);
    expect([probe.reads(), probe.asked()]).toEqual([1, [ENDING_QUESTION]]);
  });

  it('asks nothing and prints nothing where the next step is loop start, which the merge is asked for', async () => {
    const loop = endingProbe({ terminal: true, state: LOOP_START });
    const printed = endingProbe({ state: LOOP_START });
    const merge = endingProbe({ terminal: true, state: ENDING_GREEN });
    const green = (): PrWaitSeams => caseSeams(pollingPulls([checksOf([row()], 'green')]).pulls, fakeClock()).seams;

    const asked = await ran({ ...green(), ending: loop.seams }, freshProject(), ['41']);
    const unasked = await ran({ ...green(), ending: printed.seams }, freshProject(), ['41']);
    await ran({ ...green(), ending: merge.seams }, freshProject(), ['41']);

    expect([asked.run.exitCode, unasked.run.exitCode]).toEqual([0, 0]);
    expect([loop.reads(), loop.asked()]).toEqual([1, []]);
    expect([printed.reads(), unasked.run.stdout.includes('↳ next: ')]).toEqual([1, false]);
    expect(`${asked.run.stdout}${asked.run.stderr}`.toLowerCase()).not.toContain('start the loop');
    expect(merge.asked()).toEqual([ENDING_QUESTION]);
  });

  it('reads nothing at all on the four endings that carry their own report', async () => {
    const clock = fakeClock();
    const red = pollingPulls([checksOf([row({ state: 'FAILURE', outcome: 'fail' })], 'red')]);
    const none = pollingPulls([checksOf([], 'none')]);
    const refused = endingProbe();
    const unreported = endingProbe();

    const { run: redRun } = await ran({ ...caseSeams(red.pulls, clock).seams, ending: refused.seams }, freshProject(), ['41']);
    const { run: noneRun } = await ran({ ...caseSeams(none.pulls, fakeClock()).seams, ending: unreported.seams }, freshProject(), ['41']);

    expect([redRun.exitCode, noneRun.exitCode]).toEqual([1, 1]);
    expect([refused.reads(), unreported.reads()]).toEqual([0, 0]);
    expect([redRun.stdout, noneRun.stdout].join('')).not.toContain('↳ next: ');
  });

  it('reads nothing and prints nothing under --no-hint, which the green run does both of', async () => {
    const off = endingProbe();
    const on = endingProbe();
    const quiet = await ran(
      { ...caseSeams(pollingPulls([checksOf([row()], 'green')]).pulls, fakeClock()).seams, ending: off.seams },
      freshProject(),
      ['41', NO_HINT],
    );
    const loud = await ran(
      { ...caseSeams(pollingPulls([checksOf([row()], 'green')]).pulls, fakeClock()).seams, ending: on.seams },
      freshProject(),
      ['41'],
    );

    expect([off.reads(), quiet.run.stdout.includes('↳ next: ')]).toEqual([0, false]);
    expect([on.reads(), loud.run.stdout.includes(ENDING_LINE)]).toEqual([1, true]);
  });
});

describe('the ending service', () => {
  /** The line the stub prints through the context it was handed. */
  const STUB_LINE = 'the stubbed ending ran';

  /** What the stub was called with, one entry per call. */
  interface EndingCall {
    readonly context: RafaContext;
    readonly seams: EndingSeams | undefined;
  }

  /** The set the stubbed setup replaced, put back after each case; undefined when none was set up. */
  let replaced: RafaServices | null | undefined;

  afterEach(() => {
    if (replaced !== undefined) restoreServices(replaced);
    replaced = undefined;
  });

  /**
   * Registers a recording `endWithNextStep` over the active set, as
   * board's `stubEnding` does, answering an ending over `state`: the
   * merge unless the case names another step.
   */
  function stubEnding(state: NextState = ENDING_GREEN): readonly EndingCall[] {
    const calls: EndingCall[] = [];
    const stub: RafaServices['endWithNextStep'] = (context, seams) => {
      calls.push({ context, seams });
      context.output.info(STUB_LINE);
      return Promise.resolve({ hint: { kind: 'command', state }, asked: false, ran: false });
    };
    replaced = registerServices({ ...activeServices(), endWithNextStep: stub });
    return calls;
  }

  /** Dispatches a wait over one poll reading `verdict`, handing it `ending`. */
  function waited(verdict: 'green' | 'red', ending: EndingSeams): Promise<Ran> {
    const rows = verdict === 'green'
      ? [row()]
      : [row({ state: 'FAILURE', outcome: 'fail' })];
    const provider = pollingPulls([checksOf(rows, verdict)]);
    return ran({ ...caseSeams(provider.pulls, fakeClock()).seams, ending }, freshProject(), ['41']);
  }

  it('reads the step silently with no terminal, then ends over that state with the run\'s own output for a merge', async () => {
    const stubCalls = stubEnding();
    const isTerminal = (): boolean => true;
    const ending: EndingSeams = { isTerminal };

    const { run } = await waited('green', ending);
    const [reading, merging] = stubCalls;
    const handed = merging?.seams as (EndingSeams & { readonly readState?: () => Promise<unknown> }) | undefined;

    expect(run.exitCode).toBe(0);
    expect(stubCalls).toHaveLength(2);
    expect([reading?.seams?.isTerminal?.(), handed?.isTerminal]).toEqual([false, isTerminal]);
    expect(await handed?.readState?.()).toBe(ENDING_GREEN);
    expect(stubCalls.map((call) => call.context.argv.includes('41'))).toEqual([true, true]);
    expect(linesOf(run.stdout).filter((line) => line === STUB_LINE)).toHaveLength(1);
  });

  it('calls the registered ending once, silently, where the step is loop start, which a merge calls twice', async () => {
    const loopCalls = stubEnding(LOOP_START);
    const loop = await waited('green', {});
    restoreServices(replaced ?? null);
    const mergeCalls = stubEnding();
    const merge = await waited('green', {});

    expect([loop.run.exitCode, merge.run.exitCode]).toEqual([0, 0]);
    expect([loopCalls.length, mergeCalls.length]).toEqual([1, 2]);
    expect([loop.run.stdout.includes(STUB_LINE), merge.run.stdout.includes(STUB_LINE)]).toEqual([false, true]);
  });

  /** A typed message, as an ending could say one while it reads the step. */
  const SAID: Message = { name: 'ending.read', data: { number: 41 }, summary: 'a typed message' };

  /** {@link SAID} as a milestone. */
  const SAID_EVENT: Message = { ...SAID, event: true };

  it.each([
    ['a plain message', SAID],
    ['a message marked event', SAID_EVENT],
  ])('hands the reading an output with a say of its own, which writes nothing for %s', async (_name, message) => {
    const says: boolean[] = [];
    const stub: RafaServices['endWithNextStep'] = (context) => {
      says.push(context.output.say !== undefined);
      context.output.say?.(message);
      return Promise.resolve({ hint: { kind: 'command', state: LOOP_START }, asked: false, ran: false });
    };
    replaced = registerServices({ ...activeServices(), endWithNextStep: stub });

    const { run } = await waited('green', {});

    expect(says).toEqual([true]);
    expect([run.exitCode, run.stderr]).toEqual([0, '']);
    expect(run.stdout).toBe([
      'Waiting for the checks of #41, up to 20 min.',
      '   [0s] green — 1 check(s)',
      `${renderWait(reading({ rows: [row()], elapsedMs: 0, polls: 1 }))}\n`,
    ].join('\n'));
  });

  it('never calls the registered ending on a red wait, which a green one calls', async () => {
    const stubCalls = stubEnding();

    const red = await waited('red', {});
    const redCalls = stubCalls.length;
    const green = await waited('green', {});

    expect([red.run.exitCode, green.run.exitCode]).toEqual([1, 0]);
    expect([redCalls, stubCalls.length]).toEqual([0, 2]);
    expect([red.run.stdout.includes(STUB_LINE), green.run.stdout.includes(STUB_LINE)]).toEqual([false, true]);
  });

  it('refuses the ending of a green wait, naming the key and the root, while no service is registered', async () => {
    const held = registerServices({ ...activeServices() });
    restoreServices(null);
    let outcome: Ran;
    try {
      outcome = await waited('green', {});
    } finally {
      restoreServices(held);
    }

    expect(outcome.run.exitCode).toBe(1);
    expect(outcome.run.stdout).toContain('green');
    expect(outcome.run.stderr).toContain('service registry:');
    expect(outcome.run.stderr).toContain('endWithNextStep');
    expect(outcome.run.stderr).toContain('src/service-registry.ts');
  });
});

describe('the command itself', () => {
  it('routes as pr wait, declares both renderings, one optional argument and its two flags, and is frozen', () => {
    const command = createPrWaitCommand();

    expect([command.subject, command.action, command.name]).toEqual(['pr', 'wait', 'pr wait']);
    expect(command.outputs).toEqual(['text', 'json']);
    expect(command.args?.map((arg) => [arg.name, arg.required ?? false])).toEqual([['n', false]]);
    expect(command.flags?.map((flag) => [flag.name, flag.default])).toEqual([['timeout', undefined], ['hint', true]]);
    expect(Object.isFrozen(command)).toBe(true);
  });

  it('names the usage line pr-context carries for it, flags after the number', () => {
    expect(USAGE).toBe('rafa pr wait [<n>] [--timeout=<duration>]');
  });
});
