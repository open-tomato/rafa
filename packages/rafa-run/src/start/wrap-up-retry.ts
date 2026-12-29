/**
 * The prompt a RETRY wrap-up session is given: the session the runner
 * spawns when the wrap-up before it ended and no pull request is open
 * for the branch (`.rafa/specs/rafa-579-loop-run-ends-delivered.md`,
 * #576). `loop.wrapUp.retries` (`config-schema-wrap-up.ts`) says how
 * many of these a run spawns before the runner opens the pull request
 * itself.
 *
 * A retry is a wrap-up, not a new kind of session: it still has to sync
 * the branch with the base, rewrite the release fragment's notes,
 * promote the listed lessons, commit, push and open the pull request,
 * and the earlier session may have done any part of that or none. So
 * the prompt is {@link buildWrapUpPrompt}'s, built with no open pull
 * request and the provider the caller resolved, which under `gh` gives
 * it the `gh pr create --base <base>` bullet over
 * the run's base as `runWrapUp` resolved it once, with the list of the
 * test files red only in a suite step the first one carried
 * (`start/step-only-report.ts`), since the retry is the session whose
 * pull request body holds it, with the branch's older-work reading
 * `runWrapUp` read once for the first wrap-up and never reads again
 * (`start/claim-catch-up.ts`, #1712), so a branch holding work older
 * than the run's claim commit is told not to merge the base on the
 * retry as on the first session, and one bullet
 * more: {@link missingPullRequestBullet}, saying the pull request is
 * missing and quoting the earlier session's final message.
 *
 * That bullet goes SECOND, straight below the first line. The first
 * line stays the `wrap-up` classifier key `effort/classify.ts` buckets
 * on, so a retry session is counted as a wrap-up; and the session reads
 * why it was spawned before the steps it is asked to repeat, rather than
 * after a plan that can run to hundreds of lines.
 *
 * The final message is what the earlier session wrote to stdout, as
 * `runClaudeCaptured` (`core/loop/claude.ts`) answers it: the CLI runs with
 * `-p` in text mode, where stdout is the session's final message. It is
 * quoted whole, each line behind `> ` and indented under the bullet, so
 * a fence or a heading inside it stays inside the quote and cannot read
 * as a section of this prompt. A message that is empty or only
 * whitespace — a session that crashed before answering — is named as
 * such instead of being quoted as an empty block.
 *
 * The provider is handed through and never defaulted (#977), as the
 * first wrap-up's is. `runWrapUp` (`start/wrap-up-run.ts`) delivers no
 * pull request under `pr.provider: none`, so it spawns no retry there;
 * a prompt built under `none` all the same carries no `gh pr create`
 * bullet, only the missing-pull-request bullet above the first
 * prompt's. {@link retryWrapUp} hands the same provider to
 * `runWrapUpSession` as `WrapUpSessionRun.provider`, so a retry spawned
 * under `none` would ask `gh` for no pull request in its promotion
 * check either (#1051).
 *
 * ## Spawning one
 *
 * {@link retryWrapUp} spawns the session through `runWrapUpSession`
 * (`start/wrap-up.ts`), the first wrap-up's own runner: the same lessons
 * read, served flags, stamp, checkout and promotion check. It answers
 * the retry's final message in turn, so a second retry quotes the
 * first retry and not the original session.
 *
 * A retry is handed NO release record. It runs after `finishRelease`
 * (`start/release-stage.ts`) has verified, committed and pushed the
 * fragment, so the release bullets, which ask for an uncommitted
 * rewrite the loop commits afterwards, would ask for an edit nothing
 * verifies or commits, and would leave the dirty tree the runner then
 * refuses to open a pull request over (`start/runner-pr.ts`).
 */
import type { OlderWorkReading } from './claim-catch-up.js';
import type { RunStepOnly } from './step-only-report.js';
import type { WrapUpLearning } from './wrap-up.js';
import type { ClaudeSettingSource, PrProvider } from '@open-tomato/rafa/core/config/sections';
import type { CapturingSpawner } from '@open-tomato/rafa/core/loop';
import type { SessionServing , InstinctRecord } from '@open-tomato/rafa-inventory';
import type { ReleasePreparation } from '@open-tomato/rafa-release';

import { loopWrapUpRetried } from '../output/messages.js';

import { buildWrapUpPrompt, runWrapUpSession } from './wrap-up.js';

/** What a retry wrap-up prompt is built from. */
export interface WrapUpRetryPrompt {
  /** The run's branch, the one with no open pull request. */
  readonly branch: string;
  /** The run's base branch, the one the create bullet names. */
  readonly base: string;
  /** The plan the run executed, appended whole as the wrap-up's is. */
  readonly planContent: string;
  /** The run's `pr.provider`, as the first wrap-up was given it. */
  readonly provider: PrProvider;
  /** Step 1's release record, as the first wrap-up was given it, or null. */
  readonly release: ReleasePreparation | null;
  /** The lessons to promote, as the first wrap-up was given them. */
  readonly lessons: readonly InstinctRecord[];
  /** The earlier wrap-up session's final message: its captured stdout. */
  readonly previousMessage: string;
  /** The test files red only in a suite step, as the first wrap-up was given them; none when left out. */
  readonly stepOnly?: readonly RunStepOnly[];
  /** The branch's `readOlderWork` reading, as the first wrap-up was given it; none read, keeping the merge, when left out or null. */
  readonly olderWork?: OlderWorkReading | null;
}

/** The earlier message, each line quoted and indented under the bullet. */
function quoted(message: string): readonly string[] {
  return message
    .trimEnd()
    .split('\n')
    .map((line) => line.trimEnd() === ''
      ? '  >'
      : `  > ${line.trimEnd()}`);
}

/**
 * The bullet saying the pull request is missing, followed by the
 * earlier session's final message as a quote, or by a line saying it
 * left none.
 */
export function missingPullRequestBullet(branch: string, previousMessage: string): readonly string[] {
  const opening = `* The pull request is MISSING. An earlier wrap-up session on this run ended, and no open pull request exists for ${branch}. Check what it left — whether the base is merged, what is committed, whether the branch is pushed — finish whatever of the steps below it did not, and open the pull request: this run is not finished until it is open.`;
  if (previousMessage.trim() === '') {
    return [opening, '  The earlier session left no final message.'];
  }
  return [opening, '  Its final message follows, quoted:', '', ...quoted(previousMessage), ''];
}

/**
 * Builds the retry wrap-up prompt: the wrap-up prompt with no open pull
 * request, and {@link missingPullRequestBullet} straight below its first
 * line. The caller stamps it (`start/stamp.ts`), as it does the first.
 */
export function buildWrapUpRetryPrompt(retry: WrapUpRetryPrompt): string {
  const first = buildWrapUpPrompt(retry.branch, retry.base, retry.planContent, retry.provider, null, retry.release, retry.lessons, retry.stepOnly, retry.olderWork ?? null);
  const [classifierKey, ...rest] = first.split('\n');
  return [
    classifierKey,
    ...missingPullRequestBullet(retry.branch, retry.previousMessage),
    ...rest,
  ].join('\n');
}

/** What one retry session is spawned from; see the module note. */
export interface WrapUpRetryRun {
  /** The earlier wrap-up session's final message. */
  readonly previousMessage: string;
  /** The run's branch, with no open pull request. */
  readonly branch: string;
  /** The run's base branch, as `runWrapUp` resolved it once. */
  readonly base: string;
  /** The plan the run executed. */
  readonly planContent: string;
  /** The run's `pr.provider`, as the caller resolved it; required, with no default. */
  readonly provider: PrProvider;
  /** The setting sources every session the run spawns loads. */
  readonly settingSources: readonly ClaudeSettingSource[];
  /** What the session is served against, or null to serve nothing. */
  readonly serving: SessionServing | null;
  /** Where the lessons to promote are read, or null to list none. */
  readonly learning: WrapUpLearning | null;
  /** The run's checkout, where the session is spawned. */
  readonly checkout: string;
  /** The test files red only in a suite step, listed for the pull request body; none when left out. */
  readonly stepOnly?: readonly RunStepOnly[];
  /** The branch's `readOlderWork` reading, the one `runWrapUp` read once for the first wrap-up; none read, keeping the merge, when left out or null. */
  readonly olderWork?: OlderWorkReading | null;
  /** The spawner; `spawnClaudeCaptured` when left out. */
  readonly spawn?: CapturingSpawner;
}

/**
 * Spawns one retry wrap-up session over {@link buildWrapUpRetryPrompt},
 * with no release record, and answers its final message; see the module
 * note. The run's provider goes to the prompt and to the session's
 * promotion check alike, never a default.
 */
export function retryWrapUp(run: WrapUpRetryRun): Promise<string> {
  const { branch, base, planContent, provider, previousMessage } = run;
  const stepOnly = run.stepOnly ?? [];
  const olderWork = run.olderWork ?? null;
  return runWrapUpSession({
    buildPrompt: (lessons) => buildWrapUpRetryPrompt({ branch, base, planContent, provider, release: null, lessons, previousMessage, stepOnly, olderWork }),
    settingSources: run.settingSources,
    serving: run.serving,
    learning: run.learning,
    checkout: run.checkout,
    branch,
    provider,
    succeeded: loopWrapUpRetried(),
    ...(run.spawn === undefined
      ? {}
      : { spawn: run.spawn }),
  });
}
