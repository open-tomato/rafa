/**
 * The two waits before the merge of `rafa stretch item`
 * (`./item-checks.ts`), over a `gh` stand-in that answers `pr view` and
 * `pr checks` from one list per command, read by read, the last answer
 * kept for every read past it, and a clock that moves only when the wait
 * sleeps, so a bound is reached in sleeps counted against the constants
 * and against the checks bound each case hands in: the 20-minute
 * default of `stretch.checksWait`, or the 40 minutes a project sets it
 * to, so a wait that ignored the bound it is handed fails the second.
 *
 * Zero rows is answered as `gh` 2.102.0 reports it, a failure whose
 * stderr reads `no checks reported on the '<branch>' branch`.
 *
 * Controls: a word that is neither `UNKNOWN` nor `CONFLICTING` is
 * answered with no sleep beside the `UNKNOWN` cases that sleep, and zero
 * rows read again and then green inside the grace beside zero rows that
 * outlast it, so the grace is seen to hold the wait open as well as end
 * it.
 *
 * The ceiling's cases hand in `stretch.checksCeiling`'s 90 minutes over
 * the 20-minute first bound, and tell a check that has started from one
 * that has not by its state alone: the same `verify` row read
 * `IN_PROGRESS` waits past the first bound, read `QUEUED` it is refused
 * at it, so a wait that ignored either bound, or read every pending row
 * as started, fails one of the two. The cases handed no ceiling are the
 * one-bound wait, whose ceiling is the first bound.
 *
 * `readChecksWait` and `checksBoundOf` are read on their own: a flag
 * that names a bound wins over the key beside a key alone that sets it,
 * so a reader that ignored either side fails one of the two.
 * `checksCeilingOf` reads a ceiling of 2 hours beside the 90-minute
 * default, so a reader that kept the default fails the first, and
 * `checksBoundsText` a ceiling longer than the first bound beside one
 * that is not.
 */
import type { ChecksBound, WaitSeams } from './item-checks.js';
import type { GhResult, GhRunner } from '@open-tomato/rafa-board/adapters/tracker/github';

import { describe, expect, it } from 'bun:test';

import { CommandExit } from '@open-tomato/rafa/core/command';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { FIRST_CHECK_GRACE_MS } from '@open-tomato/rafa-pr/pr/checks';

import {
  awaitChecks,
  awaitMergeability,
  boundText,
  ceilingOf,
  CHECKS_POLL_MS,
  CHECKS_WAIT_FLAG,
  checksBoundOf,
  checksBoundsText,
  checksCeilingOf,
  hasStarted,
  MERGEABILITY_POLL_MS,
  MERGEABILITY_WAIT_MS,
  readChecksWait,
  spanText,
} from './item-checks.js';

const PR = 901;
const ISSUE = 812;
const TARGET = { issue: ISSUE, number: PR };
const RESUME = `rafa stretch item ${String(ISSUE)} --resume`;
const START = Date.parse('2026-11-02T09:00:00.000Z');

/** The checks bound `stretch.checksWait` resolves to when no layer names it. */
const DEFAULT_BOUND: ChecksBound = { ms: 20 * 60_000, setBy: 'stretch.checksWait' };

/** The checks bound a project's `stretch.checksWait: 40m` sets. */
const FORTY_MINUTES: ChecksBound = { ms: 40 * 60_000, setBy: 'stretch.checksWait' };

/** The ceiling `stretch.checksCeiling` resolves to when no layer names it. */
const CEILING: ChecksBound = { ms: 90 * 60_000, setBy: 'stretch.checksCeiling' };

/** One read of `pr checks`: its rows, zero rows as `gh` reports them, or a failed read. */
type ChecksAnswer = readonly Readonly<Record<string, string>>[] | 'none' | 'fails';

const PENDING: ChecksAnswer = [{ name: 'fragment', state: 'IN_PROGRESS', link: '' }];
const PASSED: ChecksAnswer = [{ name: 'fragment', state: 'SKIPPED', link: '' }];
const FAILED: ChecksAnswer = [{ name: 'verify', state: 'FAILURE', link: 'https://example.test/runs/1' }];
const VERIFY_RUNNING: ChecksAnswer = [{ name: 'verify', state: 'IN_PROGRESS', link: '' }, { name: 'fragment', state: 'SKIPPED', link: '' }];
const VERIFY_ALONE: ChecksAnswer = [{ name: 'verify', state: 'IN_PROGRESS', link: '' }];
const VERIFY_QUEUED: ChecksAnswer = [{ name: 'verify', state: 'QUEUED', link: '' }, { name: 'fragment', state: 'PENDING', link: '' }];
const VERIFY_PASSED: ChecksAnswer = [{ name: 'verify', state: 'SUCCESS', link: '' }, { name: 'fragment', state: 'SKIPPED', link: '' }];

/** What the stand-in answers, read by read. */
interface Answers {
  readonly mergeable?: readonly string[];
  readonly checks?: readonly ChecksAnswer[];
}

interface Case {
  readonly gh: GhRunner;
  readonly seams: WaitSeams;
  readonly context: { readonly output: ReturnType<typeof sinkOutput> };
  readonly lines: string[];
  readonly sleeps: number[];
  readonly reads: { view: number; checks: number };
}

/** The answer of read `index`, the last one kept past the list's end. */
function answerAt<T>(list: readonly T[] | undefined, index: number, command: string): T {
  const answer = list?.[Math.min(index, list.length - 1)];
  if (answer === undefined) throw new Error(`no ${command} answer planted`);
  return answer;
}

function ok(stdout: string): GhResult {
  return { ok: true, stdout, stderr: '' };
}

function plant(answers: Answers): Case {
  const lines: string[] = [];
  const sleeps: number[] = [];
  const reads = { view: 0, checks: 0 };
  let clock = START;
  const gh: GhRunner = async (args) => {
    if (args[0] === 'pr' && args[1] === 'view') {
      const mergeable = answerAt(answers.mergeable, reads.view, 'pr view');
      reads.view += 1;
      return Promise.resolve(ok(JSON.stringify({
        number: PR, state: 'OPEN', baseRefName: 'stretch/111', headRefName: 'feat/rafa-812-x', body: '', mergeCommit: null, mergeable,
      })));
    }
    if (args[0] === 'pr' && args[1] === 'checks') {
      const rows = answerAt(answers.checks, reads.checks, 'pr checks');
      reads.checks += 1;
      if (rows === 'fails') return Promise.resolve({ ok: false, stdout: '', stderr: 'HTTP 502: Bad Gateway\n' });
      return Promise.resolve(rows === 'none'
        ? { ok: false, stdout: '', stderr: 'no checks reported on the \'feat/rafa-812-x\' branch\n' }
        : ok(JSON.stringify(rows)));
    }
    return Promise.resolve({ ok: false, stdout: '', stderr: `unplanted: gh ${args.join(' ')}` });
  };
  const seams: WaitSeams = {
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    now: () => new Date(clock),
  };
  return { gh, seams, context: { output: sinkOutput({ info: (line) => lines.push(line) }) }, lines, sleeps, reads };
}

/** `count` sleeps of `ms`. */
function sleepsOf(count: number, ms: number): number[] {
  return Array.from({ length: count }, () => ms);
}

/** `answer` for every read of the polls through minute `minutes`, the read at the minute included. */
function readsThrough(minutes: number, answer: ChecksAnswer): ChecksAnswer[] {
  return Array.from({ length: (minutes * 60_000) / CHECKS_POLL_MS + 1 }, () => answer);
}

/** The poll line printed `seconds` into the wait. */
function pollAt(lines: readonly string[], seconds: number): string | undefined {
  return lines.find((line) => line.startsWith(`checks of #901 after ${String(seconds)}s:`));
}

describe('the bounds', () => {
  it('reads the mergeability every five seconds for two minutes, and the checks every twenty seconds as rafa pr wait does', () => {
    expect([MERGEABILITY_POLL_MS, MERGEABILITY_WAIT_MS]).toEqual([5_000, 120_000]);
    expect(CHECKS_POLL_MS).toBe(20_000);
  });

  it('spells a whole number of minutes as minutes, and anything else as seconds', () => {
    expect([boundText(40 * 60_000), boundText(60_000), boundText(90_000), boundText(30_000)])
      .toEqual(['40 minutes', '1 minutes', '90s', '30s']);
  });
});

describe('awaitMergeability', () => {
  it('reads an UNKNOWN pull request again until it reads MERGEABLE', async () => {
    const world = plant({ mergeable: ['UNKNOWN', 'MERGEABLE'] });

    const pull = await awaitMergeability(world.context, world.gh, TARGET, world.seams);

    expect(pull.mergeable).toBe('MERGEABLE');
    expect(world.reads.view).toBe(2);
    expect(world.sleeps).toEqual([MERGEABILITY_POLL_MS]);
    expect(world.lines).toEqual(['#901 mergeability: UNKNOWN', '#901 mergeability: MERGEABLE']);
  });

  it('refuses with exit 1 a pull request still UNKNOWN at the bound, naming it and --resume', async () => {
    const world = plant({ mergeable: ['UNKNOWN'] });

    const waited = awaitMergeability(world.context, world.gh, TARGET, world.seams);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('still reads UNKNOWN mergeability after 2 minutes');
    await expect(waited).rejects.toThrow(RESUME);
    expect(world.sleeps).toEqual(sleepsOf(MERGEABILITY_WAIT_MS / MERGEABILITY_POLL_MS, MERGEABILITY_POLL_MS));
    expect(world.reads.view).toBe(world.sleeps.length + 1);
    expect(world.lines).toHaveLength(world.reads.view);
  });

  it('refuses with exit 1 a CONFLICTING pull request at once, naming the word, rafa pr show and --resume', async () => {
    const world = plant({ mergeable: ['CONFLICTING', 'MERGEABLE'] });

    const waited = awaitMergeability(world.context, world.gh, TARGET, world.seams);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('#901 reads CONFLICTING');
    await expect(waited).rejects.toThrow('rafa pr show 901');
    await expect(waited).rejects.toThrow(RESUME);
    expect(world.sleeps).toEqual([]);
    expect(world.reads.view).toBe(1);
  });

  it('answers another word on the first read, leaving the refusal to rafa pr merge', async () => {
    const world = plant({ mergeable: ['BLOCKED', 'UNKNOWN'] });

    const pull = await awaitMergeability(world.context, world.gh, TARGET, world.seams);

    expect(pull.mergeable).toBe('BLOCKED');
    expect(world.sleeps).toEqual([]);
  });
});

describe('awaitChecks', () => {
  it('polls pending checks again until they are green', async () => {
    const world = plant({ checks: [PENDING, PASSED] });

    await awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND);

    expect(world.reads.checks).toBe(2);
    expect(world.sleeps).toEqual([CHECKS_POLL_MS]);
    expect(world.lines).toEqual([
      'waiting for the checks of #901, up to 20 minutes (stretch.checksWait)',
      'checks of #901 after 0s: pending, running: fragment for 0s\n   pending fragment — IN_PROGRESS',
      'checks of #901 after 20s: green\n   pass    fragment — SKIPPED',
    ]);
  });

  it('refuses with exit 1 a check still running at the 20-minute default when handed no ceiling, naming it, stretch.checksWait and --resume', async () => {
    const world = plant({ checks: [PENDING] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('the checks of #901 had not ended after 20 minutes, the bound stretch.checksWait sets.'
      + ' Still running: fragment (IN_PROGRESS, for 19m 40s).');
    await expect(waited).rejects.toThrow(RESUME);
    expect(world.lines[0]).toBe('waiting for the checks of #901, up to 20 minutes (stretch.checksWait)');
    // The poll that would end at or past the bound is not slept.
    expect(world.sleeps).toEqual(sleepsOf(DEFAULT_BOUND.ms / CHECKS_POLL_MS - 1, CHECKS_POLL_MS));
    expect(world.reads.checks).toBe(world.sleeps.length + 1);
  });

  it('waits out the 40 minutes stretch.checksWait: 40m sets, twice the default\'s polls, before it refuses naming them', async () => {
    const world = plant({ checks: [PENDING] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, FORTY_MINUTES);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('the checks of #901 had not ended after 40 minutes, the bound stretch.checksWait sets.');
    expect(world.lines[0]).toBe('waiting for the checks of #901, up to 40 minutes (stretch.checksWait)');
    expect(world.sleeps).toEqual(sleepsOf(FORTY_MINUTES.ms / CHECKS_POLL_MS - 1, CHECKS_POLL_MS));
    expect(world.sleeps).toHaveLength(119);
  });

  it('names the flag when --checks-wait set the bound', async () => {
    const world = plant({ checks: [PENDING] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, { ms: 90_000, setBy: '--checks-wait' });

    await expect(waited).rejects.toThrow('the checks of #901 had not ended after 90s, the bound --checks-wait sets.');
    expect(world.sleeps).toEqual(sleepsOf(4, CHECKS_POLL_MS));
  });

  it('goes on once checks pending past the default turn green inside a longer bound', async () => {
    const pastDefault = Array.from({ length: DEFAULT_BOUND.ms / CHECKS_POLL_MS + 5 }, (): ChecksAnswer => PENDING);
    const world = plant({ checks: [...pastDefault, PASSED] });

    await awaitChecks(world.context, world.gh, TARGET, world.seams, FORTY_MINUTES);

    expect(world.reads.checks).toBe(pastDefault.length + 1);
    expect(world.lines.at(-1)).toContain(': green');
  });

  it('refuses with exit 1 a failed check, naming rafa pr triage and --resume', async () => {
    const world = plant({ checks: [FAILED, PASSED] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('rafa pr triage 901');
    await expect(waited).rejects.toThrow(RESUME);
    expect(world.sleeps).toEqual([]);
  });

  it('polls zero rows again inside the grace, and goes on when the checks turn green', async () => {
    const world = plant({ checks: ['none', PASSED] });

    await awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND);

    expect(world.reads.checks).toBe(2);
    expect(world.sleeps).toEqual([CHECKS_POLL_MS]);
    expect(world.lines[1]).toBe('checks of #901 after 0s: pending\n   (no checks reported)');
  });

  it('refuses with exit 1 zero rows past the grace, naming the merge by hand with --skip-checks and --resume', async () => {
    const world = plant({ checks: ['none'] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('rafa pr merge 901 --skip-checks --yes');
    await expect(waited).rejects.toThrow(RESUME);
    expect(world.sleeps).toEqual(sleepsOf(FIRST_CHECK_GRACE_MS / CHECKS_POLL_MS, CHECKS_POLL_MS));
    expect(world.lines.at(-1)).toBe('checks of #901 after 120s: none\n   (no checks reported)');
  });

  it('fails with exit 2 when the checks cannot be read', async () => {
    const world = plant({ checks: ['fails'] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND);

    await expect(waited).rejects.toMatchObject({ exitCode: 2 });
    await expect(waited).rejects.toThrow('the checks of #901 could not be read');
    await expect(waited).rejects.toThrow('HTTP 502: Bad Gateway');
  });
});

describe('awaitChecks, the ceiling', () => {
  it('still waits at 30 minutes on a check in_progress at 20, past the first bound, and goes on when it passes', async () => {
    const world = plant({ checks: [...readsThrough(30, VERIFY_ALONE), VERIFY_PASSED] });

    await awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND, CEILING);

    expect(world.lines[0]).toBe('waiting for the checks of #901, up to 20 minutes (stretch.checksWait) for one to start,'
      + ' then up to 90 minutes (stretch.checksCeiling) while any runs');
    expect(world.lines[2]).toBe('a check of #901 has started; waiting while any runs, up to 90 minutes (stretch.checksCeiling)');
    expect(pollAt(world.lines, 20 * 60)).toBe('checks of #901 after 1200s: pending, running: verify for 20m\n   pending verify — IN_PROGRESS');
    expect(pollAt(world.lines, 30 * 60)).toStartWith('checks of #901 after 1800s: pending, running: verify for 30m\n');
    expect(world.lines.at(-1)).toBe('checks of #901 after 1820s: green\n   pass    verify — SUCCESS\n   pass    fragment — SKIPPED');
    expect(world.reads.checks).toBe(30 * 3 + 2);
    expect(world.lines.filter((line) => line.startsWith('a check of'))).toHaveLength(1);
  });

  it('refuses with exit 1 a check still running at the ceiling, naming it, its state and run, the ceiling, what set it and --resume', async () => {
    const world = plant({ checks: [VERIFY_RUNNING] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND, CEILING);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('the checks of #901 had not ended after 90 minutes, the ceiling stretch.checksCeiling sets.'
      + ' Still running: verify (IN_PROGRESS, for 89m 40s). Nothing was merged; once they pass,'
      + ` finish the item with ${RESUME}.`);
    expect(world.sleeps).toEqual(sleepsOf(CEILING.ms / CHECKS_POLL_MS - 1, CHECKS_POLL_MS));
    expect(world.sleeps).toHaveLength(269);
  });

  it('refuses with exit 1 at the first bound when no check has started, naming the rows queued, the bound and --resume', async () => {
    const world = plant({ checks: [VERIFY_QUEUED] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND, CEILING);

    await expect(waited).rejects.toMatchObject({ exitCode: 1 });
    await expect(waited).rejects.toThrow('no check of #901 had started after 20 minutes, the bound stretch.checksWait sets.'
      + ' Not started: verify (QUEUED), fragment (PENDING). Nothing was merged;');
    await expect(waited).rejects.toThrow(RESUME);
    expect(world.sleeps).toEqual(sleepsOf(DEFAULT_BOUND.ms / CHECKS_POLL_MS - 1, CHECKS_POLL_MS));
    expect(world.lines.some((line) => line.startsWith('a check of'))).toBe(false);
  });

  it('waits to the ceiling on a check that starts after a queue, measuring its run from the first poll that read it pending', async () => {
    const world = plant({ checks: [...readsThrough(10, VERIFY_QUEUED), ...readsThrough(14, VERIFY_RUNNING), VERIFY_PASSED] });

    await awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND, CEILING);

    expect(pollAt(world.lines, 20 * 60)).toStartWith('checks of #901 after 1200s: pending, running: verify for 20m\n');
    expect(world.lines.at(-1)).toContain(': green');
  });

  it('keeps the ceiling once a check has started, though a later read finds every row queued again', async () => {
    const world = plant({ checks: [VERIFY_RUNNING, ...readsThrough(25, VERIFY_QUEUED), VERIFY_PASSED] });

    await awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND, CEILING);

    expect(world.lines.at(-1)).toContain(': green');
    expect(world.reads.checks).toBe(25 * 3 + 3);
  });

  it('waits out a first bound longer than the ceiling, naming the bound that set it', async () => {
    const world = plant({ checks: [VERIFY_RUNNING] });
    const twoHours: ChecksBound = { ms: 120 * 60_000, setBy: '--checks-wait' };

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, twoHours, CEILING);

    await expect(waited).rejects.toThrow('the checks of #901 had not ended after 120 minutes, the bound --checks-wait sets.');
    expect(world.lines[0]).toBe('waiting for the checks of #901, up to 120 minutes (--checks-wait)');
    expect(world.sleeps).toHaveLength(twoHours.ms / CHECKS_POLL_MS - 1);
  });

  it('still refuses zero rows past the grace, under a ceiling, naming the merge by hand', async () => {
    const world = plant({ checks: ['none'] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, DEFAULT_BOUND, CEILING);

    await expect(waited).rejects.toThrow('rafa pr merge 901 --skip-checks --yes');
    expect(world.sleeps).toEqual(sleepsOf(FIRST_CHECK_GRACE_MS / CHECKS_POLL_MS, CHECKS_POLL_MS));
  });

  it('refuses at a first bound inside the grace with no row named, zero rows having started nothing', async () => {
    const world = plant({ checks: ['none'] });

    const waited = awaitChecks(world.context, world.gh, TARGET, world.seams, { ms: 60_000, setBy: '--checks-wait' }, CEILING);

    await expect(waited).rejects.toThrow('no check of #901 had started after 1 minutes, the bound --checks-wait sets. Nothing was merged;');
    expect(world.sleeps).toEqual(sleepsOf(2, CHECKS_POLL_MS));
  });
});

describe('the ceiling helpers', () => {
  const row = (state: string, outcome: 'pass' | 'fail' | 'pending'): { name: string; state: string; link: string; outcome: typeof outcome } => ({
    name: 'verify', state, link: '', outcome,
  });

  it('reads a check as started once it runs or has ended, and not while it is queued or pending', () => {
    expect([
      hasStarted(row('IN_PROGRESS', 'pending')),
      hasStarted(row('in_progress', 'pending')),
      hasStarted(row('SUCCESS', 'pass')),
      hasStarted(row('FAILURE', 'fail')),
      hasStarted(row('QUEUED', 'pending')),
      hasStarted(row('PENDING', 'pending')),
    ]).toEqual([true, true, true, true, false, false]);
  });

  it('takes the ceiling when it is the longer bound, and the first bound otherwise or with no ceiling', () => {
    const thirty: ChecksBound = { ms: 30 * 60_000, setBy: '--checks-wait' };
    expect([ceilingOf(DEFAULT_BOUND, CEILING), ceilingOf(FORTY_MINUTES, thirty), ceilingOf(DEFAULT_BOUND, undefined)])
      .toEqual([CEILING, FORTY_MINUTES, DEFAULT_BOUND]);
  });

  it('spells a run as whole minutes and seconds', () => {
    expect([spanText(0), spanText(40_000), spanText(20 * 60_000), spanText(20 * 60_000 + 40_000), spanText(90 * 60_000)])
      .toEqual(['0s', '40s', '20m', '20m 40s', '90m']);
  });
});

/** The exit code `read` throws with, or null when it throws none. */
function exitCodeOf(read: () => unknown): number | null {
  try {
    read();
  } catch (error) {
    return error instanceof CommandExit
      ? error.exitCode
      : null;
  }
  return null;
}

describe('readChecksWait', () => {
  const HINT = 'Usage: rafa stretch item <issue>';

  it('reads no flag as null, and a wait duration as its milliseconds', () => {
    expect(CHECKS_WAIT_FLAG).toBe('checks-wait');
    expect([readChecksWait(undefined, HINT), readChecksWait('90s', HINT), readChecksWait('40m', HINT), readChecksWait('1h', HINT)])
      .toEqual([null, 90_000, 40 * 60_000, 60 * 60_000]);
  });

  it.each([
    ['20', '--checks-wait is "20", expected a duration of whole seconds, minutes or hours above zero, such as 90s, 20m or 1h. Nothing was run.'],
    ['0m', '--checks-wait is "0m"'],
    [true, '--checks-wait is no value'],
  ] as const)('refuses %p with exit 1, naming the hint', (value, said) => {
    const read = (): number | null => readChecksWait(value, HINT);

    expect(read).toThrow(said);
    expect(read).toThrow(HINT);
    expect(exitCodeOf(read)).toBe(1);
  });
});

describe('checksBoundOf', () => {
  it('takes the flag over the key, naming the flag', () => {
    expect(checksBoundOf({ checksWaitMs: 30 * 60_000 }, { stretchChecksWait: '40m' })).toEqual({ ms: 30 * 60_000, setBy: '--checks-wait' });
  });

  it('takes the key with no flag, naming the key', () => {
    expect(checksBoundOf({ checksWaitMs: null }, { stretchChecksWait: '40m' })).toEqual(FORTY_MINUTES);
  });

  it('fails with exit 2 a key value the type admits and no wait duration spells, naming the key', () => {
    const read = (): ChecksBound => checksBoundOf({ checksWaitMs: null }, { stretchChecksWait: '0m' });

    expect(read).toThrow('stretch.checksWait is "0m", which no config accepts. Nothing was run.');
    expect(exitCodeOf(read)).toBe(2);
  });
});

describe('checksCeilingOf', () => {
  it.each([
    ['90m', 90 * 60_000],
    ['2h', 120 * 60_000],
  ] as const)('reads stretch.checksCeiling: %s, naming the key', (value, ms) => {
    expect(checksCeilingOf({ stretchChecksCeiling: value })).toEqual({ ms, setBy: 'stretch.checksCeiling' });
  });

  it('fails with exit 2 a key value the type admits and no wait duration spells, naming the key', () => {
    const read = (): ChecksBound => checksCeilingOf({ stretchChecksCeiling: '0h' });

    expect(read).toThrow('stretch.checksCeiling is "0h", which no config accepts. Nothing was run.');
    expect(exitCodeOf(read)).toBe(2);
  });
});

describe('checksBoundsText', () => {
  const ceiling = { ms: 90 * 60_000, setBy: 'stretch.checksCeiling' };

  it('names both bounds and what set each when the ceiling is the longer', () => {
    expect(checksBoundsText(FORTY_MINUTES, ceiling))
      .toBe('up to 40 minutes, stretch.checksWait, for one to start, then up to 90 minutes, stretch.checksCeiling, while any runs');
  });

  it('names the ceiling as not shortening a first bound at least as long', () => {
    expect(checksBoundsText({ ms: 120 * 60_000, setBy: '--checks-wait' }, ceiling))
      .toBe('up to 120 minutes, --checks-wait, which stretch.checksCeiling\'s 90 minutes does not shorten');
  });
});
