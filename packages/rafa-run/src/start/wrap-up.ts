/**
 * The session the loop runs once the tracker holds no task left.
 *
 * `start()` hands {@link preserveProgress} the plan it was started on,
 * the setting sources its config resolved to, and the release
 * preparation `start/release-stage.ts` made just before the call; and
 * the session built here, loading settings from those sources,
 * promotes the lessons the learning library names promotable, syncs
 * the branch with its base unless it holds work older than the run's
 * claim commit (#1696, #1712), commits, pushes and opens or updates the PR. `start()` finishes that release
 * and then waits on the PR's checks after it returns, once it has read
 * that a PR is open: a session that ended with none is followed by the
 * retry sessions `start/wrap-up-retry.ts` spawns through
 * {@link runWrapUpSession}, handed this one's final message, and then by
 * the PR the runner opens itself (`start/wrap-up-run.ts`). The line naming
 * whether the session succeeded goes
 * through the active output (`core/output/active.ts`): a message on
 * success, and `error` on a failure, which does not stop `start()`.
 * So does a warning for each rafa-tier winner the session is not
 * served, at `warn`.
 *
 * The session's `rafa:promoted` answer is checked once it has
 * succeeded (`start/promoted-check.ts`): the loop, not the session, sets
 * `promoted_to` on each lesson whose named path changed, and puts one
 * line naming every lesson left unanswered or unchanged in the PR body.
 *
 * The session runs in the run's checkout (`start/checkout.ts`), and so
 * does every git and `gh` reading made around it: the branch, its open
 * PR, the HEAD the promotion check compares against and the PR body that
 * check writes to. The lessons are read from the learning adapter over
 * the project root, which holds the store; the two are one directory
 * unless the loop runs in a linked worktree.
 *
 * Under `pr.provider: none` there is no pull request to read (#847)
 * and none to ask for (#977): {@link preserveProgress} is handed the
 * provider the caller resolved, makes neither lookup, and hands the
 * provider on to {@link buildWrapUpPrompt}. The prompt then carries no
 * bullet that opens, edits, titles or describes a pull request, and
 * {@link NO_PULL_REQUEST_BULLET} in their place, saying the run ends
 * with the branch pushed. The line a session that exits 0 ends with
 * names the provider as `none` and promises no retry, since
 * `start/wrap-up-run.ts` delivers nothing under it.
 *
 * The promotion check is the third such reading (#1051).
 * {@link runWrapUpSession} takes the provider as
 * {@link WrapUpSessionRun.provider}, from {@link preserveProgress} and
 * from `retryWrapUp` (`start/wrap-up-retry.ts`), and under `none` makes
 * no pull request reader: it hands `checkWrapUpAnswer` a null `pulls`,
 * and the line naming the lessons left unanswered or unchanged is
 * printed with the provider as the reason, in place of a `gh` lookup.
 *
 * The prompt's first line is the `wrap-up` classifier key, and
 * `PROMPT_SHAPES` in `effort/classify.ts` names this file as the source
 * its drift guard reads that literal from.
 */
import type { OlderWorkReading } from './claim-catch-up.js';
import type { TaskLearning } from './dispatch.js';
import type { RunStepOnly } from './step-only-report.js';
import type { ClaudeSettingSource, PrProvider } from '@open-tomato/rafa/core/config/sections';
import type { CapturingSpawner } from '@open-tomato/rafa/core/loop';
import type { Learning, Message } from '@open-tomato/rafa/ports';
import type { SessionServing , InstinctRecord } from '@open-tomato/rafa-inventory';
import type { PullRequests } from '@open-tomato/rafa-pr';
import type {
  ReleasePreparation,
  ReleasePrepared,
  ReleaseSkipped,
} from '@open-tomato/rafa-release';

import { posix } from 'node:path';

import { CORE_ADAPTER_REGISTRY } from '@open-tomato/rafa/core/adapters';
import { runClaudeCaptured } from '@open-tomato/rafa/core/loop';
import { activeOutput, sayTo } from '@open-tomato/rafa/core/output';
import { getCurrentBranch } from '@open-tomato/rafa/utils/git';
import { serveSession , promotable } from '@open-tomato/rafa-inventory';
import { createGitRunner, ghPullRequestsIn, mechanicalConflictBullet } from '@open-tomato/rafa-pr';

import { loopProgressPreserved, loopWrapUpSessionEnded } from '../output/messages.js';
import { milestone } from '../output/milestone.js';

import { recutLine } from './preflight-claim.js';
import { checkWrapUpAnswer, readHead } from './promoted-check.js';
import { withStamp } from './stamp.js';
import { stepOnlySection } from './step-only-report.js';

/**
 * Assembles the prompt the end-of-run wrap-up session is given.
 *
 * Its FIRST LINE is a classifier key: `effort/classify.ts` buckets a
 * session whose prompt begins with it as `wrap-up`. So the plan is
 * APPENDED below the instructions and never placed above them, and the
 * stamp {@link withStamp} adds lands after the plan.
 *
 * The plan goes in WHOLE whatever injection mode the run's task
 * sessions were dispatched under, which is why this takes the plan and
 * no mode: there is no mode to get wrong. `full` renders the plan
 * document byte for byte (`plan/inject.ts`), so what is appended here
 * is the `full` rendering. The session titles the PR `rafa-<n>:
 * <title>` from the plan title and the `issue: <n>` its `rafa:plan`
 * block carries, closes that issue from the body with `Closes #<n>`,
 * adds one `Closes #<m>` line per number of the block's `closes:` list,
 * no number twice,
 * and summarises the work of every stage, and a `stage` or `task`
 * rendering holds one stage, or one task line.
 *
 * The merge-conflict bullet is NOT written here: it is
 * `mechanicalConflictBullet()` from `pr/conflict-sentence.ts`, the one
 * source the pinned resolve plans read the same sentence from
 * (`pr/plans/load.ts`), so this prompt and those plans cannot drift on
 * what an agent does with a conflicted lockfile. It sits mid-list, and
 * the first line above it stays the classifier key.
 *
 * `base` is the run's base branch, as `runWrapUp` resolved it once
 * (`start/wrap-up-run.ts`): `pr.base`, else `origin/HEAD`'s target,
 * else `main`. The create bullet names it as `gh pr create --base
 * <base>`, since a bare `gh pr create` opens against the repository's
 * default branch whatever the run's base is. The sync bullet fetches
 * and merges `origin/<base>`, and the lockfile bullet restores
 * `bun.lock` from `origin/<base>`: a run on `pr.base: integration`
 * that merged `origin/main` would open a pull request against
 * `integration` carrying main's commits, and its lockfile would match
 * neither branch. It is required, with no
 * default: a default of `main` would be the same mistake for every
 * caller that left it out. The already-open bullet names no base: it
 * asks for a push and a `gh pr edit` of the body, and this session is
 * not asked to move a pull request it did not open.
 *
 * `provider` is the run's `pr.provider` as the caller resolved it. It
 * is required, as `base` is: a default of `gh` would let a caller
 * forget it and ask a `none` run for a pull request (#977). Under
 * `none` the prompt leaves out the four bullets that only find the
 * issue number for, title or describe a pull request
 * ({@link pullRequestNamingBullets}), and writes
 * {@link NO_PULL_REQUEST_BULLET} where the create or edit bullet goes,
 * whatever `openPullRequest` holds. The merge with the base, the frozen
 * install check, the release bullets, the commit and push, and the
 * sections below the bullets are written as under any provider. Under
 * every other provider the prompt is what it was before the argument
 * existed.
 *
 * `openPullRequest` is the branch's open PR as the loop read it before
 * the session, or null when it found none. The session is told which
 * rather than asked to look, so whether to create or to edit is decided
 * here, and only a create that meets an existing PR is left to it.
 *
 * `release` is step 1's record, as `release/prepare.ts` answered it
 * before this session was spawned, and null when no preparation was
 * attempted at all — a wrap-up run outside the release stage, which
 * then gets no release bullet of any kind. Step 2 of the release is
 * the whole of what those bullets ask for
 * (`.rafa/specs/rafa-367-releases-settle-base-branch.md`): rewrite the
 * raw notes inside the plan's fragment into one line per area, touching
 * nothing else. {@link releaseBullets} holds why each of them is worded
 * the way it is.
 *
 * `lessons` is what {@link lessonsToPromote} answered before the
 * session: the records `promotable` (`learning/bless.ts`) names at the
 * run's `learning.promote.after` and `learning.promote.minConfidence`.
 * The session is no longer asked to read `progress.txt` and judge what
 * to keep; code picks the lessons, and {@link lessonsSection} lists
 * them under `## Lessons to promote` with the `rafa:promoted` block the
 * session answers them in (`start/promoted.ts` reads it). With no
 * lesson the section is not written at all, not even its heading.
 *
 * `stepOnly` is the test files the run's suite steps read red only in
 * the step, green when run alone, as `readRunStepOnly`
 * (`start/step-only-report.ts`) reads them off the run's record. They
 * blocked nothing, so the pull request body is where a reviewer learns
 * of them: `stepOnlySection` lists them below the bullets and above the
 * lessons, with the heading the session is asked to put them under.
 * With no such file that section is not written either.
 *
 * `olderWork` is what `readOlderWork` (`start/claim-catch-up.ts`)
 * read of the branch against `origin/<base>` before the session, or
 * null when nothing was read. An `older-work` reading, work commits
 * below the run's claim commit past a base that has moved on, swaps the
 * merge, conflict and lockfile bullets for one bullet that forbids the
 * merge and names the recut line (#1696); every other reading, the
 * run's own task commits above its claim (`own-only`, #1712) and a
 * branch with no claim commit of this store (`no-claim`) among them,
 * and null, leaves the prompt byte for byte what it was before the
 * argument existed. See {@link syncBullets}.
 */
export function buildWrapUpPrompt(
  branch: string,
  base: string,
  planContent: string,
  provider: PrProvider,
  openPullRequest: number | null = null,
  release: ReleasePreparation | null = null,
  lessons: readonly InstinctRecord[] = [],
  stepOnly: readonly RunStepOnly[] = [],
  olderWork: OlderWorkReading | null = null,
): string {
  return [
    '* Read `@progress.txt` in full.',
    '* `@progress.txt` above names the file `progress.txt` at the repo root; the `@` is a reference marker, never part of a path. Do not create or write a file whose name starts with `@`.',
    ...pullRequestNamingBullets(branch, provider),
    ...syncBullets(branch, base, olderWork),
    ...releaseBullets(release),
    `* Commit these changes and push them to the CURRENT branch (${branch}). Never create a branch here: the work under review is this branch's, and a second branch splits one plan across two reviews.`,
    pullRequestStep(branch, base, provider, openPullRequest),
    '* Do not include Claude attribution in the commit or PR message.',
    ...stepOnlySection(stepOnly),
    ...lessonsSection(lessons),
    '',
    'The plan this run executed follows, in full.',
    '',
    planContent,
  ].join('\n');
}

/**
 * The bullets that bring the branch up to date with `origin/<base>`
 * before the push: the merge, the conflict sentence and the lockfile
 * check, as every prompt carried them before #1696.
 *
 * For an `older-work` reading they are one bullet instead, which
 * forbids the merge and names the recut line {@link recutLine} words
 * for the claim check's refusal (`./preflight-claim.ts`, #1669), over
 * the branch's `behind` reading the older-work reading carries. Such a
 * branch holds an older stretch's work below the run's claim commit,
 * which a merge would carry into this pull request. The run's own task
 * commits, above its claim commit, never count: a branch holding only
 * those reads `own-only` and keeps the merge (#1712). The session is
 * told never to run the recut line itself: it resets the branch to the
 * base and keeps only the claim commits, so the run's own task commits
 * would go with it.
 */
function syncBullets(branch: string, base: string, olderWork: OlderWorkReading | null): readonly string[] {
  if (olderWork?.kind === 'older-work') {
    const notClaims = olderWork.olderWork === 1
      ? '1 commit below this run\'s claim commit is not a claim'
      : `${String(olderWork.olderWork)} commits below this run's claim commit are not claims`;
    return [
      `* Do NOT merge \`origin/${base}\` into this branch, and do not rebase it: ${branch} is behind \`origin/${base}\` and ${notClaims}, an older stretch's work that a merge would carry into this pull request. Push the branch as it stands, and end your final message with the line that recuts it from the base, for the operator to weigh: \`${recutLine(olderWork.catchUp)}\`. Never run that line yourself: it resets ${branch} to \`origin/${base}\` and keeps only its claim commits, so this run's own work would go with it.`,
    ];
  }
  return [
    `* BEFORE pushing, bring the branch up to date with the base: \`git fetch origin ${base}\` then \`git merge origin/${base}\`. A branch that conflicts with ${base} gets NO CI run at all — GitHub cannot build \`refs/pull/<n>/merge\` for it — so a conflicted PR is a plan reported finished whose code was never once checked. Resolving here, where the plan's context is still loaded, is the cheapest place it will ever be.`,
    mechanicalConflictBullet(),
    `* If the merge touched \`bun.lock\` or any \`package.json\`, run \`bun install --frozen-lockfile\` and require it to pass BEFORE pushing. It is the one-second local reproduction of the CI install step, and it catches a lockfile that no longer matches the merged manifests — the failure mode where every CI job dies at its first step and nothing downstream runs. When it fails, do NOT hand-edit the lockfile: restore the base's copy (\`git checkout origin/${base} -- bun.lock\`), run a plain \`bun install\` so this branch's own dependencies are re-added, and confirm the frozen run then passes.`,
  ];
}

/**
 * The four bullets that only serve a pull request: the two that find
 * the plan's issue number, the title with its `Closes #<n>` lines, and
 * the description. None under `pr.provider: none`, where no pull
 * request is opened to carry any of them.
 */
function pullRequestNamingBullets(branch: string, provider: PrProvider): readonly string[] {
  if (provider === 'none') return [];
  return [
    '* Find the plan\'s issue number `<n>`: the plan below carries it in its `rafa:plan` block as `issue: <n>`.',
    `* If the plan carries no \`issue:\` field, read the number from the branch name (${branch}), which is the \`naming.branch\` template with the plan's stub, \`feat/rafa-<n>-<slug>\` by default.`,
    '* Title the PR `rafa-<n>: <title>`, taking `<title>` from the plan title, e.g. "rafa-20: Add pull-request commands". Open the PR body with `Closes #<n>` — the GitHub issue number on its own, never `#rafa-<n>`, since the `rafa-` prefix is this project\'s naming convention and not a GitHub alias. Below `Closes #<n>`, write one more `Closes #<m>` line for each number `<m>` of the plan\'s `closes:` list, in its `rafa:plan` block, never writing a number twice and writing none when the plan has no `closes:` list. If no number was found, title the PR with the plan title alone and write no closing line rather than inventing one.',
    '* Create a concise yet descriptive PR description that summarizes the overall work done based on the completed plan and progress notes.',
  ];
}

/**
 * The bullet a prompt under `pr.provider: none` carries where the
 * create or edit bullet goes (#977): the run ends with the branch
 * pushed. It names no `gh` command, so a session cannot read one off
 * it.
 */
export const NO_PULL_REQUEST_BULLET = '* `pr.provider` is `none` for this project, so this run ends with the branch pushed and no pull request is opened: do not open, edit or look for one.';

/** A lesson's field as one line: trimmed, every whitespace run one space. */
function oneLine(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** One lesson of the list: its id, then its trigger, action and artifact. */
function lessonLines(lesson: InstinctRecord): readonly string[] {
  const artifact = lesson.artifact === undefined || oneLine(lesson.artifact) === ''
    ? 'none'
    : oneLine(lesson.artifact);
  return [
    `- \`${lesson.id}\``,
    `  - trigger: ${oneLine(lesson.trigger)}`,
    `  - action: ${oneLine(lesson.action)}`,
    `  - artifact: ${artifact}`,
  ];
}

/**
 * The `## Lessons to promote` section, or nothing at all when `lessons`
 * is empty.
 *
 * Each field is written on one line, whitespace runs collapsed, so a
 * multi-line action cannot break the list into lines that read as other
 * entries. The page rules are the ones the superseded promotion bullet
 * carried: the page that owns the subject, and the capped `AGENTS.md`
 * pointed from rather than written into. The block's line shapes are
 * the ones `start/promoted.ts` reads, `→` or `->` alike.
 *
 * The section sits below every bullet, so the first line stays the
 * classifier key, and it tells the session to promote BEFORE the
 * commit the bullets above ask for, since the pages it writes belong in
 * that commit.
 */
function lessonsSection(lessons: readonly InstinctRecord[]): readonly string[] {
  if (lessons.length === 0) return [];
  return [
    '',
    '## Lessons to promote',
    '',
    'These lessons recurred across enough task sessions of this project, at a high enough confidence, to belong in its tracked docs. Handle them BEFORE the commit and push above, so the pages you write are in that commit.',
    '',
    ...lessons.flatMap(lessonLines),
    '',
    'For each lesson, EITHER write it into the tracked page that owns its subject — a `context/` page, `README.md`, or a skill under `.claude/skills/` — replacing in the same edit any sentence, bullet or table row it supersedes, OR leave it out and say why. The root `AGENTS.md` is a capped map read into every turn of every session: point at a new page from there if one is needed, never inline the lesson itself.',
    '',
    'Then answer every lesson listed above, and no other, in ONE `rafa:promoted` block in your final message: one line per lesson, its id, an arrow, and either the path you changed or `skipped:` and the reason. A promoted path must be a file this session changed, and a lesson the block does not answer is reported in the pull request body.',
    '',
    '```rafa:promoted',
    '<id> → <path>',
    '<id> → skipped: <reason>',
    '```',
  ];
}

/**
 * The bullet that opens or updates the PR, from the state the loop read.
 *
 * A plan's own close-out may already have opened the PR. A lookup that
 * found none can still be wrong, `gh` being absent or offline, so the
 * create branch keeps the one reading of a refusal that must not turn
 * into a second PR. The create names the run's `base`; the already-open
 * PR's bullet does not.
 *
 * Under `pr.provider: none` it is {@link NO_PULL_REQUEST_BULLET},
 * whatever `openPullRequest` holds: there is no provider to open or
 * edit one through.
 */
function pullRequestStep(branch: string, base: string, provider: PrProvider, openPullRequest: number | null): string {
  if (provider === 'none') return NO_PULL_REQUEST_BULLET;
  return openPullRequest === null
    ? `* No open PR was found for ${branch}: open one with \`gh pr create --base ${base}\`. If it answers that a PR already exists, push to that PR and update its body with \`gh pr edit\`; never open a second PR from a new branch.`
    : `* PR #${openPullRequest} is already open for ${branch}, likely opened by the plan's close-out: push to it and update its body with \`gh pr edit ${openPullRequest}\` so the description covers the promotions this session committed.`;
}

/**
 * The release bullets, as step 1's record leaves them: three when it
 * wrote the plan's fragment, one when it wrote nothing, and none at all
 * when no preparation was attempted.
 *
 * The release splits three ways
 * (`.rafa/specs/rafa-367-releases-settle-base-branch.md`): the loop
 * writes the fragment with the raw notes, the SESSION rewrites those
 * notes, and the loop then verifies and commits. Only the middle third
 * is a prompt, so only the middle third is here. A branch never owns a
 * version number, so no bullet names a version, a changelog heading or
 * a bump. Each bullet exists because `release/verify.ts` refuses
 * something:
 *
 *   - The rewrite is bounded to the notes BELOW the front matter,
 *     because the verification parses the fragment with the reader
 *     settle folds with and refuses one that no longer parses, that
 *     names another plan id, or that carries another level. The bullet
 *     names the fences, the `plan`, `title` and `level` lines and the
 *     trailing newline rather than saying "nothing else" and leaving
 *     the reader to guess how strict that is.
 *   - The fragment is left UNSTAGED because step 3's commit,
 *     `chore: release fragment <plan id>`, holds it alone. A
 *     `git add -A` in this session would put it under the session's
 *     own subject, and the release commit that follows would be empty —
 *     a fragment nothing verified. The same bullet names the version
 *     file, the changelog and the other fragments, since a change to
 *     any of them is the verification's `other-file-changed` refusal.
 *   - The notes go into the pull request body because the body is this
 *     session's to write, and a reader should see what the branch ships
 *     without opening the fragment.
 *
 * A SKIPPED preparation gets one bullet instead of the three, carrying
 * {@link ReleaseSkipped.sentence} verbatim — the same sentence the
 * release stage puts in the body when the session does not, so the two
 * cannot word it differently. It also says to write no fragment and
 * leave the release files alone: a session told only that there is no
 * fragment is a session that might write one by hand, and a
 * hand-written fragment is one no verification ever reads.
 *
 * Every bullet here sits BELOW the prompt's first line, which is the
 * `wrap-up` classifier key; none of them may be moved above it.
 */
function releaseBullets(release: ReleasePreparation | null): readonly string[] {
  if (release === null) return [];
  if (release.kind === 'skipped') return [skippedReleaseBullet(release)];
  return [
    fragmentRewriteBullet(release),
    fragmentFilesBullet(release),
    fragmentBodyBullet(release),
  ];
}

/** The directory the fragment sits in, as the repository names it. */
function fragmentDirectory(prepared: ReleasePrepared): string {
  return posix.dirname(prepared.file.path);
}

/** Step 2 itself: the raw notes below the front matter, and nothing else. */
function fragmentRewriteBullet(prepared: ReleasePrepared): string {
  const { plan, level } = prepared.fragment;
  return `* The loop has already written this pull request's release fragment: \`${prepared.file.path}\`, for plan \`${plan}\` at level \`${level}\`. Rewrite the raw \`- <area>: <summary>\` lines below its front matter into one line per area, in a changelog's voice, and change nothing else in the file: not the \`---\` fences, not the \`plan:\`, \`title:\` or \`level:\` lines, not the blank line after the front matter, and not the file's trailing newline. After this session the loop checks that the fragment still parses, still names plan \`${plan}\` and still carries level \`${level}\`, and a fragment that fails any of those costs this pull request its release fragment. If there are no lines below the front matter, leave the file as it is rather than inventing any.`;
}

/** Why the fragment stays out of this session's commit, and what else stays untouched. */
function fragmentFilesBullet(prepared: ReleasePrepared): string {
  return `* Leave \`${prepared.file.path}\` UNSTAGED and UNCOMMITTED. Do not \`git add\` it, and do not sweep it up with \`git add -A\`, \`git commit -a\` or \`git commit <path>\`: after this session ends the loop checks your rewrite, and then makes its own \`chore: release fragment ${prepared.plan}\` commit holding that file and nothing else. A commit of yours that took it is a release fragment nothing ever verified. Do not edit the version file, the changelog, or any other file under \`${fragmentDirectory(prepared)}/\` either: versions and changelog sections are written on the base branch after the merge, never by this branch, and a change to any of those files costs this pull request its release fragment.`;
}

/** The fragment's notes, carried into the pull request body. */
function fragmentBodyBullet(prepared: ReleasePrepared): string {
  return `* Carry the fragment into the pull request body: its level, \`${prepared.fragment.level}\`, and the note lines you left in it, as a section of the description, so a reader sees what this pull request ships without opening \`${prepared.file.path}\`. Name no version number: the version is chosen on the base branch when the fragments are settled, not here.`;
}

/** The one line a preparation that wrote nothing asks the session for. */
function skippedReleaseBullet(skipped: ReleaseSkipped): string {
  return `* This pull request ships NO release fragment: ${skipped.sentence}. Put that line in the pull request body as it is written here, and leave the fragments directory, the changelog and the version file exactly as you found them — do not write a fragment, an entry or a version by hand, since a release the loop did not prepare is one nothing verifies.`;
}

/**
 * The branch's open PR number as the loop reads it in `checkout` before
 * the session, or null when it has none.
 *
 * A provider that could not be ASKED — `gh` absent, unauthenticated or
 * offline — throws, and that is read as null here rather than stopping
 * the wrap-up: the session still has to promote the findings, commit and
 * push, and the create bullet already carries the reading of a refusal
 * that must not turn into a second PR.
 */
export async function openPullRequestNumber(checkout: string, branch: string): Promise<number | null> {
  try {
    const found = await ghPullRequestsIn(checkout).findOpen(branch);
    return found?.number ?? null;
  } catch {
    return null;
  }
}

/**
 * What {@link lessonsToPromote} reads: the run's learning adapter as a
 * task's lessons are pushed to it (`start/dispatch.ts`), the root it
 * is made over, and the run's two `learning.promote.*` keys.
 */
export interface WrapUpLearning extends TaskLearning {
  /** The project root the adapter holds its lessons under. */
  readonly repoRoot: string;
  /** The run's `learning.promote.after`. */
  readonly promoteAfter: number;
  /** The run's `learning.promote.minConfidence`. */
  readonly promoteMinConfidence: number;
}

/** An error's message, or the value itself as text. */
function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

/**
 * The run's learning adapter, made as a task's is (`start/dispatch.ts`):
 * the kind resolved in its registry, at the run's root, home and bless
 * floor. Throws when no adapter has the kind or it cannot be made.
 */
function wrapUpAdapter(learning: WrapUpLearning): Learning {
  const registry = learning.registry ?? CORE_ADAPTER_REGISTRY;
  return registry.resolve('learning', learning.kind).create({
    repoRoot: learning.repoRoot,
    home: learning.home,
    learningBlessMinConfidence: learning.blessMinConfidence,
  });
}

/**
 * The lessons the wrap-up session is asked to promote: `promotable`
 * over the adapter's blessed set, at the run's `learning.promote.*`
 * keys. Never throws.
 *
 * The port gives no held set, only `pullBlessed`, and the adapter is
 * made at `learning.bless.minConfidence` as a task's is: the spec's
 * promotable lessons are the BLESSED ones that also recurred, so a
 * lesson tasks may not use is never promoted, whatever
 * `learning.promote.minConfidence` says. Under `local`, the bundle also
 * carries the user scope's lessons on triggers the project holds
 * nothing on, and those are listed like any other.
 *
 * A null `learning` lists nothing. An adapter that cannot be made or
 * refuses the pull is one warning and lists nothing: the wrap-up still
 * has to sync, commit, push and open the PR.
 */
export async function lessonsToPromote(learning: WrapUpLearning | null): Promise<readonly InstinctRecord[]> {
  if (learning === null) return [];
  try {
    const bundle = await wrapUpAdapter(learning).pullBlessed();
    return promotable(bundle.instincts, {
      after: learning.promoteAfter,
      minConfidence: learning.promoteMinConfidence,
    });
  } catch (error) {
    activeOutput().warn(`   The wrap-up lists no lesson to promote: the \`${learning.kind}\` learning adapter answered no blessed set: ${messageOf(error)}`);
    return [];
  }
}

/**
 * Runs the wrap-up session over the plan the run was started on, loading
 * settings from `settingSources`, the run's `loop.settingSources`.
 *
 * `release` is step 1's record, as `prepareReleaseStage`
 * (`start/release-stage.ts`) answered it just before this call, and
 * null when no preparation ran at all — this session then gets no
 * release bullet of any kind ({@link buildWrapUpPrompt}). It is handed
 * over rather than prepared here because the loop verifies and commits
 * the same record after this session returns: a preparation made
 * inside this function would leave `start/wrap-up-run.ts` nothing to finish.
 *
 * `serving` is what the session is served against (`start/serving.ts`),
 * as a task session is: the run's served directory is filled just
 * before the spawn, each winner left out is warned about, and the
 * served flags reach the spawn through `runClaudeCaptured`. Null serves
 * nothing. It is required, as `release` is, so a caller has to name
 * both.
 *
 * `learning` is where the lessons to promote are read from
 * ({@link lessonsToPromote}), before the session and after the PR
 * lookup. Null lists none. It is required for the same reason: a
 * default of nothing would drop every promotion and nothing would say
 * so.
 *
 * When the list holds a lesson, HEAD is read just before the spawn, the
 * session's output is captured as it is shown, and once the session has
 * succeeded its `rafa:promoted` answer is checked against the changes
 * since that HEAD (`start/promoted-check.ts`): each confirmed lesson
 * gets `promoted_to` through the same adapter, and one line naming each
 * unanswered or unchanged id goes into the PR body with `gh pr edit`,
 * or, under `pr.provider: none`, to the operator with the provider as
 * the reason and no `gh` call (#1051). A
 * session that FAILED is not checked. Its commit, push and PR may never
 * have happened, and the rerun this module then asks for lists the same
 * lessons again, which a `promoted_to` set now would take off that list.
 *
 * `base` is the run's base branch, resolved once by `runWrapUp`
 * (`start/wrap-up-run.ts`) and handed to the prompt's create bullet. It
 * is required for the reason {@link buildWrapUpPrompt} gives.
 *
 * `checkout` is the run's checkout, where the session is spawned and
 * every git and `gh` reading above is made; see the module note. It is
 * required, as `release` is: a default would spawn the session wherever
 * the loop's process stands.
 *
 * The line printed when the session exits 0 is read, not assumed: the
 * branch's open pull request is looked up again once the session has
 * ended, and `loop.progress-preserved` names its number, or says
 * none is open yet. A session that exits 0 may still have opened
 * nothing, and `start/wrap-up-run.ts` then retries the wrap-up or opens
 * the pull request itself, which is what the line says.
 *
 * `provider` is the run's `pr.provider` as the caller resolved it
 * (`resolvePrProvider`, `packages/rafa/src/pr/provider.ts`). Under `none`
 * neither lookup is made, whatever `extras` holds: the prompt, handed the
 * provider, asks for no pull request ({@link buildWrapUpPrompt}), and the line
 * printed is {@link PROGRESS_PRESERVED_NO_PROVIDER}, which promises no retry
 * because the caller delivers no pull request under that provider. It is handed
 * on to {@link runWrapUpSession}, so the promotion check asks `gh` for no pull
 * request either (#1051). It is required, as `checkout` is: a default of `gh`
 * would ask `gh` in a repository that has none to ask.
 *
 * `extras` holds `stepOnly`, the test files the run's suite steps read
 * red only in the step, which the prompt lists for the pull request
 * body ({@link buildWrapUpPrompt}); none when left out. It holds
 * `olderWork`, the caller's `readOlderWork` reading of the branch
 * against `origin/<base>`, which this function hands to the prompt as
 * it stands and never reads git for: an `older-work` branch is told not
 * to merge the base (#1696, #1712), and a reading left out, or null,
 * keeps the merge. It also holds
 * what the tests answer in place of `gh` and `claude`: the
 * lookup made both before the session (for the prompt) and after it
 * (for that line), and the spawner. Left out, they are
 * {@link openPullRequestNumber} and `spawnClaudeCaptured`.
 *
 * It answers the session's final message, its captured stdout, whether
 * it succeeded or not: when no pull request is open once it has ended,
 * `start/wrap-up-run.ts` quotes that message to the retry session it
 * spawns (`start/wrap-up-retry.ts`).
 */
export async function preserveProgress(
  planContent: string,
  settingSources: readonly ClaudeSettingSource[],
  release: ReleasePreparation | null,
  serving: SessionServing | null,
  learning: WrapUpLearning | null,
  base: string,
  checkout: string,
  provider: PrProvider,
  extras: PreserveProgressExtras = {},
): Promise<string> {
  const lookup = extras.lookup ?? openPullRequestNumber;
  const branch = getCurrentBranch(checkout);
  const hasProvider = provider !== 'none';
  const openPullRequest = hasProvider
    ? await lookup(checkout, branch)
    : null;
  return runWrapUpSession({
    buildPrompt: (lessons) => buildWrapUpPrompt(branch, base, planContent, provider, openPullRequest, release, lessons, extras.stepOnly, extras.olderWork),
    settingSources,
    serving,
    learning,
    checkout,
    branch,
    provider,
    succeeded: hasProvider
      ? async () => progressMessage(provider, await lookup(checkout, branch))
      : NO_PROVIDER_PRESERVED,
    ...(extras.spawn === undefined
      ? {}
      : { spawn: extras.spawn }),
  });
}

/** What is said once the session exits 0 under `provider`: a milestone when it names the pull request `number` the session opened. */
function progressMessage(provider: PrProvider, number: number | null): Message {
  const preserved = loopProgressPreserved({ provider, number });
  return number === null
    ? preserved
    : milestone(preserved);
}

/** What the tests answer in {@link preserveProgress} in place of `gh` and `claude`. */
export interface PreserveProgressSeams {
  /** The branch's open pull request lookup; {@link openPullRequestNumber} when left out. */
  readonly lookup?: (checkout: string, branch: string) => Promise<number | null>;
  /** The spawner; `spawnClaudeCaptured` when left out. */
  readonly spawn?: CapturingSpawner;
}

/** What {@link preserveProgress} takes beyond the run's own settings: the list and the reading for the prompt, and the tests' seams. */
export interface PreserveProgressExtras extends PreserveProgressSeams {
  /** The test files the run's suite steps read red only in the step; none when left out. */
  readonly stepOnly?: readonly RunStepOnly[];
  /** The caller's `readOlderWork` reading of the branch against `origin/<base>`; none read, keeping the merge, when left out or null. */
  readonly olderWork?: OlderWorkReading | null;
}

/**
 * What {@link preserveProgress} says once its session exits 0 under
 * `pr.provider: none`, with no lookup made: it names the provider and
 * says no retry follows, where the same message under `gh` with no open
 * pull request promises one.
 */
const NO_PROVIDER_PRESERVED = loopProgressPreserved({ provider: 'none', number: null });

/** {@link NO_PROVIDER_PRESERVED} as a log record and a pipe read it. */
export const PROGRESS_PRESERVED_NO_PROVIDER: string = NO_PROVIDER_PRESERVED.summary;

/** What {@link runWrapUpSession} spawns one wrap-up session from. */
export interface WrapUpSessionRun {
  /** The prompt, built once the lessons to promote are read. */
  readonly buildPrompt: (lessons: readonly InstinctRecord[]) => string;
  /** The setting sources the session loads. */
  readonly settingSources: readonly ClaudeSettingSource[];
  /** What the session is served against, or null to serve nothing. */
  readonly serving: SessionServing | null;
  /** Where the lessons to promote are read, or null to list none. */
  readonly learning: WrapUpLearning | null;
  /** The run's checkout, where the session is spawned. */
  readonly checkout: string;
  /** The run's branch, whose PR body the promotion check writes to. */
  readonly branch: string;
  /**
   * The run's `pr.provider`, as the caller resolved it. Required, with
   * no default, as `WrapUpRetryRun.provider` is: a default of `gh` would
   * let a caller forget it and ask `gh` for a pull request under `none`
   * (#1051).
   */
  readonly provider: PrProvider;
  /**
   * What is said when the session exits 0, as a message or in plain
   * words, or a reading that answers the message, made only then and
   * only after the session has ended.
   */
  readonly succeeded: Message | string | (() => Promise<Message>);
  /** The spawner; `spawnClaudeCaptured` when left out. */
  readonly spawn?: CapturingSpawner;
  /**
   * What the tests answer in place of `gh`: the pull request reader of
   * a checkout, which the promotion check writes its line through.
   * `ghPullRequestsIn` when left out. Never called under `none`.
   */
  readonly pullRequests?: (checkout: string) => PullRequests;
}

/** The message `succeeded` stands for, its reading made now. */
async function succeededMessage(succeeded: WrapUpSessionRun['succeeded']): Promise<Message> {
  if (typeof succeeded === 'string') return loopWrapUpSessionEnded(succeeded);
  return typeof succeeded === 'function'
    ? succeeded()
    : succeeded;
}

/**
 * Spawns one wrap-up session as {@link preserveProgress} describes, the
 * first one or a retry (`start/wrap-up-retry.ts`), and answers its final
 * message: the lessons read, the prompt built and stamped, the session
 * served and spawned in the checkout, the outcome line printed, and the
 * `rafa:promoted` answer checked once it succeeded. Never throws for a
 * session that failed; the caller reads whether a pull request is open.
 *
 * Under `pr.provider: none` no pull request reader is made, and
 * `checkWrapUpAnswer` is handed a null `pulls` (#1051): a line to
 * report is printed with the provider as the reason, and `gh` is not
 * asked. Under every other provider the reader is the checkout's, as it
 * was before `provider` existed.
 */
export async function runWrapUpSession(run: WrapUpSessionRun): Promise<string> {
  const { learning, checkout } = run;
  const lessons = await lessonsToPromote(learning);
  const prompt = run.buildPrompt(lessons);
  const served = run.serving === null
    ? null
    : serveSession(run.serving);
  for (const skipped of served?.skipped ?? []) activeOutput().warn(`   ${skipped.message}`);
  const git = learning === null || lessons.length === 0
    ? null
    : createGitRunner(checkout);
  const head = git === null
    ? null
    : readHead(git);
  const session = await runClaudeCaptured(
    withStamp(prompt),
    run.settingSources,
    [],
    run.spawn,
    served?.flags ?? [],
    { cwd: checkout },
  );
  if (session.exitCode !== 0) {
    activeOutput().error(`\n❌ Failed to preserve progress (exit ${session.exitCode}). Please try again.`);
    return session.stdout;
  }
  sayTo(activeOutput(), await succeededMessage(run.succeeded));
  if (learning === null || git === null) return session.stdout;
  await checkWrapUpAnswer({
    lessons,
    output: session.stdout,
    head,
    repoRoot: checkout,
    branch: run.branch,
    git,
    pulls: run.provider === 'none'
      ? null
      : (run.pullRequests ?? ghPullRequestsIn)(checkout),
    learning: () => wrapUpAdapter(learning),
  });
  return session.stdout;
}
