/**
 * Tests for the retry wrap-up prompt (`wrap-up-retry.ts`).
 *
 * The first wrap-up prompt, built from the same arguments, is the
 * control throughout: what a case asserts present in the retry prompt
 * it asserts absent from the first one, so a `toContain` cannot pass on
 * a phrase both prompts carry anyway. The classifier key is read with
 * the classifier itself, as `wrap-up.test.ts` reads it.
 *
 * The retry's create bullet names the run's base, `integration` here as
 * `pr.base: integration` resolves it, and the cases read that the
 * session `retryWrapUp` spawns is handed the same base.
 *
 * Every case builds under `gh`, the provider a retry is spawned under:
 * `runWrapUp` delivers nothing, so retries nothing, under `none`. One
 * case reads that the provider is handed on all the same, a prompt
 * built under `none` holding no `gh pr` (#977), with the `gh` prompt as
 * its control.
 *
 * A group covers the branch's older-work reading (#1696, #1712), which
 * `runWrapUp` reads once and hands the retry through `deliverySeamsIn`:
 * an `older-work` reading renders a retry prompt with no `git merge`
 * and the recut line, an `own-only` one the merge bullet, and the
 * retry with no reading, which keeps the merge, is the control.
 *
 * `retryWrapUp` is driven through a stand-in spawner with no learning
 * and no serving, so no session, git or `gh` is reached: the cases read
 * the prompt it spawned, the directory it spawned in, and the message it
 * answered.
 */
import type { ClaimCatchUpReading, OlderWorkReading } from './claim-catch-up.js';
import type { CapturedSpawnOptions } from '@open-tomato/rafa/core/loop';
import type { ReleaseSkipped } from '@open-tomato/rafa-release/release/prepare';

import { setActiveOutput } from '@open-tomato/rafa/core/output';
import { sinkOutput } from '@open-tomato/rafa/tests/output-sinks';
import { classifyPromptContent } from '@open-tomato/rafa-effort/effort/classify';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { recutLine } from './preflight-claim.js';
import { withStamp } from './stamp.js';
import { runStepOnlyOf, STEP_ONLY_HEADING, stepOnlySection } from './step-only-report.js';
import { buildWrapUpRetryPrompt, missingPullRequestBullet, retryWrapUp } from './wrap-up-retry.js';
import { buildWrapUpPrompt, NO_PULL_REQUEST_BULLET } from './wrap-up.js';

/** The branch a case builds its prompt on. */
const BRANCH = 'feat/rafa-579-loop-run-ends-delivered';

/** A plan body standing in for the `full` rendering appended below. */
const PLAN = '# Plan: loop run ends delivered\n\n- [ ] A task\n';

/** The run's base, as `runWrapUp` resolves it under `pr.base: integration`. */
const BASE = 'integration';

/** A final message as a session that stopped before `gh pr create` might write it. */
const MESSAGE = [
  'Merged origin/main and pushed the branch.',
  '',
  '```rafa:promoted',
  'lesson-a → context/workflow.md',
  '```',
].join('\n');

/** The retry prompt over {@link MESSAGE}, with no release and no lesson. */
function retryPrompt(previousMessage: string = MESSAGE): string {
  return buildWrapUpRetryPrompt({
    branch: BRANCH,
    base: BASE,
    planContent: PLAN,
    provider: 'gh',
    release: null,
    lessons: [],
    previousMessage,
  });
}

describe('the retry wrap-up prompt', () => {
  test('keeps the wrap-up classifier key as its first line', () => {
    const prompt = retryPrompt();

    expect(prompt.split('\n')[0]).toBe('* Read `@progress.txt` in full.');
    expect(classifyPromptContent(prompt)).toBe('wrap-up');
  });

  test('says the pull request is missing, naming the branch, where the first prompt does not', () => {
    const first = buildWrapUpPrompt(BRANCH, BASE, PLAN, 'gh', null);

    expect(retryPrompt()).toContain(`The pull request is MISSING. An earlier wrap-up session on this run ended, and no open pull request exists for ${BRANCH}.`);
    expect(first).not.toContain('MISSING');
  });

  test('puts the missing-pull-request bullet second, above every other step', () => {
    const lines = retryPrompt().split('\n');

    expect(lines[1]).toStartWith('* The pull request is MISSING.');
    expect(lines.findIndex((line) => line.includes(`git fetch origin ${BASE}`))).toBeGreaterThan(1);
  });

  test('quotes every line of the earlier final message under the bullet', () => {
    const prompt = retryPrompt();

    expect(prompt).toContain([
      '  Its final message follows, quoted:',
      '',
      '  > Merged origin/main and pushed the branch.',
      '  >',
      '  > ```rafa:promoted',
      '  > lesson-a → context/workflow.md',
      '  > ```',
      '',
    ].join('\n'));
  });

  test('leaves no line of the message unquoted, so its fence cannot open a block of the prompt', () => {
    const prompt = retryPrompt();

    expect(prompt.split('\n')).not.toContain('```rafa:promoted');
    expect(prompt.split('\n')).toContain('  > ```rafa:promoted');
  });

  test('says the earlier session left no message instead of quoting an empty one', () => {
    for (const empty of ['', '  \n\n ']) {
      const prompt = retryPrompt(empty);

      expect(prompt).toContain('  The earlier session left no final message.');
      expect(prompt).not.toContain('Its final message follows');
      expect(prompt).not.toContain('  >');
    }
  });

  test('a message answers the quote and not the no-message line', () => {
    const prompt = retryPrompt();

    expect(prompt).toContain('Its final message follows');
    expect(prompt).not.toContain('left no final message');
  });

  test('drops trailing whitespace and trailing blank lines of the message', () => {
    expect(missingPullRequestBullet(BRANCH, 'done.  \n\n\n')).toEqual([
      expect.stringContaining('* The pull request is MISSING.') as unknown as string,
      '  Its final message follows, quoted:',
      '',
      '  > done.',
      '',
    ]);
  });

  test('asks for `gh pr create --base integration`, never the edit of an open pull request', () => {
    const prompt = retryPrompt();

    expect(prompt).toContain(`No open PR was found for ${BRANCH}: open one with \`gh pr create --base integration\`.`);
    expect(prompt).not.toContain('`gh pr create`');
    expect(prompt).not.toContain('is already open for');
  });

  test('hands the provider on, so a prompt built under none holds no `gh pr`', () => {
    const underNone = buildWrapUpRetryPrompt({
      branch: BRANCH,
      base: BASE,
      planContent: PLAN,
      provider: 'none',
      release: null,
      lessons: [],
      previousMessage: 'Pushed the branch.',
    });

    expect(underNone).not.toContain('gh pr');
    expect(underNone).toContain(NO_PULL_REQUEST_BULLET);

    // The control: the same retry under `gh` holds the create bullet,
    // so the absence above is the provider's.
    expect(retryPrompt('Pushed the branch.')).toContain('gh pr create');
    expect(retryPrompt('Pushed the branch.')).not.toContain(NO_PULL_REQUEST_BULLET);
  });

  test('names the base it is handed, not a default', () => {
    const onMain = buildWrapUpRetryPrompt({
      branch: BRANCH,
      base: 'main',
      planContent: PLAN,
      provider: 'gh',
      release: null,
      lessons: [],
      previousMessage: MESSAGE,
    });

    // The control for the case above: the same retry over another base
    // names that base and not `integration`.
    expect(onMain).toContain('`gh pr create --base main`');
    expect(onMain).not.toContain('--base integration');
  });

  test('is the first wrap-up prompt with the bullet inserted, the plan still appended whole', () => {
    const skipped: ReleaseSkipped = {
      kind: 'skipped',
      reason: 'disabled',
      sentence: 'no release fragment: release.enabled is false in this project',
      level: 'minor',
      levelSource: 'plan',
      notesLevel: null,
      problems: [],
    };
    const first = buildWrapUpPrompt(BRANCH, BASE, PLAN, 'gh', null, skipped, []);
    const retry = buildWrapUpRetryPrompt({
      branch: BRANCH,
      base: BASE,
      planContent: PLAN,
      provider: 'gh',
      release: skipped,
      lessons: [],
      previousMessage: MESSAGE,
    });
    const bullet = missingPullRequestBullet(BRANCH, MESSAGE);
    const retryLines = retry.split('\n');

    expect([retryLines[0], ...retryLines.slice(1 + bullet.length)].join('\n')).toBe(first);
    expect(retry).toEndWith(PLAN);
    expect(retry).toContain('This pull request ships NO release fragment: no release fragment: release.enabled is false in this project.');
  });
});

describe('the retry wrap-up prompt\'s files red only in a suite step', () => {
  const items = runStepOnlyOf([{
    kind: 'pre-wrap-up',
    scope: 'full',
    command: ['bun', 'test'],
    exitCode: 1,
    summary: 'Ran 3 tests across 2 files. [1.00ms]',
    failures: [{ file: 'src/b.test.ts', name: 'b > only' }],
    newFailures: [],
    stepOnly: [{ file: 'src/b.test.ts', tests: ['b > only'], errorLines: [], position: 2, before: ['src/a.test.ts'] }],
  }]);

  test('carries the section the first wrap-up prompt carries, since the retry is the session that opens the pull request', () => {
    const retry = buildWrapUpRetryPrompt({ branch: BRANCH, base: BASE, planContent: PLAN, provider: 'gh', release: null, lessons: [], previousMessage: MESSAGE, stepOnly: items });

    expect(retry).toContain(stepOnlySection(items).join('\n'));
    expect(retry.split('\n')[0]).toBe(buildWrapUpPrompt(BRANCH, BASE, PLAN, 'gh').split('\n')[0] ?? '');
  });

  test('carries none when the run holds no such file', () => {
    expect(retryPrompt()).not.toContain(STEP_ONLY_HEADING);
  });
});

/** The branch as `readClaimCatchUp` reads it: behind its base, an older stretch's commit and a task commit on it. */
const BEHIND: Extract<ClaimCatchUpReading, { kind: 'behind' }> = {
  kind: 'behind',
  branch: BRANCH,
  base: BASE,
  behind: 3,
  ahead: 3,
  mergeBase: 'a'.repeat(40),
  baseTip: 'b'.repeat(40),
  workCommits: 2,
  firstWork: { sha: 'e'.repeat(40), subject: 'rafa-579: the task' },
  claimCommits: ['d'.repeat(40)],
};

/** A branch with an older stretch's commit below the run's claim commit (#1696). */
const OLDER_WORK: OlderWorkReading = { kind: 'older-work', branch: BRANCH, base: BASE, claimCommit: 'd'.repeat(40), olderWork: 1, catchUp: BEHIND };

/** A branch holding only the run's own task commits above its claim commit (#1712). */
const OWN_ONLY: OlderWorkReading = { kind: 'own-only', branch: BRANCH, base: BASE, claimCommit: 'd'.repeat(40) };

/** The merge bullet every wrap-up prompt carries unless its branch holds older work. */
const MERGE_BULLET = `* BEFORE pushing, bring the branch up to date with the base: \`git fetch origin ${BASE}\` then \`git merge origin/${BASE}\`.`;

/** The retry prompt over {@link MESSAGE} and the older-work reading `olderWork`. */
function retryOver(olderWork: OlderWorkReading): string {
  return buildWrapUpRetryPrompt({ branch: BRANCH, base: BASE, planContent: PLAN, provider: 'gh', release: null, lessons: [], previousMessage: MESSAGE, olderWork });
}

describe('the retry wrap-up prompt over the branch\'s older-work reading (#1696, #1712)', () => {
  test('names no `git merge` for an older-work branch, and names the recut line once', () => {
    const retry = retryOver(OLDER_WORK);

    expect(retry).not.toContain('git merge');
    expect(retry).toContain('* Do NOT merge `origin/integration` into this branch');
    expect(retry.split('\n').filter((line) => line.includes(recutLine(BEHIND)))).toHaveLength(1);
    expect(retry.split('\n')[1]).toStartWith('* The pull request is MISSING.');

    // The control: the same retry with no reading names the merge, so
    // the absence above is the reading's.
    expect(retryPrompt()).toContain(MERGE_BULLET);
  });

  test('keeps the merge bullet for an own-only branch, the retry byte for byte the one with no reading', () => {
    const retry = retryOver(OWN_ONLY);

    expect(retry).toContain(MERGE_BULLET);
    expect(retry).not.toContain('Do NOT merge');
    expect(retry).toBe(retryPrompt());
  });

  test('is the first wrap-up prompt over the same reading with the bullet inserted', () => {
    for (const reading of [OLDER_WORK, OWN_ONLY]) {
      const first = buildWrapUpPrompt(BRANCH, BASE, PLAN, 'gh', null, null, [], [], reading);
      const retryLines = retryOver(reading).split('\n');
      const bullet = missingPullRequestBullet(BRANCH, MESSAGE);

      expect([retryLines[0], ...retryLines.slice(1 + bullet.length)].join('\n')).toBe(first);
    }
  });
});

/** What one stand-in spawn was handed. */
interface Spawned {
  readonly prompt: string;
  readonly options: CapturedSpawnOptions | undefined;
}

describe('retryWrapUp', () => {
  const errors: string[] = [];
  const infos: string[] = [];

  beforeEach(() => {
    errors.length = 0;
    infos.length = 0;
    setActiveOutput(sinkOutput({ error: (line) => errors.push(line), info: (line) => infos.push(line) }));
  });

  afterEach(() => {
    setActiveOutput(null);
  });

  /** One retry over a stand-in spawner answering `exitCode` and `stdout`. */
  async function retryWith(exitCode: number, stdout: string, olderWork?: OlderWorkReading): Promise<{ readonly answer: string; readonly spawned: readonly Spawned[] }> {
    const spawned: Spawned[] = [];
    const answer = await retryWrapUp({
      ...(olderWork === undefined
        ? {}
        : { olderWork }),
      previousMessage: MESSAGE,
      branch: BRANCH,
      base: BASE,
      planContent: PLAN,
      provider: 'gh',
      settingSources: ['project'],
      serving: null,
      learning: null,
      checkout: '/scratch/checkout',
      spawn: (_args, prompt, options) => {
        spawned.push({ prompt, options });
        return Promise.resolve({ exitCode, stdout });
      },
    });
    return { answer, spawned };
  }

  test('spawns one session in the checkout with the stamped retry prompt and no release record', async () => {
    const { spawned } = await retryWith(0, 'Opened #601.');

    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.options?.cwd).toBe('/scratch/checkout');
    // No release bullet of any kind: the fragment is already committed
    // when a retry runs (see the module note).
    expect(spawned[0]?.prompt).toBe(withStamp(retryPrompt()));
    expect(spawned[0]?.prompt).toContain('  > Merged origin/main and pushed the branch.');
    expect(spawned[0]?.prompt).toContain('`gh pr create --base integration`');
  });

  test('spawns the prompt over the older-work reading it is handed, with no `git merge`', async () => {
    const { spawned } = await retryWith(0, 'Opened #601.', OLDER_WORK);

    expect(spawned[0]?.prompt).toBe(withStamp(retryOver(OLDER_WORK)));
    expect(spawned[0]?.prompt).not.toContain('git merge');

    // The control: an own-only reading reaches the session with the merge.
    const own = await retryWith(0, 'Opened #601.', OWN_ONLY);
    expect(own.spawned[0]?.prompt).toContain(MERGE_BULLET);
  });

  test('answers its own final message, so the next retry quotes this one', async () => {
    const { answer } = await retryWith(0, 'Retry message.\n');

    expect(answer).toBe('Retry message.\n');
    expect(infos).toEqual(['\n✅ Retry wrap-up session ended; the loop checks for the pull request again.']);
  });

  test('answers the final message of a session that failed too, reporting the failure', async () => {
    const { answer } = await retryWith(1, 'Stopped before gh pr create.');

    expect(answer).toBe('Stopped before gh pr create.');
    expect(errors).toEqual(['\n❌ Failed to preserve progress (exit 1). Please try again.']);
    expect(infos).toEqual([]);
  });
});
