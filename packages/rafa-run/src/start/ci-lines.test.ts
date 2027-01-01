/**
 * The live line of the wait for CI, `loop.ci`, over the gate that opens
 * and settles it (`start/pr-lifecycle.ts`): each verdict driven on a
 * planted terminal host and an output that writes down what it is handed,
 * in order, and again with no host, as a pipe has none.
 *
 * Every read, repair session and wait is scripted: nothing here reaches
 * `gh`, git, Claude or a timer. The rows are written out in full, so a
 * case reads as the terminal shows them. What a terminal draws of them is
 * the renderer's. `pr-lifecycle.test.ts` holds what the gate does.
 */
import type { PrLifecycleSeams } from './pr-lifecycle.js';
import type { Message, Output } from '@open-tomato/rafa/ports';
import type { PrProviderReading, PullRequestDetail, PullRequestSummary } from '@open-tomato/rafa-pr/pr/index';

import { messageLines, plainLine, runWithActiveOutput, runWithTerminalHost } from '@open-tomato/rafa/core/output';
import { createPullRequestsDouble } from '@open-tomato/rafa/pr/pull-requests-double';
import { parseChecks, verdictOf } from '@open-tomato/rafa-pr/pr/index';
import { describe, expect, it } from 'bun:test';

import { verifyPullRequest } from './pr-lifecycle.js';

/** One call on the output, or a repair session run between two: how it was said, and its words. */
type Said = readonly [how: 'print' | 'live' | 'settle' | 'warn' | 'error' | 'repair', words: string];

const PR = 61;
const BRANCH = 'feat/ci-lines';
const TIMEOUT_MS = 60_000;

const GH: PrProviderReading = { provider: 'gh', source: 'config', remote: 'git@github.com:o/r.git', host: 'github.com' };

const SUMMARY: PullRequestSummary = {
  number: PR,
  title: 'rafa-61: the lines of CI',
  url: `https://github.com/o/r/pull/${PR}`,
  state: 'open',
  headRefName: BRANCH,
  baseRefName: 'main',
  author: { login: 'octo', isBot: false },
  isCrossRepository: false,
  updatedAt: '2026-12-28T12:00:00Z',
};

/** A full read of the PR in the state a case is about. */
function detail(state: PullRequestDetail['state'], mergeable: PullRequestDetail['mergeable'], mergeStateStatus: string): PullRequestDetail {
  return { ...SUMMARY, state, body: '', headRefOid: 'deadbeef', headCommittedAt: null, mergeable, mergeStateStatus, labels: [], closes: [] };
}

/** `gh pr checks` stdout for the given states. */
function checks(states: Record<string, string>): string {
  return JSON.stringify(Object.entries(states).map(([name, state]) => ({ name, state, link: '' })));
}

const GREEN = checks({ lint: 'SUCCESS', test: 'SUCCESS' });
const RED = checks({ lint: 'SUCCESS', test: 'FAILURE' });
const PENDING = checks({ lint: 'SUCCESS', test: 'IN_PROGRESS' });
const NONE = 'no checks reported';

/** What a case scripts: each poll in order, an error thrown by its read; the PR as a verdict reads it back; how a repair ends. */
interface Script {
  readonly polls: readonly (string | Error)[];
  readonly merge?: PullRequestDetail | null;
  readonly repairExit?: number;
  readonly attempts?: number;
}

/** What the output was handed while the gate ran over `script`, on a terminal or with none. */
async function saidBy(script: Script, where: 'terminal' | 'pipe' = 'terminal'): Promise<readonly Said[]> {
  const said: Said[] = [];
  const refuse = (): never => {
    throw new Error('the gate wrote through a method that is not its own');
  };
  const say = (message: Message): void => {
    const how = message.live === undefined
      ? 'print'
      : message.settled === true
        ? 'settle'
        : 'live';
    expect(message.live ?? 'loop.ci').toBe('loop.ci');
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

  const polls = [...script.polls];
  let clock = 0;
  const { pulls } = createPullRequestsDouble({
    findOpen: () => Promise.resolve(SUMMARY),
    get: () => Promise.resolve(script.merge ?? null),
    checks: () => {
      const next = polls.shift() ?? new Error('no poll is scripted');
      if (next instanceof Error) return Promise.reject(next);
      const rows = parseChecks(next);
      return Promise.resolve({ rows, verdict: verdictOf(rows) });
    },
  });
  const seams: Partial<PrLifecycleSeams> = {
    currentBranch: () => BRANCH,
    readProvider: () => GH,
    isGhUsable: () => Promise.resolve(true),
    pulls,
    runClaude: () => {
      said.push(['repair', '']);
      return Promise.resolve(script.repairExit ?? 0);
    },
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
  };
  const run = (): Promise<void> => verifyPullRequest(TIMEOUT_MS, script.attempts ?? 1, ['local'], 'main', seams);
  const host = { echo: () => {}, lend: <T>(body: () => Promise<T>) => body() };
  await runWithActiveOutput(output, 'text', () => where === 'terminal'
    ? runWithTerminalHost(host, run)
    : run());
  return said;
}

/** The wait as it opens: the blank row above it, then its line. */
const OPENED: readonly Said[] = [['print', ''], ['live', '⏳ Waiting for CI on PR #61 (up to 1 min)...']];
const GREEN_SETTLED: readonly Said[] = [
  ['live', '   [0s] green — 2 check(s)'],
  ['print', ''],
  ['settle', '✅ CI green on PR #61:'],
  ['print', '   pass    lint — SUCCESS\n   pass    test — SUCCESS'],
];

/** How often `loop.ci` was opened, and how often it was settled: a wait that opens it leaves none up. */
function openings(said: readonly Said[]): { readonly opened: number; readonly settled: number } {
  return {
    opened: said.filter(([how, words]) => how === 'live' && words.startsWith('⏳')).length,
    settled: said.filter(([how]) => how === 'settle').length,
  };
}

describe('the line of a wait that ends well', () => {
  it('is redrawn by each poll and settled by the green line, the checks printed below', async () => {
    expect(await saidBy({ polls: [PENDING, GREEN] })).toEqual([
      ...OPENED,
      ['live', '   [0s] pending — 2 check(s)'],
      ['live', '   [20s] green — 2 check(s)'],
      ...GREEN_SETTLED.slice(1),
    ]);
  });

  it('is settled by a pull request that merged meanwhile', async () => {
    expect(await saidBy({ polls: [NONE], merge: detail('merged', 'unknown', 'UNKNOWN') })).toEqual([
      ...OPENED,
      ['live', '   [0s] none — 0 check(s)'],
      ['print', ''],
      ['settle', '✅ PR #61 is already merged.'],
    ]);
  });
});

describe('the line of a wait that ends otherwise', () => {
  it('is settled ahead of the warnings and the repair of a red PR, and opened again by the next attempt', async () => {
    expect(await saidBy({ polls: [RED, GREEN] })).toEqual([
      ...OPENED,
      ['live', '   [0s] red — 2 check(s)'],
      ['settle', '❌ The CI wait on PR #61 ended: a check failed'],
      ['warn', '\n❌ CI red on PR #61:'],
      ['warn', '   pass    lint — SUCCESS\n   fail    test — FAILURE'],
      ['repair', ''],
      ...OPENED,
      ...GREEN_SETTLED,
    ]);
  });

  it('is settled ahead of the warnings at the deadline', async () => {
    const said = await saidBy({ polls: [PENDING, PENDING, PENDING] });

    expect(said.slice(4)).toEqual([
      ['live', '   [40s] pending — 2 check(s)'],
      ['settle', '⚠️  The CI wait on PR #61 ended: checks still run at the deadline'],
      ['warn', '\n⚠️  CI still running after 40s. Not waiting further.'],
      ['warn', '   pass    lint — SUCCESS\n   pending test — IN_PROGRESS'],
      ['warn', '   Check it yourself: gh pr checks 61'],
    ]);
  });

  it('is settled ahead of the warnings on a PR with no checks', async () => {
    const said = await saidBy({ polls: [NONE], merge: detail('open', 'mergeable', 'CLEAN') });

    expect(said.slice(3, 5)).toEqual([
      ['settle', '⚠️  The CI wait on PR #61 ended: no check was reported'],
      ['warn', '\n⚠️  PR #61 reports no checks and is not conflicting'],
    ]);
    expect(openings(said)).toEqual({ opened: 1, settled: 1 });
  });

  it('is settled ahead of the warning and the repair of a conflict', async () => {
    const said = await saidBy({ polls: [NONE], merge: detail('open', 'conflicting', 'DIRTY'), repairExit: 3 });

    expect(said.slice(3)).toEqual([
      ['settle', '❌ The CI wait on PR #61 ended: it does not merge cleanly'],
      ['warn', '\n❌ PR #61 has no checks — it does not merge cleanly, so GitHub scheduled no run.'],
      ['repair', ''],
      ['error', '\n❌ Conflict-repair session failed (exit 3).'],
    ]);
  });

  it.each([
    ['red', RED, '❌ The CI wait on PR #61 ended: a check failed'],
    ['without checks', NONE, '⚠️  The CI wait on PR #61 ended: no check was reported'],
  ])('is settled on the last attempt over a PR still %s, ahead of the escalation', async (_state, poll, settled) => {
    const said = await saidBy({ polls: [poll], attempts: 0 });

    expect(said.slice(3)).toEqual([
      ['settle', settled],
      ['error', '\n❌ CI still not green after 0 repair attempt(s) on feat/ci-lines.'],
      ['error', '   Stopping rather than looping. Read the failing jobs and decide.'],
    ]);
  });

  it('is settled ahead of the error when a poll could not be read', async () => {
    const said = await saidBy({ polls: [PENDING, new Error('could not resolve host')] });

    expect(said.slice(3)).toEqual([
      ['settle', '❌ The CI wait on PR #61 ended: it could not be read'],
      ['error', '\n❌ Could not read the PR for feat/ci-lines: could not resolve host'],
      ['error', '   The PR has been pushed but nothing here confirms CI agreed with it.'],
    ]);
  });
});

describe('the wait on an output that draws no terminal', () => {
  /** What an output with no terminal is handed of a wait: every message whole, its blank row included. */
  const STARTED: Said = ['live', '\n⏳ Waiting for CI on PR #61 (up to 1 min)...'];

  it('hands the messages on whole', async () => {
    expect(await saidBy({ polls: [GREEN] }, 'pipe')).toEqual([
      STARTED,
      ['live', '   [0s] green — 2 check(s)'],
      ['settle', '\n✅ CI green on PR #61:'],
      ['print', '   pass    lint — SUCCESS\n   pass    test — SUCCESS'],
    ]);
  });

  it('is told nothing of the row a terminal keeps for another ending', async () => {
    const said = await saidBy({ polls: [RED], attempts: 0 }, 'pipe');

    expect(said).toEqual([
      STARTED,
      ['live', '   [0s] red — 2 check(s)'],
      ['error', '\n❌ CI still not green after 0 repair attempt(s) on feat/ci-lines.'],
      ['error', '   Stopping rather than looping. Read the failing jobs and decide.'],
    ]);
  });
});
