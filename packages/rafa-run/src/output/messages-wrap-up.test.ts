/**
 * Tests for what the run package says once a run's last task is done
 * (`output/messages-wrap-up.ts`): each message's summary is the string
 * printed before messages were typed, written out here in full and not
 * built from the catalogue, the lines it draws are that summary row by
 * row, and its data holds the values the sentence names and no other.
 */
import type { CiEnding } from './messages-wrap-up.js';
import type { Message } from '@open-tomato/rafa/ports';

import { messageLines, plainLine } from '@open-tomato/rafa/core/output';
import { formatRows } from '@open-tomato/rafa-pr/pr/index';
import { describe, expect, it } from 'bun:test';

import {
  ciEnded,
  LOOP_CI,
  loopBodyAlreadyWritten,
  loopBodyNotWritten,
  loopBodyWritten,
  loopBranchPushed,
  loopBranchPushing,
  loopCiChecks,
  loopCiGreen,
  loopCiPolled,
  loopCiStarted,
  loopCompareUrl,
  loopProgressPreserved,
  loopPullRequestDrafted,
  loopPullRequestMerged,
  loopPullRequestOpened,
  loopReleaseCommitted,
  loopReleaseForecast,
  loopReleaseFragmentNext,
  loopReleaseFragmentPrepared,
  loopReleaseNotPrepared,
  loopReleasePushed,
  loopReleaseSkipped,
  loopTasksCompleted,
  loopWrapUpForced,
  loopWrapUpQuiet,
  loopWrapUpRetried,
  loopWrapUpSessionEnded,
  loopWrapUpStarted,
} from './messages-wrap-up.js';

/** A field no message names, handed in beside the ones it does. */
const EXTRA = { pid: 6161 };

/** One row: the name, the string printed before, the message, and its data. The strings are the source's, copied before it changed. */
type Row = readonly [name: string, printed: string, message: Message, data: unknown];

const branch = 'feat/demo';
const number = 61;
const SHA = '0123456789abcdef0123456789abcdef01234567';
const fragment = '.changes/rafa-7-demo.md';
const subject = 'chore: release fragment rafa-7-demo';
const url = 'https://github.com/o/r/pull/61';

/** The lines about the wrap-up session. */
const SESSION: readonly Row[] = [
  ['loop.tasks-completed', '\n✅ All tasks completed!', loopTasksCompleted(), {}],
  [
    'loop.wrap-up-forced',
    '\n⚠️  Wrapping up with 2 passed-over task(s) left open (--force-wrap-up): the pull request becomes a draft listing them.',
    loopWrapUpForced({ count: 2, ...EXTRA }),
    { count: 2 },
  ],
  [
    'loop.wrap-up-started',
    '🧹 Wrap-up session starting: promote the listed lessons, sync with main, then commit, push and open the PR.',
    loopWrapUpStarted(),
    {},
  ],
  [
    'loop.wrap-up-quiet',
    '   This is one full Claude session with no intermediate output — expect several quiet minutes. Interrupting it skips the push and PR; if that happens, run again to retry just this stage.',
    loopWrapUpQuiet(),
    {},
  ],
  [
    'loop.progress-preserved',
    '\n✅ Progress preserved; pull request #61 is open on this branch.',
    loopProgressPreserved({ provider: 'gh', number, ...EXTRA }),
    { provider: 'gh', number },
  ],
  [
    'loop.progress-preserved',
    '\n✅ Progress preserved; no pull request is open on this branch yet — the loop retries the wrap-up or opens one itself.',
    loopProgressPreserved({ provider: 'gh', number: null }),
    { provider: 'gh', number: null },
  ],
  [
    'loop.progress-preserved',
    '\n✅ Progress preserved; pr.provider is none, so no pull request is looked up or opened, and no wrap-up retry follows.',
    loopProgressPreserved({ provider: 'none', number: null }),
    { provider: 'none', number: null },
  ],
  [
    'loop.wrap-up-retried',
    '\n✅ Retry wrap-up session ended; the loop checks for the pull request again.',
    loopWrapUpRetried(),
    {},
  ],
  ['loop.wrap-up-session-ended', '\nthe {session} ended', loopWrapUpSessionEnded('\nthe {session} ended'), {}],
];

/** The lines about the release fragment and the pull request body. */
const RELEASE: readonly Row[] = [
  [
    'loop.release-not-prepared',
    '\n📦 No release prepared for this pull request: no release fragment, since release.enabled is false',
    loopReleaseNotPrepared({ reason: 'no release fragment, since release.enabled is false', ...EXTRA }),
    { reason: 'no release fragment, since release.enabled is false' },
  ],
  [
    'loop.release-fragment-prepared',
    '\n📦 Release fragment prepared: .changes/rafa-7-demo.md carries level minor for rafa-7-demo.',
    loopReleaseFragmentPrepared({ fragment, level: 'minor', plan: 'rafa-7-demo', ...EXTRA }),
    { fragment, level: 'minor', plan: 'rafa-7-demo' },
  ],
  [
    'loop.release-fragment-next',
    '   The wrap-up session rewrites its notes; the loop verifies and commits it after.',
    loopReleaseFragmentNext(),
    {},
  ],
  [
    'loop.release-skipped',
    '\n📦 no release fragment, since release.enabled is false',
    loopReleaseSkipped({ reason: 'no release fragment, since release.enabled is false', ...EXTRA }),
    { reason: 'no release fragment, since release.enabled is false' },
  ],
  [
    'loop.release-committed',
    '\n📦 Committed the `chore: release fragment rafa-7-demo` commit 0123456 over .changes/rafa-7-demo.md.',
    loopReleaseCommitted({ fragment, subject, sha: SHA, ...EXTRA }),
    { fragment, subject, sha: SHA },
  ],
  [
    'loop.release-committed',
    '\n📦 Committed the `chore: release fragment rafa-7-demo` commit over .changes/rafa-7-demo.md.',
    loopReleaseCommitted({ fragment, subject, sha: null }),
    { fragment, subject, sha: null },
  ],
  ['loop.release-pushed', '   Pushed it to feat/demo.', loopReleasePushed({ branch, ...EXTRA }), { branch }],
  [
    'loop.release-forecast',
    '   Release forecast: this branch ships 0.61.0 (origin/main at 0.60.0, 1 fragment waiting).',
    loopReleaseForecast(
      { ref: 'origin/main', baseVersion: '0.60.0', waiting: 1, problem: null, ...EXTRA },
      'Release forecast: this branch ships 0.61.0 (origin/main at 0.60.0, 1 fragment waiting)',
    ),
    { ref: 'origin/main', baseVersion: '0.60.0', waiting: 1, problem: null },
  ],
  [
    'loop.body-already-written',
    '   Pull request #61 already carries that line.',
    loopBodyAlreadyWritten({ number, count: 1, ...EXTRA }),
    { number, count: 1 },
  ],
  [
    'loop.body-already-written',
    '   Pull request #61 already carries those lines.',
    loopBodyAlreadyWritten({ number, count: 2 }),
    { number, count: 2 },
  ],
  [
    'loop.body-written',
    '   That line is now in the body of pull request #61.',
    loopBodyWritten({ number, count: 1, ...EXTRA }),
    { number, count: 1 },
  ],
  [
    'loop.body-written',
    '   Those lines are now in the body of pull request #61.',
    loopBodyWritten({ number, count: 2 }),
    { number, count: 2 },
  ],
  [
    // The body lines are quoted as JSON, so a quote and a newline inside one stay on the row.
    'loop.body-not-written',
    '   No pull request body carries "ships \\"0.61.0\\" and\\nmore": this repository resolves to pr.provider: none.',
    loopBodyNotWritten({ lines: ['ships "0.61.0"', 'and\nmore'], reason: 'this repository resolves to pr.provider: none', ...EXTRA }),
    { lines: ['ships "0.61.0"', 'and\nmore'], reason: 'this repository resolves to pr.provider: none' },
  ],
];

/** The checks of a green pull request, one with a page of its own and one without. */
const CHECKS = [
  { name: 'lint', state: 'SUCCESS', link: 'https://github.com/o/r/actions/runs/1/job/2', outcome: 'pass' as const },
  { name: 'docs', state: 'SKIPPED', link: '', outcome: 'pass' as const },
];

/** The lines about the pull request and its checks. */
const PULL: readonly Row[] = [
  [
    'loop.pull-request-opened',
    '\n✅ The loop opened pull request #61 for feat/demo: https://github.com/o/r/pull/61',
    loopPullRequestOpened({ number, branch, url, ...EXTRA }),
    { number, branch, url },
  ],
  [
    'loop.pull-request-drafted',
    '📝 Pull request #61 is a draft, listing the 2 passed-over task(s) in its body.',
    loopPullRequestDrafted({ number, count: 2, ...EXTRA }),
    { number, count: 2 },
  ],
  [
    'loop.branch-pushing',
    '\n⬆️  pr.provider is none — pushing feat/demo and opening no pull request.',
    loopBranchPushing({ branch, source: 'config', ...EXTRA }),
    { branch, source: 'config' },
  ],
  [
    'loop.branch-pushing',
    '\n⬆️  origin is not a GitHub remote, so pr.provider resolves to none — pushing feat/demo and opening no pull request.',
    loopBranchPushing({ branch, source: 'remote' }),
    { branch, source: 'remote' },
  ],
  ['loop.branch-pushed', '\n✅ Pushed feat/demo to origin.', loopBranchPushed({ branch, ...EXTRA }), { branch }],
  [
    'loop.compare-url',
    '   Open the pull request: https://gitlab.com/o/r/compare/feat/demo?expand=1',
    loopCompareUrl({ url: 'https://gitlab.com/o/r/compare/feat/demo?expand=1', ...EXTRA }),
    { url: 'https://gitlab.com/o/r/compare/feat/demo?expand=1' },
  ],
  [
    'loop.ci-started',
    '\n⏳ Waiting for CI on PR #61 (up to 20 min)...',
    loopCiStarted({ number, minutes: 20, ...EXTRA }),
    { number, minutes: 20 },
  ],
  [
    'loop.ci-polled',
    '   [40s] pending — 3 check(s)',
    loopCiPolled({ seconds: 40, verdict: 'pending', checks: 3, ...EXTRA }),
    { seconds: 40, verdict: 'pending', checks: 3 },
  ],
  ['loop.ci-green', '\n✅ CI green on PR #61:', loopCiGreen({ number, ...EXTRA }), { number }],
  [
    'loop.ci-checks',
    '   pass    lint — SUCCESS (https://github.com/o/r/actions/runs/1/job/2)\n   pass    docs — SKIPPED',
    loopCiChecks({ checks: CHECKS.map((check) => ({ ...check, ...EXTRA })), ...EXTRA }, formatRows(CHECKS)),
    { checks: CHECKS },
  ],
  ['loop.pull-request-merged', '\n✅ PR #61 is already merged.', loopPullRequestMerged({ number, ...EXTRA }), { number }],
];

const ALL: readonly Row[] = [...SESSION, ...RELEASE, ...PULL];

describe.each(ALL)('the wrap-up message %s, %j', (name, printed, message, data) => {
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

describe('the live line of CI', () => {
  it('is opened by the wait, redrawn by a poll, and settled by a green verdict or a merged pull request', () => {
    const live = ALL.map(([, , message]) => message)
      .filter((message) => message.live !== undefined || message.settled !== undefined)
      .map(({ name, live: id, settled }) => [name, id, settled]);

    expect(LOOP_CI).toBe('loop.ci');
    expect(live).toEqual([
      ['loop.ci-started', 'loop.ci', undefined],
      ['loop.ci-polled', 'loop.ci', undefined],
      ['loop.ci-green', 'loop.ci', true],
      ['loop.pull-request-merged', 'loop.ci', true],
    ]);
  });

  it('is redrawn on one row, which is all a live line shows', () => {
    expect(messageLines(loopCiPolled({ seconds: 0, verdict: 'pending', checks: 0 }))).toHaveLength(1);
  });

  it('ends on a row of its own for each other ending, which names the pull request', () => {
    const endings: readonly CiEnding[] = ['conflict', 'no-checks', 'red', 'timeout', 'unread'];

    expect(endings.map((ending) => plainLine(ciEnded(ending, number)))).toEqual([
      '❌ The CI wait on PR #61 ended: it does not merge cleanly',
      '⚠️  The CI wait on PR #61 ended: no check was reported',
      '❌ The CI wait on PR #61 ended: a check failed',
      '⚠️  The CI wait on PR #61 ended: checks still run at the deadline',
      '❌ The CI wait on PR #61 ended: it could not be read',
    ]);
  });
});
