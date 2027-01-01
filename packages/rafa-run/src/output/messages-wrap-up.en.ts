/**
 * The English words of what the loop says once its last task is done, by
 * message name (`messages-wrap-up.ts`). `messages.en.ts` joins them with
 * the words of the other groups.
 *
 * Three messages have no words here. `loop.release-forecast` is worded by
 * `@open-tomato/rafa-release` and `loop.ci-checks` by
 * `@open-tomato/rafa-pr`, which print the same text elsewhere.
 * `loop.wrap-up-session-ended` has the words of the caller that spawned
 * the session.
 *
 * The `loop.ci-ended-…` words are said on a terminal alone, as the last
 * row of the live line of CI (`ciEnded` in `messages-wrap-up.ts`).
 */

/** The words of the wrap-up group. */
export const MESSAGES_WRAP_UP_EN = {
  'loop.body-already-written': {
    one: '   Pull request {pull} already carries that line.',
    other: '   Pull request {pull} already carries those lines.',
  },
  'loop.body-not-written': '   No pull request body carries {lines}: {reason}.',
  'loop.body-written': {
    one: '   That line is now in the body of pull request {pull}.',
    other: '   Those lines are now in the body of pull request {pull}.',
  },
  'loop.branch-pushed': '✅ Pushed {branch} to origin.',
  'loop.branch-pushing-config': '⬆️  pr.provider is none — pushing {branch} and opening no pull request.',
  'loop.branch-pushing-remote': '⬆️  origin is not a GitHub remote, so pr.provider resolves to none — pushing {branch} and opening no pull request.',
  'loop.ci-ended-conflict': '❌ The CI wait on PR {pull} ended: it does not merge cleanly',
  'loop.ci-ended-no-checks': '⚠️  The CI wait on PR {pull} ended: no check was reported',
  'loop.ci-ended-red': '❌ The CI wait on PR {pull} ended: a check failed',
  'loop.ci-ended-timeout': '⚠️  The CI wait on PR {pull} ended: checks still run at the deadline',
  'loop.ci-ended-unread': '❌ The CI wait on PR {pull} ended: it could not be read',
  'loop.ci-green': '✅ CI green on PR {pull}:',
  'loop.ci-polled': '   [{seconds}s] {verdict} — {checks} check(s)',
  'loop.ci-started': '⏳ Waiting for CI on PR {pull} (up to {minutes} min)...',
  'loop.compare-url': '   Open the pull request: {url}',
  'loop.progress-preserved': '✅ Progress preserved; pull request {pull} is open on this branch.',
  'loop.progress-preserved-no-provider': '✅ Progress preserved; pr.provider is none, so no pull request is looked up or opened, and no wrap-up retry follows.',
  'loop.progress-preserved-no-pull-request': '✅ Progress preserved; no pull request is open on this branch yet — the loop retries the wrap-up or opens one itself.',
  'loop.pull-request-drafted': '📝 Pull request {pull} is a draft, listing the {tasks} passed-over task(s) in its body.',
  'loop.pull-request-merged': '✅ PR {pull} is already merged.',
  'loop.pull-request-opened': '✅ The loop opened pull request {pull} for {branch}: {url}',
  'loop.release-committed': '📦 Committed the `{subject}` commit {sha} over {fragment}.',
  'loop.release-committed-unnamed': '📦 Committed the `{subject}` commit over {fragment}.',
  'loop.release-fragment-next': '   The wrap-up session rewrites its notes; the loop verifies and commits it after.',
  'loop.release-fragment-prepared': '📦 Release fragment prepared: {fragment} carries level {level} for {plan}.',
  'loop.release-not-prepared': '📦 No release prepared for this pull request: {reason}',
  'loop.release-pushed': '   Pushed it to {branch}.',
  'loop.release-skipped': '📦 {reason}',
  'loop.tasks-completed': '✅ All tasks completed!',
  'loop.wrap-up-forced': '⚠️  Wrapping up with {tasks} passed-over task(s) left open (--force-wrap-up): the pull request becomes a draft listing them.',
  'loop.wrap-up-quiet': '   This is one full Claude session with no intermediate output — expect several quiet minutes. Interrupting it skips the push and PR; if that happens, run again to retry just this stage.',
  'loop.wrap-up-retried': '✅ Retry wrap-up session ended; the loop checks for the pull request again.',
  'loop.wrap-up-started': '🧹 Wrap-up session starting: promote the listed lessons, sync with main, then commit, push and open the PR.',
} as const;
