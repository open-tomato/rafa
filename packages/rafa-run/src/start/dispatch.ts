/**
 * One task's session, from the prompt it is handed to the report it
 * leaves in the store.
 *
 * `start()` calls {@link renderProgressForDispatch} before every
 * session, the wrap-up's included, hands each task the tracker answers
 * to {@link dispatchTask}, and, once it knows what became of that task,
 * stores the dispatch and what the session reported through
 * {@link storeTaskReport}. A
 * dispatch spawns its session through {@link runTaskSession} unless its
 * `run` seam names another runner.
 *
 * What the operator is told goes through the active output
 * (`core/output/active.ts`): the task, its routing and what was
 * stored as typed messages (`output/messages.ts`), the task's line being
 * the live one a terminal redraws while its session runs
 * (`output/live.ts`); a declaration token dropped, a plan injection
 * that fell back, an overfull `progress.txt` and a stored report's
 * warnings through `warn`; and a store that could not be rendered or
 * written through `error`. In json mode each dispatch first emits one
 * `step` event named by the task sentence, ahead of the line announcing
 * the task. Text mode emits none, since the `text` adapter would render
 * it as a `step: ` line beside that announcement. The session's own
 * stdout reaches the operator through `core/loop/claude.ts`, as `log` events
 * in json mode.
 *
 * The task prompt's first line carries the `task` classifier key, and
 * `PROMPT_SHAPES` in `effort/classify.ts` names this file as the source
 * its drift guard reads that prefix from. Its third line, when the
 * dispatch names {@link TaskDispatchOptions.trackerPath}, hands the
 * session the tracker holding its task's line by absolute path, and where
 * its close-out notes go in it (`tracker-line.ts`): a worktree checkout
 * holds no copy of the tracker. The line after that (or the third, with
 * no tracker path), when the task's
 * tracker line trails a blocker comment (`utils/tracker.ts`), hands the
 * session the text the task was blocked on. The line after that (or
 * after the tracker line, or the second, with neither), when the loop names the task's base
 * commit, hands the session that commit as the `bun test --changed=<base>`
 * it runs for its scoped test gate. The line after the base line, when
 * the run's `tests.alwaysRun` resolved to any tracked file, tells the
 * session to also run `bun test` over those files (`task-gate-lines.ts`).
 * The line after that, when the checkout holds the `tsconfig.json` and
 * the `tsc` the runner's type step needs, tells the session to
 * type-check the test files its change adds or edits as that step will
 * (`typeCheckLines`).
 * Its last lines, ahead of the
 * plan stamp, are the `known-missing:` lines the run's preflight answered
 * and the sentence saying what such an item is (`start/preflight.ts`),
 * when there are any. Between the always-run line (or the base line, the
 * blocker line, the tracker line, or the second line, with none of them) and `PROMPT.md` go the task's `## Skills for this task` and
 * `## Lessons from earlier tasks` sections (`task/sections.ts`), each
 * followed by a blank line, in that order, and each absent when it
 * rendered empty; with both absent the prompt is the one built before
 * sections existed. After them, when the run started on a red suite, goes
 * the `## Failures this run inherited` section (`start/inherited-notice.ts`).
 * A task declared `docs=repair` is handed the doc task's section last,
 * ahead of `PROMPT.md` (`start/doc-task.ts`).
 *
 * Two directories reach a dispatch, and are never confused. The PROJECT
 * ROOT, {@link TaskDispatchOptions.repoRoot}, holds `.rafa/`: the store
 * the lessons are pulled from and the report is stored in, and the agent
 * definitions a routed task's effort is read from. The CHECKOUT,
 * {@link TaskDispatchOptions.checkout}, is the working tree the session
 * runs in and edits, which `start/commit.ts` then commits: a linked
 * worktree's own directory when the loop runs in one
 * (`start/checkout.ts`), and the project root otherwise. `progress.txt`
 * is rendered from the project root's store into the checkout, where the
 * session reads it.
 *
 * Before each session the dispatch serves it the rafa-tier winners
 * (`start/serving.ts`) when its caller names a
 * {@link TaskDispatchOptions.serving}, and warns once per winner left
 * out, with the sentence `tiers/serve.ts` wrote for it.
 *
 * What fills the two sections is chosen per dispatch
 * (`start/handout.ts`): the resolver the run's `task.skills` names picks
 * the skills from the tiers the session is served, read once for both,
 * and `selectLessons` picks the lessons from the blessed bundle the run's
 * learning adapter answers, under `task.lessons: on`. The resolver's
 * name and what was offered travel on {@link TaskDispatch}, never in the
 * prompt. A lessons pull the adapter refuses is warned about there and
 * leaves the lessons section absent; it never fails the task.
 *
 * Once a report is stored, its lessons (`report/lessons.ts`) are pushed
 * to the Learning adapter the run's `learning.adapter` names, and what
 * the push did is told through `info`. A push that is refused, or an
 * adapter that cannot be resolved or made, is told through `warn` and
 * fails nothing: the report is already stored, and a lesson is its copy.
 *
 * The loop guard runs once more inside a dispatch, immediately before
 * its session is spawned, when its caller names a
 * {@link TaskDispatchOptions.guard}: `start()` guards the checkout ahead
 * of the suite steps and again ahead of `progress.txt`
 * (`start/session-guard.ts`), and a worktree removed after
 * that would otherwise reach the spawn, where `posix_spawn` throws
 * `ENOENT` for a working directory that is gone. It is the reading
 * `start()` takes, `haltIfCheckoutMoved` (`start/checkout-watch.ts`): a
 * checkout moved or gone marks the task `[BLOCKED]` with its blocker
 * text, prints the halt, and the dispatch answers
 * {@link TaskDispatch.halted} with no session spawned.
 */
import type { CheckoutExpectation, CheckoutGuardSeams } from './checkout-guard.js';
import type { DocTaskPlace } from './doc-task.js';
import type { TaskHandout } from './handout.js';
import type { TypeCheckRecipe } from './type-step.js';
import type { AdapterRegistry } from '@open-tomato/rafa/core/adapters';
import type { ClaudeSettingSource, InjectMode, RetractAfter, SkillResolverName } from '@open-tomato/rafa/core/config/sections';
import type { CapturedSession, CapturedSpawnOptions, CapturingSpawner } from '@open-tomato/rafa/core/loop';
import type { TaskDeclaration } from '@open-tomato/rafa/core/plan';
import type { InjectionRequest, PlanInjection } from '@open-tomato/rafa/plan/inject';
import type { Learning } from '@open-tomato/rafa/ports';
import type { TaskReportRecord } from '@open-tomato/rafa/report/record';
import type { FindingOutcome } from '@open-tomato/rafa/store/findings';
import type { SuiteFailure } from '@open-tomato/rafa/suite/run';
import type { TaskInfo } from '@open-tomato/rafa/utils/tracker';
import type {
  InstinctRecord,
  Resolution,
  ResolvedSkill,
  SessionServing,
} from '@open-tomato/rafa-inventory';

import { randomUUID } from 'crypto';

import { runClaudeCaptured, SESSION_ID_FLAG } from '@open-tomato/rafa/core/loop';
import { activeOutput, activeOutputMode, sayTo } from '@open-tomato/rafa/core/output';
import { parseTaskDeclaration, resolveDeclarationFlags , escapeBlockerText } from '@open-tomato/rafa/core/plan';
import { renderInjection } from '@open-tomato/rafa/plan/inject';
import { describeTaskReportRecord, recordTaskReport } from '@open-tomato/rafa/report/record';
import { writeDispatch } from '@open-tomato/rafa/store/dispatches';
import { agentEffortLookup } from '@open-tomato/rafa/utils/agent-definition';
import { PROGRESS_CAP_BYTES, writeProgress } from '@open-tomato/rafa/utils/progress';
import {
  renderLessonsSection,
  renderSkillsSection,
  reportLessons,
  resolveSessionTiers,
  serveSession,
} from '@open-tomato/rafa-inventory';

import { sayLive } from '../output/live.js';
import {
  loopLessonsPushed,
  loopReportStored,
  loopTaskResumed,
  loopTaskRouted,
  loopTaskStarted,
} from '../output/messages.js';
import { milestone, milestoneText } from '../output/milestone.js';

import { haltIfCheckoutMoved } from './checkout-watch.js';
import { docTaskPrompt } from './doc-task.js';
import { EMPTY_RESOLUTION, handOut, taskInputFor, taskLearningAdapter } from './handout.js';
import { renderInheritedSection } from './inherited-notice.js';
import { knownMissingNotice } from './preflight.js';
import { withStamp } from './stamp.js';
import { alwaysRunLines, baseLines, typeCheckLines } from './task-gate-lines.js';
import { trackerLines } from './tracker-line.js';

/**
 * How one task's Claude session is spawned: `prompt` on stdin, the
 * `flags` its declaration resolved to, `sessionId` as its id, settings
 * loaded from `settingSources`, the `served` flags handing it the
 * run's served directory, and `cwd`, the run's checkout, as its working
 * directory. It answers the exit code together with everything the
 * session wrote to stdout.
 */
export type TaskSessionRunner = (
  prompt: string,
  flags: readonly string[],
  sessionId: string,
  settingSources: readonly ClaudeSettingSource[],
  served: readonly string[],
  cwd: string,
) => Promise<CapturedSession>;

/**
 * The loop's task session runner: the CLI through `runClaudeCaptured`,
 * run under the id the dispatch picked and the run's setting sources.
 *
 * The id goes AHEAD of the declaration's flags, and `runClaudeCaptured`
 * puts the setting sources, then the `served` flags, ahead of both.
 * `--tools` is variadic and is the last flag a declaration resolves to
 * (`core/loop/claude.ts`), so a `--session-id` placed after it would be read
 * as a tool name. `--add-dir`, which the served flags may carry, is
 * variadic too, and stops at the dash of the `--session-id` after it.
 *
 * The loop picks the id rather than reading it back, because nothing
 * would tell it: under `claude -p` stdout is the session's final message
 * and holds no id. Measured on Claude Code 2.1.268, `claude -p
 * --session-id <uuid>` exited 0, printed only its reply and wrote its
 * log as `<uuid>.jsonl`, the basename `effort collect` keys a session
 * row by (`effort/session-log.ts`). So each row a task's report is
 * stored as joins the session row of the session that wrote it.
 *
 * `cwd` is the session's working directory, the run's checkout, handed
 * to the spawner as {@link CapturedSpawnOptions.cwd}; left out, the
 * session runs in the loop's own directory.
 */
export function runTaskSession(
  prompt: string,
  flags: readonly string[],
  sessionId: string,
  settingSources: readonly ClaudeSettingSource[],
  served: readonly string[] = [],
  cwd?: string,
  spawn?: CapturingSpawner,
): Promise<CapturedSession> {
  const options: CapturedSpawnOptions = cwd === undefined
    ? {}
    : { cwd };
  return runClaudeCaptured(prompt, settingSources, [SESSION_ID_FLAG, sessionId, ...flags], spawn, served, options);
}

/**
 * What the loop guard inside {@link dispatchTask} reads: the pair the
 * run holds its checkout to and the tracker the task's line is marked
 * in, as `start()` hands them to its own guard before the dispatch.
 */
export interface DispatchGuard {
  /** The pair the run holds its checkout to (`start/checkout-watch.ts`). */
  readonly expected: CheckoutExpectation;
  /** The tracker holding the task's line, marked `[BLOCKED]` on a halt. */
  readonly trackerPath: string;
  /** How the guard reaches the disk and git. The real ones when left out. */
  readonly seams?: CheckoutGuardSeams;
}

/** What {@link dispatchTask} needs to run one task. */
export interface TaskDispatchOptions {
  /** The task the tracker just handed the loop, declaration and all. */
  taskInfo: TaskInfo;
  /** `PROMPT.md`, read once before the loop. */
  promptContent: string;
  /**
   * The plan file, read once before the loop. The session is handed the
   * share of it {@link TaskDispatchOptions.inject} names.
   */
  planContent: string;
  /**
   * Where the task sits in the plan, and what it names when it is a
   * repair: `injectionPlace` of `start/loop-events.ts` reads both off
   * the tracker. Left out, the task is located by its text alone.
   */
  place?: Pick<InjectionRequest, 'position' | 'repairs'>;
  /**
   * How much of the plan the session is handed. Required rather than
   * defaulted: a default here would be a second one beside
   * `CONFIG_DEFAULTS`, free to disagree with it.
   */
  inject: InjectMode;
  /**
   * The project root, which holds `.rafa/`. A routed agent's project
   * definition resolves under it (`utils/agent-definition.ts`), and the
   * handout's lessons are pulled from the store under it.
   */
  repoRoot: string;
  /**
   * The run's checkout (`start/checkout.ts`): the working tree the
   * session is spawned in and edits. The project root unless the loop
   * runs in a linked worktree. Required for the reason `inject` is: a
   * default would let a caller that forgot it spawn the session in
   * whatever directory the loop's process stands in.
   */
  checkout: string;
  /**
   * The home directory a user-level agent definition resolves under,
   * searched only when {@link TaskDispatchOptions.settingSources}
   * includes `user`. Required rather than defaulted to `homedir()`, so a
   * dispatch reads the real home only when its caller names it.
   */
  home: string;
  /**
   * The setting sources the session loads, the run's
   * `loop.settingSources`. They reach the spawn, and they decide whether
   * a routed agent's definition is looked for under the home at all
   * (`utils/agent-definition.ts`). Required for the reason `inject` is.
   */
  settingSources: readonly ClaudeSettingSource[];
  /**
   * The `known-missing:` lines the run's preflight answered, one per
   * optional prerequisite that failed (`start/preflight.ts`). The prompt
   * carries them after the plan text, with the sentence saying what such
   * an item is. None when left out, which leaves the prompt as it was.
   */
  knownMissing?: readonly string[];
  /**
   * The run-start suite failures (`start/triage.ts`'s `runStartFailures`),
   * listed in the prompt's inherited section. None when left out.
   */
  inherited?: readonly SuiteFailure[];
  /**
   * The tracked files the run's `tests.alwaysRun` resolved to
   * (`readAlwaysRunFiles`, `task-gate-lines.ts`), which the prompt tells
   * the session to run beside its scoped tests. None when left out, which
   * leaves the prompt as it was.
   */
  alwaysRun?: readonly string[];
  /**
   * The runner's type step recipe for the checkout
   * (`readTypeCheckRecipe`, `type-step.ts`), which the prompt hands the
   * session to type-check its test files as the step will. None when left
   * out or null, which leaves the prompt as it was.
   */
  typeCheck?: TypeCheckRecipe | null;
  /**
   * What the session is served against (`start/serving.ts`): the run's
   * served directory is filled before the session spawns, and its flags
   * reach the spawn. Null serves nothing, which a test driving the
   * `run` seam names. Required for the reason `inject` is: a default of
   * nothing would let a caller that forgot it spawn every session
   * without the rafa tier and nothing would say so.
   */
  serving: SessionServing | null;
  /**
   * What the task is handed beside the plan: the run's `task.skills`
   * resolver, its `task.lessons` switch and the adapter its lessons are
   * pulled from (`start/handout.ts`). The resolver chooses from the tiers
   * {@link TaskDispatchOptions.serving} reads, so a null `serving` leaves
   * it nothing to offer. Null hands out nothing and runs no resolver,
   * which a test driving the `run` seam names. Required for the reason
   * `serving` is: a default of nothing would let a caller that forgot it
   * dispatch every task without its sections and nothing would say so.
   */
  handout: TaskHandout | null;
  /**
   * The task's base commit: the HEAD the checkout is expected on as the
   * task is dispatched (`start/checkout-watch.ts`), which its own commit
   * will sit on. The prompt hands it to the session as the
   * `bun test --changed=<base>` it runs (see {@link buildTaskPrompt}).
   * Null names none and leaves the prompt as it was, which a test driving
   * the `run` seam names. Required for the reason `serving` is: a default
   * of none would let a caller that forgot it dispatch every task without
   * its base, and the session would guess one.
   */
  base: string | null;
  /**
   * The absolute path of the tracker holding the task's line, which the
   * prompt names with where close-out notes go (`tracker-line.ts`): the
   * session may run in a worktree that holds no copy of it. A relative
   * path throws. None when left out or null, which leaves the prompt as
   * it was; `start()` always names it.
   */
  trackerPath?: string | null;
  /**
   * The loop guard run immediately before the spawn; see the module
   * note. Left out, or null, nothing is guarded there, which a test
   * driving the `run` seam with no checkout of its own names.
   */
  guard?: DispatchGuard | null;
  /** Where a `docs=repair` task reads its section (`start/doc-task.ts`). None when left out. */
  docTask?: DocTaskPlace | null;
  /** Session seam. Defaults to {@link runTaskSession}, the real CLI. */
  run?: TaskSessionRunner;
  /** Where the session's id comes from. Defaults to `randomUUID`. */
  newSessionId?: () => string;
  /** The clock the json-mode `step` event is stamped from. Defaults to the system clock. */
  now?: () => Date;
}

/** What one dispatched task actually ran as. */
export interface TaskDispatch {
  /** The task sentence, with any declaration block taken off. */
  taskText: string;
  /** The prompt the session was given, on stdin. */
  prompt: string;
  /** The share of the plan the prompt carries, and why when it fell back. */
  injection: PlanInjection;
  /** Flags the declaration resolved to. Empty without one. */
  flags: readonly string[];
  /** The flags handing the session its served directory. Empty when nothing was served. */
  served: readonly string[];
  /** What the block declared, or null when there was none. */
  declaration: TaskDeclaration | null;
  /** The id the session ran under, which also names its log. */
  sessionId: string;
  /** The session's exit code; {@link HALTED_EXIT_CODE} when it was never spawned. */
  exitCode: number;
  /** Everything the session wrote to stdout, its report included. Empty when it was never spawned. */
  output: string;
  /**
   * True when the loop guard found the checkout moved or gone just before
   * the spawn (see the module note): the task is marked `[BLOCKED]` with
   * the guard's blocker, no session ran, and {@link TaskDispatch.sessionId}
   * names none. `start()` stops the run on it with the `halt` event.
   */
  halted: boolean;
  /**
   * The resolver that chose {@link TaskDispatch.skillsOffered}, the run's
   * `task.skills`, or null for a dispatch handed no
   * {@link TaskDispatchOptions.handout}. Never in {@link TaskDispatch.prompt}.
   */
  resolver: SkillResolverName | null;
  /** The skills the prompt's `## Skills for this task` offered, in its order. Empty when it had none. */
  skillsOffered: readonly ResolvedSkill[];
  /** The lessons the prompt's `## Lessons from earlier tasks` offered, in its order. Empty when it had none. */
  lessonsOffered: readonly InstinctRecord[];
}

/**
 * The exit code a halted dispatch answers: not 0, so a reader that
 * missed {@link TaskDispatch.halted} never takes the task for done.
 */
export const HALTED_EXIT_CODE = 1;

/**
 * What opens the prompt line handing a session the text its task was
 * blocked on. The line opens with the loop's words, so the text a session
 * wrote never opens a line of the prompt.
 */
export const BLOCKER_PROMPT_PREFIX = 'An earlier run of this task left it blocked on: ';

/** The prompt line carrying `blocker`, or none for no blocker or a blank one. */
function blockerLines(blocker: string | null): string[] {
  return blocker === null || blocker.trim().length === 0
    ? []
    : [`${BLOCKER_PROMPT_PREFIX}${escapeBlockerText(blocker)}`];
}

/**
 * The rendered sections a task is handed ahead of `PROMPT.md`: what
 * `renderSkillsSection` and `renderLessonsSection` (`task/sections.ts`)
 * answered for it. A blank section is absent from the prompt.
 */
export interface TaskPromptSections {
  /** The `## Skills for this task` section, or the empty string for none. */
  readonly skills: string;
  /** The `## Lessons from earlier tasks` section, or the empty string for none. */
  readonly lessons: string;
}

/** No section to hand out: the prompt {@link buildTaskPrompt} built before sections existed. */
export const NO_TASK_SECTIONS: TaskPromptSections = { skills: '', lessons: '' };

/** Each non-blank section of `sections`, skills, lessons, inherited, each followed by a blank line. */
function sectionLines(sections: TaskPromptSections & { readonly inherited: string }): string[] {
  return [sections.skills, sections.lessons, sections.inherited]
    .filter((section) => section.trim().length > 0)
    .flatMap((section) => [section, '']);
}

/**
 * Assembles the prompt one task's session is given.
 *
 * `taskText` is the sentence a declaration has already been taken off,
 * and that stripping is the whole reason this is a function rather
 * than three lines inside the loop. The block is an instruction to the
 * LOOP about how to spawn, never to the session about what to build:
 * a session handed `{agent=doc-updater effort=low}` reads it as part
 * of the task, so the routing would be described to the agent instead
 * of applied to it — and the block would then travel on into every
 * artifact that quotes the task back, the plan's own close-out
 * included.
 *
 * `planText` is the share of the plan the run's injection mode rendered
 * (`plan/inject.ts`). Under `full` it is the plan file byte for byte,
 * which makes the prompt the one the loop built before modes existed.
 *
 * The `Your scoped task is: ` prefix is what `effort/classify.ts`
 * buckets a session log by. It is asserted against this file's source
 * by that module's own drift guard, so it must stay spelled here.
 *
 * `knownMissing` is the run's `known-missing:` lines. With any, the
 * prompt closes with them and the sentence `knownMissingNotice` puts
 * after them, below the plan text and so above the stamp `withStamp`
 * appends to the whole (`start/preflight.ts`). With none, the default,
 * the prompt is the one built before the preflight existed.
 *
 * `trackerPath` is {@link TaskDispatchOptions.trackerPath}. With one, a
 * line opening `TRACKER_PROMPT_PREFIX` (`tracker-line.ts`) directly
 * follows the scoped-task lines, naming the tracker by its absolute path
 * and saying the session's close-out notes go indented below its task's
 * line, never as a `- [ ]` line and never above it. A relative path
 * throws: the session may run in a worktree it does not resolve against.
 * The line is no stamp, so the first stamp in the prompt stays the plan's.
 * With none, the default, the prompt is the one built before the line
 * existed.
 *
 * `blocker` is the text a blocked task's tracker line trails, as
 * `findNextTask` answered it on `TaskInfo.blocker`. With one, a line
 * opening {@link BLOCKER_PROMPT_PREFIX} follows the tracker line, or the
 * second line with no tracker path, so a session
 * dispatched on a blocked task reads what blocked it. The text goes in
 * as the comment holds it (`escapeBlockerText` in `utils/tracker.ts`),
 * which keeps it on that one line: a session wrote it, and raw it could
 * open lines of its own, one of them the `<!-- ralph:plan=... -->` stamp.
 * `planStubFromPrompt` reads the FIRST stamp in a prompt, so a stamp
 * planted here, above the one `withStamp` appends, would attribute the
 * session to another plan. With no blocker, or a blank one, the prompt
 * is the one built before blockers were carried.
 *
 * `base` is the task's base commit, {@link TaskDispatchOptions.base}.
 * With one, a line opening `BASE_PROMPT_PREFIX` (`task-gate-lines.ts`)
 * follows the blocker line (or the tracker line, or the second line, with
 * neither), naming
 * the commit and the `bun test --changed=<base>` the session's scoped
 * test gate is. A base
 * that is not a commit name throws: the line puts it in a shell command.
 * With none, the default, the prompt is the one built before bases were
 * carried.
 *
 * `alwaysRun` is the resolved `tests.alwaysRun` files. With any, the
 * line `alwaysRunLines` (`task-gate-lines.ts`) answers follows the base
 * line, or the line the base line would follow when there is no base,
 * telling the session to run them with `bun test`. With none, the
 * default, the prompt is the one built before the setting existed.
 *
 * `typeCheck` is the runner's type step recipe. With one, the line
 * `typeCheckLines` (`task-gate-lines.ts`) answers follows the always-run
 * line, or the line it would follow, telling the session to type-check
 * its test files as the step will. With none, the default, the prompt
 * is the one built before the line existed.
 *
 * `sections` is the task's rendered skills and lessons sections. Each
 * non-blank one goes after the blank line that closes the head (the
 * always-run line, the base line, the blocker line, the tracker line, or the second line without any) and before
 * `promptContent`, skills first, each followed by a blank line of its
 * own, so the head keeps its lines and the scoped-task line stays
 * first. A section is placed as it was rendered: which resolver chose
 * the skills is not a field here, so it cannot reach the prompt. With
 * both blank, the default {@link NO_TASK_SECTIONS}, the prompt is the
 * one built before sections existed.
 *
 * `inherited` is the run-start failures. With any, the section
 * `renderInheritedSection` renders follows the other sections, with a
 * blank line of its own; with none, the default, the prompt is the one
 * built before it existed.
 */
export function buildTaskPrompt(
  taskText: string,
  promptContent: string,
  planText: string,
  knownMissing: readonly string[] = [],
  blocker: string | null = null,
  sections: TaskPromptSections = NO_TASK_SECTIONS,
  base: string | null = null,
  inherited: readonly SuiteFailure[] = [],
  alwaysRun: readonly string[] = [],
  typeCheck: TypeCheckRecipe | null = null,
  trackerPath: string | null = null,
): string {
  return [
    `Your scoped task is: ${taskText}`,
    'Consider tasks listed above this one in the plan checklist as completed. Do not re-evaluate or re-do them. Focus only on the scoped task.',
    ...trackerLines(trackerPath),
    ...blockerLines(blocker),
    ...baseLines(base),
    ...alwaysRunLines(alwaysRun),
    ...typeCheckLines(typeCheck),
    '',
    ...sectionLines({ ...sections, inherited: renderInheritedSection(inherited) }),
    promptContent,
    planText,
    ...knownMissingNotice(knownMissing),
  ].join('\n');
}

/**
 * Runs one task's session, routed by whatever its own line declared.
 *
 * Everything a declaration changes happens here: the block comes off
 * the text before the prompt is built, and the flags it resolved to go
 * to the spawn. A task carrying no block resolves to no flags at all,
 * so its session is spawned with the base arguments, the run's setting
 * sources, its served flags and its session id and nothing else, the
 * arguments every task session shares. That is
 * the compatibility promise, and it is kept by the resolver rather than
 * by a branch here. Both halves are driven through the real `claudeArgs`
 * in `tests/declaration-dispatch.test.ts`, which is the only place the
 * flags a block resolved to are read off an argument list rather
 * than off this function's own record.
 *
 * A routed task's effort turns on its agent's definition, so the
 * resolver is handed a lookup over `repoRoot`, and over `home` when the
 * run's setting sources include `user` (`utils/agent-definition.ts`). The lookup reads a definition only for
 * a block pairing `agent=` with `effort=`; every other block resolves
 * without touching the disk.
 *
 * Each session runs under a fresh id, `randomUUID` unless
 * `newSessionId` replaces it, and the record carries that id beside
 * everything the session wrote to stdout. Nothing here reads the report
 * in that output: what became of the task is not known until its commit
 * has answered, and the loop stores the report under that outcome.
 *
 * The routing is announced because it is otherwise invisible. A
 * session dispatched under an agent looks exactly like one dispatched
 * at the loop's defaults in the operator's terminal, and a key whose
 * value did not parse deliberately falls back to those defaults rather
 * than stalling the plan on a CLI that refuses `--effort medum`. So
 * each dropped token is named as well: without that line a typo costs
 * a task its routing and nothing anywhere says so.
 *
 * A `rafa:*` block has no strip here, and needs none: `findNextTask`
 * never answers a task line inside a closed one, so the text this
 * announces and injects can carry no block's body. Nor does a blocker
 * comment: `findNextTask` takes it off the text and answers its text on
 * `TaskInfo.blocker`, which the prompt carries as a line of its own.
 *
 * The plan the prompt carries is rendered here in the mode the caller
 * names. A `stage` or `task` rendering that cannot find the task at its
 * line hands the session the whole plan instead, and that is warned
 * about, because the prompt is then several times the size the run
 * asked for and nothing else would show it.
 *
 * In json mode the dispatch opens with its one `step` event, named by
 * the sentence the prompt quotes and stamped from `now`, before any line
 * about the task; see the module note.
 *
 * The tiers are read once per dispatch, ahead of the prompt, when a
 * `serving` is named: the task's skills are chosen from that reading
 * (`start/handout.ts`), and the session is served that same reading
 * last, after the prompt is built and just before the spawn. So the
 * skills the prompt offers are the ones the session is served, and the
 * served directory holds what the tiers held when that task was
 * dispatched. The lessons are pulled from the run's adapter between the
 * two, once; see the module note.
 *
 * With a {@link TaskDispatchOptions.guard}, the loop guard runs after
 * the session is served and before it is spawned. A checkout moved or
 * gone answers a record with {@link TaskDispatch.halted} set, the prompt
 * it would have been handed, no session id, no output and
 * {@link HALTED_EXIT_CODE}; the task's tracker line is already marked
 * `[BLOCKED]` with the guard's blocker. See the module note.
 */
export async function dispatchTask(
  options: TaskDispatchOptions,
): Promise<TaskDispatch> {
  const { taskInfo } = options;
  const run = options.run ?? runTaskSession;

  const { text: taskText, declaration } = parseTaskDeclaration(taskInfo.task);
  const agentDeclaresEffort = agentEffortLookup(
    { repoRoot: options.repoRoot, home: options.home },
    options.settingSources,
  );
  const { args: flags, suppressed } = resolveDeclarationFlags(declaration, agentDeclaresEffort);

  if (activeOutputMode() === 'json') {
    const now = options.now ?? (() => new Date());
    activeOutput().emit({ type: 'step', name: taskText, ts: now().toISOString() });
  }

  sayLive(activeOutput(), milestone(taskInfo.status === 'blocked'
    ? loopTaskResumed({ task: taskText })
    : loopTaskStarted({ task: taskText })));

  if (flags.length > 0) sayTo(activeOutput(), loopTaskRouted({ flags, suppressed }));

  for (const issue of declaration?.issues ?? []) {
    activeOutput().warn(`   Declaration: ignoring ${issue.reason} \`${issue.text}\`.`);
  }

  const injection = renderInjection({
    mode: options.inject,
    plan: options.planContent,
    task: taskInfo,
    ...options.place,
  });
  if (injection.fallback !== null) {
    activeOutput().warn(`   Injection: \`${injection.requested}\` not rendered: ${injection.fallback.text}.`);
  }

  const resolution = options.serving === null
    ? EMPTY_RESOLUTION
    : resolveSessionTiers(options.serving);
  const task = taskInputFor(taskInfo, taskText, declaration, options.planContent);
  const handed = await handOut(options.handout, task, resolution, options.repoRoot);

  const prompt = withStamp(buildTaskPrompt(
    taskText,
    docTaskPrompt(options.promptContent, { ...options, declaration, place: options.docTask }),
    injection.text,
    options.knownMissing,
    taskInfo.blocker ?? null,
    { skills: renderSkillsSection(handed.skills), lessons: renderLessonsSection(handed.lessons) },
    options.base,
    options.inherited,
    options.alwaysRun,
    options.typeCheck ?? null,
    options.trackerPath ?? null,
  ));

  const served = serveForSession(options.serving, resolution);
  const record = {
    taskText,
    prompt,
    flags,
    served,
    declaration,
    injection,
    resolver: handed.resolver,
    skillsOffered: handed.skills,
    lessonsOffered: handed.lessons,
  };
  if (haltBeforeSpawn(options.guard ?? null, taskInfo)) {
    return { ...record, sessionId: '', exitCode: HALTED_EXIT_CODE, output: '', halted: true };
  }

  const sessionId = (options.newSessionId ?? randomUUID)();
  const session = await run(prompt, flags, sessionId, options.settingSources, served, options.checkout);
  return { ...record, sessionId, exitCode: session.exitCode, output: session.stdout, halted: false };
}

/**
 * The loop guard just before a task's spawn: false for no `guard` or a
 * checkout that held; true once `haltIfCheckoutMoved` has marked the
 * task and printed the halt.
 */
function haltBeforeSpawn(guard: DispatchGuard | null, taskInfo: TaskInfo): boolean {
  if (guard === null) return false;
  return haltIfCheckoutMoved({ expected: guard.expected, trackerPath: guard.trackerPath, taskInfo }, guard.seams);
}

/**
 * Serves one task session `resolution` and answers its flags, warning
 * once per rafa-tier winner left out; none for a null `serving`.
 */
function serveForSession(serving: SessionServing | null, resolution: Resolution): readonly string[] {
  if (serving === null) return [];
  const served = serveSession(serving, resolution);
  for (const skipped of served.skipped) activeOutput().warn(`   ${skipped.message}`);
  return served.flags;
}

/** An error's message, or the thrown value itself when it is no error. */
function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

/**
 * Renders `progress.txt` from the stored findings ahead of a dispatch,
 * and answers whether it could. The findings are read from the store
 * under `repoRoot`, the project root, and the file is written into
 * `checkout`, the working tree the session runs in and reads it from;
 * the two are one directory unless the loop runs in a linked worktree.
 *
 * Called before EVERY session that reads the file, the wrap-up's
 * included, so each is handed what the store held once the task before
 * it was recorded. The file is replaced whole, and a store holding no
 * finding for this plan renders it empty, which blanks a `progress.txt`
 * written by hand.
 *
 * A store that cannot be read answers false with the file left as it
 * was (`utils/progress.ts` reads before it writes), and the caller stops
 * the run before the dispatch: nothing has been spent yet, and every
 * later dispatch would meet the same store. A `checkout` that is gone
 * fails the write and answers false with the same two lines, which name
 * the store; `start()` runs the loop guard right before this call
 * (`start/session-guard.ts`) so that a removed checkout halts there.
 */
export function renderProgressForDispatch(
  repoRoot: string,
  planStub: string | null,
  checkout: string = repoRoot,
): boolean {
  try {
    const render = writeProgress(repoRoot, planStub, checkout);
    const left = render.oversized + render.omitted;
    if (left > 0) {
      activeOutput().warn(`📝 progress.txt holds ${render.rendered} finding(s); ${left} more did not fit its ${PROGRESS_CAP_BYTES} bytes.`);
    }
    return true;
  } catch (error) {
    activeOutput().error(milestoneText(`\n❌ progress.txt could not be rendered from the findings store: ${messageOf(error)}`));
    activeOutput().error('   Nothing was dispatched. Make the store readable, then run again.');
    return false;
  }
}

/**
 * Which Learning adapter a task's lessons are pushed to, and what it is
 * made with: the run's resolved `learning.*` settings.
 */
export interface TaskLearning {
  /** The adapter kind, the run's `learning.adapter`. */
  readonly kind: string;
  /** The home whose `.rafa/instincts` is the user scope the adapter reads. */
  readonly home: string;
  /** The run's `learning.bless.minConfidence`. */
  readonly blessMinConfidence: number;
  /** The run's `learning.hypothesis.retractAfter`. The adapter retracts no hypothesis when left out. */
  readonly retractAfter?: RetractAfter;
  /** Where the kind is resolved. `CORE_ADAPTER_REGISTRY` when left out. */
  readonly registry?: AdapterRegistry;
}

/** What {@link storeTaskReport} needs to store one session's report. */
export interface TaskReportStoreOptions {
  /** The repo root the store lives under. */
  readonly repoRoot: string;
  /** The plan the run is executing, or null when its file name gives none. */
  readonly planStub: string | null;
  /**
   * The dispatch whose session wrote the report, with what it declared,
   * what it was spawned with, and the resolver and what its prompt offered.
   */
  readonly dispatch: Pick<
    TaskDispatch,
    'sessionId' | 'taskText' | 'output' | 'declaration' | 'flags' | 'resolver' | 'skillsOffered' | 'lessonsOffered'
  >;
  /** The id of the loop run that dispatched the session; left out, the dispatch row holds NULL. */
  readonly runId?: string;
  /** What the loop made of the task. */
  readonly outcome: FindingOutcome;
  /**
   * The adapter the report's lessons are pushed to. Null pushes nothing,
   * which a test reading the store alone names. Required for the reason
   * {@link TaskDispatchOptions.serving} is: a default of nothing would
   * let a caller that forgot it drop every lesson and nothing would say so.
   */
  readonly learning: TaskLearning | null;
  /** The clock each lesson is stamped from. Defaults to the system clock. */
  readonly now?: () => Date;
}

/**
 * Pushes the lessons in `record` to the adapter `learning` names, and
 * tells the operator what the push did. Never throws: a kind no registry
 * holds, an adapter that cannot be made and a push the adapter refuses
 * are each one warning, and the task goes on as it would have.
 *
 * A report holding no lesson, and a null `learning`, resolve and push
 * nothing, so a run whose findings carry no `resolution` never makes the
 * adapter at all.
 */
async function pushTaskLessons(
  options: TaskReportStoreOptions,
  record: TaskReportRecord,
): Promise<void> {
  const { learning, dispatch } = options;
  if (learning === null) return;
  const now = options.now ?? (() => new Date());
  const context = {
    dispatch: { sessionId: dispatch.sessionId, planStub: options.planStub, taskLine: dispatch.taskText },
    outcome: options.outcome,
  };
  const payload = reportLessons(record, context, now());
  if (payload === null) return;

  const count = payload.instincts.length;
  try {
    const adapter: Learning = taskLearningAdapter(learning, options.repoRoot);
    const result = await adapter.push(payload);
    const rules = result.decisions.map((decision) => decision.rule);
    sayTo(activeOutput(), loopLessonsPushed({ count, adapter: learning.kind, rules }));
  } catch (error) {
    activeOutput().warn(`   ${count} lesson(s) of session ${dispatch.sessionId} were not pushed to the \`${learning.kind}\` learning adapter: ${messageOf(error)}`);
    activeOutput().warn('   The task is not failed for it: its report is stored, findings and all.');
  }
}

/**
 * Stores the dispatch and what its task session reported under the loop's
 * outcome for its task, tells the operator what was stored, and answers
 * whether the store took it.
 *
 * The dispatch goes first: one `dispatches` row holding what the task's
 * declaration asked for, its budget among it, the flags the session was
 * spawned with, the resolver that chose its skills, and the bare names of
 * the skills and the ids of the lessons its prompt offered, in the order
 * the sections listed them (`effort/store/dispatches.ts`), whatever became
 * of the task, so every session the loop stores has one. A dispatch handed
 * no handout records a null resolver and offered lists of `[]`: nothing
 * was offered, which the row keeps apart from a row written before these
 * columns existed. The row names the loop run too, when the caller hands
 * its id. The report follows.
 *
 * Every row carries the sentence the dispatch quoted, declaration off, and
 * the id the session ran under, so it joins that session's log. An output
 * with no report the loop can read is stored as one telemetry row, and a
 * warning says why (`report/record.ts`).
 *
 * A write the store refuses answers false, and the caller stops the run
 * rather than dispatching tasks whose reports would meet the same store.
 * A refused dispatch row stores no report either. The report is not gone
 * with the row: the session wrote it to the operator's terminal as it ran.
 *
 * A stored report's lessons are pushed next, once what was stored has
 * been told, to the adapter {@link TaskReportStoreOptions.learning}
 * names. What the push answers never changes what this answers: a
 * refused push is warned about and the report still counts as stored.
 * A report the store refused pushes nothing.
 */
export async function storeTaskReport(options: TaskReportStoreOptions): Promise<boolean> {
  const { dispatch } = options;
  let record: TaskReportRecord;
  try {
    writeDispatch(options.repoRoot, {
      sessionId: dispatch.sessionId,
      planStub: options.planStub,
      taskLine: dispatch.taskText,
      declaration: dispatch.declaration,
      flags: dispatch.flags,
      resolver: dispatch.resolver,
      skillsOffered: dispatch.skillsOffered.map((skill) => skill.name),
      lessonsOffered: dispatch.lessonsOffered.map((lesson) => lesson.id),
      runId: options.runId,
    });
    record = recordTaskReport(options.repoRoot, {
      dispatch: {
        sessionId: dispatch.sessionId,
        planStub: options.planStub,
        taskLine: dispatch.taskText,
      },
      outcome: options.outcome,
      output: dispatch.output,
    });
    const { notes, warnings } = describeTaskReportRecord(record);
    if (record.present) {
      for (const note of notes) sayTo(activeOutput(), loopReportStored(record, note));
    }
    for (const warning of warnings) activeOutput().warn(`   ${warning}`);
  } catch (error) {
    activeOutput().error(`\n❌ The report of session ${dispatch.sessionId} was not stored: ${messageOf(error)}`);
    activeOutput().error('   The session printed it above as it ran.');
    return false;
  }
  await pushTaskLessons(options, record);
  return true;
}
